import { validateTaxRate, DEFAULT_TAX_RATE } from './calc-total'
import { EMAIL_RE } from './daily-report-export'

// What the Bot API lets a bot write on estimates / estimate_line_items. Pure functions, no DB.
// Each validator returns { row } (or { rows }) on success, or { error } (a message for a 400).

// Every value estimates.status may hold (DB CHECK) — for the ?status= list filter.
export const ESTIMATE_STATUSES = ['draft', 'sent', 'won', 'lost', 'accepted', 'declined', 'lead', 'estimating', 'bid_out', 'negotiating']
// The stages a bot may set. Won / accepted / lost / declined stay in the portal.
export const BOT_ESTIMATE_STATUSES = ['lead', 'estimating', 'bid_out', 'negotiating']
// A won / accepted estimate, or one converted to a job, is read-only for bots.
export const LOCKED_ESTIMATE_STATUSES = ['won', 'accepted']

export const ESTIMATE_LOCKED_MESSAGE = 'This estimate is won or converted to a job and is read-only through the Bot API.'

export const BOT_ESTIMATE_FIELDS = new Set([
  'project_name', 'address', 'owner_name', 'owner_company', 'owner_email', 'owner_phone', 'notes',
  'markup_pct', 'markup_flat', 'taxable', 'tax_rate', 'square_footage', 'project_type', 'status',
])

export const BOT_LINE_FIELDS = new Set([
  'description', 'amount', 'scope', 'sort_order', 'apply_markup', 'markup_pct', 'markup_flat',
])

export const MAX_LINE_ITEMS_PER_REQUEST = 200

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
const isObject = (b) => !!b && typeof b === 'object' && !Array.isArray(b)
const unknownFields = (body, allowed) => Object.keys(body).filter(k => !allowed.has(k))

// Number from a JSON number or numeric string; NaN otherwise (blank, null, boolean, object).
function toNumber(v) {
  if (typeof v === 'number') return v
  if (typeof v === 'string' && v.trim() !== '') return Number(v)
  return NaN
}

// Optional text: null / '' → null, else a trimmed string of at most max chars. → { value } | { error }
function optText(v, name, max) {
  if (v === null || v === undefined) return { value: null }
  if (typeof v !== 'string') return { error: `${name} must be text` }
  const s = v.trim()
  if (s.length > max) return { error: `${name} must be ${max} characters or less` }
  return { value: s || null }
}

function bool(v, name) {
  if (v === true || v === false) return { value: v }
  return { error: `${name} must be true or false` }
}

// ── Estimates ──────────────────────────────────────────────────────────────
// partial: false (create) → project_name required, status defaults to 'lead', tax_rate to 8.25.
// partial: true (PATCH) → only the fields sent; at least one.
export function validateEstimate(body, { partial = false } = {}) {
  if (!isObject(body)) return { error: 'JSON object body required' }
  const extra = unknownFields(body, BOT_ESTIMATE_FIELDS)
  if (extra.length) return { error: `Fields not allowed: ${extra.join(', ')}` }
  if (partial && Object.keys(body).length === 0) return { error: 'No fields to update' }

  const row = {}

  if (has(body, 'project_name') || !partial) {
    if (typeof body.project_name !== 'string' || !body.project_name.trim()) return { error: 'project_name required' }
    const name = body.project_name.trim()
    if (name.length > 200) return { error: 'project_name must be 200 characters or less' }
    row.project_name = name
  }

  for (const [k, max] of [['address', 500], ['owner_name', 200], ['owner_company', 200], ['owner_phone', 50], ['notes', 5000], ['project_type', 100]]) {
    if (!has(body, k)) continue
    const r = optText(body[k], k, max)
    if (r.error) return r
    row[k] = r.value
  }

  if (has(body, 'owner_email')) {
    const r = optText(body.owner_email, 'owner_email', 254)
    if (r.error) return r
    if (r.value && !EMAIL_RE.test(r.value)) return { error: 'owner_email must be a valid email address' }
    row.owner_email = r.value
  }

  if (has(body, 'markup_pct')) {
    const n = toNumber(body.markup_pct)
    if (!Number.isFinite(n) || n < 0 || n > 100) return { error: 'markup_pct must be a number from 0 to 100' }
    row.markup_pct = n
  }
  if (has(body, 'markup_flat')) {
    const n = toNumber(body.markup_flat)
    if (!Number.isFinite(n) || n < 0) return { error: 'markup_flat must be a number >= 0' }
    row.markup_flat = n
  }
  if (has(body, 'taxable')) {
    const r = bool(body.taxable, 'taxable')
    if (r.error) return r
    row.taxable = r.value
  }
  if (has(body, 'tax_rate')) {
    const r = validateTaxRate(body.tax_rate)
    if (r.error) return { error: `tax_rate: ${r.error}` }
    row.tax_rate = r.value
  } else if (!partial) {
    row.tax_rate = DEFAULT_TAX_RATE
  }
  if (has(body, 'square_footage')) {
    if (body.square_footage === null) row.square_footage = null
    else {
      const n = toNumber(body.square_footage)
      if (!Number.isFinite(n) || n < 0) return { error: 'square_footage must be a number >= 0 or null' }
      row.square_footage = n
    }
  }
  if (has(body, 'status') || !partial) {
    const status = has(body, 'status') ? body.status : 'lead'
    if (!BOT_ESTIMATE_STATUSES.includes(status)) {
      return { error: `status must be one of: ${BOT_ESTIMATE_STATUSES.join(', ')} (got '${status}'). Won, accepted, lost and declined are set in the portal.` }
    }
    row.status = status
  }
  return { row }
}

// ── Line items ─────────────────────────────────────────────────────────────
// partial: false (create) → description required, amount defaults to 0, apply_markup to true;
// sort_order is left out when not sent (the route fills in max + 1 + index).
export function validateLineItem(item, { partial = false } = {}) {
  if (!isObject(item)) return { error: 'each line item must be a JSON object' }
  const extra = unknownFields(item, BOT_LINE_FIELDS)
  if (extra.length) return { error: `Fields not allowed: ${extra.join(', ')}` }
  if (partial && Object.keys(item).length === 0) return { error: 'No fields to update' }

  const row = {}
  if (has(item, 'description') || !partial) {
    if (typeof item.description !== 'string' || !item.description.trim()) return { error: 'description required' }
    const d = item.description.trim()
    if (d.length > 1000) return { error: 'description must be 1000 characters or less' }
    row.description = d
  }
  if (has(item, 'amount')) {
    const n = toNumber(item.amount)
    if (!Number.isFinite(n)) return { error: 'amount must be a number' }
    row.amount = n
  } else if (!partial) {
    row.amount = 0
  }
  if (has(item, 'scope')) {
    const r = optText(item.scope, 'scope', 200)
    if (r.error) return r
    row.scope = r.value
  }
  if (has(item, 'sort_order')) {
    const n = item.sort_order
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) return { error: 'sort_order must be a whole number >= 0' }
    row.sort_order = n
  }
  if (has(item, 'apply_markup')) {
    const r = bool(item.apply_markup, 'apply_markup')
    if (r.error) return r
    row.apply_markup = r.value
  } else if (!partial) {
    row.apply_markup = true
  }
  if (has(item, 'markup_pct')) {
    if (item.markup_pct === null) row.markup_pct = null
    else {
      const n = toNumber(item.markup_pct)
      if (!Number.isFinite(n) || n < 0 || n > 100) return { error: 'markup_pct must be a number from 0 to 100, or null' }
      row.markup_pct = n
    }
  }
  if (has(item, 'markup_flat')) {
    if (item.markup_flat === null) row.markup_flat = null
    else {
      const n = toNumber(item.markup_flat)
      if (!Number.isFinite(n)) return { error: 'markup_flat must be a number or null' }
      row.markup_flat = n
    }
  }
  return { row }
}

export function validateLineItems(items) {
  if (!Array.isArray(items) || items.length === 0) return { error: 'items must be a non-empty array' }
  if (items.length > MAX_LINE_ITEMS_PER_REQUEST) return { error: `At most ${MAX_LINE_ITEMS_PER_REQUEST} items per request` }
  const rows = []
  for (let i = 0; i < items.length; i++) {
    const r = validateLineItem(items[i])
    if (r.error) return { error: `items[${i}]: ${r.error}` }
    rows.push(r.row)
  }
  return { rows }
}

export const isEstimateLocked = (est) => !!est?.job_id || LOCKED_ESTIMATE_STATUSES.includes(est?.status)

// EST-<year>-NNN after lastNumber (the highest number this year, or null), like app/api/estimates.
export function nextEstimateNumber(lastNumber, year) {
  const prefix = `EST-${year}-`
  let next = 1
  if (typeof lastNumber === 'string' && lastNumber.toUpperCase().startsWith(prefix)) {
    const parsed = parseInt(lastNumber.slice(prefix.length), 10)
    if (!isNaN(parsed)) next = parsed + 1
  }
  return `${prefix}${String(next).padStart(3, '0')}`
}
