/**
 * Prompt 114c: a contract's billed-over-contract overage goes to ONE budget line — the
 * contract's only line, or (split contracts) the allocation the PM flagged overage_line: true.
 * Split with no valid pick, or no line at all → unassigned (job level, red, still counted).
 * Untied sub billings (sub has 2+ contracts, no SOV lines) past the sub's contracts → job level.
 * mock-db stands in for Supabase; nothing live.
 */
const fs = require('fs')
const path = require('path')
const { mockState, resetMockState } = require('./helpers/mock-db')

jest.mock('@supabase/supabase-js', () => require('./helpers/mock-db').supabaseModule)
jest.mock('../lib/server-auth', () => {
  const { mockState } = require('./helpers/mock-db')
  const PM = new Set(['principal', 'pm', 'apm', 'super', 'admin'])
  const SUB = new Set(['subcontractor', 'sub_estimator', 'sub_pm', 'sub_admin'])
  const unauth = () => ({ error: Response.json({ error: 'Unauthorized' }, { status: 401 }) })
  return {
    requireAuth: async () => mockState.auth || unauth(),
    requirePM: async () => (mockState.auth && PM.has(mockState.auth.role) ? mockState.auth : { error: Response.json({ error: 'Forbidden' }, { status: 403 }) }),
    isPM: r => PM.has(r),
    isSub: r => SUB.has(r),
  }
})
jest.mock('../lib/roles', () => {
  const actual = jest.requireActual('../lib/roles')
  const { mockState } = require('./helpers/mock-db')
  const deny = async () => (mockState.denyJob ? Response.json({ error: 'Not on this job' }, { status: 403 }) : null)
  return { ...actual, denyJob: jest.fn(deny), denyJobOf: jest.fn(deny) }
})
jest.mock('../lib/sub-access', () => ({ canAccessSubcontract: async () => true, ensureContractAssignment: async () => ({ ok: true }) }))
jest.mock('resend', () => ({ Resend: function Resend() { this.emails = { send: async () => ({ data: {}, error: null }) } } }))

const {
  subBilledByLine, committedForBudgetLine, contractOverage, overageLineFor, overageForLine,
  unassignedOverage, unplacedSubOverage, jobEacSummary, overContractWarning,
} = require('../lib/eac-forecast')
const subcontracts = require('../app/api/subcontracts/route')
const billingEntry = require('../app/api/billing-entry/route')
const jobProfit = require('../app/api/job-profit/route')

const cents = n => Math.round(n * 100) / 100
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8')
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)) }
const billsFor = (sub_id, amounts) => amounts.map((amount_billed, i) => ({ id: `${sub_id}-${i}`, sub_id, company_name: sub_id, status: 'approved', amount_billed }))

// ── The rule ────────────────────────────────────────────────────────────────
describe('overage rule', () => {
  const split = (extra = {}) => ({ id: 'c', sub_id: 's', vendor_name: 'Split Co', contract_value: 1000, budget_item_id: null, budget_allocations: [{ budget_item_id: 'b1', amount: 600 }, { budget_item_id: 'b2', amount: 400 }], ...extra })
  const billed = (c, amount) => subBilledByLine({ contracts: [c], submissions: billsFor(c.sub_id, [amount]) })

  test('single budget_item_id → all overage there', () => {
    const c = { id: 'c', sub_id: 's', contract_value: 1000, budget_item_id: 'b1', budget_allocations: [] }
    const b = billed(c, 1300)
    expect(contractOverage(c, [], b)).toBe(300)
    expect(overageLineFor(c)).toBe('b1')
    expect(overageForLine({ itemId: 'b1', contracts: [c], billed: b })).toBe(300)
    expect(unassignedOverage({ contracts: [c], billed: b })).toEqual({ total: 0, items: [] })
  })

  test('single allocation entry (one distinct line) → there', () => {
    expect(overageLineFor(split({ budget_allocations: [{ budget_item_id: 'b2', amount: 700 }, { budget_item_id: 'b2', amount: 300 }] }))).toBe('b2')
    const c = split({ budget_allocations: [{ budget_item_id: 'b2', amount: 1000 }] })
    const b = billed(c, 1250)
    expect(overageLineFor(c)).toBe('b2')
    expect(overageForLine({ itemId: 'b2', contracts: [c], billed: b })).toBe(250)
    expect(committedForBudgetLine({ itemId: 'b2', contracts: [c], billed: b })).toBe(1250)
  })

  test('split + flag → the flagged line takes the whole overage; the other keeps its share', () => {
    const c = split({ budget_allocations: [{ budget_item_id: 'b1', amount: 600 }, { budget_item_id: 'b2', amount: 400, overage_line: true }] })
    const b = billed(c, 1500)
    expect(overageLineFor(c)).toBe('b2')
    expect(committedForBudgetLine({ itemId: 'b1', contracts: [c], billed: b })).toBe(600)
    expect(committedForBudgetLine({ itemId: 'b2', contracts: [c], billed: b })).toBe(900)
    expect(unassignedOverage({ contracts: [c], billed: b }).total).toBe(0)
  })

  test('split, no flag → unassigned (split)', () => {
    const c = split()
    const b = billed(c, 1500)
    expect(overageLineFor(c)).toBeNull()
    expect(overageForLine({ itemId: 'b1', contracts: [c], billed: b })).toBe(0)
    expect(overageForLine({ itemId: 'b2', contracts: [c], billed: b })).toBe(0)
    const un = unassignedOverage({ contracts: [c], billed: b })
    expect(un.total).toBe(500)
    expect(un.items).toEqual([{ contract: c, over: 500, lines: ['b1', 'b2'], reason: 'split' }])
  })

  test('invalid flag (line not in the allocations) → unassigned', () => {
    const c = split({ budget_allocations: [{ budget_item_id: 'b1', amount: 600 }, { budget_item_id: 'b2', amount: 400 }, { budget_item_id: null, amount: 0, overage_line: true }] })
    expect(overageLineFor(c)).toBeNull()
    expect(unassignedOverage({ contracts: [c], billed: billed(c, 1500) }).total).toBe(500)
  })

  test('first flagged entry wins when several are flagged', () => {
    const c = split({ budget_allocations: [{ budget_item_id: 'b1', amount: 600, overage_line: true }, { budget_item_id: 'b2', amount: 400, overage_line: true }] })
    expect(overageLineFor(c)).toBe('b1')
  })

  test('no line → unassigned (no_line)', () => {
    const c = { id: 'c', sub_id: 's', contract_value: 1000, budget_item_id: null, budget_allocations: [] }
    const un = unassignedOverage({ contracts: [c], billed: billed(c, 1200) })
    expect(un.items).toEqual([{ contract: c, over: 200, lines: [], reason: 'no_line' }])
  })

  test('under (or at) the contract → 0 everywhere', () => {
    const c = split()
    for (const amt of [400, 1000]) {
      const b = billed(c, amt)
      expect(contractOverage(c, [], b)).toBe(0)
      expect(overageForLine({ itemId: 'b1', contracts: [c], billed: b })).toBe(0)
      expect(unassignedOverage({ contracts: [c], billed: b }).total).toBe(0)
    }
  })

  test('approved COs and adjusted_contract_value set the revised value', () => {
    const c = { id: 'c', sub_id: 's', contract_value: 1000, budget_item_id: 'b1' }
    const b = billed(c, 1500)
    expect(contractOverage(c, [{ subcontract_id: 'c', status: 'approved', amount: 200 }], b)).toBe(300)
    expect(contractOverage({ ...c, adjusted_contract_value: 1400 }, [], b)).toBe(100)
  })
})

// ── JC Concreteworks fixture (job 7545, live 11/30 numbers) ─────────────────
describe('JC Concreteworks 7545 fixture', () => {
  const SLAB = 'b2500', PAVING = '3ae72dfd'
  const jcAllocs = flag => [{ budget_item_id: SLAB, amount: 65000 }, { budget_item_id: PAVING, amount: 213440, ...(flag ? { overage_line: true } : {}) }]
  const jc = flag => ({ id: '16d36e92', sub_id: 'sub-jc', vendor_name: 'JC Concreteworks', contract_value: 278440, adjusted_contract_value: 278440, budget_item_id: null, budget_allocations: jcAllocs(flag) })
  const items = [
    { id: SLAB, cost_code: '2500-4', description: 'Slab', budget_amount: 124660.46, owner_amount: null, forecast_eac: null },
    { id: PAVING, cost_code: '2600-4', description: 'Paving', budget_amount: 515235.49, owner_amount: null, forecast_eac: null },
  ]
  const directCosts = [{ budget_item_id: SLAB, amount: 629.75, status: 'approved' }, { budget_item_id: PAVING, amount: 13557.17, status: 'approved' }]
  const purchaseOrders = [{ budget_item_id: SLAB, amount: 59030.71, status: 'issued' }, { budget_item_id: PAVING, amount: 166359.61, status: 'received' }]
  const submissions = billsFor('sub-jc', [129512, 80000, 75000, 60000, 50000, 43291])
  const run = flag => {
    const contracts = [jc(flag)]
    const billed = subBilledByLine({ contracts, submissions })
    const line = id => cents(committedForBudgetLine({ itemId: id, contracts, directCosts, purchaseOrders, billed }))
    const un = unassignedOverage({ contracts, billed })
    return { billed, contracts, slab: line(SLAB), paving: line(PAVING), unassigned: un.total, total: cents(line(SLAB) + line(PAVING) + un.total) }
  }

  test('before the pick: 124,660.46 / 393,356.78, 159,363 unassigned, total 677,380.24', () => {
    const r = run(false)
    expect(r.slab).toBe(124660.46)
    expect(r.paving).toBe(393356.78)
    expect(r.unassigned).toBe(159363)
    expect(r.total).toBe(677380.24)
    expect(r.billed.byContract['16d36e92']).toBe(437803)
  })

  test('after flagging paving: 124,660.46 / 552,719.78 (−37,484.29), 0 unassigned, same total', () => {
    const r = run(true)
    expect(r.slab).toBe(124660.46)
    expect(r.paving).toBe(552719.78)
    expect(cents(515235.49 - r.paving)).toBe(-37484.29)
    expect(cents(124660.46 - r.slab)).toBe(0)
    expect(r.unassigned).toBe(0)
    expect(r.total).toBe(677380.24)
  })

  test('jobEacSummary: unassignedOverage in costEac before the pick; on the paving row after', () => {
    const before = jobEacSummary({ items, contracts: [jc(false)], directCosts, purchaseOrders, billed: run(false).billed, submissions })
    expect(before.totals.unassignedOverage).toBe(159363)
    expect(before.unassigned.items).toHaveLength(1)
    expect(before.rows.map(r => r.overBilled)).toEqual([0, 0])
    const after = jobEacSummary({ items, contracts: [jc(true)], directCosts, purchaseOrders, billed: run(true).billed, submissions })
    expect(after.totals.unassignedOverage).toBe(0)
    expect(after.rows[1].overBilled).toBe(159363)
    expect(cents(after.rows[1].autoEac)).toBe(552719.78)
    // Before: lines at budget (124,660.46 + 515,235.49) + 159,363 job level.
    expect(cents(before.totals.costEac)).toBe(cents(124660.46 + 515235.49 + 159363))
    expect(cents(after.totals.costEac)).toBe(cents(124660.46 + 552719.78))
    expect(cents(before.totals.variance)).toBe(-159363)
    expect(cents(after.totals.variance)).toBe(-37484.29)
  })

  test('overContractWarning: needsLine before the pick, overageLine after', () => {
    const subs = submissions.map((s, i) => (i === 0 ? { ...s, status: 'pending' } : s))
    const w = overContractWarning({ contracts: [jc(false)], submissions: subs, submissionId: subs[0].id })
    expect(w.contracts[0]).toMatchObject({ needsLine: true, overageLine: null, lines: [SLAB, PAVING] })
    expect(w.message).toMatch(/Saved anyway\. Pick a budget line for the overage\.$/)
    const w2 = overContractWarning({ contracts: [jc(true)], submissions: subs, submissionId: subs[0].id })
    expect(w2.contracts[0]).toMatchObject({ needsLine: false, overageLine: PAVING })
    expect(w2.message).toMatch(/Saved anyway\.$/)
  })
})

// ── Untied sub billings (Clarksville 7553 style) ────────────────────────────
describe('unplacedSubOverage', () => {
  const c1 = { id: 'k1', sub_id: 'sub-jc', vendor_name: 'JC Concreteworks', contract_value: 73000, budget_item_id: 'b1', budget_allocations: [] }
  const c2 = { id: 'k2', sub_id: 'sub-jc', vendor_name: 'JC Concreteworks', contract_value: 346970.25, budget_item_id: 'b2', budget_allocations: [] }
  const amounts = [48000, 48000, 48000, 48000, 48000, 48000, 48000, 48000, 48000, 56415.5]
  const submissions = billsFor('sub-jc', amounts).map(s => ({ ...s, company_name: 'JC Concreteworks' }))

  test('2 contracts, 10 untied approved billings 488,415.50 → +68,445.25 at job level', () => {
    const out = unplacedSubOverage({ contracts: [c1, c2], submissions })
    expect(out).toEqual([{ name: 'JC Concreteworks', billed: 488415.5, contractsTotal: 419970.25, over: 68445.25 }])
    const billed = subBilledByLine({ contracts: [c1, c2], submissions })
    expect(billed.unplaced).toBe(488415.5)
    const { totals } = jobEacSummary({ items: [{ id: 'b1', budget_amount: 0 }, { id: 'b2', budget_amount: 0 }], contracts: [c1, c2], billed, submissions })
    expect(totals.unassignedOverage).toBe(68445.25)
  })

  test('tied billings use up their contract first; no double count with contract overage', () => {
    // k1 billed 100,000 via its SOV line (27,000 over, counted on the contract); 400,000 untied
    // only has k2's room (346,970.25) → 53,029.75 more.
    const sub = [...submissions.slice(0, 0), { id: 't1', sub_id: 'sub-jc', status: 'approved', amount_billed: 100000 }, { id: 'u1', sub_id: 'sub-jc', status: 'approved', amount_billed: 400000 }]
    const billingLines = [{ billing_submission_id: 't1', sov_line_id: 'sv1', amount: 100000, subcontract_sov_lines: { subcontract_id: 'k1', budget_item_id: 'b1' } }]
    const out = unplacedSubOverage({ contracts: [c1, c2], submissions: sub, billingLines })
    expect(out[0].over).toBe(53029.75)
    const billed = subBilledByLine({ contracts: [c1, c2], submissions: sub, billingLines })
    expect(contractOverage(c1, [], billed)).toBe(27000)
  })

  test('under the sub’s contracts, or no matching contract → nothing', () => {
    expect(unplacedSubOverage({ contracts: [c1, c2], submissions: submissions.slice(0, 5) })).toEqual([])
    expect(unplacedSubOverage({ contracts: [c1, c2], submissions: [{ id: 'z', sub_id: 'nobody', company_name: 'Nobody', status: 'approved', amount_billed: 9e6 }] })).toEqual([])
  })
})

// ── PUT /api/subcontracts overage_line_budget_item_id ───────────────────────
const J1 = 'job-1', J2 = 'job-2'
const ALLOCS = [{ budget_item_id: 'b1', amount: 65000, note: 'slab' }, { budget_item_id: 'b2', amount: 213440 }]
function seedSub(extra = {}) {
  resetMockState({
    jobs: [{ id: J1 }, { id: J2 }],
    profiles: [{ id: 'pm1', full_name: 'Pat PM' }],
    budget_items: [
      { id: 'b1', job_id: J1, cost_code: '2500-4', description: 'Slab' },
      { id: 'b2', job_id: J1, cost_code: '2600-4', description: 'Paving' },
      { id: 'bx', job_id: J2, cost_code: '9999', description: 'Other job' },
    ],
    subcontracts: [
      { id: 'sc', job_id: J1, vendor_name: 'JC Concreteworks', contract_value: 278440, description: 'Concrete', special_terms: null, status: 'active', signed_at: null, signed_contract_url: null, budget_item_id: null, budget_allocations: ALLOCS.map(a => ({ ...a })), ...extra },
      { id: 'one', job_id: J1, vendor_name: 'Solo', contract_value: 100, description: 'x', status: 'active', budget_item_id: 'b1', budget_allocations: [{ budget_item_id: 'b1', amount: 100 }] },
    ],
    signing_requests: [],
    change_log: [],
  })
  mockState.auth = { userId: 'pm1', email: 'pm@nv.test', role: 'pm', error: null }
  mockState.denyJob = false
}
const put = body => subcontracts.PUT(new Request('http://x/api/subcontracts', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))
const row = id => mockState.db.subcontracts.find(r => r.id === id)
const writes = () => mockState.calls.filter(c => c.table === 'subcontracts' && c.op === 'update')

describe('PUT /api/subcontracts overage_line_budget_item_id', () => {
  beforeEach(() => seedSub())

  test('PM on the job → 200; only that entry flagged; other keys/amounts unchanged; one change_log row', async () => {
    const res = await put({ id: 'sc', overage_line_budget_item_id: 'b2' })
    expect(res.status).toBe(200)
    expect(row('sc').budget_allocations).toEqual([{ budget_item_id: 'b1', amount: 65000, note: 'slab' }, { budget_item_id: 'b2', amount: 213440, overage_line: true }])
    expect(row('sc').budget_item_id).toBeNull()
    expect(row('sc').contract_value).toBe(278440)
    await flush()
    expect(mockState.db.change_log).toHaveLength(1)
    expect(mockState.db.change_log[0]).toMatchObject({ entity_type: 'subcontract', entity_id: 'sc', field_name: 'overage_line', old_value: 'None', new_value: '2600-4 Paving', changed_by: 'pm1', note: 'Over-contract billing goes to 2600-4 Paving — JC Concreteworks' })
  })

  test('moving the pick clears the old flag', async () => {
    seedSub({ budget_allocations: [{ budget_item_id: 'b1', amount: 65000, overage_line: true }, { budget_item_id: 'b2', amount: 213440 }] })
    expect((await put({ id: 'sc', overage_line_budget_item_id: 'b2' })).status).toBe(200)
    expect(row('sc').budget_allocations).toEqual([{ budget_item_id: 'b1', amount: 65000 }, { budget_item_id: 'b2', amount: 213440, overage_line: true }])
    await flush()
    expect(mockState.db.change_log[0]).toMatchObject({ old_value: '2500-4 Slab', new_value: '2600-4 Paving' })
  })

  test('PM not on the job → 403, no write', async () => {
    mockState.denyJob = true
    expect((await put({ id: 'sc', overage_line_budget_item_id: 'b2' })).status).toBe(403)
    expect(writes()).toHaveLength(0)
  })

  test('non-PM (field role) → 403, no write', async () => {
    mockState.auth = { userId: 'f1', email: 'f@nv.test', role: 'field', error: null }
    expect((await put({ id: 'sc', overage_line_budget_item_id: 'b2' })).status).toBe(403)
    expect(writes()).toHaveLength(0)
  })

  test('line not in the contract’s allocations → 400', async () => {
    const res = await put({ id: 'sc', overage_line_budget_item_id: 'b9' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/isn't in this contract's budget split/)
    expect(writes()).toHaveLength(0)
  })

  test('budget item on another job → 400', async () => {
    seedSub({ budget_allocations: [{ budget_item_id: 'b1', amount: 1 }, { budget_item_id: 'bx', amount: 1 }] })
    const res = await put({ id: 'sc', overage_line_budget_item_id: 'bx' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/isn't on this contract's job/)
    expect(writes()).toHaveLength(0)
  })

  test('single-line contract → 400', async () => {
    const res = await put({ id: 'one', overage_line_budget_item_id: 'b1' })
    expect(res.status).toBe(400)
    expect(writes()).toHaveLength(0)
  })

  test('no saved split → 400 "Set this contract\'s budget split first."', async () => {
    seedSub({ budget_allocations: [] })
    const res = await put({ id: 'sc', overage_line_budget_item_id: 'b1' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("Set this contract's budget split first.")
  })

  test('null clears the flag', async () => {
    seedSub({ budget_allocations: [{ budget_item_id: 'b1', amount: 65000 }, { budget_item_id: 'b2', amount: 213440, overage_line: true }] })
    expect((await put({ id: 'sc', overage_line_budget_item_id: null })).status).toBe(200)
    expect(row('sc').budget_allocations).toEqual([{ budget_item_id: 'b1', amount: 65000 }, { budget_item_id: 'b2', amount: 213440 }])
    await flush()
    expect(mockState.db.change_log[0]).toMatchObject({ old_value: '2600-4 Paving', new_value: 'None' })
  })

  test('signed contract → allowed (not a contract term)', async () => {
    seedSub({ signed_at: '2026-10-01T00:00:00Z', status: 'signed' })
    expect((await put({ id: 'sc', overage_line_budget_item_id: 'b1' })).status).toBe(200)
    expect(row('sc').budget_allocations[0].overage_line).toBe(true)
  })

  test('with budget_allocations in the same PUT → applied to (and validated against) the new array', async () => {
    const next = [{ budget_item_id: 'b2', amount: 200000 }, { budget_item_id: 'b1', amount: 78440 }]
    expect((await put({ id: 'sc', budget_allocations: next, overage_line_budget_item_id: 'b1' })).status).toBe(200)
    expect(row('sc').budget_allocations).toEqual([{ budget_item_id: 'b2', amount: 200000 }, { budget_item_id: 'b1', amount: 78440, overage_line: true }])
    seedSub()
    expect((await put({ id: 'sc', budget_allocations: [{ budget_item_id: 'b1', amount: 5 }], overage_line_budget_item_id: 'b1' })).status).toBe(400)
  })
})

// ── /api/billing-entry overContractNeedsLine ────────────────────────────────
const SPLIT = { id: 'c1', job_id: J1, sub_id: 'u1', vendor_name: 'Acme Concrete', description: null, budget_item_id: null, budget_allocations: [{ budget_item_id: 'b1', amount: 600 }, { budget_item_id: 'b2', amount: 400 }], contract_value: 1000 }
function seedBilling(contract = SPLIT) {
  resetMockState({
    jobs: [{ id: J1, job_number: '100', project_name: 'Job One' }],
    profiles: [{ id: 'u1', full_name: 'Sam Sub', company_id: 'c1' }, { id: 'pm1', full_name: 'Pat PM' }],
    budget_items: [{ id: 'b1', job_id: J1, cost_code: '2500-4', description: 'Slab' }, { id: 'b2', job_id: J1, cost_code: '2600-4', description: 'Paving' }],
    subcontracts: [{ ...contract }],
    subcontract_summary: [{ id: 'c1', job_id: J1, adjusted_contract_value: 1000 }],
    change_orders: [],
    billing_submissions: [{ id: 'p1', job_id: J1, sub_id: 'u1', company_name: 'Acme Concrete', amount_billed: 800, status: 'approved', draw_request_id: null }],
    billing_sov_lines: [],
    change_log: [],
    draw_requests: [],
  })
  mockState.authUsers = [{ id: 'u1', email: 'me@acme.test' }]
  mockState.auth = { userId: 'pm1', email: 'pm@nv.test', role: 'pm', error: null }
}
const postBilling = () => billingEntry.POST(new Request('http://x/api/billing-entry', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer t' },
  body: JSON.stringify({ job_id: J1, company_name: 'Acme Concrete', sub_id: 'u1', amount_billed: 300, status: 'pending' }),
}))

describe('billing-entry overContractNeedsLine', () => {
  test('over + split, no flag → overContractNeedsLine with line labels', async () => {
    seedBilling()
    const res = await postBilling()
    expect(res.status).toBe(200)
    const out = await res.json()
    expect(out.overContractWarning).toMatch(/Pick a budget line for the overage\.$/)
    expect(out.overContractNeedsLine).toEqual([{
      subcontract_id: 'c1', name: 'Acme Concrete', over: 100,
      lines: [{ budget_item_id: 'b1', label: '2500-4 Slab' }, { budget_item_id: 'b2', label: '2600-4 Paving' }],
    }])
  })

  test('flagged → no overContractNeedsLine (warning still there)', async () => {
    seedBilling({ ...SPLIT, budget_allocations: [{ budget_item_id: 'b1', amount: 600 }, { budget_item_id: 'b2', amount: 400, overage_line: true }] })
    const out = await (await postBilling()).json()
    expect(out.overContractWarning).toMatch(/Saved anyway\.$/)
    expect(out.overContractNeedsLine).toBeUndefined()
  })

  test('budget_items read error → still 200, saved (fail-open)', async () => {
    seedBilling()
    mockState.failSelect.budget_items = 'boom'
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
    const res = await postBilling()
    expect(res.status).toBe(200)
    expect((await res.json()).ok).toBe(true)
    expect(mockState.calls.filter(c => c.table === 'billing_submissions' && c.op === 'insert')).toHaveLength(1)
    spy.mockRestore()
  })
})

// ── /api/job-profit ─────────────────────────────────────────────────────────
const JP = 'job-114c'
function seedProfit(allocs) {
  resetMockState({
    jobs: [{ id: JP, contract_value: 200000 }],
    budget_items: [
      { id: 'b1', job_id: JP, budget_amount: 40000, owner_amount: 40000, forecast_eac: null, cost_code: '0100', description: 'A' },
      { id: 'b2', job_id: JP, budget_amount: 10000, owner_amount: 10000, forecast_eac: null, cost_code: '0200', description: 'B' },
    ],
    direct_costs: [],
    subcontracts: [{ id: 'sc1', job_id: JP, sub_id: 'sub1', vendor_name: 'Alpha', budget_item_id: null, budget_allocations: allocs, status: 'active', contract_value: 30000 }],
    subcontract_summary: [{ id: 'sc1', job_id: JP, adjusted_contract_value: 30000 }],
    billing_submissions: [{ id: 'x1', job_id: JP, sub_id: 'sub1', company_name: 'Alpha', amount_billed: 45000, status: 'approved' }],
    billing_sov_lines: [],
  })
  mockState.auth = { userId: 'o1', email: 'owner@nv.co', role: 'principal', error: null }
}
const postProfit = async () => (await (await jobProfit.POST(new Request('http://x/api/job-profit', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ job_ids: [JP] }),
}))).json()).profits[JP]

describe('/api/job-profit with the 114c rule', () => {
  beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}))
  afterEach(() => console.error.mockRestore())

  test('split, no pick → the 15,000 overage raises totalEac at job level', async () => {
    // Lines: b1 max(40,000, 15,000) + b2 max(10,000, 15,000) = 55,000, + 15,000 unassigned.
    seedProfit([{ budget_item_id: 'b1', amount: 15000 }, { budget_item_id: 'b2', amount: 15000 }])
    expect((await postProfit()).eac).toBe(70000)
  })

  test('flagged → on the line (absorbed by its budget headroom), no double count', async () => {
    // b1 max(40,000, 15,000 + 15,000) + b2 15,000 = 55,000; nothing at job level.
    seedProfit([{ budget_item_id: 'b1', amount: 15000, overage_line: true }, { budget_item_id: 'b2', amount: 15000 }])
    expect((await postProfit()).eac).toBe(55000)
  })

  test('unlinked contract: counted once at max(revised, billed)', async () => {
    seedProfit([{ budget_item_id: 'b1', amount: 15000, overage_line: true }, { budget_item_id: 'b2', amount: 15000 }])
    mockState.db.subcontracts.push({ id: 'sc9', job_id: JP, sub_id: 'sub9', vendor_name: 'Zulu', budget_item_id: null, budget_allocations: [], status: 'active', contract_value: 600 })
    mockState.db.billing_submissions.push({ id: 'x9', job_id: JP, sub_id: 'sub9', company_name: 'Zulu', amount_billed: 900, status: 'approved' })
    const p = await postProfit()
    expect(p.unassigned_cost).toBe(900)
    expect(p.eac).toBe(55000 + 900)
  })
})

// ── Source checks ───────────────────────────────────────────────────────────
describe('page sources', () => {
  const job = read('app/jobdetail/page.js')
  const res = read('app/residentialjobdetail/page.js')
  const picker = read('app/components/OverageLinePicker.js')

  test('picker component: PUT overage_line_budget_item_id, label, PM-only, split-first message', () => {
    expect(picker).toContain("jsonInit('PUT', { id: contractId, overage_line_budget_item_id: pick || null })")
    expect(picker).toContain('Overage ${fmt(over)} goes to:')
    expect(picker).toContain('if (!canEdit) return null')
    expect(picker).toContain('Set this contract&apos;s budget split first.')
  })

  test('commercial: picker on the contract card (with "Counted on" for single lines) and in the budget notes', () => {
    expect(job).toContain("import OverageLinePicker from '../components/OverageLinePicker'")
    const card = job.slice(job.indexOf('Billed ${fmtCents(contractApproved)} — ${fmtCents(-contractRemaining)}'), job.indexOf('Billed ${fmtCents(contractApproved)} — ${fmtCents(-contractRemaining)}') + 2500)
    expect(card).toContain('<OverageLinePicker')
    expect(card).toContain('Counted on {budgetLineLabel(overLine)}')
    const notes = job.slice(job.indexOf('overage not on a budget line (counted in the totals)'), job.indexOf('overage not on a budget line (counted in the totals)') + 2500)
    expect(notes).toContain('<OverageLinePicker')
    expect(job).toContain("billings aren't tied to a contract — split them by contract / SOV to place them")
  })

  test('commercial: totals include the unassigned overage; table + PDF "Not on a budget line" row', () => {
    expect(job).toContain('const totalCommitted = budgetItems.reduce((a, b) => a + committedForItem(b.id), 0) + totalUnassignedOverage')
    expect(job).toContain("`Not on a budget line${overageUnassigned.items.some(i => i.reason === 'no_line') ? ' (incl. contracts with no budget line)' : ''}`")
    expect(job).toContain('{unassignedRowLabel}</div>')
    expect(job).toContain('${escapeHtml(unassignedRowLabel)}</td>')
    expect(job).toContain('Includes ${fmtCents(T.unassignedOverage)} overage not on a budget line')
  })

  test('commercial: modal after each of the three billing alerts, with "Decide later"', () => {
    expect(job.match(/if \(result\.overContractWarning\) alert\(result\.overContractWarning\)\n\s*\/\/ Prompt 114c[^\n]*\n\s*if \(result\.overContractNeedsLine\?\.length\) setOverageNeedsLine\(result\.overContractNeedsLine\)/g)).toHaveLength(2)
    expect(job).toMatch(/if \(r\.ok && r\.data\?\.overContractWarning\) alert\(r\.data\.overContractWarning\)\n\s*\/\/ Prompt 114c[^\n]*\n\s*if \(r\.ok && r\.data\?\.overContractNeedsLine\?\.length\) setOverageNeedsLine\(r\.data\.overContractNeedsLine\)/)
    expect(job).toContain('Decide later')
  })

  test('residential: rows via overageForLine, total adds unassigned, red lines + picker', () => {
    expect(res).toContain('overageForLine({ itemId, contracts, subCOs, billed })')
    expect(res).toContain('resUnassignedOverage(billed, alloc).total')
    expect(res).toContain('<OverageLinePicker')
    expect(res).toContain('canEdit={canPM}')
    expect(res).not.toContain('overBilledForLine')
  })

  test('overBilledForLine is gone', () => {
    expect(require('../lib/eac-forecast').overBilledForLine).toBeUndefined()
    expect(job).not.toContain('overBilledForLine')
  })
})
