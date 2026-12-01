/**
 * Prompt 114 (part A): the budget counts approved sub billings. A contract billed past its
 * value shows over on its budget line(s) — per contract, per line — on the job page's Budget
 * tab (table, PDF, EAC) and in /api/job-profit.
 */
const fs = require('fs')
const path = require('path')
const { mockState, resetMockState } = require('./helpers/mock-db')

jest.mock('@supabase/supabase-js', () => require('./helpers/mock-db').supabaseModule)
jest.mock('../lib/server-auth', () => {
  const { mockState } = require('./helpers/mock-db')
  const PM = new Set(['principal', 'pm', 'apm', 'super', 'admin'])
  return {
    requirePM: async () => (mockState.auth && PM.has(mockState.auth.role) ? mockState.auth : { error: Response.json({ error: 'Forbidden' }, { status: 403 }) }),
    isPM: r => PM.has(r),
  }
})

const {
  subBilledByLine, committedForBudgetLine, contractsBilledOver, contractLineCommitted, jobEacSummary,
  overageForLine, unassignedOverage, contractShare,
} = require('../lib/eac-forecast')
const { contractCommittedForItem } = require('../lib/residential-money')
const jobProfit = require('../app/api/job-profit/route')

const cents = n => Math.round(n * 100) / 100
const sovJoin = (subcontract_id, budget_item_id) => ({ subcontract_id, budget_item_id })

// ── subBilledByLine ─────────────────────────────────────────────────────────
describe('subBilledByLine', () => {
  const c1 = { id: 'c1', sub_id: 's1', vendor_name: 'Alpha', contract_value: 4000, budget_item_id: null, budget_allocations: [{ budget_item_id: 'b1', amount: 3000 }, { budget_item_id: 'b2', amount: 1000 }] }
  const c2 = { id: 'c2', sub_id: 's2', vendor_name: 'Bravo', contract_value: 1000, budget_item_id: 'b3', budget_allocations: [] }

  test('SOV lines go to their budget line; an SOV line without one spreads by the contract share', () => {
    const r = subBilledByLine({
      contracts: [c1],
      submissions: [{ id: 'x1', sub_id: 's1', status: 'approved', amount_billed: 2900 }],
      billingLines: [
        { billing_submission_id: 'x1', sov_line_id: 'sv1', amount: 2500, subcontract_sov_lines: sovJoin('c1', 'b1') },
        { billing_submission_id: 'x1', sov_line_id: 'sv2', amount: 400, subcontract_sov_lines: sovJoin('c1', null) },
      ],
    })
    expect(r.byLine).toEqual({ b1: 2800, b2: 100 })
    expect(r.byContractLine).toEqual({ c1: { b1: 2800, b2: 100 } })
    expect(r.byContract).toEqual({ c1: 2900 })
    expect(r.unplaced).toBe(0)
  })

  test('no SOV lines: spread by allocations, or 100% to budget_item_id', () => {
    const r = subBilledByLine({
      contracts: [c1, c2],
      submissions: [
        { id: 'x1', sub_id: 's1', status: 'approved', amount_billed: 2000 },
        { id: 'x2', sub_id: 's2', status: 'approved', amount_billed: 700 },
      ],
      billingLines: [],
    })
    expect(r.byLine).toEqual({ b1: 1500, b2: 500, b3: 700 })
    expect(r.byContract).toEqual({ c1: 2000, c2: 700 })
  })

  test('only approved billings count (gross, retainage ignored)', () => {
    const r = subBilledByLine({
      contracts: [c2],
      submissions: [
        { id: 'x1', sub_id: 's2', status: 'approved', amount_billed: 1000, retainage_held: 100 },
        { id: 'x2', sub_id: 's2', status: 'pending', amount_billed: 5000 },
        { id: 'x3', sub_id: 's2', status: 'rejected', amount_billed: 7000 },
      ],
    })
    expect(r.byLine).toEqual({ b3: 1000 })
  })

  test('unresolvable → unplaced (no contract; contract on no line)', () => {
    const noLine = { id: 'c9', sub_id: 's9', vendor_name: 'Zulu', contract_value: 500, budget_item_id: null, budget_allocations: [] }
    const r = subBilledByLine({
      contracts: [c1, noLine],
      submissions: [
        { id: 'x1', sub_id: 'nobody', company_name: 'Nobody LLC', status: 'approved', amount_billed: 300 },
        { id: 'x2', sub_id: 's9', status: 'approved', amount_billed: 800 },
      ],
    })
    expect(r.byLine).toEqual({})
    expect(r.unplaced).toBe(1100)
    expect(r.byContract).toEqual({ c9: 800 })
  })

  test('uses the passed alloc (the contract card matching) when given', () => {
    const alloc = { bySubmission: { x1: { contractAmounts: { c2: 450 } } } }
    const r = subBilledByLine({ contracts: [c1, c2], submissions: [{ id: 'x1', sub_id: 'zz', status: 'approved', amount_billed: 450 }], alloc })
    expect(r.byLine).toEqual({ b3: 450 })
  })

  test('contractShare is exported with the same math', () => {
    expect(contractShare(c1, 'b1')).toBe(0.75)
    expect(contractShare(c2, 'b3')).toBe(1)
    expect(contractShare(c2, 'b1')).toBe(0)
  })
})

// ── committedForBudgetLine with billed ──────────────────────────────────────
describe('committedForBudgetLine with billed', () => {
  const c1 = { id: 'c1', sub_id: 's1', contract_value: 4000, budget_item_id: null, budget_allocations: [{ budget_item_id: 'b1', amount: 3000 }, { budget_item_id: 'b2', amount: 1000 }] }
  const dc = [{ budget_item_id: 'b1', amount: 100, status: 'approved' }]
  const billedNoLines = amount => subBilledByLine({ contracts: [c1], submissions: [{ id: 'x', sub_id: 's1', status: 'approved', amount_billed: amount }] })

  test('absent billed → identical to today', () => {
    expect(committedForBudgetLine({ itemId: 'b1', contracts: [c1], directCosts: dc })).toBe(3100)
    expect(committedForBudgetLine({ itemId: 'b1', contracts: [c1], directCosts: dc, billed: null })).toBe(3100)
  })

  test('under-billed contract unchanged', () => {
    const billed = billedNoLines(2000)
    expect(committedForBudgetLine({ itemId: 'b1', contracts: [c1], directCosts: dc, billed })).toBe(3100)
    expect(committedForBudgetLine({ itemId: 'b2', contracts: [c1], billed })).toBe(1000)
  })

  // Prompt 114c: the whole 2,000 overage goes to ONE line (no proportional spread). Split with
  // no pick → on no line (unassigned); picked b1 → all on b1.
  test('over-billed adds the overage to the picked line only (both with and without a passed contractCommitted)', () => {
    const billed = billedNoLines(6000) // contract 4,000 → overage 2,000
    expect(committedForBudgetLine({ itemId: 'b1', contracts: [c1], directCosts: dc, billed })).toBe(3100)
    expect(committedForBudgetLine({ itemId: 'b2', contracts: [c1], billed })).toBe(1000)
    expect(unassignedOverage({ contracts: [c1], billed }).total).toBe(2000)
    const picked = { ...c1, budget_allocations: [{ budget_item_id: 'b1', amount: 3000, overage_line: true }, { budget_item_id: 'b2', amount: 1000 }] }
    expect(committedForBudgetLine({ itemId: 'b1', contracts: [picked], directCosts: dc, billed })).toBe(5100)
    expect(committedForBudgetLine({ itemId: 'b2', contracts: [picked], billed })).toBe(1000)
    const given = contractCommittedForItem([picked], [], 'b1')
    expect(committedForBudgetLine({ itemId: 'b1', contracts: [picked], directCosts: dc, billed, contractCommitted: given })).toBe(5100)
  })

  // Prompt 114c: overage is per contract now — a line billed past its share while the contract
  // as a whole is under adds nothing (was 3,500 on b1 under the 114a per-line rule).
  test('per line: SOV billing over on one line, under on the other (contract total under) → no overage', () => {
    const billed = subBilledByLine({
      contracts: [c1],
      submissions: [{ id: 'x', sub_id: 's1', status: 'approved', amount_billed: 3700 }],
      billingLines: [
        { billing_submission_id: 'x', sov_line_id: 'sv1', amount: 3500, subcontract_sov_lines: sovJoin('c1', 'b1') },
        { billing_submission_id: 'x', sov_line_id: 'sv2', amount: 200, subcontract_sov_lines: sovJoin('c1', 'b2') },
      ],
    })
    expect(committedForBudgetLine({ itemId: 'b1', contracts: [c1], billed })).toBe(3000)
    expect(committedForBudgetLine({ itemId: 'b2', contracts: [c1], billed })).toBe(1000)
    expect(contractsBilledOver({ contracts: [c1], billed })).toEqual([])
    expect(unassignedOverage({ contracts: [c1], billed }).total).toBe(0)
  })

  test('approved COs raise the contract before any overage counts', () => {
    const cos = [{ subcontract_id: 'c1', status: 'approved', amount: 2000 }]
    const billed = billedNoLines(6000)
    expect(contractLineCommitted(c1, cos, 'b1')).toBe(4500)
    expect(overageForLine({ itemId: 'b1', contracts: [c1], subCOs: cos, billed })).toBe(0)
    expect(unassignedOverage({ contracts: [c1], subCOs: cos, billed }).total).toBe(0)
    expect(committedForBudgetLine({ itemId: 'b1', contracts: [c1], subCOs: cos, billed })).toBe(4500)
  })
})

// ── JC Concreteworks fixture (job 7545, live numbers, read-only) ────────────
describe('JC Concreteworks fixture', () => {
  const jc = {
    id: 'jc', sub_id: 'sub-jc', vendor_name: 'JC Concreteworks', contract_value: 278440, adjusted_contract_value: 278440,
    budget_item_id: null, budget_allocations: [{ budget_item_id: 'b2500', amount: 65000 }, { budget_item_id: 'b2600', amount: 213440 }],
  }
  const items = [
    { id: 'b2500', cost_code: '2500-4', description: 'Concrete A', budget_amount: 124660.46, owner_amount: null, forecast_eac: 113454 },
    { id: 'b2600', cost_code: '2600-4', description: 'Concrete B', budget_amount: 515235.49, owner_amount: null, forecast_eac: 526441.95 },
  ]
  const directCosts = [
    { budget_item_id: 'b2500', amount: 629.75, status: 'approved' },
    { budget_item_id: 'b2600', amount: 13557.17, status: 'approved' },
  ]
  const purchaseOrders = [
    { budget_item_id: 'b2500', amount: 59030.71, status: 'issued' },
    { budget_item_id: 'b2600', amount: 166359.61, status: 'received' },
  ]
  // 6 approved billings, no SOV lines, total 437,803 (latest 129,512).
  const submissions = [129512, 80000, 75000, 60000, 50000, 43291].map((amount_billed, i) => ({ id: `bill${i}`, sub_id: 'sub-jc', company_name: 'JC Concreteworks', status: 'approved', amount_billed, retainage_held: 0 }))
  const billed = subBilledByLine({ contracts: [jc], submissions, billingLines: [] })
  const committed = itemId => committedForBudgetLine({ itemId, contracts: [jc], directCosts, purchaseOrders, billed })

  test('billed split by the contract allocations', () => {
    expect(billed.byLine).toEqual({ b2500: 102202.25, b2600: 335600.75 })
    expect(billed.byContract).toEqual({ jc: 437803 })
  })

  test('without billings: today’s numbers', () => {
    expect(cents(committedForBudgetLine({ itemId: 'b2500', contracts: [jc], directCosts, purchaseOrders }))).toBe(124660.46)
    expect(cents(committedForBudgetLine({ itemId: 'b2600', contracts: [jc], directCosts, purchaseOrders }))).toBe(393356.78)
  })

  // Prompt 114c: split with no overage line picked → lines keep the contract's own split;
  // the 159,363 is job level (see tests/prompt114c-overage-budget-line.test.js for the pick).
  test('no pick: committed 124,660.46 / 393,356.78; overage 159,363 not on a line', () => {
    expect(cents(committed('b2500'))).toBe(124660.46)
    expect(cents(committed('b2600'))).toBe(393356.78)
    expect(unassignedOverage({ contracts: [jc], billed }).total).toBe(159363)
  })

  test('contractsBilledOver → one entry, over 159,363', () => {
    const over = contractsBilledOver({ contracts: [jc], billed })
    expect(over).toHaveLength(1)
    expect(over[0]).toMatchObject({ revised: 278440, billed: 437803, over: 159363 })
    expect(over[0].contract.id).toBe('jc')
  })

  test('jobEacSummary rows carry subBilled / overBilled (0 with no pick)', () => {
    const before = jobEacSummary({ items, contracts: [jc], directCosts, purchaseOrders })
    const { rows } = jobEacSummary({ items, contracts: [jc], directCosts, purchaseOrders, billed })
    expect(rows[0].subBilled).toBe(102202.25)
    // Prompt 114c: no line picked → no overage on either row (was 37,202.25 / 122,160.75 spread).
    expect(rows[0].overBilled).toBe(0)
    expect(rows[1].overBilled).toBe(0)
    expect(cents(rows[0].committed)).toBe(124660.46)
    expect(cents(rows[0].autoEac)).toBe(124660.46)
    expect(before.rows[0].autoEac).toBe(124660.46)
    expect(before.rows[0].subBilled).toBe(0)
    expect(before.rows[0].overBilled).toBe(0)
    // Override 113,454 still wins (warning only on the page).
    expect(rows[0].eac).toBe(113454)
    expect(rows[0].eac).toBeLessThan(rows[0].committed)
  })
})

// ── /api/job-profit ─────────────────────────────────────────────────────────
const JOB = 'job-114'
function fixture() {
  return {
    jobs: [{ id: JOB, contract_value: 100000 }],
    budget_items: [{ id: 'b1', job_id: JOB, budget_amount: 10000, owner_amount: 10000, forecast_eac: null, cost_code: '0100', description: 'Framing' }],
    direct_costs: [],
    subcontracts: [{ id: 'sc1', job_id: JOB, sub_id: 'sub1', vendor_name: 'Alpha', budget_item_id: 'b1', budget_allocations: [], status: 'active', contract_value: 30000 }],
    subcontract_summary: [{ id: 'sc1', job_id: JOB, adjusted_contract_value: 30000 }],
    billing_submissions: [
      { id: 'x1', job_id: JOB, sub_id: 'sub1', company_name: 'Alpha', amount_billed: 45000, status: 'approved' },
      { id: 'x2', job_id: JOB, sub_id: 'sub1', company_name: 'Alpha', amount_billed: 99999, status: 'pending' },
    ],
    billing_sov_lines: [],
  }
}
const post = job_ids => jobProfit.POST(new Request('http://x/api/job-profit', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ job_ids }),
}))

describe('/api/job-profit counts sub billings past the contract', () => {
  beforeEach(() => {
    resetMockState(fixture())
    mockState.auth = { userId: 'o1', email: 'owner@nv.co', role: 'principal', error: null }
    jest.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => console.error.mockRestore())

  test('over-billed contract (no SOV lines) raises the EAC to the billed amount', async () => {
    const res = await post([JOB])
    expect(res.status).toBe(200)
    const { profits } = await res.json()
    expect(profits[JOB]).toMatchObject({ eac: 45000, projected_profit: 55000, unassigned_cost: 0 })
  })

  test('under-billed → unchanged (contract value)', async () => {
    mockState.db.billing_submissions[0].amount_billed = 12000
    const { profits } = await (await post([JOB])).json()
    expect(profits[JOB].eac).toBe(30000)
  })

  test('billed SOV lines are joined to the SOV line’s budget line', async () => {
    mockState.db.subcontract_sov_lines = [{ id: 'sv1', subcontract_id: 'sc1', budget_item_id: 'b1', scheduled_value: 30000 }]
    mockState.db.billing_sov_lines = [{ billing_submission_id: 'x1', sov_line_id: 'sv1', amount: 50000 }]
    const { profits } = await (await post([JOB])).json()
    expect(profits[JOB].eac).toBe(50000)
  })

  test('unlinked contract counts max(revised, billed)', async () => {
    mockState.db.subcontracts.push({ id: 'sc9', job_id: JOB, sub_id: 'sub9', vendor_name: 'Zulu', budget_item_id: null, budget_allocations: [], status: 'active', contract_value: 600 })
    mockState.db.billing_submissions.push({ id: 'x9', job_id: JOB, sub_id: 'sub9', company_name: 'Zulu', amount_billed: 900, status: 'approved' })
    const { profits } = await (await post([JOB])).json()
    expect(profits[JOB].unassigned_cost).toBe(900)
    expect(profits[JOB].eac).toBe(45000 + 900)
  })

  test.each(['billing_submissions', 'billing_sov_lines'])('%s table missing → degrades to no billings (200)', async table => {
    mockState.failSelect[table] = `Could not find the table 'public.${table}' in the schema cache`
    const res = await post([JOB])
    expect(res.status).toBe(200)
    const { profits } = await res.json()
    expect(profits[JOB].eac).toBe(table === 'billing_submissions' ? 30000 : 45000)
  })

  test('other billing read failure → 500, like the other reads', async () => {
    mockState.failSelect.billing_submissions = 'connection reset'
    const res = await post([JOB])
    expect(res.status).toBe(500)
  })
})

// ── job page source ─────────────────────────────────────────────────────────
describe('job page source', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'app/jobdetail/page.js'), 'utf8')

  test('budget tab loader calls loadBillingForJob', () => {
    const line = src.split('\n').find(l => l.includes("activeTab === 'budget'") && l.includes('loadBudgetItems'))
    expect(line).toMatch(/loadBillingForJob\(\)/)
  })

  test('billing line select carries the SOV line budget_item_id', () => {
    expect(src).toMatch(/subcontract_sov_lines\(subcontract_id, budget_item_id\)/)
  })

  test('committedForItem passes billed: subBilled; subBilled is declared before totalCommitted', () => {
    expect(src).toMatch(/contractCommitted, billed: subBilled/)
    expect(src.indexOf('const subBilled = subBilledByLine(')).toBeGreaterThan(0)
    expect(src.indexOf('const subBilled = subBilledByLine(')).toBeLessThan(src.indexOf('const totalCommitted = '))
    expect(src.indexOf('const billingAlloc = allocateJobBillings(')).toBeLessThan(src.indexOf('const subBilled = subBilledByLine('))
  })

  test('table header and PDF have "Billed to date"; grid widened by one column', () => {
    expect(src).toMatch(/>Billed to date<\/span>/)
    expect(src).toMatch(/<th class="right">Billed to date<\/th>/)
    expect(src).toMatch(/budgetTableHeader: \{ display: 'grid', gridTemplateColumns: '3fr 1fr 1fr 1fr 1fr 1fr 72px 130px'/)
    expect(src).toMatch(/budgetTableRow: \{ display: 'grid', gridTemplateColumns: '3fr 1fr 1fr 1fr 1fr 1fr 72px 130px'/)
  })

  test('red over-contract note, grey unplaced note, drill-down overage row, override note', () => {
    expect(src).toMatch(/billed \$\$\{fmtCents\(o\.billed\)\} vs \$\$\{fmtCents\(o\.revised\)\} contract \(\+\$\$\{fmtCents\(o\.over\)\}\)/)
    expect(src).toMatch(/of approved sub billings couldn't be matched to a budget line/)
    expect(src).toMatch(/Billed over contract: /)
    expect(src).toMatch(/Override is below committed \$/)
  })
})
