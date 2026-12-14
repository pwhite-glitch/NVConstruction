// POST /api/password-link/verify { token } (public, prompt151)
// Checks a portal-issued set-password link WITHOUT using it, so email link scanners and page
// reloads cannot burn it. Answers only { ok:true, purpose }: never an email, user id or expiry.
// Every bad / expired / used / unknown / malformed token gets the same 400.
import { createClient } from '@supabase/supabase-js'
import { clientIp, checkPasswordLinkLimits } from '../../../../lib/reset-rate-limit'
import { isPlausibleToken, peekPasswordLink } from '../../../../lib/password-link-tokens'

const adminSupabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
)

const GENERIC = 'This link has expired or was already used. Go to the login page and choose Forgot password to get a new one.'
const generic = () => Response.json({ error: GENERIC }, { status: 400 })

export async function POST(request) {
  let body = null
  try { body = await request.json() } catch { body = null }

  const limit = await checkPasswordLinkLimits(adminSupabase, { ip: clientIp(request) })
  if (!limit.allowed) {
    console.warn(`[password-link/verify] throttled buckets=${limit.blocked.join(',')} (${limit.source})`)
    return Response.json({ error: 'Too many attempts. Please try again in a few minutes.' }, { status: 429 })
  }

  const token = body?.token
  if (!isPlausibleToken(token)) return generic()

  const peek = await peekPasswordLink(adminSupabase, token)
  if (!peek.ok) return generic()
  return Response.json({ ok: true, purpose: peek.purpose })
}
