import { dbError, logBotChange } from './bot-api'

// Generic helpers for /api/bot/v1 routes (estimates in prompt 143a, bids in 143b).
// Nothing entity-specific lives here: callers pass table names, messages and field lists.
// Every query runs through the client the caller passes in (the bot's RLS client).

// Office roles a bot profile may hold to read or write office data.
export const BOT_OFFICE_ROLES = ['pm', 'principal', 'apm']

// The bot's own profiles.role, read through its own client.
// → { role } (null when no profile row is visible) | { error }
export async function botRole(supabase, botId) {
  if (!botId) return { role: null }
  const { data, error } = await supabase.from('profiles').select('id, role').eq('id', botId).maybeSingle()
  if (error) return { error }
  return { role: data?.role ?? null }
}

// null when the bot's role is in `roles`, else a Response (403, or 500 when the role can't be read).
export async function requireBotRole(supabase, botId, roles = BOT_OFFICE_ROLES, message = 'This bot cannot use this endpoint.') {
  const r = await botRole(supabase, botId)
  if (r.error) return Response.json({ error: `Could not read this bot's role: ${r.error.message || r.error}` }, { status: 500 })
  if (!roles.includes(r.role)) return Response.json({ error: message, code: 'role_denied' }, { status: 403 })
  return null
}

// Reads every row in pages: makeQuery(from, to) must return a query with .range(from, to)
// applied and an order ending in a unique column. An error on ANY page fails the whole read
// (never a short list). Stops when a page comes back with fewer than pageSize rows.
// → { data } | { error }
export async function fetchAllRows(makeQuery, pageSize = 1000) {
  const rows = []
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await makeQuery(from, from + pageSize - 1)
    if (error) return { data: null, error }
    const page = data || []
    rows.push(...page)
    if (page.length < pageSize) return { data: rows, error: null }
  }
}

// Postgres / PostgREST error → Response. 42501 (RLS) is reported as is: never retried with
// the service role.
export function pgErrorResponse(error) {
  const code = error?.code
  const message = error?.message || String(error)
  if (code === '23505') return Response.json({ error: message, code: 'conflict' }, { status: 409 })
  if (['23502', '23514', '22P02', 'PGRST204'].includes(code)) return Response.json({ error: message, code: 'invalid' }, { status: 400 })
  if (code === '42501') {
    return Response.json({ error: 'The database refused this change for this bot (row-level security).', code: 'rls_denied' }, { status: 403 })
  }
  return dbError(error)
}

// Removes request flags (not columns) from a JSON body before validation.
// → { body: rest, flags: { name: value } } (a flag is in `flags` only if the body had it)
export function stripFlags(body, names) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { body, flags: {} }
  const rest = {}
  const flags = {}
  for (const k of Object.keys(body)) {
    if (names.includes(k)) flags[k] = body[k]
    else rest[k] = body[k]
  }
  return { body: rest, flags }
}

// Only JSON true / false (no "true", 1, null).
export function strictBoolean(v, name) {
  if (v === true || v === false) return { value: v }
  return { error: `${name} must be true or false` }
}

// ?q= for a PostgREST .or() filter: characters that would break the filter are blanked.
export function sanitizeSearch(q) {
  return String(q ?? '').trim().replace(/[,()%;]/g, ' ').trim()
}

const blankToNull = (v) => (v === undefined || v === '' ? null : v)

export function sameValue(a, b) {
  a = blankToNull(a)
  b = blankToNull(b)
  if (a === null || b === null) return a === b
  if (typeof a === 'object' || typeof b === 'object') return JSON.stringify(a) === JSON.stringify(b)
  if (typeof a === 'number' || typeof b === 'number') {
    const na = Number(a)
    const nb = Number(b)
    if (Number.isFinite(na) && Number.isFinite(nb)) return na === nb
  }
  return String(a) === String(b)
}

const logValue = (v) => (v == null ? null : typeof v === 'object' ? JSON.stringify(v) : v)

// One change_log entry per field in `fields` whose value differs between before and after.
// Returns the number of entries written.
export async function logFieldChanges(bot, supabase, { job_id, entity_type, entity_id, before, after, fields, note }) {
  let n = 0
  for (const f of fields || []) {
    const oldV = before?.[f]
    const newV = after?.[f]
    if (sameValue(oldV, newV)) continue
    await logBotChange(bot, supabase, {
      job_id: job_id || null, entity_type, entity_id, field_name: f,
      old_value: logValue(blankToNull(oldV)), new_value: logValue(blankToNull(newV)), note,
    })
    n++
  }
  return n
}
