import { createClient } from '@supabase/supabase-js'
import { authenticatePartnerBot } from '../../../../../../../lib/bot-bridge'
import { logChange } from '../../../../../../../lib/change-log'
import { tableAccess, isValidId, validatePatch, trimForLog, pickColumns } from '../../../../../../../lib/bot-tables'

// Prompt 146b: one row by id, partner bots only. PATCH and DELETE write the change_log entry
// BEFORE the write; if it cannot be written nothing is changed (503). The DELETE entry holds
// the whole old row as the recovery copy. Never sends email, notifications or e-signature.

let adminSupabase = null
function getAdmin() {
  if (!adminSupabase) adminSupabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
  return adminSupabase
}

const json = (body, status = 200, headers) => Response.json(body, { status, headers })
const dbFail = (error) => json({ error: error?.message || 'Database error' }, /^(22|23|42|PGRST1)/.test(String(error?.code || '')) ? 400 : 500)
const AUDIT_FAILED = 'Could not write the audit log; nothing was changed.'

// Auth, table access and id checks shared by every method → { auth, table, id } | { response }
async function guard(request, ctx, method) {
  const auth = await authenticatePartnerBot(request)
  if (!auth) return { response: json({ error: 'A partner Bot API key is required' }, 401) }
  if (auth.error) return { response: auth.error }
  const table = ctx?.params?.table
  const d = tableAccess(table, method)
  if (d) return { response: json(d.body, d.status) }
  const id = ctx?.params?.id
  if (!isValidId(id)) return { response: json({ error: 'id must be a UUID or a positive integer' }, 400) }
  return { auth, table, id }
}

// The current row → { row } | { response } (404 when missing; DB errors such as no id column → 400)
async function readRow(table, id) {
  const { data, error } = await getAdmin().from(table).select('*').eq('id', id).maybeSingle()
  if (error) return { response: json({ error: error.message || 'Database error' }, 400) }
  if (!data) return { response: json({ error: 'Not found' }, 404) }
  return { row: data }
}

async function audit(entry) {
  try {
    const r = await logChange(entry)
    return r?.ok === true
  } catch {
    return false
  }
}

export async function GET(request, ctx) {
  const g = await guard(request, ctx, 'GET')
  if (g.response) return g.response
  try {
    const r = await readRow(g.table, g.id)
    if (r.response) return r.response
    return json({ data: r.row })
  } catch (e) {
    return json({ error: e?.message || 'Server error' }, 500)
  }
}

export async function PATCH(request, ctx) {
  const g = await guard(request, ctx, 'PATCH')
  if (g.response) return g.response
  let body
  try { body = await request.json() } catch { return json({ error: 'Invalid JSON' }, 400) }
  const { changes, error: invalid } = validatePatch(body)
  if (invalid) return json({ error: invalid }, 400)

  try {
    const r = await readRow(g.table, g.id)
    if (r.response) return r.response
    const old = r.row
    const ok = await audit({
      job_id: old.job_id ?? undefined,
      entity_type: g.table,
      entity_id: g.id,
      field_name: 'update',
      old_value: trimForLog(pickColumns(old, Object.keys(changes))),
      new_value: trimForLog(changes),
      changed_by: g.auth.userId,
      note: 'via Bot API (tables)',
    })
    if (!ok) return json({ error: AUDIT_FAILED }, 503)

    const { data, error } = await getAdmin().from(g.table).update(changes).eq('id', g.id).select()
    if (error) return dbFail(error)
    return json({ data: (data && data[0]) || null })
  } catch (e) {
    return json({ error: e?.message || 'Server error' }, 500)
  }
}

export async function DELETE(request, ctx) {
  const g = await guard(request, ctx, 'DELETE')
  if (g.response) return g.response
  try {
    const r = await readRow(g.table, g.id)
    if (r.response) return r.response
    const old = r.row
    const ok = await audit({
      job_id: old.job_id ?? undefined,
      entity_type: g.table,
      entity_id: g.id,
      field_name: 'delete',
      old_value: trimForLog(old),
      changed_by: g.auth.userId,
      note: 'via Bot API (tables)',
    })
    if (!ok) return json({ error: AUDIT_FAILED }, 503)

    const { error } = await getAdmin().from(g.table).delete().eq('id', g.id)
    if (error) return dbFail(error)
    return json({ ok: true })
  } catch (e) {
    return json({ error: e?.message || 'Server error' }, 500)
  }
}

const notAllowed = () => json({ error: 'Method not allowed' }, 405, { Allow: 'GET, PATCH, DELETE' })
export const POST = notAllowed
export const PUT = notAllowed
