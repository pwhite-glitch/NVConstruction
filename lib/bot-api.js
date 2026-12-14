import { requireBotKey } from './bot-auth'
import { logChange } from './change-log'

// Shared pieces for /api/bot/v1 routes. Docs: docs/bot-api.md (served live at GET /api/bot/v1/docs)
// These routes never send email, notifications or e-signature requests, and
// never call those helpers.

export const BOT_API_ENDPOINTS = [
  { method: 'GET',  path: '/api/bot/v1',                        description: 'This list' },
  { method: 'GET',  path: '/api/bot/v1/docs',                   description: 'The full Bot API docs (Markdown), including the portal routes' },
  { method: 'GET',  path: '/api/bot/v1/jobs',                   description: 'Jobs. ?q=search &limit= &offset=' },
  { method: 'GET',  path: '/api/bot/v1/jobs/{id}',              description: 'One job with its budget lines' },
  { method: 'GET',  path: '/api/bot/v1/budgets?job_id=',        description: 'Budget lines and totals for a job' },
  { method: 'GET',  path: '/api/bot/v1/contracts?job_id=',      description: 'Subcontracts on a job, each with its SOV lines' },
  { method: 'GET',  path: '/api/bot/v1/change-orders?job_id=',  description: 'Sub and prime change orders on a job' },
  { method: 'GET',  path: '/api/bot/v1/billings?job_id=',       description: 'Billings on a job. &limit= &offset=' },
  { method: 'POST', path: '/api/bot/v1/subcontracts',           description: "Create a subcontract (status 'draft' or 'active')" },
  { method: 'POST', path: '/api/bot/v1/job-companies',          description: 'Put a company on a job (billing off, no email)' },
  { method: 'POST', path: '/api/bot/v1/billings',               description: 'Create a pending billing (no draw)' },
  { method: 'POST', path: '/api/bot/v1/attachments',            description: 'Upload a job document: JSON upload-url → PUT to Storage → record-upload (no portal size cap), or legacy multipart up to 4 MB' },
  { method: 'GET',  path: '/api/bot/v1/attachments?bucket=&path=', description: 'Download a stored file (purchase-order-docs or receipts only): returns a 300 s signed URL' },
  { method: 'GET',   path: '/api/bot/v1/estimates',                              description: 'Estimates. ?q=project name or estimate number &status= &limit= &offset=' },
  { method: 'POST',  path: '/api/bot/v1/estimates',                              description: 'Create an estimate (status lead, estimating, bid_out or negotiating; no line items) (partner bots only)' },
  { method: 'GET',   path: '/api/bot/v1/estimates/{id}',                         description: 'One estimate with its line items and totals' },
  { method: 'PATCH', path: '/api/bot/v1/estimates/{id}',                         description: 'Update an estimate; expected_updated_at required (partner bots only)' },
  { method: 'GET',   path: '/api/bot/v1/estimates/{id}/line-items',              description: 'Line items of an estimate. &limit= &offset=' },
  { method: 'POST',  path: '/api/bot/v1/estimates/{id}/line-items',              description: 'Add 1-200 line items: { expected_updated_at, items } (partner bots only)' },
  { method: 'PATCH', path: '/api/bot/v1/estimates/{id}/line-items/{lineId}',     description: "Update one line item; the estimate's expected_updated_at required (partner bots only)" },
  { method: 'GET',    path: '/api/bot/v1/bid-packages',                     description: 'Bid packages this bot can read. ?job_id= &status= &limit= &offset=' },
  { method: 'POST',   path: '/api/bot/v1/bid-packages',                     description: "Create a bid package (status 'open')" },
  { method: 'GET',    path: '/api/bot/v1/bid-packages/{id}',                description: 'One bid package with counts of scope items, invitations and quotes' },
  { method: 'PATCH',  path: '/api/bot/v1/bid-packages/{id}',                description: 'Update a bid package (status open or closed only)' },
  { method: 'GET',    path: '/api/bot/v1/bid-scope-items?bid_package_id=',  description: 'Scope items of a bid package. &limit= &offset=' },
  { method: 'POST',   path: '/api/bot/v1/bid-scope-items',                  description: 'Add one scope item, or items: [1-200]' },
  { method: 'PATCH',  path: '/api/bot/v1/bid-scope-items/{id}',             description: 'Update one scope item' },
  { method: 'DELETE', path: '/api/bot/v1/bid-scope-items/{id}',             description: 'Delete a scope item with no Bid Leveling entries (else 409 has_leveling)' },
  { method: 'GET',    path: '/api/bot/v1/bid-invitations?bid_package_id=', description: 'Invitations on a bid package. &limit= &offset=' },
  { method: 'POST',   path: '/api/bot/v1/bid-invitations',                  description: 'Record an invitation; emails the sub ONLY with send_email: true (default false)' },
  { method: 'PATCH',  path: '/api/bot/v1/bid-invitations/{id}',             description: 'Update an invitation (status, sub_id); never emails' },
  { method: 'GET',    path: '/api/bot/v1/bid-submissions?bid_package_id=', description: 'Quotes on a bid package. &limit= &offset=' },
  { method: 'POST',   path: '/api/bot/v1/bid-submissions',                  description: "Record a quote (status 'pending'): amount (tax included) or subtotal + tax" },
  { method: 'PATCH',  path: '/api/bot/v1/bid-submissions/{id}',             description: 'Update a quote (status pending or rejected; awarding stays in the portal)' },
  { method: 'GET',    path: '/api/bot/v1/tables/{table}',                   description: 'List rows of an allowed table. ?col=op.value filters (eq neq gt gte lt lte in is ilike) &select= &order=col.asc &limit= (max 1000) &offset= (partner bots only)' },
  { method: 'POST',   path: '/api/bot/v1/tables/{table}',                   description: 'Insert 1-200 rows; each row is audited, rolled back if the audit fails (partner bots only)' },
  { method: 'GET',    path: '/api/bot/v1/tables/{table}/{id}',              description: 'One row by id (partner bots only)' },
  { method: 'PATCH',  path: '/api/bot/v1/tables/{table}/{id}',              description: 'Update one row; audited before the write (partner bots only)' },
  { method: 'DELETE', path: '/api/bot/v1/tables/{table}/{id}',              description: 'Delete one row; the whole old row is audited before the delete (partner bots only)' },
  { method: 'GET',    path: '/api/bot/v1/files',                            description: 'Storage: ?bucket=&path= → 300 s signed URL, or ?bucket=&prefix= → list (partner bots only)' },
  { method: 'ANY',    path: '/api/*',                                      description: 'Every portal route a signed-in Owner can call, with the same key; see /api/bot/v1/docs' },
]

export const REFUSED_ACTIONS = [
  'Any DELETE except DELETE /bid-scope-items/{id}',
  'Approvals, and status changes to approved / executed / awarded / won',
  'Adding billings to draws',
  'Anything that sends email, notifications, e-signature, notify-sub or Send to subs (except POST /bid-invitations with send_email: true)',
]

export function refuse() {
  return Response.json({
    error: 'Not available on this /api/bot/v1 endpoint. This action is available on the matching portal routes (/api/*) with the same key, and partner bots can also use /api/bot/v1/tables: see GET /api/bot/v1/docs.',
    docs_url: '/api/bot/v1/docs',
    refused: REFUSED_ACTIONS,
  }, { status: 403 })
}

// Methods a route doesn't support: spread into the route module's exports
export const refusedMethods = { PUT: refuse, PATCH: refuse, DELETE: refuse }

const json = (body, status = 200) => Response.json(body, { status })
export const badRequest = (error) => json({ error }, 400)
export const notFound = (error = 'Not found') => json({ error }, 404)
export const dbError = (error) => json({ error: error?.message || String(error) }, 500)

// Runs a handler with an authenticated bot: handler({ bot, supabase, request, params })
export function withBot(handler) {
  return async (request, ctx) => {
    const auth = await requireBotKey(request)
    if (auth.error) return auth.error
    try {
      return await handler({ bot: auth.bot, supabase: auth.supabase, request, params: ctx?.params || {} })
    } catch (e) {
      console.error('[bot-api]', e?.message)
      return json({ error: e?.message || 'Server error' }, 500)
    }
  }
}

// ?limit= (default 50, max 200) &offset= → { limit, offset, from, to } for .range()
export function pageParams(searchParams) {
  const limit = Math.min(Math.max(parseInt(searchParams.get('limit'), 10) || 50, 1), 200)
  const offset = Math.max(parseInt(searchParams.get('offset'), 10) || 0, 0)
  // One extra row tells us whether there's another page
  return { limit, offset, from: offset, to: offset + limit }
}

export function paged(rows, { limit, offset }) {
  const list = rows || []
  return { data: list.slice(0, limit), next_offset: list.length > limit ? offset + limit : null }
}

export function requireJobId(searchParams) {
  const jobId = searchParams.get('job_id')
  return jobId && jobId.trim() ? jobId.trim() : null
}

// Audit entry attributed to the bot (its profile name is stamped by logChange),
// written with the service role so it does not depend on a browser INSERT policy.
// `supabase` (the bot's user client) is accepted for call-site compatibility only.
export function logBotChange(bot, supabase, entry) {
  return logChange({
    ...entry,
    changed_by: bot.id,
    note: entry.note ? `${entry.note} · via Bot API` : 'via Bot API',
  })
}

export const fmtAmt = (v) => v != null ? '$' + parseFloat(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : null
