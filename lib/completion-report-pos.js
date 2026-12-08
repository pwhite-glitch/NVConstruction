// Prompt 139: purchase orders on the job completion report (app/jobdetail buildCompletionReportHtml).
// Pure — no React, DB or network imports.
//
// Rule (per PO):
//  • Committed POs count as cost: lib/po-cash.js isCommittedPO (issued, received, legacy closed).
//    Drafts never count (listed as "not counted"). A $0 closed PO counts as $0.
//  • No double count: PO cost = max(PO amount, paid / linked on that PO), where paid / linked is
//    the larger of (a) approved direct costs linked to the PO (direct_costs.purchase_order_id,
//    migration 067; credits subtract) and (b) paid_amount on the PO's invoices (any payer,
//    paid_by_owner included). Never PO amount + DC + invoices.
//    Approved DCs linked to a COMMITTED PO are counted through the PO, so the report drops them
//    from its direct-cost figures (dcsAfterPOLinks). A DC linked to a draft / unknown PO stays.
//  • Owner-pays POs (isOwnerCheckPO) count too and are reported separately as "Paid by owner",
//    same as the Budget tab's Total committed.
//  • With no links and no over-paid invoices, total = Σ poCommittedOnLine over the budget lines
//    + unassignedCommittedPOs(pos).total (Budget "Total committed" PO part, /api/job-profit).
import { isCommittedPO, isOwnerCheckPO, linkedDcsByPO, linkedDcSignedAmount } from './po-cash'
import { invoicePaid } from './po-invoices'

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100

export const escapeReportHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

export function completionReportPOs({ purchaseOrders = [], directCosts = [], poInvoices = [], job = null, budgetItemIds = [] } = {}) {
  const pos = (purchaseOrders || []).filter(Boolean)
  const committed = pos.filter(isCommittedPO)
  const linked = linkedDcsByPO(directCosts || [])
  const lineIds = budgetItemIds instanceof Set ? budgetItemIds : new Set(budgetItemIds || [])

  const invoicesByPO = {}
  for (const inv of poInvoices || []) {
    if (!inv?.po_id) continue
    invoicesByPO[inv.po_id] = (invoicesByPO[inv.po_id] || 0) + invoicePaid(inv)
  }

  const items = []
  const byLine = {}
  const excludedDcIds = new Set()
  let total = 0, ownerTotal = 0, nvTotal = 0, excludedDcTotal = 0
  const unassigned = { count: 0, total: 0, ownerTotal: 0 }
  const vendorGroups = new Map()

  for (const po of committed) {
    const poAmount = num(po.amount)
    const linkedDcs = linked[po.id] || []
    const dcPaid = round2(linkedDcs.reduce((a, dc) => a + linkedDcSignedAmount(dc), 0))
    const invPaid = round2(invoicesByPO[po.id] || 0)
    const paidOrLinked = Math.max(dcPaid, invPaid, 0)
    const cost = round2(Math.max(poAmount, paidOrLinked))
    const ownerPays = isOwnerCheckPO(po, job)
    const lineId = po.budget_item_id && lineIds.has(po.budget_item_id) ? po.budget_item_id : null
    const vendor = String(po.vendor_name ?? '').trim() || '(no vendor)'
    const poNumber = String(po.po_number ?? '').trim()

    items.push({ po, vendor, poNumber, poAmount, dcPaid, invPaid, cost, ownerPays, lineId })

    total += cost
    if (ownerPays) ownerTotal += cost
    else nvTotal += cost
    if (lineId) byLine[lineId] = round2((byLine[lineId] || 0) + cost)
    else {
      unassigned.count += 1
      unassigned.total += cost
      if (ownerPays) unassigned.ownerTotal += cost
    }

    for (const dc of linkedDcs) {
      if (dc?.id == null || excludedDcIds.has(dc.id)) continue
      excludedDcIds.add(dc.id)
      excludedDcTotal += linkedDcSignedAmount(dc)
    }

    const key = `${vendor.toLowerCase()}\u0000${ownerPays ? 'owner' : 'nv'}`
    let g = vendorGroups.get(key)
    if (!g) { g = { vendor, ownerPays, count: 0, poNumbers: [], amount: 0 }; vendorGroups.set(key, g) }
    g.count += 1
    if (poNumber) g.poNumbers.push(poNumber)
    g.amount = round2(g.amount + cost)
  }

  const byVendor = [...vendorGroups.values()].sort((a, b) =>
    b.amount - a.amount ||
    a.vendor.toLowerCase().localeCompare(b.vendor.toLowerCase()) ||
    (a.ownerPays === b.ownerPays ? 0 : a.ownerPays ? 1 : -1))

  const drafts = pos.filter(po => po.status === 'draft')
  const draft = { count: drafts.length, total: round2(drafts.reduce((a, po) => a + num(po.amount), 0)) }

  ownerTotal = round2(ownerTotal)
  nvTotal = round2(nvTotal)
  return {
    items,
    total: round2(ownerTotal + nvTotal),
    ownerTotal,
    nvTotal,
    byLine,
    unassigned: { count: unassigned.count, total: round2(unassigned.total), ownerTotal: round2(unassigned.ownerTotal) },
    byVendor,
    excludedDcIds,
    excludedDcTotal: round2(excludedDcTotal),
    draft,
  }
}

/** The direct costs left after removing those counted through a committed PO. */
export function dcsAfterPOLinks(directCosts = [], report) {
  const ex = report?.excludedDcIds || new Set()
  return (directCosts || []).filter(dc => !ex.has(dc?.id))
}

export const PO_LINK_MISSING_NOTE = 'Direct costs cannot be linked to purchase orders yet. If a PO purchase was also entered as a direct cost, it is counted in both places.'

const muted = text => `<p style="font-size:10.5px;color:#888;margin-top:8px">${text}</p>`

/** The completion report's "Purchase Orders" section ('' when there is nothing to show). */
export function purchaseOrdersSectionHtml(report, { fmt, linkMissing = false, loadError = '' } = {}) {
  const esc = escapeReportHtml
  const r = report || {}
  const items = r.items || []
  const draft = r.draft || { count: 0, total: 0 }
  const unassigned = r.unassigned || { count: 0, total: 0 }
  if (items.length === 0 && !(draft.count > 0) && !loadError) return ''
  const money = typeof fmt === 'function' ? fmt : n => '$' + Number(n || 0).toFixed(2)
  const ownerTotal = num(r.ownerTotal)

  const errorBlock = loadError
    ? `<p style="color:#cc0000;font-weight:700;margin-bottom:10px">Purchase orders could not be loaded (${esc(loadError)}). Total Project Costs and Gross Profit do NOT include purchase orders.</p>`
    : ''

  const rows = (r.byVendor || []).map(g => {
    const label = `${esc(g.vendor)}${g.ownerPays ? '<span style="color:#888"> · Paid by owner</span>' : ''}`
    const nums = (g.poNumbers || []).map(esc).join(', ')
    return `<tr><td>${label}</td><td>${g.count}${nums ? ` (${nums})` : ''}</td><td class="r">${money(g.amount)}</td></tr>`
  }).join('')

  const subtotals = items.length > 0
    ? `<tr class="subtotal"><td>Total purchase orders</td><td></td><td class="r">${money(r.total)}</td></tr>` +
      (ownerTotal > 0
        ? `<tr><td style="color:#888">of which Paid by owner</td><td></td><td class="r" style="color:#888">${money(ownerTotal)}</td></tr>` +
          `<tr><td style="color:#888">of which paid by NV</td><td></td><td class="r" style="color:#888">${money(r.nvTotal)}</td></tr>`
        : '')
    : ''

  const table = items.length > 0
    ? `
  <table>
    <thead><tr><th>Vendor</th><th>POs</th><th class="r">Amount</th></tr></thead>
    <tbody>
      ${rows}
      ${subtotals}
    </tbody>
  </table>`
    : ''

  const notes = [
    unassigned.count > 0 ? muted(`Includes ${unassigned.count} purchase order(s) not on a budget line (${money(unassigned.total)})`) : '',
    draft.count > 0 ? muted(`${draft.count} draft purchase order(s) (${money(draft.total)}) are not counted.`) : '',
    num(r.excludedDcTotal) !== 0 ? muted(`${money(Math.abs(r.excludedDcTotal))} of direct costs linked to these purchase orders is counted here, not under Direct Costs.`) : '',
    linkMissing && items.length > 0 ? muted(PO_LINK_MISSING_NOTE) : '',
  ].join('')

  return `
<div class="section">
  <div class="section-title">Purchase Orders — ${money(r.total)} committed</div>
  ${errorBlock}${table}
  ${notes}
</div>`
}
