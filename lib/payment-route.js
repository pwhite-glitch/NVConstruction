// How a draw line gets paid: the owner writes a check straight to the vendor,
// or NV pays and the owner reimburses NV.

import { effectivePOPayer } from './po-invoices'

export const CHECK_TO_VENDOR = 'check'
export const REIMBURSEMENT = 'reimbursement'

export const PAYMENT_ROUTE_LABELS = {
  [CHECK_TO_VENDOR]: 'Check to vendor',
  [REIMBURSEMENT]: 'Reimbursement to NV',
}

// Who pays the PO's vendor (lib/po-invoices.js effectivePOPayer): the PO's payer_override,
// else the job's po_payer (migration 082), else the legacy PO payment_type
// ('check' | 'reimbursement', migration 004, default 'check'). NV pays → reimbursement to NV.
export function poPaymentRoute(po, job) {
  return effectivePOPayer(po, job) === 'nv' ? REIMBURSEMENT : CHECK_TO_VENDOR
}

// Direct costs are always NV credit card purchases — always reimbursement to NV.
export function isReimbursableDirectCost(dc) {
  return true
}

export function directCostPaymentRoute(dc) {
  return REIMBURSEMENT
}

// General conditions are NV's own costs (salaries, trailer, etc.)
export function generalConditionPaymentRoute() {
  return REIMBURSEMENT
}

// Sub billings follow the job's "Who pays subs" setting, and on an owner-pays job each
// billing's own "Owner pays / NV cuts check" choice (billing_submissions.nv_cuts_check):
// NV cuts the check → the owner reimburses NV. Same rule as lib/cash-outlook.js billingItems.
// Called with only `job`, it gives the job-level route (owner pays → check to vendor).
export function subBillingPaymentRoute(job, billing = null) {
  if (job?.payment_type !== 'owner_pays_direct') return REIMBURSEMENT
  return billing?.nv_cuts_check ? REIMBURSEMENT : CHECK_TO_VENDOR
}

// Prompt 123: the owner writes this sub billing's check (owner_pays_direct job, and the
// billing is not "NV cuts check"). Such billings stay out of the admin check queue, the
// Billing badge, the Calendar "Unpaid approved" count and the "Check ready to pay" email.
// Same rule as subBillingPaymentRoute — not a second one. Pass the billing whenever one is
// on hand so nv_cuts_check is honoured; with only `job` it follows the job-level default.
export function ownerPaysBilling(job, billing = null) {
  return subBillingPaymentRoute(job, billing) === CHECK_TO_VENDOR
}

// What a sub billing adds to a draw: billed less retainage held, to the cent. A retainage
// below 0 or above the billed amount (+1 cent) is treated as 0 (lib/cash-outlook.js rule).
export function subBillingNetAmount(b) {
  const billed = Number(b?.amount_billed || 0) || 0
  let ret = Number(b?.retainage_held || 0) || 0
  if (ret < 0 || ret > billed + 0.01) ret = 0
  return Math.round((billed - ret) * 100) / 100
}

// lines: [{ route, amount }] with amount already signed (credits negative)
export function totalsByPaymentRoute(lines) {
  const totals = { [CHECK_TO_VENDOR]: 0, [REIMBURSEMENT]: 0 }
  for (const l of lines || []) totals[l.route === REIMBURSEMENT ? REIMBURSEMENT : CHECK_TO_VENDOR] += Number(l.amount || 0)
  return totals
}

// PostgREST/Postgres error when purchase_orders.payment_type doesn't exist yet
export function isMissingPaymentTypeColumn(err) {
  const m = err?.message || ''
  if (!m.includes('payment_type')) return false
  return err.code === 'PGRST204' || err.code === '42703' || m.includes('schema cache') || m.includes('does not exist')
}

export const PAYMENT_TYPE_NOT_SAVED_WARNING = "Payment type couldn't be saved (the database is missing the payment_type column — migration 004). The rest of the PO was saved."
