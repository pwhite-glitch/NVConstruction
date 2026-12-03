/**
 * Prompt 114b: over-contract heads-ups (warnings only — nothing is blocked).
 * - overContractWarning (lib/eac-forecast): the billing being saved counts as approved; other
 *   billings only when approved; only contracts this billing is on; rejected → null.
 * - /api/billing-entry: PM POST / PATCH (amount change or approve) return overContractWarning;
 *   a read error never changes the response; sub POST and unrelated PATCHes do no extra reads.
 * - Source checks: job-page alerts, contract-card note, residential budget tab.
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
jest.mock('../lib/roles', () => ({ denyJob: jest.fn(async () => null), denyJobOf: jest.fn(async () => null) }))
jest.mock('resend', () => ({ Resend: function Resend() { this.emails = { send: async () => ({ data: {}, error: null }) } } }))

const { overContractWarning } = require('../lib/eac-forecast')
const billingEntry = require('../app/api/billing-entry/route')

const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8')

// ── overContractWarning ─────────────────────────────────────────────────────
describe('overContractWarning', () => {
  const c1 = { id: 'c1', sub_id: 's1', vendor_name: 'Acme Electric', contract_value: 1000, budget_item_id: 'b1' }
  const c2 = { id: 'c2', sub_id: 's2', vendor_name: 'Bolt Plumbing', contract_value: 500, budget_item_id: 'b2' }
  const bill = (id, sub_id, amount_billed, status) => ({ id, sub_id, company_name: '', amount_billed, status })

  test('pending target counts as approved', () => {
    const w = overContractWarning({ contracts: [c1], submissions: [bill('a', 's1', 800, 'approved'), bill('t', 's1', 300, 'pending')], submissionId: 't' })
    expect(w.message).toBe('Heads up: Acme Electric would be billed $1,100 vs $1,000 contract (+$100). Saved anyway.')
    // Prompt 114c: each contract also says where its overage goes.
    expect(w.contracts).toEqual([{ id: 'c1', name: 'Acme Electric', revised: 1000, billed: 1100, over: 100, overageLine: 'b1', needsLine: false, lines: ['b1'] }])
  })

  test('other pending billings are ignored', () => {
    const subs = [bill('a', 's1', 800, 'approved'), bill('p', 's1', 900, 'pending'), bill('t', 's1', 100, 'pending')]
    expect(overContractWarning({ contracts: [c1], submissions: subs, submissionId: 't' })).toBeNull()
  })

  test('under (or exactly at) the contract → null', () => {
    expect(overContractWarning({ contracts: [c1], submissions: [bill('t', 's1', 1000, 'approved')], submissionId: 't' })).toBeNull()
    expect(overContractWarning({ contracts: [c1], submissions: [bill('t', 's1', 400, 'pending')], submissionId: 't' })).toBeNull()
  })

  test('rejected (or unknown) target → null', () => {
    expect(overContractWarning({ contracts: [c1], submissions: [bill('t', 's1', 5000, 'rejected')], submissionId: 't' })).toBeNull()
    expect(overContractWarning({ contracts: [c1], submissions: [bill('t', 's1', 5000, 'pending')], submissionId: 'nope' })).toBeNull()
  })

  test('approved COs raise the contract', () => {
    const subCOs = [{ subcontract_id: 'c1', status: 'approved', amount: 200 }, { subcontract_id: 'c1', status: 'pending', amount: 5000 }]
    expect(overContractWarning({ contracts: [c1], subCOs, submissions: [bill('t', 's1', 1100, 'pending')], submissionId: 't' })).toBeNull()
  })

  test('only contracts this billing is on', () => {
    // c2 is already over from its own approved billing; the c1 billing under → null.
    const subs = [bill('x', 's2', 900, 'approved'), bill('t', 's1', 100, 'pending')]
    expect(overContractWarning({ contracts: [c1, c2], submissions: subs, submissionId: 't' })).toBeNull()
    // The c2 billing itself → only c2 reported.
    const w = overContractWarning({ contracts: [c1, c2], submissions: [...subs, bill('t2', 's2', 10, 'pending'), bill('y', 's1', 5000, 'approved')], submissionId: 't2' })
    expect(w.contracts.map(c => c.id)).toEqual(['c2'])
  })

  test('SOV-line billing: contracts come from its lines; one sentence per contract', () => {
    const subs = [{ id: 't', sub_id: 'zz', company_name: 'Mixed', amount_billed: 1700, status: 'pending' }]
    const billingLines = [
      { billing_submission_id: 't', sov_line_id: 'l1', amount: 1100, subcontract_sov_lines: { subcontract_id: 'c1', budget_item_id: 'b1' } },
      { billing_submission_id: 't', sov_line_id: 'l2', amount: 600, subcontract_sov_lines: { subcontract_id: 'c2', budget_item_id: 'b2' } },
    ]
    const w = overContractWarning({ contracts: [c1, c2], submissions: subs, billingLines, submissionId: 't' })
    expect(w.message).toBe('Heads up: Acme Electric would be billed $1,100 vs $1,000 contract (+$100). Heads up: Bolt Plumbing would be billed $600 vs $500 contract (+$100). Saved anyway.')
  })

  test('JC Concreteworks numbers → +$159,363', () => {
    const jc = {
      id: 'jc', sub_id: 'sub-jc', vendor_name: 'JC Concreteworks', contract_value: 278440, adjusted_contract_value: 278440,
      budget_item_id: null, budget_allocations: [{ budget_item_id: 'b2500', amount: 65000 }, { budget_item_id: 'b2600', amount: 213440 }],
    }
    const subs = [80000, 75000, 60000, 50000, 43291].map((amount_billed, i) => ({ id: `bill${i}`, sub_id: 'sub-jc', company_name: 'JC Concreteworks', status: 'approved', amount_billed }))
    subs.push({ id: 'latest', sub_id: 'sub-jc', company_name: 'JC Concreteworks', status: 'pending', amount_billed: 129512 })
    const w = overContractWarning({ contracts: [jc], submissions: subs, submissionId: 'latest' })
    // Prompt 114c: split over two lines with no pick → asks for a line.
    expect(w.message).toBe('Heads up: JC Concreteworks would be billed $437,803 vs $278,440 contract (+$159,363). Saved anyway. Pick a budget line for the overage.')
  })
})

// ── /api/billing-entry ──────────────────────────────────────────────────────
const J1 = 'job-1'
const CONTRACT = { id: 'c1', job_id: J1, sub_id: 'u1', vendor_name: 'Acme Electric', description: null, budget_item_id: 'b1', budget_allocations: [], contract_value: 1000 }
const PRIOR = { id: 'p1', job_id: J1, sub_id: 'u1', company_name: 'Acme Electric', amount_billed: 800, status: 'approved', draw_request_id: null }
const req = (method, body) => new Request('http://x/api/billing-entry', {
  method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer t' }, body: JSON.stringify(body),
})
const asPM = () => { mockState.auth = { userId: 'pm1', email: 'pm@nv.test', role: 'pm', error: null } }
const asSub = () => { mockState.auth = { userId: 'u1', email: 'me@acme.test', role: 'subcontractor', error: null } }
const WARNING_TABLES = ['subcontracts', 'subcontract_summary', 'change_orders', 'billing_sov_lines']
let reads
function seed(extraBills = []) {
  resetMockState({
    jobs: [{ id: J1, job_number: '100', project_name: 'Job One' }],
    profiles: [{ id: 'u1', full_name: 'Sam Sub', company_id: 'c1' }, { id: 'pm1', full_name: 'Pat PM' }],
    subcontracts: [{ ...CONTRACT }],
    subcontract_summary: [{ id: 'c1', job_id: J1, adjusted_contract_value: 1000 }],
    change_orders: [],
    billing_submissions: [{ ...PRIOR }, ...extraBills],
    billing_sov_lines: [],
    change_log: [],
    draw_requests: [],
  })
  mockState.authUsers = [{ id: 'u1', email: 'me@acme.test' }]
  // Count table reads by the warning (the mock's match() reads mockState.db[table]).
  reads = {}
  const db = mockState.db
  mockState.db = new Proxy(db, { get: (t, k) => { if (typeof k === 'string') reads[k] = (reads[k] || 0) + 1; return t[k] } })
}
const warningReads = () => WARNING_TABLES.reduce((a, t) => a + (reads[t] || 0), 0)
const post = extra => billingEntry.POST(req('POST', { job_id: J1, company_name: 'Acme Electric', sub_id: 'u1', amount_billed: 300, ...extra }))
const patch = body => billingEntry.PATCH(req('PATCH', body))

beforeEach(() => { seed(); mockState.auth = null })

describe('billing-entry POST', () => {
  test('PM entry past the contract → 200 + overContractWarning', async () => {
    asPM()
    const res = await post({ status: 'pending' })
    expect(res.status).toBe(200)
    const out = await res.json()
    expect(out.ok).toBe(true)
    expect(out.overContractWarning).toBe('Heads up: Acme Electric would be billed $1,100 vs $1,000 contract (+$100). Saved anyway.')
    expect(warningReads()).toBeGreaterThan(0) // the read counter works
  })

  test('PM entry under the contract → no field', async () => {
    asPM()
    const out = await (await post({ amount_billed: 150 })).json()
    expect(out).toEqual({ ok: true })
  })

  test('read error in the warning → still 200, saved, no field', async () => {
    asPM()
    mockState.failSelect.subcontract_summary = 'boom'
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
    const res = await post({})
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(mockState.calls.filter(c => c.table === 'billing_submissions' && c.op === 'insert')).toHaveLength(1)
    expect(spy).toHaveBeenCalledWith('[billing-entry] over-contract warning', expect.stringContaining('boom'))
    spy.mockRestore()
  })

  test('sub POST → no field, no warning reads', async () => {
    asSub()
    const res = await post({})
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(warningReads()).toBe(0)
  })
})

describe('billing-entry PATCH', () => {
  test('PM raises a pending amount past the contract → field', async () => {
    seed([{ id: 't', job_id: J1, sub_id: 'u1', company_name: 'Acme Electric', amount_billed: 100, status: 'pending', draw_request_id: null }])
    asPM()
    const res = await patch({ id: 't', amount_billed: 400 })
    expect(res.status).toBe(200)
    const out = await res.json()
    expect(out.overContractWarning).toBe('Heads up: Acme Electric would be billed $1,200 vs $1,000 contract (+$200). Saved anyway.')
  })

  test('PM approves a billing that passes the contract → field', async () => {
    seed([{ id: 't', job_id: J1, sub_id: 'u1', company_name: 'Acme Electric', amount_billed: 250, status: 'pending', draw_request_id: null }])
    asPM()
    const res = await patch({ id: 't', status: 'approved' })
    expect(res.status).toBe(200)
    const out = await res.json()
    expect(out.overContractWarning).toMatch(/^Heads up: Acme Electric would be billed \$1,050 vs \$1,000 contract \(\+\$50\)\. Saved anyway\.$/)
  })

  test('PM rejects → no warning reads', async () => {
    seed([{ id: 't', job_id: J1, sub_id: 'u1', company_name: 'Acme Electric', amount_billed: 900, status: 'pending', draw_request_id: null }])
    asPM()
    const res = await patch({ id: 't', status: 'rejected', rejection_reason: 'wrong job' })
    expect(res.status).toBe(200)
    expect((await res.json()).overContractWarning).toBeUndefined()
    expect(warningReads()).toBe(0)
  })

  test('ready_to_pay only → no warning reads, no field', async () => {
    asPM()
    const res = await patch({ id: 'p1', ready_to_pay: true })
    expect(res.status).toBe(200)
    expect((await res.json()).overContractWarning).toBeUndefined()
    expect(warningReads()).toBe(0)
  })
})

// ── Source checks ───────────────────────────────────────────────────────────
describe('job page (commercial)', () => {
  const src = read('app/jobdetail/page.js')
  test('three alerts: create, edit save, approve', () => {
    expect(src).toMatch(/if \(result\.overContractWarning\) alert\(result\.overContractWarning\)[\s\S]*?\}\s*\}\s*catch/)
    expect(src.match(/if \(result\.overContractWarning\) alert\(result\.overContractWarning\)/g)).toHaveLength(2)
    expect(src).toContain('if (r.ok && r.data?.overContractWarning) alert(r.data.overContractWarning)')
    const approve = src.slice(src.indexOf('async function approveBilling('), src.indexOf('async function generateCompletionReport('))
    expect(approve).toContain('r.data?.overContractWarning')
  })
  test('contract card note when billed past the revised value', () => {
    expect(src).toContain('{contractRemaining < -0.01 && (')
    expect(src).toContain('Billed ${fmtCents(contractApproved)} — ${fmtCents(-contractRemaining)} over the ${fmtCents(c.adjusted_contract_value)} contract')
  })
})

describe('residential budget tab', () => {
  const src = read('app/residentialjobdetail/page.js')
  test('billing lines carry the SOV budget line', () => {
    expect(src).toContain('subcontract_sov_lines(subcontract_id, budget_item_id), billing_submissions!inner(job_id)')
  })
  // Prompt 114c: overageForLine replaces overBilledForLine; the total adds the unassigned overage.
  test('one shared helper adds overageForLine for rows, committedTotal and summaryFigures', () => {
    // Prompt 128: the sub part moved to subCommittedOnLine; committedOnLine adds non-draft POs.
    expect(src).toMatch(/function subCommittedOnLine\(itemId, billed\) \{\s*return contractCommittedForItem\(contracts, subCOs, itemId\) \+ overageForLine\(\{ itemId, contracts, subCOs, billed \}\)/)
    expect(src).toMatch(/function committedOnLine\(itemId, billed\) \{\s*return subCommittedOnLine\(itemId, billed\) \+ poCommittedOnLine\(purchaseOrders, itemId\)/)
    expect(src).toContain('const committed = committedOnLine(item.id, subBilled)')
    expect(src).toContain('const committedTotal = committedOnLines(subBilled, billingAlloc)')
    const sf = src.slice(src.indexOf('function summaryFigures()'), src.indexOf('function summaryFigures()') + 800)
    expect(sf).toContain('committed: committedOnLines(resSubBilled())')
    expect(src).not.toContain('committedTotalForLines(')
  })
  test('billingAlloc and subBilled declared before committedTotal', () => {
    const alloc = src.indexOf('const billingAlloc = allocateJobBillings(')
    const billed = src.indexOf('const subBilled = subBilledByLine({ contracts, submissions: billingSubmissions, billingLines, alloc: billingAlloc })')
    const total = src.indexOf('const committedTotal = ')
    expect(alloc).toBeGreaterThan(0)
    expect(alloc).toBeLessThan(billed)
    expect(billed).toBeLessThan(total)
  })
  test('red over-contract note above the budget table (114a text)', () => {
    expect(src).toContain('contractsBilledOver({ contracts, subCOs, billed: subBilled })')
    expect(src).toContain("billed $${fmtWhole(o.billed)} vs $${fmtWhole(o.revised)} contract (+$${fmtWhole(o.over)})")
    expect(src.indexOf('{billedOverNoteText(o)}')).toBeGreaterThan(-1)
    expect(src.indexOf('{billedOverNoteText(o)}')).toBeLessThan(src.indexOf("['Description', 'Code', 'Cost', 'Bank', 'Committed', 'Spent', 'Variance', '']"))
  })
})
