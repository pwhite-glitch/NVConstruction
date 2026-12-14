// POST /api/password-link/consume { token, password } (public, prompt151)
// Uses a portal-issued set-password link (atomic, single use) and sets the password server
// side. The password is checked BEFORE the link is used, so a typo does not burn it. If
// Supabase refuses the password, the link is released and can be tried again.
// Logs carry the token row id and route name only (never the token, its hash or a password).
import { createClient } from '@supabase/supabase-js'
import { clientIp, checkPasswordLinkLimits } from '../../../../lib/reset-rate-limit'
import {
  isPlausibleToken, consumePasswordLink, releasePasswordLink, revokeOtherLinks,
} from '../../../../lib/password-link-tokens'

const adminSupabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
)

const GENERIC = 'This link has expired or was already used. Go to the login page and choose Forgot password to get a new one.'
const generic = () => Response.json({ error: GENERIC }, { status: 400 })

function isBanned(user) {
  if (!user?.banned_until) return false
  const t = Date.parse(user.banned_until)
  return Number.isFinite(t) && t > Date.now()
}

export async function POST(request) {
  let body = null
  try { body = await request.json() } catch { body = null }

  const limit = await checkPasswordLinkLimits(adminSupabase, { ip: clientIp(request) })
  if (!limit.allowed) {
    console.warn(`[password-link/consume] throttled buckets=${limit.blocked.join(',')} (${limit.source})`)
    return Response.json({ error: 'Too many attempts. Please try again in a few minutes.' }, { status: 429 })
  }

  const token = body?.token
  if (!isPlausibleToken(token)) return generic()

  const password = body?.password
  if (typeof password !== 'string' || password.length < 8 || password.length > 72) {
    return Response.json({ error: 'Password must be 8 to 72 characters.' }, { status: 400 })
  }

  const used = await consumePasswordLink(adminSupabase, token)
  if (!used.ok) return generic()
  const row = used.row
  const userId = row.user_id

  // The account must still exist, not be banned, and not be a bot. The link stays used.
  let user = null
  try {
    const { data, error } = await adminSupabase.auth.admin.getUserById(userId)
    if (!error) user = data?.user || null
  } catch {
    user = null
  }
  if (!user || isBanned(user)) {
    console.warn(`[password-link/consume] link ${row.id}: account missing or banned`)
    return generic()
  }
  try {
    const { data: prof } = await adminSupabase.from('profiles').select('is_bot').eq('id', userId).maybeSingle()
    if (prof?.is_bot === true) {
      console.warn(`[password-link/consume] link ${row.id}: bot account refused`)
      return generic()
    }
  } catch {
    console.warn(`[password-link/consume] link ${row.id}: profile check failed`)
    return generic()
  }

  // email_confirm: a brand-new invited user (created unconfirmed by generateLink invite)
  // must be able to sign in right after this.
  let setErr = null
  try {
    const { error } = await adminSupabase.auth.admin.updateUserById(userId, { password, email_confirm: true })
    setErr = error || null
  } catch (e) {
    setErr = { message: e?.message || 'update failed' }
  }
  if (setErr) {
    await releasePasswordLink(adminSupabase, row.id)
    const status = Number(setErr.status)
    console.error(`[password-link/consume] link ${row.id}: setting the password failed (status ${Number.isFinite(status) ? status : 'n/a'})`)
    if (status >= 400 && status < 500) {
      return Response.json({ error: 'Could not set that password. Try a different one.' }, { status: 400 })
    }
    return Response.json({ error: 'Something went wrong. Try the link again.' }, { status: 500 })
  }

  const revoked = await revokeOtherLinks(adminSupabase, userId)
  if (!revoked.ok) console.warn(`[password-link/consume] link ${row.id}: could not revoke other links`)

  return Response.json({ ok: true, email: user.email })
}
