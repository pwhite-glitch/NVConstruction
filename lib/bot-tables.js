// Prompt 146b: pure helpers for the partner-bot generic table routes
// (/api/bot/v1/tables/[table] and /api/bot/v1/tables/[table]/[id]).
// No network, no Supabase client here. A user-supplied table name only ever reaches
// .from() after tableAccess() has found it in ALLOWED_TABLES.

// Hard 403 on every method: these hold key hashes, signing / portal tokens or bank details.
export const READ_DENY = Object.freeze([
  'bot_api_keys',
  'preview_sessions',
  'signing_requests',
  'sales_signature_requests',
  'customer_portal_access',
  'company_payment_settings',
])

// Hard 403 on POST / PATCH / DELETE (GET still allowed unless also in READ_DENY).
export const WRITE_DENY = Object.freeze([
  ...READ_DENY,
  'profiles',
  'role_permissions',
  'change_log',
])

// Every table the app queries with .from('name') in app/, lib/ and components/ (storage
// buckets excluded: hyphenated names, plus 'documents' and 'receipts', which are only ever
// storage.from() buckets), minus READ_DENY. Includes the browser-only tables
// aia_application_lines, bid_rfis, estimate_docs, job_contacts, nv_subcontracts, res_lien_waivers.
// subcontract_summary is a view: reads work, writes return the database's error.
export const ALLOWED_TABLES = Object.freeze([
  'aia_application_lines', 'aia_applications', 'aia_payment_entries',
  'bd_goals', 'bd_opportunities',
  'bid_invitations', 'bid_leveling_entries', 'bid_packages', 'bid_plans', 'bid_rfis', 'bid_scope_items', 'bid_submissions',
  'billing_sov_lines', 'billing_submissions',
  'budget_items',
  'change_log', 'change_orders',
  'companies', 'company_contacts', 'company_equipment', 'companycam_photo_inbox',
  'daily_report_versions', 'daily_reports',
  'deliveries', 'direct_costs', 'draw_requests', 'drawings',
  'employee_job_allocations', 'employees',
  'estimate_alternates', 'estimate_docs', 'estimate_line_items', 'estimate_proposal_defaults', 'estimates',
  'general_conditions',
  'job_assignments', 'job_contacts', 'job_docs', 'job_documents', 'job_messages', 'job_orders', 'job_photos',
  'job_schedule_files', 'job_template_assignments', 'jobs',
  'lookahead_activities', 'lookaheads',
  'maintenance_reports',
  'mb_order_private', 'mb_order_workflow', 'mb_suppliers',
  'meeting_action_items', 'meeting_decisions', 'meetings',
  'milestones', 'notifications', 'nv_subcontracts',
  'order_template_items', 'order_templates',
  'owner_reimb_invoice_lines', 'owner_reimb_invoices', 'owner_reimb_payments',
  'pm_job_assignments', 'po_invoices', 'prelim_notices', 'prime_change_orders', 'profiles',
  'punch_list', 'punch_list_items', 'purchase_order_items', 'purchase_orders',
  'res_inspections', 'res_lien_waivers', 'res_owner_draws', 'res_punch_list',
  'retainage_releases', 'rfi_comments', 'rfis', 'role_permissions',
  'sales_attribution', 'sales_email_log', 'sales_order_docs', 'sales_order_history', 'sales_order_payments',
  'sales_order_readiness_checks', 'sales_order_tasks', 'sales_order_updates', 'sales_orders',
  'sales_readiness_templates', 'sales_stage_gate_log', 'sales_supplier_orders',
  'sub_directory', 'sub_ratings', 'subcontract_sov_lines', 'subcontract_summary', 'subcontracts', 'submittals',
  'tool_logs', 'tools', 'vehicle_logs', 'vehicles', 'warranty_orders', 'warranty_settings',
])

export const FILTER_OPS = Object.freeze(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'is', 'ilike'])
export const RESERVED_PARAMS = Object.freeze(['select', 'order', 'limit', 'offset'])
export const LIST_LIMIT_DEFAULT = 100
export const LIST_LIMIT_MAX = 1000
export const MAX_INSERT_ROWS = 200
export const ILIKE_MAX = 200
export const LOG_MAX = 8000

const COLUMN_RE = /^[a-z_][a-z0-9_]*$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const INT_RE = /^[1-9][0-9]*$/

const ALLOWED_SET = new Set(ALLOWED_TABLES)
const READ_DENY_SET = new Set(READ_DENY)
const WRITE_DENY_SET = new Set(WRITE_DENY)

export const isValidColumn = (name) => typeof name === 'string' && COLUMN_RE.test(name)
export const isValidId = (id) => typeof id === 'string' && (UUID_RE.test(id) || INT_RE.test(id))

/**
 * May this method touch this table? Returns null when allowed, else { status, body }.
 * Deny lists are checked first (403 table_denied), then the allowlist (404 Unknown table).
 */
export function tableAccess(table, method) {
  const m = String(method || '').toUpperCase()
  const isRead = m === 'GET' || m === 'HEAD'
  if (READ_DENY_SET.has(table)) return { status: 403, body: { error: 'This table is not available through the Bot API', code: 'table_denied' } }
  if (!ALLOWED_SET.has(table)) return { status: 404, body: { error: 'Unknown table' } }
  if (!isRead && WRITE_DENY_SET.has(table)) return { status: 403, body: { error: 'This table is read-only through the Bot API', code: 'table_denied' } }
  return null
}

function parseIntParam(raw, name, { def, min, max }) {
  if (raw == null || raw === '') return { value: def }
  if (!/^[0-9]+$/.test(raw)) return { error: `${name} must be a whole number` }
  const n = parseInt(raw, 10)
  if (n < min) return { error: `${name} must be at least ${min}` }
  return { value: max != null ? Math.min(n, max) : n }
}

/**
 * ?select=a,b &col=op.value (repeatable) &order=col.asc,col2.desc &limit= &offset=
 * → { select, filters: [{ column, op, value }], order: [{ column, ascending }], limit, offset } | { error }
 */
export function parseListQuery(searchParams) {
  const sp = searchParams || new URLSearchParams()

  // select
  let select = '*'
  const rawSelect = sp.get('select')
  if (rawSelect != null && rawSelect.trim() !== '' && rawSelect.trim() !== '*') {
    const cols = rawSelect.split(',').map(s => s.trim())
    const bad = cols.find(c => !isValidColumn(c))
    if (bad !== undefined) return { error: `Invalid column name in select: ${JSON.stringify(bad)}` }
    select = cols.join(',')
  }

  // filters
  const filters = []
  for (const [key, raw] of sp.entries()) {
    if (RESERVED_PARAMS.includes(key)) continue
    if (!isValidColumn(key)) return { error: `Invalid column name: ${JSON.stringify(key)}` }
    const dot = raw.indexOf('.')
    const op = dot > 0 ? raw.slice(0, dot) : ''
    const val = dot > 0 ? raw.slice(dot + 1) : ''
    if (!FILTER_OPS.includes(op)) return { error: `Invalid filter for ${key}: use op.value with op one of ${FILTER_OPS.join(', ')}` }
    let value = val
    if (op === 'in') {
      const m = /^\((.*)\)$/s.exec(val)
      if (!m) return { error: `Invalid filter for ${key}: use in.(a,b,c)` }
      value = m[1] === '' ? [] : m[1].split(',')
    } else if (op === 'is') {
      if (val === 'null') value = null
      else if (val === 'true') value = true
      else if (val === 'false') value = false
      else return { error: `Invalid filter for ${key}: use is.null, is.true or is.false` }
    } else if (op === 'ilike' && val.length > ILIKE_MAX) {
      return { error: `Invalid filter for ${key}: ilike value is limited to ${ILIKE_MAX} characters` }
    }
    filters.push({ column: key, op, value })
  }

  // order
  const order = []
  const rawOrder = sp.get('order')
  if (rawOrder != null && rawOrder.trim() !== '') {
    const parts = rawOrder.split(',').map(s => s.trim())
    if (parts.length > 3) return { error: 'order takes at most 3 columns' }
    for (const p of parts) {
      const m = /^([^.]+)\.(asc|desc)$/.exec(p)
      if (!m || !isValidColumn(m[1])) return { error: `Invalid order: ${JSON.stringify(p)} (use col.asc or col.desc)` }
      order.push({ column: m[1], ascending: m[2] === 'asc' })
    }
  }

  const lim = parseIntParam(sp.get('limit'), 'limit', { def: LIST_LIMIT_DEFAULT, min: 1, max: LIST_LIMIT_MAX })
  if (lim.error) return { error: lim.error }
  const off = parseIntParam(sp.get('offset'), 'offset', { def: 0, min: 0 })
  if (off.error) return { error: off.error }

  return { select, filters, order, limit: lim.value, offset: off.value }
}

/** Applies a parsed list query to a supabase-js select builder with its own methods only. */
export function applyListQuery(query, { filters, order, limit, offset }) {
  let q = query
  for (const f of filters) q = q[f.op](f.column, f.value)
  for (const o of order) q = q.order(o.column, { ascending: o.ascending })
  return q.range(offset, offset + limit - 1)
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/** POST body: one object or an array of 1..200 objects with valid column names. → { rows } | { error } */
export function validateRows(body) {
  const rows = Array.isArray(body) ? body : [body]
  if (rows.length === 0) return { error: 'Send a JSON object or an array of 1 to 200 objects' }
  if (rows.length > MAX_INSERT_ROWS) return { error: `At most ${MAX_INSERT_ROWS} rows per request` }
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    if (!isPlainObject(r)) return { error: `Row ${i + 1} is not a JSON object` }
    const bad = Object.keys(r).find(k => !isValidColumn(k))
    if (bad !== undefined) return { error: `Row ${i + 1}: invalid column name ${JSON.stringify(bad)}` }
  }
  return { rows }
}

/** PATCH body: a non-empty object of valid column names, without id. → { changes } | { error } */
export function validatePatch(body) {
  if (!isPlainObject(body)) return { error: 'Send a JSON object of the columns to change' }
  const keys = Object.keys(body)
  if (keys.length === 0) return { error: 'Nothing to change' }
  if (keys.includes('id')) return { error: 'id cannot be changed' }
  const bad = keys.find(k => !isValidColumn(k))
  if (bad !== undefined) return { error: `Invalid column name ${JSON.stringify(bad)}` }
  return { changes: body }
}

/** JSON for the change_log, at most 8000 characters. */
export function trimForLog(row) {
  let s
  try { s = JSON.stringify(row) } catch { s = String(row) }
  if (s === undefined) s = 'null'
  return s.length > LOG_MAX ? s.slice(0, LOG_MAX) + '...[truncated]' : s
}

/** Only the given keys of a row (old values of the columns a PATCH changes). */
export function pickColumns(row, keys) {
  const out = {}
  for (const k of keys) out[k] = row?.[k] === undefined ? null : row[k]
  return out
}

// ── files ──
export const BUCKETS = Object.freeze([
  'daily-report-photos', 'receipts', 'job-documents', 'estimate-docs', 'prime-contracts', 'drawings', 'documents',
  'bid-plans', 'bid-docs', 'warranty-photos', 'purchase-order-docs', 'billing-docs',
])
export const SIGNED_URL_SECONDS = 300
export const FILE_LIST_MAX = 200

// One form of a path: no '.' / '..' / empty segment, backslash, control characters or leading '/'.
// '..' inside a name ("Inc..pdf") is fine: only a whole '..' segment is refused.
function plainStoragePathOk(p) {
  if (p.includes('\\') || p.startsWith('/')) return false
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(p)) return false
  return p.split('/').every(seg => seg !== '' && seg !== '.' && seg !== '..')
}

/** Storage path / prefix: checked as is and after up to 3 rounds of URL-decoding, so encoded
 *  ('%2e%2e') and double-encoded ('%252e%252e') segments are refused too. A '%' that doesn't
 *  decode ("50% off.pdf") is taken literally. */
export function isSafeStoragePath(p) {
  if (typeof p !== 'string') return false
  if (!plainStoragePathOk(p)) return false
  let current = p
  for (let i = 0; i < 3; i++) {
    let decoded
    try { decoded = decodeURIComponent(current) } catch { break }
    if (decoded === current) break
    if (!plainStoragePathOk(decoded)) return false
    current = decoded
  }
  return true
}
