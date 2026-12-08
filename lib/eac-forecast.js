// EAC (Estimate at Completion) math shared by the job page's Budget → "EAC Forecast"
// view and /api/job-profit (Business Dev margins), so both show the same numbers.
// Pure: no React, no database.
import { contractCommittedForItem, contractRevisedValue } from './residential-money'
import { allocateJobBillings, contractsForSubmissionSub } from './contract-billing'
import { isCommittedPO, unassignedCommittedPOs } from './po-cash'

const num = v => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const round2 = n => Math.round(num(n) * 100) / 100

// Profit line items (cost_code 1111 or description "profit") are revenue, not costs.
export function isProfitLine(item) {
  return item?.cost_code === '1111' || item?.description?.trim().toLowerCase() === 'profit'
}

// Contract allocation share (0..1) for one line (budget_allocations split, else budget_item_id).
export function contractShare(c, itemId) {
  const allocs = Array.isArray(c.budget_allocations) ? c.budget_allocations : []
  if (allocs.length > 0) {
    const match = allocs.find(a => a.budget_item_id === itemId)
    if (!match) return 0
    const total = allocs.reduce((s, a) => s + num(a.amount), 0)
    return total > 0 ? num(match.amount) / total : 0
  }
  return c.budget_item_id === itemId ? 1 : 0
}

// Subcontracts + approved sub COs on one budget line (lib/residential-money
// contractCommittedForItem). A contract may also carry a revised total
// (adjusted_contract_value from subcontract_summary): any part of it not explained by
// contract_value + the approved COs passed in is spread like a CO without SOV rows
// (by the contract's allocations / budget line). When the COs are all loaded this adds 0.
export function revisedRemainderForLine(contracts = [], subCOs = [], itemId) {
  let total = 0
  for (const c of contracts || []) {
    if (c.adjusted_contract_value == null) continue
    const rest = num(c.adjusted_contract_value) - contractRevisedValue(c, subCOs)
    if (Math.abs(rest) < 0.005) continue
    total += contractShare(c, itemId) * rest
  }
  return total
}

export function contractCommittedForLine(contracts = [], subCOs = [], itemId) {
  return contractCommittedForItem(contracts, subCOs, itemId) + revisedRemainderForLine(contracts, subCOs, itemId)
}

// Prompt 114: one contract's committed on one line (contractCommittedForLine for [c]).
export function contractLineCommitted(c, subCOs = [], itemId) {
  return contractCommittedForItem([c], subCOs, itemId) + revisedRemainderForLine([c], subCOs, itemId)
}

// Budget lines a contract sits on: its allocations' lines, else its budget_item_id.
function contractLineIds(c) {
  const allocs = Array.isArray(c?.budget_allocations) ? c.budget_allocations : []
  if (allocs.length > 0) return [...new Set(allocs.map(a => a.budget_item_id).filter(Boolean))]
  return c?.budget_item_id ? [c.budget_item_id] : []
}

/**
 * Prompt 129: spread one amount over a contract's budget lines by contractShare.
 * Each part is rounded to cents; the last line takes the remainder so the parts sum to
 * round2(amount × Σshare) (Σshare is 1 for any normal split). No line → [].
 * Order (prompt 130): allocations that total > 0 win, even over a stale main budget_item_id;
 * the main line is used only when there are no allocations or they total 0.
 * Returns [[itemId, amount], …].
 */
export function spreadByContractShare(c, amount) {
  const lines = c ? contractLineIds(c).map(itemId => [itemId, contractShare(c, itemId)]).filter(([, p]) => p > 0) : []
  if (!lines.length && c?.budget_item_id) return [[c.budget_item_id, round2(amount)]]
  if (!lines.length) return []
  const a = num(amount)
  const sumShare = lines.reduce((s, [, p]) => s + p, 0)
  const target = Math.abs(sumShare - 1) < 1e-9 ? round2(a) : round2(a * sumShare)
  let left = target
  return lines.map(([itemId, pct], i) => {
    const part = i === lines.length - 1 ? round2(left) : round2(a * pct)
    left = round2(left - part)
    return [itemId, part]
  })
}

/**
 * Prompt 129: where ONE sub billing lands on budget lines. Shared by subBilledByLine (Budget
 * tab) and applyBillingToAia (G703) so the two cannot drift.
 *   - lines (its billing_sov_lines, with subcontract_sov_lines(subcontract_id, budget_item_id)):
 *     a line with an SOV budget_item_id goes there; one without is spread over its contract
 *     by contractShare.
 *   - no lines: contractAmounts ({ [cid]: $ }, e.g. allocateJobBillings' one-contract fallback)
 *     are spread by contractShare.
 *   - nothing to spread on → unplaced (no lines and no contractAmounts → amountBilled unplaced).
 * contractById: { [id]: contract } (budget_item_id, budget_allocations).
 * Returns { parts: [{ cid, itemId, amount }], credits: [{ cid, amount }], unplaced, byLine }.
 */
export function placeSubBilling({ lines = [], contractAmounts = null, amountBilled = 0, contractById = {} } = {}) {
  const parts = [], credits = []
  let unplaced = 0
  const spread = (cid, amount) => {
    const c = cid != null ? contractById[cid] : null
    const split = spreadByContractShare(c, amount)
    if (!split.length) { unplaced += amount; return }
    for (const [itemId, part] of split) parts.push({ cid, itemId, amount: part })
  }
  if (lines && lines.length) {
    for (const l of lines) {
      const amount = num(l.amount)
      const sov = Array.isArray(l.subcontract_sov_lines) ? l.subcontract_sov_lines[0] : l.subcontract_sov_lines
      const cid = sov?.subcontract_id ?? null
      const itemId = sov?.budget_item_id ?? null
      if (cid != null) credits.push({ cid, amount })
      if (itemId) parts.push({ cid, itemId, amount })
      else spread(cid, amount)
    }
  } else {
    const amounts = Object.entries(contractAmounts || {})
    if (!amounts.length) unplaced += num(amountBilled)
    for (const [cid, amount] of amounts) {
      credits.push({ cid, amount: num(amount) })
      spread(cid, num(amount))
    }
  }
  const byLine = {}
  for (const p of parts) byLine[p.itemId] = (byLine[p.itemId] || 0) + p.amount
  for (const k of Object.keys(byLine)) byLine[k] = round2(byLine[k])
  return { parts, credits, unplaced, byLine }
}

/**
 * G703 placement of one sub billing (applyBillingToAia in app/jobdetail/page.js), for every
 * billing (prompt 130; prompt 129 used it only when the contract had no main line). Same
 * helper as subBilledByLine (placeSubBilling), so the Budget tab and the G703 cannot drift:
 *   1) each SOV line's own budget_item_id;
 *   2) else the contract's split, pro rata by contractShare (allocations totalling > 0);
 *   3) else the contract's single budget_item_id.
 * A stale main line never wins over allocations.
 *   - lines: the billing's billing_sov_lines (subcontract_sov_lines(subcontract_id,
 *     budget_item_id, subcontracts(budget_item_id, budget_allocations))). A contract missing
 *     from `contracts` falls back to that joined subcontracts row.
 *   - no lines: `contract` (the pay app's fallback contract) gets amount_billed.
 * contracts: the job's contracts as loaded on the page (budget_allocations kept).
 * Returns { [budgetItemId]: $ } — empty when nothing can be placed (the manual picker opens).
 */
export function payAppBillingPlacement({ billing, lines = [], contract = null, contracts = [] } = {}) {
  const contractById = {}
  for (const c of contracts || []) if (c?.id != null) contractById[c.id] = c
  if (contract?.id != null && !contractById[contract.id]) contractById[contract.id] = contract
  const hasLines = Array.isArray(lines) && lines.length > 0
  if (hasLines) {
    for (const l of lines) {
      const sov = Array.isArray(l?.subcontract_sov_lines) ? l.subcontract_sov_lines[0] : l?.subcontract_sov_lines
      const cid = sov?.subcontract_id
      if (cid != null && !contractById[cid] && sov?.subcontracts) contractById[cid] = { ...sov.subcontracts, id: cid }
    }
  }
  const { byLine } = placeSubBilling({
    lines: hasLines ? lines : [],
    contractAmounts: !hasLines && contract?.id != null ? { [contract.id]: num(billing?.amount_billed) } : null,
    amountBilled: 0,
    contractById,
  })
  return byLine
}

// Prompt 129 name, kept for callers/tests: the same placement (it never special-cased the main line).
export const payAppNoMainLinePlacement = payAppBillingPlacement

/**
 * Prompt 114: approved sub billings (gross: retainage is still owed, so it is cost) placed on
 * budget lines.
 *   - A billing with billing_sov_lines: each line's amount goes to its subcontract SOV line's
 *     budget_item_id (billingLines carry subcontract_sov_lines(subcontract_id, budget_item_id));
 *     an SOV line with no budget_item_id is spread by its contract's contractShare.
 *   - No SOV lines: the contract comes from allocateJobBillings (the contract card's matching:
 *     the sub's only contract on the job) and amount_billed is spread by contractShare.
 *   - No contract, or a contract on no budget line → `unplaced`.
 * byContract counts everything credited to a contract (placed on a line or not).
 * Returns { byContractLine: { [cid]: { [itemId]: $ } }, byLine: { [itemId]: $ }, byContract, unplaced }.
 */
export function subBilledByLine({ contracts = [], submissions = [], billingLines = [], alloc = null } = {}) {
  const contractById = {}
  for (const c of contracts || []) contractById[c.id] = c
  const linesBySub = {}
  for (const l of billingLines || []) (linesBySub[l.billing_submission_id] ||= []).push(l)
  const resolvedAlloc = alloc || allocateJobBillings({
    contracts,
    sovLines: (billingLines || [])
      .filter(l => l.subcontract_sov_lines?.subcontract_id)
      .map(l => ({ id: l.sov_line_id, subcontract_id: l.subcontract_sov_lines.subcontract_id })),
    submissions,
    billingLines,
  })

  const byContractLine = {}, byLine = {}, byContract = {}
  let unplaced = 0
  const place = (cid, itemId, amount) => {
    byLine[itemId] = (byLine[itemId] || 0) + amount
    if (cid != null) {
      const m = (byContractLine[cid] ||= {})
      m[itemId] = (m[itemId] || 0) + amount
    }
  }
  const credit = (cid, amount) => { if (cid != null) byContract[cid] = (byContract[cid] || 0) + amount }

  // Prompt 129: each billing is placed by placeSubBilling (same helper as the G703 apply).
  for (const s of submissions || []) {
    if (s?.status !== 'approved') continue
    const r = placeSubBilling({
      lines: linesBySub[s.id] || [],
      contractAmounts: resolvedAlloc?.bySubmission?.[s.id]?.contractAmounts,
      amountBilled: s.amount_billed,
      contractById,
    })
    for (const { cid, amount } of r.credits) credit(cid, amount)
    for (const { cid, itemId, amount } of r.parts) place(cid, itemId, amount)
    unplaced += r.unplaced
  }

  for (const m of Object.values(byContractLine)) for (const k of Object.keys(m)) m[k] = round2(m[k])
  for (const k of Object.keys(byLine)) byLine[k] = round2(byLine[k])
  for (const k of Object.keys(byContract)) byContract[k] = round2(byContract[k])
  return { byContractLine, byLine, byContract, unplaced: round2(unplaced) }
}

// Prompt 114: revised value (adjusted_contract_value when present, else contract_value + approved COs).
function revisedValue(c, subCOs) {
  return c.adjusted_contract_value != null ? num(c.adjusted_contract_value) : contractRevisedValue(c, subCOs)
}

// ── Prompt 114c: the whole overage of a contract goes to ONE budget line ─────
// Overage = max(0, approved billed to the contract (gross) − revised value), in cents.
// Same rule and cent threshold as contractsBilledOver.
export function contractOverage(c, subCOs = [], billed = null) {
  if (!c) return 0
  const over = round2(num(billed?.byContract?.[c.id]) - revisedValue(c, subCOs))
  return over > 0.01 ? over : 0
}

// The line a contract's overage goes to: its only line; else (split over 2+ lines) the
// budget_allocations entry flagged overage_line: true whose line is one of the contract's own
// (first if several are flagged); else null (unassigned: job level, red).
export function overageLineFor(c) {
  const lines = contractLineIds(c)
  if (lines.length === 1) return lines[0]
  if (lines.length < 2) return null
  const allocs = Array.isArray(c.budget_allocations) ? c.budget_allocations : []
  const flagged = allocs.find(a => a?.overage_line === true && a.budget_item_id && lines.includes(a.budget_item_id))
  return flagged ? flagged.budget_item_id : null
}

// Σ overage of the contracts whose overage goes to this line. billed: a subBilledByLine result.
export function overageForLine({ itemId, contracts = [], subCOs = [], billed = null }) {
  if (!billed) return 0
  let total = 0
  for (const c of contracts || []) {
    if (overageLineFor(c) !== itemId) continue
    total += contractOverage(c, subCOs, billed)
  }
  return round2(total)
}

// Over contracts whose overage has no line: split without a valid pick ('split'), or a
// contract on no budget line at all ('no_line').
// Returns { total, items: [{ contract, over, lines: [itemId…], reason }] }.
export function unassignedOverage({ contracts = [], subCOs = [], billed = null } = {}) {
  const items = []
  if (!billed) return { total: 0, items }
  for (const c of contracts || []) {
    const over = contractOverage(c, subCOs, billed)
    if (!over || overageLineFor(c) != null) continue
    const lines = contractLineIds(c)
    items.push({ contract: c, over, lines, reason: lines.length ? 'split' : 'no_line' })
  }
  return { total: round2(items.reduce((a, i) => a + i.over, 0)), items }
}

/**
 * Prompt 114c: approved billings that can't be tied to a contract (the sub has 2+ contracts on
 * the job and the billing has no SOV lines) can't go on a contract or a line. Per sub (its
 * contracts via contractsForSubmissionSub), the untied billings first fill each contract's room
 * left under its revised value (revised − billings tied to it); what is left is overage.
 * No double count with contractOverage (a contract already over has no room).
 * Billings matching no contract at all are not counted here (the grey "couldn't be matched" note).
 * Returns [{ name, billed (tied + untied), contractsTotal (Σ revised), over }].
 */
export function unplacedSubOverage({ contracts = [], subCOs = [], submissions = [], billingLines = [], alloc = null } = {}) {
  const a = alloc || allocateJobBillings({
    contracts,
    sovLines: (billingLines || [])
      .filter(l => l.subcontract_sov_lines?.subcontract_id)
      .map(l => ({ id: l.sov_line_id, subcontract_id: l.subcontract_sov_lines.subcontract_id })),
    submissions,
    billingLines,
  })
  const groups = new Map()
  for (const s of submissions || []) {
    if (s?.status !== 'approved') continue
    const entry = a?.bySubmission?.[s.id]
    if (!entry || !entry.unassigned) continue
    const own = contractsForSubmissionSub(s, contracts)
    if (!own.length) continue
    const key = own.map(c => String(c.id)).sort().join('|')
    const g = groups.get(key) || { contracts: own, untied: 0, name: s.company_name || contractName(own[0]) }
    g.untied += num(s.amount_billed)
    groups.set(key, g)
  }
  const out = []
  for (const g of groups.values()) {
    let room = 0, tied = 0, contractsTotal = 0
    for (const c of g.contracts) {
      const revised = revisedValue(c, subCOs)
      const t = num(a?.byContract?.[c.id]?.billedApproved)
      contractsTotal += revised
      tied += t
      room += Math.max(0, revised - t)
    }
    const over = round2(g.untied - room)
    if (over > 0.01) out.push({ name: g.name, billed: round2(tied + g.untied), contractsTotal: round2(contractsTotal), over })
  }
  return out
}

// Prompt 114: contracts whose approved billed total passes the revised value by more than a cent.
export function contractsBilledOver({ contracts = [], subCOs = [], billed = null } = {}) {
  const out = []
  for (const c of contracts || []) {
    const b = num(billed?.byContract?.[c.id])
    const revised = revisedValue(c, subCOs)
    const over = round2(b - revised)
    if (over > 0.01) out.push({ contract: c, revised: round2(revised), billed: round2(b), over })
  }
  return out
}

// Prompt 114b: same money format as the 114a red note (whole dollars unless there are cents).
const fmtMoney = n => num(n).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
const contractName = c => c?.vendor_name || c?.company_name || c?.description || 'Subcontract'

/**
 * Prompt 114b: heads-up (never a block) when saving / approving one sub billing takes a
 * contract past its revised value. The billing `submissionId` counts as approved (it is being
 * entered, approved or edited); every other billing counts only when approved (subBilledByLine).
 * Reports only contracts this billing is credited to. Rejected (or missing) target → null.
 * Returns null | { message, contracts: [{ id, name, revised, billed, over }] }.
 */
export function overContractWarning({ contracts = [], subCOs = [], submissions = [], billingLines = [], submissionId } = {}) {
  const target = (submissions || []).find(s => s?.id === submissionId)
  if (!target || target.status === 'rejected') return null
  const asApproved = (submissions || []).map(s => (s?.id === submissionId ? { ...s, status: 'approved' } : s))
  const alloc = allocateJobBillings({
    contracts,
    sovLines: (billingLines || [])
      .filter(l => l.subcontract_sov_lines?.subcontract_id)
      .map(l => ({ id: l.sov_line_id, subcontract_id: l.subcontract_sov_lines.subcontract_id })),
    submissions: asApproved,
    billingLines,
  })
  const billed = subBilledByLine({ contracts, submissions: asApproved, billingLines, alloc })

  // Contracts this billing is on: the allocation's, plus its SOV lines' contracts.
  const onIds = new Set(Object.keys(alloc.bySubmission?.[submissionId]?.contractAmounts || {}).map(String))
  for (const l of billingLines || []) {
    if (l.billing_submission_id !== submissionId) continue
    const sov = Array.isArray(l.subcontract_sov_lines) ? l.subcontract_sov_lines[0] : l.subcontract_sov_lines
    if (sov?.subcontract_id != null) onIds.add(String(sov.subcontract_id))
  }
  const over = contractsBilledOver({ contracts, subCOs, billed }).filter(o => onIds.has(String(o.contract.id)))
  if (!over.length) return null
  // Prompt 114c: where each overage goes (overageLineFor); split with no pick → needsLine.
  const list = over.map(o => {
    const overageLine = overageLineFor(o.contract)
    const lines = contractLineIds(o.contract)
    return {
      id: o.contract.id, name: contractName(o.contract), revised: o.revised, billed: o.billed, over: o.over,
      overageLine, needsLine: overageLine == null && lines.length >= 2, lines,
    }
  })
  const message = list
    .map(o => `Heads up: ${o.name} would be billed $${fmtMoney(o.billed)} vs $${fmtMoney(o.revised)} contract (+$${fmtMoney(o.over)}).`)
    .join(' ') + ' Saved anyway.' + (list.some(o => o.needsLine) ? ' Pick a budget line for the overage.' : '')
  return { message, contracts: list }
}

// Labor on one line: pm_allocation rows (by budget_item_id, or by the "code — description"
// text in budget_line) × weekly rate × percentage × days elapsed (start → end_date or now).
export function laborCostForLine(allocations = [], item, now = new Date()) {
  if (!item) return 0
  const itemText = `${item.cost_code ? item.cost_code + ' — ' : ''}${item.description}`
  const nowDate = now instanceof Date ? now : new Date(now)
  return (allocations || [])
    .filter(a => {
      if (a.allocation_type !== 'pm_allocation') return false
      if (a.budget_item_id) return a.budget_item_id === item.id
      if (a.budget_line) return a.budget_line === itemText
      return false
    })
    .reduce((sum, a) => {
      const emp = a.employees
      if (!emp) return sum
      const weeklyRate = num(emp.weekly_salary) + num(emp.weekly_truck) + num(emp.weekly_healthcare) + num(emp.weekly_taxes)
      const pct = a.percentage != null ? Number(a.percentage) : 100
      const start = a.start_date ? new Date(a.start_date) : null
      const end = a.end_date ? new Date(a.end_date) : nowDate
      const days = start ? Math.max(0, Math.round((end - start) / (24 * 60 * 60 * 1000))) : 0
      return sum + (weeklyRate * pct / 100 * days / 7)
    }, 0)
}

// Committed on one line = contracts (+ approved sub COs) + labor + approved direct costs
// (credits negative) + every non-draft PO (issued, received, legacy closed — prompt 128;
// isCommittedPO). Same parts as the job page's committedForItem.
// contractCommitted: the caller's contractCommittedForItem result, if it already has it
// (the revised-amount remainder is still added).
// billed (prompt 114): a subBilledByLine result. A contract billed past its revised value
// adds its whole overage to ONE line (prompt 114c, overageForLine: its only line, or the
// line the PM picked). Absent → exactly as before.
export function committedForBudgetLine({ itemId, contracts = [], subCOs = [], directCosts = [], purchaseOrders = [], laborForItem = 0, contractCommitted: given = null, billed = null }) {
  const contractCommitted = (given != null
    ? num(given) + revisedRemainderForLine(contracts, subCOs, itemId)
    : contractCommittedForLine(contracts, subCOs, itemId)) +
    (billed ? overageForLine({ itemId, contracts, subCOs, billed }) : 0)
  const dcCommitted = (directCosts || [])
    .filter(c => c.status === 'approved' && c.budget_item_id === itemId)
    .reduce((a, c) => a + (c.is_credit ? -1 : 1) * num(c.amount), 0)
  // TODO(067): once direct_costs.purchase_order_id is applied, a DC linked to its PO is counted here twice (dcCommitted + poCommitted).
  const poCommitted = (purchaseOrders || [])
    .filter(po => isCommittedPO(po) && po.budget_item_id === itemId)
    .reduce((a, po) => a + num(po.amount), 0)
  return contractCommitted + num(laborForItem) + dcCommitted + poCommitted
}

// Signed amount of one cost: a credit (is_credit, or a negative amount) subtracts.
export function signedCost(c) {
  const a = num(c?.amount)
  return c?.is_credit ? -Math.abs(a) : a
}

// Approved direct costs on one line, credits subtracting.
export function spentForBudgetLine(directCosts = [], itemId) {
  return (directCosts || [])
    .filter(c => c.status === 'approved' && c.budget_item_id === itemId)
    .reduce((a, c) => a + signedCost(c), 0)
}

// Auto EAC: unbought scope still costs its budget, so never below budget unless the
// line is bought out. There is no "bought out" flag today: callers pass false.
export function autoEacForLine({ budget, committed, spent, boughtOut = false }) {
  const b = num(budget), c = num(committed), s = num(spent)
  return boughtOut ? Math.max(c, s) : Math.max(b, c, s)
}

// A typed override wins over the auto number.
export function eacForLine(item, auto) {
  return item?.forecast_eac != null && item.forecast_eac !== '' ? Number(item.forecast_eac) : auto
}

/**
 * Per-line rows and totals for one job, with the job page's definitions:
 *   revenue = owner_amount ?? budget_amount; profit lines are revenue (no EAC / variance);
 *   variance = budget − EAC; projProfit = revenue − EAC (profit line: revenue).
 * Sources: contracts, subCOs, directCosts (any status; approved used), purchaseOrders,
 * allocations (employee_job_allocations with employees), now (labor date math).
 * laborFor(item) / committedFor(item) may be passed to override the defaults.
 * Prompt 114c: with billed, overage that is on no line (unassignedOverage, plus untied sub
 * billings past the sub's contracts when submissions are passed) is totals.unassignedOverage
 * and counts in costEac / variance / projProfit (totals.unassignedOverageNoLine = the part from
 * contracts on no budget line). The breakdown is returned as `unassigned`.
 * Prompt 139: non-draft POs with no budget_item_id are totals.unassignedPOs and count in
 * costEac / variance / projProfit the same way.
 */
export function jobEacSummary({
  items = [], contracts = [], subCOs = [], directCosts = [], purchaseOrders = [], allocations = [],
  now = new Date(), isProfitItem = isProfitLine, laborFor = null, committedFor = null, billed = null,
  submissions = null, billingLines = [], alloc = null,
}) {
  const rows = (items || []).map(item => {
    const profit = !!isProfitItem(item)
    const budget = num(item.budget_amount)
    const spent = spentForBudgetLine(directCosts, item.id)
    // Prompt 114: approved sub billings on the line; 114c: overage counted on this line.
    const subBilled = num(billed?.byLine?.[item.id])
    const overBilled = billed ? overageForLine({ itemId: item.id, contracts, subCOs, billed }) : 0
    const committed = committedFor
      ? committedFor(item)
      : committedForBudgetLine({
        itemId: item.id, contracts, subCOs, directCosts, purchaseOrders,
        laborForItem: laborFor ? laborFor(item) : laborCostForLine(allocations, item, now),
        billed,
      })
    const autoEac = autoEacForLine({ budget, committed, spent, boughtOut: false })
    const eac = eacForLine(item, autoEac)
    const revenue = item.owner_amount != null ? num(item.owner_amount) : budget
    return {
      item, profit, budget, spent, committed, contracted: committed, autoEac, eac, revenue, subBilled, overBilled,
      variance: profit ? null : budget - eac,
      projProfit: profit ? revenue : revenue - eac,
    }
  })
  const totals = rows.reduce((t, r) => ({
    budget: t.budget + r.budget,
    revenue: t.revenue + r.revenue,
    spent: t.spent + r.spent,
    committed: t.committed + r.committed,
    contracted: t.contracted + r.committed,
    eac: t.eac + r.eac,
    costEac: t.costEac + (r.profit ? 0 : r.eac),
    variance: t.variance + (r.profit ? 0 : r.variance),
    projProfit: t.projProfit + r.projProfit,
  }), { budget: 0, revenue: 0, spent: 0, committed: 0, contracted: 0, eac: 0, costEac: 0, variance: 0, projProfit: 0 })
  // Prompt 114c: overage on no budget line still counts against the job.
  const un = unassignedOverage({ contracts, subCOs, billed })
  const subs = billed && submissions ? unplacedSubOverage({ contracts, subCOs, submissions, billingLines, alloc }) : []
  const subsTotal = subs.reduce((a, s) => a + s.over, 0)
  const unassignedTotal = round2(un.total + subsTotal)
  totals.unassignedOverage = unassignedTotal
  totals.unassignedOverageNoLine = round2(un.items.filter(i => i.reason === 'no_line').reduce((a, i) => a + i.over, 0))
  totals.costEac += unassignedTotal
  totals.variance -= unassignedTotal
  totals.projProfit -= unassignedTotal
  // Prompt 139: non-draft POs with no budget line count against the job (the Budget tab's
  // "Total committed" already does). POs on a line are in their row's committed; drafts never.
  const unPOs = unassignedCommittedPOs(purchaseOrders)
  totals.unassignedPOs = round2(unPOs.total)
  totals.costEac += totals.unassignedPOs
  totals.variance -= totals.unassignedPOs
  totals.projProfit -= totals.unassignedPOs
  return { rows, totals, unassigned: { total: unassignedTotal, items: un.items, subs } }
}

// What to save when the EAC input loses focus. `shown` = the text the input showed on
// focus; `typed` = its text now. Returns { save: false } or { save: true, value: number|null }
// (null clears the override), or { revert: true } for non-numeric input.
export function eacBlurAction({ shown, typed, hasOverride, autoEac }) {
  const t = typed == null ? '' : String(typed).trim()
  if (t === String(shown ?? '').trim()) return { save: false }
  if (t === '') return hasOverride ? { save: true, value: null } : { save: false }
  const n = Number(t)
  if (!Number.isFinite(n)) return { save: false, revert: true }
  const autoShown = Math.round(num(autoEac))
  if (n === autoShown || n === num(autoEac)) return hasOverride ? { save: true, value: null } : { save: false }
  return { save: true, value: n }
}
