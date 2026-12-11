import { pickInvitationInsert, pickSubmissionInsert, BID_INVITATION_STATUS_VALUES } from './bid-record-columns'
import { parseLevelingAmount } from './bid-leveling'
import { EMAIL_RE } from './daily-report-export'
import { fmtAmt } from './bot-api'

// What the Bot API lets a bot write on bid_packages / bid_scope_items / bid_invitations /
// bid_submissions (prompt 143b). Pure functions, no DB. Validators return { row } (or
// { rows }) on success, or { error } (a message for a 400; `status` set when it is not 400).
// Whitelists only: any key not listed → 400 "Fields not allowed: …". Parent keys (job_id on a
// PATCH, bid_package_id, allowed_users, created_by) are never in a PATCH whitelist.
// bid_scope_items.scope_review is never read or written by the Bot API.

// Every value bid_packages.status may hold (DB CHECK), for the ?status= list filter.
export const PACKAGE_STATUSES = ['open', 'closed', 'awarded', 'won', 'lost']
// The statuses a bot may set. Awarded / won / lost stay in the portal.
export const BOT_PACKAGE_STATUSES = ['open', 'closed']
// An awarded / won / lost package is read-only for bots (its scope, invitations and quotes).
export const LOCKED_PACKAGE_STATUSES = ['awarded', 'won', 'lost']
export const PACKAGE_LOCKED_MESSAGE = 'This bid package is awarded, won or lost and is read-only through the Bot API.'
export const isPackageLocked = (pkg) => LOCKED_PACKAGE_STATUSES.includes(pkg?.status)
export const packageLockedResponse = () => Response.json({ error: PACKAGE_LOCKED_MESSAGE, code: 'package_locked' }, { status: 409 })

export const BOT_INVITATION_STATUSES = [...BID_INVITATION_STATUS_VALUES]
// A quote may be put back to pending or rejected. Awarding stays in the portal.
export const BOT_SUBMISSION_STATUSES = ['pending', 'rejected']
export const AWARD_REFUSED_MESSAGE = 'Awarding a quote is not available through the Bot API.'

export const MAX_SCOPE_ITEMS_PER_REQUEST = 200

// Explicit column lists (scope_review is deliberately absent).
export const SCOPE_ITEM_COLUMNS = 'id, bid_package_id, description, trade, budget_amount, sort_order, created_at'

const PACKAGE_TEXT_LIMITS = [
  ['description', 5000], ['scope_of_work', 20000], ['project_address', 500],
  ['owner_name', 200], ['insurance_req', 5000], ['bid_instructions', 10000],
]
const PACKAGE_CREATE_FIELDS = new Set(['title', 'due_date', 'job_id', ...PACKAGE_TEXT_LIMITS.map(([k]) => k)])
const PACKAGE_PATCH_FIELDS = new Set(['title', 'due_date', 'status', ...PACKAGE_TEXT_LIMITS.map(([k]) => k)])
const SCOPE_ITEM_FIELDS = new Set(['description', 'trade', 'budget_amount', 'sort_order'])
const INVITATION_CREATE_FIELDS = new Set(['bid_package_id', 'sub_email', 'sub_id', 'sent_at'])
const INVITATION_PATCH_FIELDS = new Set(['status', 'sub_id'])
const SUBMISSION_CREATE_FIELDS = new Set([
  'bid_package_id', 'company_name', 'sub_email', 'sub_id', 'notes', 'doc_url', 'submitted_at', 'status',
  'amount', 'subtotal', 'tax',
])
const SUBMISSION_PATCH_FIELDS = new Set(['amount', 'subtotal', 'tax', 'notes', 'company_name', 'doc_url', 'sub_id', 'status'])

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
const isObject = (b) => !!b && typeof b === 'object' && !Array.isArray(b)
const notAllowed = (body, allowed) => {
  const extra = Object.keys(body).filter(k => !allowed.has(k))
  return extra.length ? { error: `Fields not allowed: ${extra.join(', ')}` } : null
}

export const round2 = (n) => Math.round(n * 100) / 100

// Number from a JSON number or numeric string; NaN otherwise (blank, null, boolean, object).
function toNumber(v) {
  if (typeof v === 'number') return v
  if (typeof v === 'string' && v.trim() !== '') return Number(v)
  return NaN
}

// Optional text: null / '' → null, else a trimmed string of at most max chars.
function optText(v, name, max) {
  if (v === null || v === undefined) return { value: null }
  if (typeof v !== 'string') return { error: `${name} must be text` }
  const s = v.trim()
  if (s.length > max) return { error: `${name} must be ${max} characters or less` }
  return { value: s || null }
}

function reqText(v, name, max) {
  if (typeof v !== 'string' || !v.trim()) return { error: `${name} required` }
  const s = v.trim()
  if (s.length > max) return { error: `${name} must be ${max} characters or less` }
  return { value: s }
}

// A real calendar date YYYY-MM-DD (or null).
export function validDateOnly(v) {
  if (v === null || v === '') return { value: null }
  if (typeof v !== 'string') return { error: 'must be a date (YYYY-MM-DD)' }
  const m = DATE_RE.exec(v.trim())
  if (!m) return { error: 'must be a date (YYYY-MM-DD)' }
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const dt = new Date(Date.UTC(y, mo - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return { error: 'must be a real date (YYYY-MM-DD)' }
  return { value: v.trim() }
}

// An ISO timestamp (date or date-time that Date parses), returned as ISO; null when blank.
function optIso(v, name) {
  if (v === null || v === undefined || v === '') return { value: null }
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(v.trim())) return { error: `${name} must be an ISO date-time` }
  const d = new Date(v.trim())
  if (Number.isNaN(d.getTime())) return { error: `${name} must be an ISO date-time` }
  return { value: d.toISOString() }
}

// A profile id (uuid) or null.
function optUuid(v, name) {
  if (v === null) return { value: null }
  if (typeof v !== 'string' || !UUID_RE.test(v.trim())) return { error: `${name} must be a user id (uuid) or null` }
  return { value: v.trim() }
}

function optEmail(v, name) {
  const r = optText(v, name, 254)
  if (r.error) return r
  if (r.value === null) return r
  const e = r.value.toLowerCase()
  if (!EMAIL_RE.test(e)) return { error: `${name} must be a valid email address` }
  return { value: e }
}

function optHttpsUrl(v, name) {
  const r = optText(v, name, 1000)
  if (r.error || r.value === null) return r
  if (!/^https:\/\/[^\s/]+\S*$/i.test(r.value)) return { error: `${name} must be an https:// link` }
  return r
}

function packageId(v) {
  if (typeof v === 'string' && v.trim()) return { value: v.trim() }
  return { error: 'bid_package_id required' }
}

// ── Bid packages ──────────────────────────────────────────────────────────
// Create: title required; status / created_by / allowed_users are set by the server.
export function validatePackageCreate(body) {
  if (!isObject(body)) return { error: 'JSON object body required' }
  const bad = notAllowed(body, PACKAGE_CREATE_FIELDS)
  if (bad) return bad
  const row = {}
  const t = reqText(body.title, 'title', 200)
  if (t.error) return t
  row.title = t.value
  for (const [k, max] of PACKAGE_TEXT_LIMITS) {
    if (!has(body, k)) continue
    const r = optText(body[k], k, max)
    if (r.error) return r
    row[k] = r.value
  }
  if (has(body, 'due_date')) {
    const r = validDateOnly(body.due_date)
    if (r.error) return { error: `due_date ${r.error}` }
    row.due_date = r.value
  }
  if (has(body, 'job_id') && body.job_id !== null && body.job_id !== '') {
    if (typeof body.job_id !== 'string' || !body.job_id.trim()) return { error: 'job_id must be a job id or null' }
    row.job_id = body.job_id.trim()
  } else if (has(body, 'job_id')) {
    row.job_id = null
  }
  return { row }
}

// PATCH: text fields, due_date and status (open | closed). job_id, allowed_users, created_by → 400.
export function validatePackagePatch(body) {
  if (!isObject(body)) return { error: 'JSON object body required' }
  const bad = notAllowed(body, PACKAGE_PATCH_FIELDS)
  if (bad) return bad
  if (Object.keys(body).length === 0) return { error: 'No fields to update' }
  const row = {}
  if (has(body, 'title')) {
    const t = reqText(body.title, 'title', 200)
    if (t.error) return t
    row.title = t.value
  }
  for (const [k, max] of PACKAGE_TEXT_LIMITS) {
    if (!has(body, k)) continue
    const r = optText(body[k], k, max)
    if (r.error) return r
    row[k] = r.value
  }
  if (has(body, 'due_date')) {
    const r = validDateOnly(body.due_date)
    if (r.error) return { error: `due_date ${r.error}` }
    row.due_date = r.value
  }
  if (has(body, 'status')) {
    if (!BOT_PACKAGE_STATUSES.includes(body.status)) {
      return { error: `status must be one of: ${BOT_PACKAGE_STATUSES.join(', ')}. Awarded, won and lost are set in the portal.` }
    }
    row.status = body.status
  }
  return { row }
}

// ── Scope items ───────────────────────────────────────────────────────────
// partial: false (create) → description required, budget_amount defaults to 0; sort_order is
// left out when not sent (the route appends after the current max).
export function validateScopeItem(item, { partial = false } = {}) {
  if (!isObject(item)) return { error: 'each scope item must be a JSON object' }
  const bad = notAllowed(item, SCOPE_ITEM_FIELDS)
  if (bad) return bad
  if (partial && Object.keys(item).length === 0) return { error: 'No fields to update' }
  const row = {}
  if (has(item, 'description') || !partial) {
    const r = reqText(item.description, 'description', 2000)
    if (r.error) return r
    row.description = r.value
  }
  if (has(item, 'trade')) {
    const r = optText(item.trade, 'trade', 100)
    if (r.error) return r
    row.trade = r.value
  }
  if (has(item, 'budget_amount')) {
    const n = toNumber(item.budget_amount)
    if (!Number.isFinite(n) || n < 0) return { error: 'budget_amount must be a number >= 0' }
    row.budget_amount = round2(n)
  } else if (!partial) {
    row.budget_amount = 0
  }
  if (has(item, 'sort_order')) {
    const n = item.sort_order
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) return { error: 'sort_order must be a whole number >= 0' }
    row.sort_order = n
  }
  return { row }
}

// POST /bid-scope-items. `body` has had the `items` flag removed (stripFlags); `flags.items`
// is the list when sent. Either one item in the body, or items:[1..200] (then the body holds
// bid_package_id only). → { bid_package_id, rows } | { error }
export function validateScopeItemsCreate(body, flags = {}) {
  if (!isObject(body)) return { error: 'JSON object body required' }
  const { bid_package_id: pid, ...rest } = body
  const p = packageId(pid)
  if (p.error) return p
  if (has(flags, 'items')) {
    if (Object.keys(rest).length) return { error: `Send either one item or items, not both (Fields not allowed with items: ${Object.keys(rest).join(', ')})` }
    const items = flags.items
    if (!Array.isArray(items) || items.length === 0) return { error: 'items must be a non-empty array' }
    if (items.length > MAX_SCOPE_ITEMS_PER_REQUEST) return { error: `At most ${MAX_SCOPE_ITEMS_PER_REQUEST} items per request` }
    const rows = []
    for (let i = 0; i < items.length; i++) {
      const r = validateScopeItem(items[i])
      if (r.error) return { error: `items[${i}]: ${r.error}` }
      rows.push(r.row)
    }
    return { bid_package_id: p.value, rows }
  }
  const r = validateScopeItem(rest)
  if (r.error) return r
  return { bid_package_id: p.value, rows: [r.row] }
}

// sort_order for items sent without one: after the current max (or from 0), in order.
export function fillSortOrders(rows, currentMax) {
  let next = Number.isInteger(currentMax) && currentMax >= 0 ? currentMax + 1 : 0
  return rows.map(r => (has(r, 'sort_order') ? r : { ...r, sort_order: next++ }))
}

export const scopeItemSnapshot = (item) => JSON.stringify({
  description: item?.description ?? null, trade: item?.trade ?? null,
  budget_amount: item?.budget_amount ?? null, sort_order: item?.sort_order ?? null,
})

// ── Invitations ───────────────────────────────────────────────────────────
// `body` has had the send_email flag removed. Row built by pickInvitationInsert (status 'invited').
export function validateInvitationCreate(body) {
  if (!isObject(body)) return { error: 'JSON object body required' }
  const bad = notAllowed(body, INVITATION_CREATE_FIELDS)
  if (bad) return bad
  const p = packageId(body.bid_package_id)
  if (p.error) return p
  if (body.sub_email === undefined || body.sub_email === null || body.sub_email === '') return { error: 'sub_email required' }
  const e = optEmail(body.sub_email, 'sub_email')
  if (e.error) return e
  const input = { bid_package_id: p.value, sub_email: e.value }
  if (has(body, 'sub_id') && body.sub_id !== null) {
    const r = optUuid(body.sub_id, 'sub_id')
    if (r.error) return r
    input.sub_id = r.value
  }
  if (has(body, 'sent_at')) {
    const r = optIso(body.sent_at, 'sent_at')
    if (r.error) return r
    if (r.value) input.sent_at = r.value
  }
  const row = pickInvitationInsert(input)
  if (row.error) return { error: row.error }
  return { row }
}

export function validateInvitationPatch(body) {
  if (!isObject(body)) return { error: 'JSON object body required' }
  const bad = notAllowed(body, INVITATION_PATCH_FIELDS)
  if (bad) return bad
  if (Object.keys(body).length === 0) return { error: 'No fields to update' }
  const row = {}
  if (has(body, 'status')) {
    if (!BOT_INVITATION_STATUSES.includes(body.status)) return { error: `status must be one of: ${BOT_INVITATION_STATUSES.join(', ')}` }
    row.status = body.status
  }
  if (has(body, 'sub_id')) {
    const r = optUuid(body.sub_id, 'sub_id')
    if (r.error) return r
    row.sub_id = r.value
  }
  return { row }
}

// ── Quotes (bid_submissions) ──────────────────────────────────────────────
// The quote amount in exactly one form:
//   amount            = quote total, tax included; or
//   subtotal (+ tax)  = pre-tax amount and sales tax (tax >= 0, default 0).
// → { amount, split: false } | { amount, subtotal, tax, split: true } | { error }
// (or { none: true } when none of the three was given and `required` is false)
export function quoteTotal({ amount, subtotal, tax } = {}, { required = true } = {}) {
  const sent = (v) => v !== undefined
  if (sent(amount) && (sent(subtotal) || sent(tax))) return { error: 'Send either amount (tax included) or subtotal + tax, not both' }
  const money = (v, name) => {
    const n = toNumber(v)
    if (!Number.isFinite(n)) return { error: `${name} must be a number` }
    if (n < 0) return { error: `${name} must be >= 0` }
    return { value: n }
  }
  if (sent(amount)) {
    const a = money(amount, 'amount')
    if (a.error) return a
    return { amount: round2(a.value), split: false }
  }
  if (sent(tax) && !sent(subtotal)) return { error: 'tax needs subtotal (or send amount with tax included)' }
  if (sent(subtotal)) {
    const s = money(subtotal, 'subtotal')
    if (s.error) return s
    let t = { value: 0 }
    if (sent(tax)) { t = money(tax, 'tax'); if (t.error) return t }
    const sub = round2(s.value)
    const tx = round2(t.value)
    return { amount: round2(sub + tx), subtotal: sub, tax: tx, split: true }
  }
  return required ? { error: 'amount (tax included) or subtotal + tax required' } : { none: true }
}

// "Subtotal $10,000.00 + tax $825.00 = $10,825.00"
export const taxNoteLine = ({ subtotal, tax, amount }) => `Subtotal ${fmtAmt(subtotal)} + tax ${fmtAmt(tax)} = ${fmtAmt(amount)}`

const TAX_LINE_RE = /^Subtotal \$[\d,]+(?:\.\d+)? \+ tax \$[\d,]+(?:\.\d+)? = \$[\d,]+(?:\.\d+)?\s*$/

// Replaces an existing first "Subtotal $… + tax $… = $…" line, or prepends one.
export function replaceTaxNote(notes, line) {
  const text = typeof notes === 'string' ? notes : ''
  if (!text.trim()) return line
  const lines = text.split('\n')
  if (TAX_LINE_RE.test(lines[0])) return [line, ...lines.slice(1)].join('\n')
  return `${line}\n${text}`
}

function statusForQuote(v) {
  if (v === 'awarded') return { error: AWARD_REFUSED_MESSAGE, status: 403 }
  if (!BOT_SUBMISSION_STATUSES.includes(v)) return { error: `status must be one of: ${BOT_SUBMISSION_STATUSES.join(', ')}` }
  return { value: v }
}

// `body` has had the confirm_duplicate flag removed. Row built by pickSubmissionInsert
// (status 'pending', company_name defaults to sub_email).
// → { row, quote } | { error, status? }
export function validateSubmissionCreate(body) {
  if (!isObject(body)) return { error: 'JSON object body required' }
  const bad = notAllowed(body, SUBMISSION_CREATE_FIELDS)
  if (bad) return bad
  const p = packageId(body.bid_package_id)
  if (p.error) return p
  if (has(body, 'status')) {
    if (body.status === 'awarded') return { error: AWARD_REFUSED_MESSAGE, status: 403 }
    if (body.status !== 'pending') return { error: "A new quote is always 'pending'" }
  }
  const quote = quoteTotal({ amount: body.amount, subtotal: body.subtotal, tax: body.tax })
  if (quote.error) return quote
  const input = { bid_package_id: p.value, amount: quote.amount }
  for (const [k, max] of [['company_name', 200], ['notes', 5000]]) {
    if (!has(body, k)) continue
    const r = optText(body[k], k, max)
    if (r.error) return r
    if (r.value) input[k] = r.value
  }
  if (has(body, 'sub_email')) {
    const r = optEmail(body.sub_email, 'sub_email')
    if (r.error) return r
    if (r.value) input.sub_email = r.value
  }
  if (has(body, 'sub_id') && body.sub_id !== null) {
    const r = optUuid(body.sub_id, 'sub_id')
    if (r.error) return r
    input.sub_id = r.value
  }
  if (has(body, 'doc_url')) {
    const r = optHttpsUrl(body.doc_url, 'doc_url')
    if (r.error) return r
    if (r.value) input.doc_url = r.value
  }
  if (has(body, 'submitted_at')) {
    const r = optIso(body.submitted_at, 'submitted_at')
    if (r.error) return r
    if (r.value) input.submitted_at = r.value
  }
  if (quote.split) input.notes = replaceTaxNote(input.notes, taxNoteLine(quote))
  if (input.notes && input.notes.length > 5000) return { error: 'notes must be 5000 characters or less' }
  const row = pickSubmissionInsert(input)
  if (row.error) return { error: row.error }
  // pickSubmissionInsert trims; keep the rounded amount and our checked values exactly.
  row.amount = quote.amount
  return { row, quote }
}

// PATCH: amount | subtotal(+tax), notes, company_name, doc_url, sub_id, status (pending | rejected).
// → { row, quote } (quote.none when no amount was sent) | { error, status? }
// The tax note line is merged by the route (it needs the stored notes): mergeQuoteNotes.
export function validateSubmissionPatch(body) {
  if (!isObject(body)) return { error: 'JSON object body required' }
  const bad = notAllowed(body, SUBMISSION_PATCH_FIELDS)
  if (bad) return bad
  if (Object.keys(body).length === 0) return { error: 'No fields to update' }
  const row = {}
  if (has(body, 'status')) {
    const s = statusForQuote(body.status)
    if (s.error) return s
    row.status = s.value
  }
  const quote = quoteTotal({ amount: body.amount, subtotal: body.subtotal, tax: body.tax }, { required: false })
  if (quote.error) return quote
  if (!quote.none) row.amount = quote.amount
  for (const [k, max] of [['company_name', 200], ['notes', 5000]]) {
    if (!has(body, k)) continue
    const r = optText(body[k], k, max)
    if (r.error) return r
    row[k] = r.value
  }
  if (has(body, 'doc_url')) {
    const r = optHttpsUrl(body.doc_url, 'doc_url')
    if (r.error) return r
    row.doc_url = r.value
  }
  if (has(body, 'sub_id')) {
    const r = optUuid(body.sub_id, 'sub_id')
    if (r.error) return r
    row.sub_id = r.value
  }
  return { row, quote }
}

// With subtotal/tax: the notes (sent ones, else the stored ones) get the tax line.
export function mergeQuoteNotes(row, quote, storedNotes) {
  if (!quote?.split) return row
  const base = has(row, 'notes') ? row.notes : storedNotes
  const notes = replaceTaxNote(base, taxNoteLine(quote))
  if (notes.length > 5000) return { error: 'notes must be 5000 characters or less' }
  return { ...row, notes }
}

// Duplicate quote: another non-rejected quote on the package with the same sub_email or
// company_name (trimmed, case-insensitive). → the first match or null.
const norm = (v) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').toLowerCase() : '')
export function findDuplicateQuote(existing, row) {
  const email = norm(row?.sub_email)
  const company = norm(row?.company_name)
  if (!email && !company) return null
  return (existing || []).find(q => q.status !== 'rejected' && (
    (email && norm(q.sub_email) === email) || (company && norm(q.company_name) === company)
  )) || null
}

// The stored quote amount, as Bid Leveling's "vs bid" uses it (submission.amount).
export const storedQuoteAmount = (submission) => parseLevelingAmount(submission?.amount).amount ?? 0
