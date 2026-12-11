import { botRole, pgErrorResponse } from './bot-v1-shared'
import { notFound } from './bot-api'
import { canReadBidPackage, canEditBidPackage, NO_BID_ACCESS_MESSAGE } from './bid-access'

// Bid package access for the Bot API (prompt 143b), through the bot's RLS client only.
// Same rules as the portal (lib/bid-access.js): principal / pm / admin read and write every
// package, super reads only, apm only packages whose allowed_users lists the bot. No
// owner-only rule here (that is estimates only). Locks live in lib/bot-bid-rules.js.

export const BID_READ_ROLES = ['principal', 'pm', 'admin', 'super', 'apm']
export const BID_WRITE_ROLES = ['principal', 'pm', 'admin', 'apm']

const READ_DENIED = 'This bot cannot read bid packages.'
const WRITE_DENIED = 'This bot cannot change bid packages.'
const PACKAGE_NOT_FOUND = 'Bid package not found'

const denied = (error, code = 'role_denied') => Response.json({ error, code }, { status: 403 })

// The bot's role, gated for reads (write: false) or writes (write: true).
// → { role } | { response }
export async function bidRole(supabase, botId, { write = false } = {}) {
  const r = await botRole(supabase, botId)
  if (r.error) return { response: Response.json({ error: `Could not read this bot's role: ${r.error.message || r.error}` }, { status: 500 }) }
  const roles = write ? BID_WRITE_ROLES : BID_READ_ROLES
  if (!roles.includes(r.role)) return { response: denied(write ? WRITE_DENIED : READ_DENIED) }
  return { role: r.role }
}

// A package the bot asked for by id (path or bid_package_id). Missing → 404; there but not
// readable for this bot (an apm not on it) → 403. → { pkg } | { response }
export async function loadReadablePackage(supabase, botId, role, id) {
  if (!id) return { response: notFound(PACKAGE_NOT_FOUND) }
  const { data, error } = await supabase.from('bid_packages').select('*').eq('id', id).maybeSingle()
  if (error) return { response: pgErrorResponse(error) }
  if (!data) return { response: notFound(PACKAGE_NOT_FOUND) }
  if (!canReadBidPackage(role, botId, data)) return { response: denied(NO_BID_ACCESS_MESSAGE, 'no_access') }
  return { pkg: data }
}

// null when the bot may change this package (and its scope, invitations, quotes), else 403.
export function requirePackageWriter(role, botId, pkg) {
  if (!BID_WRITE_ROLES.includes(role)) return denied(WRITE_DENIED)
  if (!canEditBidPackage(role, botId, pkg)) return denied(role === 'apm' ? NO_BID_ACCESS_MESSAGE : WRITE_DENIED, 'no_access')
  return null
}

// A child row (scope item, invitation, quote) by id with its package. The row must exist,
// its package must exist and be readable by the bot, and row.bid_package_id must be that
// package; anything else → 404 (same as missing). → { row, pkg } | { response }
export async function loadChildWithPackage(supabase, botId, role, { table, id, columns, label }) {
  const missing = () => ({ response: notFound(`${label} not found`) })
  if (!id) return missing()
  const { data: row, error } = await supabase.from(table).select(columns).eq('id', id).maybeSingle()
  if (error) return { response: pgErrorResponse(error) }
  if (!row || !row.bid_package_id) return missing()
  const { data: pkg, error: pErr } = await supabase.from('bid_packages').select('*').eq('id', row.bid_package_id).maybeSingle()
  if (pErr) return { response: pgErrorResponse(pErr) }
  if (!pkg || String(pkg.id) !== String(row.bid_package_id) || !canReadBidPackage(role, botId, pkg)) return missing()
  return { row, pkg }
}

// A sub_id must be a profile the bot can read. → null | Response (400)
export async function checkProfileId(supabase, subId) {
  if (!subId) return null
  const { data, error } = await supabase.from('profiles').select('id').eq('id', subId).maybeSingle()
  if (error) return pgErrorResponse(error)
  if (!data) return Response.json({ error: 'sub_id is not a portal user' }, { status: 400 })
  return null
}

// An update / delete through RLS that matched no row was refused by a policy (the row was
// loaded through the same client just before). Reported like a 42501, never retried.
export const rlsNoRows = () => pgErrorResponse({ code: '42501' })
