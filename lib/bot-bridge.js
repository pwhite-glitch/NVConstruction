import { createClient } from '@supabase/supabase-js'
import { parseBotKey, findActiveKey, checkRateLimit, RATE_LIMIT_PER_MINUTE } from './bot-auth'
import { partnerOwnerForEmail, OWNER_LOOKUP_FAILED_MESSAGE } from './bot-owners'
import { logChange as defaultLogChange } from './change-log'

// Prompt 146a: a partner's bot key (Authorization: Bearer nvb_...) works on the normal
// portal /api routes. lib/server-auth.js requireAuth calls authenticatePartnerBot first;
// it returns null for anything that isn't an nvb_ key, so human JWTs are untouched.
// A verified partner bot is treated as role 'principal' (Owner) in code only; its
// profiles.role stays 'pm'. Every step fails closed. The raw key and its hash are never
// logged or returned.

// Routes that can send email, notifications or e-signature (prompt146 route inventory,
// "Sends: yes"). Prompt 148: not a gate. Partner bot keys call these directly; the list
// only marks send requests so their audit row carries the "send route" note.
export const BOT_SEND_ROUTES = Object.freeze([
  '/api/billing-entry',
  '/api/co-response',
  '/api/daily-reports/export',
  '/api/dc-review',
  '/api/doc-request',
  '/api/invite-sub',
  '/api/invite-team',
  '/api/invite-team-member',
  '/api/lien-waiver',
  '/api/lien-waiver-sign',
  '/api/lookaheads',
  '/api/lookaheads/send',
  '/api/maintenance-reports/send',
  '/api/messages',
  '/api/notify-sub',
  '/api/po-invoices',
  '/api/punch-list',
  '/api/register-company',
  '/api/retainage-release',
  '/api/rfi-actions',
  '/api/rfi-comments',
  '/api/rfi-notify',
  '/api/rfis',
  '/api/rfis/staff',
  '/api/sales-orders',
  '/api/send-email',
  '/api/signing-requests',
  '/api/sub-co-request',
  '/api/sub-initiate-sign',
  '/api/sub-portal/billing',
  '/api/subcontracts/signwell',
  '/api/submittals',
  '/api/tool-logs',
  '/api/warranty-orders',
])

// Send routes whose GET handler itself sends: GET /api/rfi-notify emails a test RFI
// notification to the job's PM. A bot GET/HEAD on these counts as a send request and is
// audited too (for the audit only, not a gate).
export const BOT_SEND_GET_ROUTES = Object.freeze(['/api/rfi-notify'])

export const AUDIT_FAILED_MESSAGE = 'Could not write the audit log; nothing was done.'
export const NOT_PARTNER_BOT_MESSAGE = 'Bot accounts can only use the Bot API'

const SEND_SET = new Set(BOT_SEND_ROUTES)
const SEND_GET_SET = new Set(BOT_SEND_GET_ROUTES)

let adminSupabase = null
function getAdmin() {
  if (!adminSupabase) adminSupabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
  return adminSupabase
}

const fail = (status, body, headers) => ({ error: Response.json(body, { status, headers }) })

export const normalizePath = (p) => (typeof p === 'string' && p.length > 1 ? p.replace(/\/+$/, '') || '/' : (p || ''))

function pathnameOf(request) {
  try {
    if (!request?.url) return ''
    return new URL(request.url).pathname || ''
  } catch {
    return ''
  }
}

// True when a bot request with this method and path can send email, notifications or
// e-signature: a non-GET/HEAD request to a send route, or GET/HEAD on BOT_SEND_GET_ROUTES.
// Used for the audit only; it does not block anything.
export function isSendRequest(method, pathname) {
  const p = normalizePath(pathname)
  if (!SEND_SET.has(p)) return false
  if (method === 'GET' || method === 'HEAD') return SEND_GET_SET.has(p)
  return true
}

/**
 * For requests carrying a Bot API key. Returns null when the Authorization header is not
 * an nvb_ key (the caller then runs the normal JWT check). Otherwise returns
 * { error: Response } or the same shape as requireAuth with role 'principal' and viaBotKey: true.
 */
export async function authenticatePartnerBot(request, deps = {}) {
  const rawKey = parseBotKey(request?.headers?.get?.('authorization'))
  if (!rawKey) return null

  const admin = deps.admin || getAdmin()
  const getUserById = deps.getUserById || ((id) => admin.auth.admin.getUserById(id))
  const logChange = deps.logChange || defaultLogChange

  // b. key
  let keyRow
  try {
    keyRow = await findActiveKey(admin, rawKey)
  } catch (e) {
    console.error('[bot-bridge] key lookup', e?.message)
    return fail(503, { error: 'Bot API key lookup failed' })
  }
  if (!keyRow) return fail(401, { error: 'Invalid, disabled or revoked bot key' })

  // c. rate limit + last_used_at
  const rl = checkRateLimit(keyRow.id)
  if (!rl.ok) return fail(429, { error: `Rate limit: ${RATE_LIMIT_PER_MINUTE} requests per minute` }, { 'Retry-After': String(rl.retryAfter) })
  try {
    const { error: touchErr } = await admin.from('bot_api_keys').update({ last_used_at: new Date().toISOString() }).eq('id', keyRow.id)
    if (touchErr) console.error('[bot-bridge] last_used_at', touchErr.message)
  } catch (e) {
    console.error('[bot-bridge] last_used_at', e?.message)
  }

  // d. bot profile
  let profile
  try {
    const { data, error } = await admin.from('profiles').select('id, full_name, role, is_bot, company_id').eq('id', keyRow.bot_user_id).maybeSingle()
    if (error) throw new Error(error.message)
    profile = data
  } catch (e) {
    console.error('[bot-bridge] profile', e?.message)
    return fail(503, { error: 'Bot profile lookup failed' })
  }
  if (!profile?.is_bot) return fail(403, { error: 'This key is not linked to a bot user' })

  // e. which partner owns this bot
  let user
  try {
    const res = await getUserById(profile.id)
    if (res?.error) throw new Error(res.error.message || String(res.error))
    user = res?.data?.user
    if (!user) throw new Error('Bot user not found')
  } catch (e) {
    console.error('[bot-bridge] owner lookup', e?.message)
    return fail(503, { error: OWNER_LOOKUP_FAILED_MESSAGE })
  }
  const ownerId = partnerOwnerForEmail(user.email)
  if (!ownerId) return fail(403, { error: NOT_PARTNER_BOT_MESSAGE, code: 'not_partner_bot' })

  // f. bot keys can never manage keys
  const pathname = pathnameOf(request)
  if (normalizePath(pathname).startsWith('/api/admin/bot-keys')) return fail(404, { error: 'Not found' })

  // g. audit every write, and every send request (incl. GET /api/rfi-notify), before the
  // handler runs. Partner bot keys send directly; there is no confirmation header.
  const method = String(request?.method || '').toUpperCase()
  const isRead = method === 'GET' || method === 'HEAD'
  const isSend = isSendRequest(method, pathname)
  if (!isRead || isSend) {
    let r
    try {
      r = await logChange({
        entity_type: 'bot_api_request',
        field_name: method || 'UNKNOWN',
        new_value: pathname,
        changed_by: profile.id,
        note: 'via Bot API (portal route)' + (isSend ? ', send route' : ''),
      })
    } catch (e) {
      r = { ok: false }
    }
    if (r?.ok !== true) return fail(503, { error: AUDIT_FAILED_MESSAGE })
  }

  // h. acts as Owner (principal)
  return {
    userId: profile.id,
    email: user.email ?? null,
    role: 'principal',
    companyId: profile.company_id ?? null,
    error: null,
    viaBotKey: true,
    bot: { id: profile.id, full_name: profile.full_name, keyId: keyRow.id, ownerId },
  }
}
