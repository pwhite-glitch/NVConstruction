// EAC (Estimate at Completion) math shared by the job page's Budget → "EAC Forecast"
// view and /api/job-profit (Business Dev margins), so both show the same numbers.
// Pure: no React, no database.
import { contractCommittedForItem, contractRevisedValue } from './residential-money'
import { allocateJobBillings } from './contract-billing'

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
  // Spread an amount over a contract's lines by contractShare; nothing to spread on → unplaced.
  const spread = (cid, amount) => {
    const c = cid != null ? contractById[cid] : null
    const lines = c ? contractLineIds(c).map(itemId => [itemId, contractShare(c, itemId)]).filter(([, p]) => p > 0) : []
    if (!lines.length) { unplaced += amount; return }
    for (const [itemId, pct] of lines) place(cid, itemId, amount * pct)
  }

  for (const s of submissions || []) {
    if (s?.status !== 'approved') continue
    const lines = linesBySub[s.id] || []
    if (lines.length) {
      for (const l of lines) {
        const amount = num(l.amount)
        const sov = Array.isArray(l.subcontract_sov_lines) ? l.subcontract_sov_lines[0] : l.subcontract_sov_lines
        const cid = sov?.subcontract_id ?? null
        const itemId = sov?.budget_item_id ?? null
        credit(cid, amount)
        if (itemId) place(cid, itemId, amount)
        else spread(cid, amount)
      }
      continue
    }
    const amounts = Object.entries(resolvedAlloc?.bySubmission?.[s.id]?.contractAmounts || {})
    if (!amounts.length) { unplaced += num(s.amount_billed); continue }
    for (const [cid, amount] of amounts) {
      credit(cid, num(amount))
      spread(cid, num(amount))
    }
  }

  for (const m of Object.values(byContractLine)) for (const k of Object.keys(m)) m[k] = round2(m[k])
  for (const k of Object.keys(byLine)) byLine[k] = round2(byLine[k])
  for (const k of Object.keys(byContract)) byContract[k] = round2(byContract[k])
  return { byContractLine, byLine, byContract, unplaced: round2(unplaced) }
}

// Prompt 114: Σ over contracts of max(0, billed on the line − that contract's committed on the line).
// Per contract, per line: an over-billed line shows even when the contract as a whole is under.
export function overBilledForLine({ itemId, contracts = [], subCOs = [], billed = null }) {
  if (!billed?.byContractLine) return 0
  let total = 0
  for (const c of contracts || []) {
    const b = num(billed.byContractLine[c.id]?.[itemId])
    if (b <= 0) continue
    total += Math.max(0, b - contractLineCommitted(c, subCOs, itemId))
  }
  return total
}

// Prompt 114: revised value (adjusted_contract_value when present, else contract_value + approved COs).
function revisedValue(c, subCOs) {
  return c.adjusted_contract_value != null ? num(c.adjusted_contract_value) : contractRevisedValue(c, subCOs)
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
  const list = over.map(o => ({ id: o.contract.id, name: contractName(o.contract), revised: o.revised, billed: o.billed, over: o.over }))
  const message = list
    .map(o => `Heads up: ${o.name} would be billed $${fmtMoney(o.billed)} vs $${fmtMoney(o.revised)} contract (+$${fmtMoney(o.over)}).`)
    .join(' ') + ' Saved anyway.'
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
// (credits negative) + issued/received POs. Same parts as the job page's committedForItem.
// contractCommitted: the caller's contractCommittedForItem result, if it already has it
// (the revised-amount remainder is still added).
// billed (prompt 114): a subBilledByLine result. Each contract then counts as
// max(its committed on the line, its approved billings on the line): the overage
// (overBilledForLine) is added on top. Absent → exactly as before.
export function committedForBudgetLine({ itemId, contracts = [], subCOs = [], directCosts = [], purchaseOrders = [], laborForItem = 0, contractCommitted: given = null, billed = null }) {
  const contractCommitted = (given != null
    ? num(given) + revisedRemainderForLine(contracts, subCOs, itemId)
    : contractCommittedForLine(contracts, subCOs, itemId)) +
    (billed ? overBilledForLine({ itemId, contracts, subCOs, billed }) : 0)
  const dcCommitted = (directCosts || [])
    .filter(c => c.status === 'approved' && c.budget_item_id === itemId)
    .reduce((a, c) => a + (c.is_credit ? -1 : 1) * num(c.amount), 0)
  const poCommitted = (purchaseOrders || [])
    .filter(po => (po.status === 'issued' || po.status === 'received') && po.budget_item_id === itemId)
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
 */
export function jobEacSummary({
  items = [], contracts = [], subCOs = [], directCosts = [], purchaseOrders = [], allocations = [],
  now = new Date(), isProfitItem = isProfitLine, laborFor = null, committedFor = null, billed = null,
}) {
  const rows = (items || []).map(item => {
    const profit = !!isProfitItem(item)
    const budget = num(item.budget_amount)
    const spent = spentForBudgetLine(directCosts, item.id)
    // Prompt 114: approved sub billings on the line, and how far they pass the contracts.
    const subBilled = num(billed?.byLine?.[item.id])
    const overBilled = billed ? overBilledForLine({ itemId: item.id, contracts, subCOs, billed }) : 0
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
  return { rows, totals }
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
