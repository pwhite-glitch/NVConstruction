import { createClient } from '@supabase/supabase-js'
import { authenticatePartnerBot } from '../../../../../../lib/bot-bridge'
import { logChange } from '../../../../../../lib/change-log'
import { sendReadyToPayNotice } from '../../../../../../lib/ready-to-pay-notice'
import { tableAccess, parseListQuery, applyListQuery, validateRows, trimForLog } from '../../../../../../lib/bot-tables'

// Prompt 146b: direct table access for partner bots only (nvb_ key of Peyton / Nishil / Vivek).
// GET lists rows; POST inserts 1-200 rows, each audited in change_log (rolled back if the audit
// cannot be written). Service role: RLS does not apply, so lib/bot-tables.js allow / deny lists
// decide what is reachable. Never sends notifications or e-signature. The only email is the
// admin "Check ready to pay" / owner-pays FYI notice, when a billing_submissions row is
// inserted already approved + ready to pay (prompt 156).

let adminSupabase = null
function getAdmin() {
  if (!adminSupabase) adminSupabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
  return adminSupabase
}

const json = (body, status = 200, headers) => Response.json(body, { status, headers })
const dbFail = (error) => json({ error: error?.message || 'Database error' }, /^(22|23|42|PGRST1)/.test(String(error?.code || '')) ? 400 : 500)

async function partnerBot(request) {
  const auth = await authenticatePartnerBot(request)
  if (!auth) return { response: json({ error: 'A partner Bot API key is required' }, 401) }
  if (auth.error) return { response: auth.error }
  return { auth }
}

function denied(table, method) {
  const d = tableAccess(table, method)
  return d ? json(d.body, d.status) : null
}

export async function GET(request, ctx) {
  const { response } = await partnerBot(request)
  if (response) return response
  const table = ctx?.params?.table
  const deny = denied(table, 'GET')
  if (deny) return deny

  const parsed = parseListQuery(new URL(request.url).searchParams)
  if (parsed.error) return json({ error: parsed.error }, 400)

  try {
    const { data, error } = await applyListQuery(getAdmin().from(table).select(parsed.select), parsed)
    if (error) return dbFail(error)
    const rows = data || []
    return json({ data: rows, count: rows.length, limit: parsed.limit, offset: parsed.offset })
  } catch (e) {
    return json({ error: e?.message || 'Server error' }, 500)
  }
}

export async function POST(request, ctx) {
  const { auth, response } = await partnerBot(request)
  if (response) return response
  const table = ctx?.params?.table
  const deny = denied(table, 'POST')
  if (deny) return deny

  let body
  try { body = await request.json() } catch { return json({ error: 'Invalid JSON' }, 400) }
  const { rows, error: invalid } = validateRows(body)
  if (invalid) return json({ error: invalid }, 400)

  try {
    const admin = getAdmin()
    const { data, error } = await admin.from(table).insert(rows).select()
    if (error) return dbFail(error)
    const inserted = data || []

    for (const row of inserted) {
      let r
      try {
        r = await logChange({
          job_id: row?.job_id ?? undefined,
          entity_type: table,
          entity_id: row?.id,
          field_name: 'insert',
          new_value: trimForLog(row),
          changed_by: auth.userId,
          note: 'via Bot API (tables)',
        })
      } catch {
        r = null
      }
      if (r?.ok !== true) {
        // Best-effort rollback of every row this request inserted
        const ids = inserted.map(x => x?.id).filter(v => v != null)
        if (ids.length) {
          try { await admin.from(table).delete().in('id', ids) } catch { /* best effort */ }
        }
        return json({ error: 'Could not write the audit log; the insert was rolled back.' }, 503)
      }
    }
    if (table === 'billing_submissions') {
      for (const row of inserted) {
        if (row?.status === 'approved' && row.ready_to_pay === true) {
          await sendReadyToPayNotice({ db: admin, billingId: row.id }) // never throws; a failure is only logged
        }
      }
    }
    return json({ data: inserted }, 201)
  } catch (e) {
    return json({ error: e?.message || 'Server error' }, 500)
  }
}

const notAllowed = () => json({ error: 'Method not allowed' }, 405, { Allow: 'GET, POST' })
export const PUT = notAllowed
export const PATCH = notAllowed
export const DELETE = notAllowed
