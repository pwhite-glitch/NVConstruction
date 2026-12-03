// Purchase-order cash rule shared by the job Cash Flow tab (app/jobdetail) and the
// Owner cash outlook (lib/cash-outlook.js poItems). Pure — no DB imports.
//
// Rule (per PO — never assume all POs are one kind):
//  • Every NON-DRAFT PO counts (prompt 128): 'issued', 'received' and legacy 'closed'.
//    Drafts never count. POs are no longer closed (a wrong PO is deleted instead), but
//    the old closed ones still count in committed cost and cash flow. isOpenPO and
//    isCommittedPO are the same rule; budget committed (lib/eac-forecast.js), the job
//    profit route, draw pickers / lib/draw-guards.js and the cash outlook all use it.
//  • Who pays the vendor comes from lib/po-invoices.js effectivePOPayer(po, job):
//    the PO's payer_override, else the job's po_payer (migration 082), else (before 082)
//    the PO's own payment_type ('reimbursement' = NV pays, anything else = owner).
//  • NV pays → an estimated cash OUT. Owner pays → the client owner writes the check to
//    the vendor: disclosed (count / total), never counted as NV cash out.
//  • What NV already paid on the PO comes off the estimate. Two records can say so:
//    approved direct costs linked to the PO (direct_costs.purchase_order_id, migration 067;
//    credits add back) and checks recorded on the PO's invoices (po_invoices.paid_amount,
//    migration 082). They describe the SAME vendor payment when both are logged, so the
//    LARGER of the two is used — never the sum (no double count). Remaining never < $0.
// Before 067 / 082 neither record exists, so remaining = full amount (legacy behavior).
import { effectivePOPayer } from './po-invoices'

const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100

// `job` is the PO's job row (optional). Without it (and without payer_override) the legacy
// payment_type rule applies, exactly as before prompt 99.
export function isOwnerCheckPO(po, job) {
  return effectivePOPayer(po, job) !== 'nv'
}

// Statuses that count as committed (every PO status except 'draft'). For DB filters.
export const COMMITTED_PO_STATUSES = ['issued', 'received', 'closed']

/** Every non-draft PO (issued, received, legacy closed) is committed cost. */
export function isCommittedPO(po) {
  return !!po?.status && po.status !== 'draft'
}

/** Same rule as isCommittedPO (kept for the cash-flow callers). */
export function isOpenPO(po) {
  return isCommittedPO(po)
}

/** Committed PO dollars on one budget line (non-draft POs with that budget_item_id). */
export function poCommittedOnLine(pos = [], budgetItemId) {
  let total = 0
  for (const po of pos || []) {
    if (!isCommittedPO(po) || !budgetItemId || po.budget_item_id !== budgetItemId) continue
    const amt = Number(po.amount || 0)
    total += Number.isFinite(amt) ? amt : 0
  }
  return round2(total)
}

/**
 * Non-draft POs with no budget line: the budget's "Unassigned POs" row. They count in
 * total committed (and so in uncommitted) even though no line carries them.
 */
export function unassignedCommittedPOs(pos = []) {
  const items = (pos || []).filter(po => isCommittedPO(po) && !po.budget_item_id)
  const total = items.reduce((a, po) => { const n = Number(po.amount || 0); return a + (Number.isFinite(n) ? n : 0) }, 0)
  return { items, count: items.length, total: round2(total) }
}

export function linkedDcSignedAmount(dc) {
  if (!dc || dc.status !== 'approved') return 0
  const amt = Number(dc.amount || 0)
  if (!Number.isFinite(amt)) return 0
  return dc.is_credit ? -amt : amt
}

// invoicePaid: dollars recorded as paid on the PO's invoices (paidInvoiceAmountByPO).
export function poRemainingAmount(po, linkedApprovedDcs = [], invoicePaid = 0) {
  const dcPaid = (linkedApprovedDcs || []).reduce((a, dc) => a + linkedDcSignedAmount(dc), 0)
  const invPaid = Number(invoicePaid) || 0
  const paid = Math.max(dcPaid, invPaid)
  const amt = Number(po?.amount || 0)
  return Math.max(0, round2((Number.isFinite(amt) ? amt : 0) - paid))
}

/** Approved direct costs grouped by purchase_order_id: { [poId]: [dc] }. */
export function linkedDcsByPO(directCosts = []) {
  const out = {}
  for (const dc of directCosts || []) {
    if (!dc?.purchase_order_id || dc.status !== 'approved') continue
    ;(out[dc.purchase_order_id] = out[dc.purchase_order_id] || []).push(dc)
  }
  return out
}

/**
 * Job Cash Flow "POs out": open, NV-paid (reimbursement) POs by issued month (YYYY-MM),
 * amount = remaining after linked approved costs. No +30 days here (the outlook adds it).
 * POs with no issued_date land in 'unknown' (left out of the month rows like other
 * undated cash-flow entries, but still in the total).
 */
export function poCashOutByMonth(pos = [], directCosts = [], { monthKey, job = null, invoicePaidByPO = {} } = {}) {
  const linked = linkedDcsByPO(directCosts)
  const keyOf = monthKey || (po => String(po.issued_date || '').slice(0, 7) || 'unknown')
  const out = {}
  for (const po of pos || []) {
    if (!isOpenPO(po) || isOwnerCheckPO(po, job)) continue
    const amount = poRemainingAmount(po, linked[po.id], invoicePaidByPO[po.id])
    if (amount <= 0) continue
    const key = keyOf(po)
    out[key] = round2((out[key] || 0) + amount)
  }
  return out
}

/**
 * Job Cash Flow "PO payments": what NV actually paid on its non-draft POs, by the month it
 * was paid (YYYY-MM from the invoice's last_payment_date, else paid_at). Invoices with no
 * payment date add nothing (no month is invented). Owner-pays POs (isOwnerCheckPO) and
 * paid_by_owner invoices are skipped — not NV cash.
 * No double count with the Direct costs column: per PO, invoicePaid = NV-paid invoice
 * dollars and dcPaid = linked approved direct costs (already in "Direct costs out"). The PO
 * payment shown is max(0, invoicePaid - dcPaid), i.e. only what the larger number adds on
 * top of the direct costs. That remainder is spread over the paid months in proportion
 * to each month's invoice payments.
 *   7558: $2,459.44 paid invoice, no linked DC → $2,459.44 in the paid month.
 *   1247: $11,189.46 invoice next to a $11,500.98 linked DC → $0 (the DC already shows it).
 */
export function poPaidOutByMonth(pos = [], directCosts = [], { job = null, poInvoices = [] } = {}) {
  const linked = linkedDcsByPO(directCosts)
  const posById = {}
  for (const po of pos || []) {
    if (po?.id && isCommittedPO(po) && !isOwnerCheckPO(po, job)) posById[po.id] = po
  }
  // poId → { month → paid dollars }
  const paidByPO = {}
  for (const inv of poInvoices || []) {
    if (!inv || !posById[inv.po_id] || inv.paid_by_owner) continue
    const paid = Number(inv.paid_amount || 0)
    if (!Number.isFinite(paid) || paid <= 0) continue
    const month = String(inv.last_payment_date || inv.paid_at || '').slice(0, 7)
    if (!/^\d{4}-\d{2}$/.test(month)) continue
    const m = (paidByPO[inv.po_id] = paidByPO[inv.po_id] || {})
    m[month] = (m[month] || 0) + paid
  }
  const out = {}
  for (const [poId, months] of Object.entries(paidByPO)) {
    const invoicePaid = Object.values(months).reduce((a, n) => a + n, 0)
    const dcPaid = (linked[poId] || []).reduce((a, dc) => a + linkedDcSignedAmount(dc), 0)
    const extra = Math.max(0, round2(invoicePaid - dcPaid))
    if (extra <= 0 || invoicePaid <= 0) continue
    for (const [month, paid] of Object.entries(months)) {
      const share = round2(extra * (paid / invoicePaid))
      if (share > 0) out[month] = round2((out[month] || 0) + share)
    }
  }
  return out
}

/** Open owner-check POs: disclosed at full amount, not counted. */
export function summarizeOwnerCheckPOs(pos = [], { job = null } = {}) {
  let count = 0, total = 0
  for (const po of pos || []) {
    if (!isOpenPO(po) || !isOwnerCheckPO(po, job)) continue
    const amt = Number(po.amount || 0)
    count += 1
    total += Number.isFinite(amt) ? amt : 0
  }
  return { count, total: round2(total) }
}

/** '' / undefined / null → null; otherwise the trimmed id string. */
// A lookup by a malformed id (not a uuid) fails in Postgres with 22P02. That is a bad
// request, not a server error.
export function isInvalidIdError(error) {
  if (!error) return false
  return error.code === '22P02' || /invalid input syntax for type uuid/i.test(String(error.message || ''))
}

export function normalizePoId(v) {
  if (v === undefined || v === null) return null
  const s = String(v).trim()
  return s ? s : null
}

/**
 * Pure check of a link: null when ok, else { status, error }.
 * Any PO status may be linked (an invoice can be logged after the PO closes);
 * payment_type is not forced.
 */
export function poLinkError(po, jobId) {
  if (!po) return { status: 400, error: 'That purchase order was not found.' }
  if (String(po.job_id) !== String(jobId)) return { status: 400, error: 'That purchase order belongs to a different job.' }
  return null
}

/** True when a DB error says direct_costs.purchase_order_id does not exist (067 not applied). */
export function isMissingPoLinkColumn(error) {
  if (!error) return false
  const msg = String(error.message || '')
  if (!/purchase_order_id/.test(msg)) return false
  return ['42703', 'PGRST204', 'PGRST202'].includes(error.code) || /schema cache|does not exist|could not find/i.test(msg)
}
