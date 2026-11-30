/**
 * Prompt 110: a billed direct cost can get (or change) its budget line through
 * PUT /api/direct-costs, under dcBudgetLineChangeError (lib/dc-guards.js):
 *   - pay app (drawn_application_id): locked (409)
 *   - billed (any draw / non-void invoice): can't clear a set line (409)
 *   - closed (or missing) draw: only null -> line
 *   - open draw / invoice: null -> line and line -> line
 * Billed changes write change_log; if the log fails the line is put back (500).
 * dc-review 'edit' stays locked for billed costs. All data is in memory (tests/helpers/mock-db.js).
 */
const fs = require('fs')
const path = require('path')
const { mockState, resetMockState } = require('./helpers/mock-db')

jest.mock('@supabase/supabase-js', () => require('./helpers/mock-db').supabaseModule)
jest.mock('resend', () => ({ Resend: function () { this.emails = { send: async () => ({ data: { id: 'e1' }, error: null }) } } }))
jest.mock('../lib/server-auth', () => {
  const { mockState } = require('./helpers/mock-db')
  const PM = new Set(['principal', 'pm', 'apm', 'super', 'admin'])
  const SUB = new Set(['subcontractor', 'sub_estimator', 'sub_pm', 'sub_admin'])
  return {
    requireAuth: async () => mockState.auth,
    requirePM: async () => (PM.has(mockState.auth.role) ? mockState.auth : { error: Response.json({ error: 'Forbidden' }, { status: 403 }) }),
    isPM: r => PM.has(r),
    isSub: r => SUB.has(r),
    PM_ROLES: PM,
    SUB_ROLES: SUB,
  }
})

const review = require('../app/api/dc-review/route')
const directCosts = require('../app/api/direct-costs/route')

const req = (url, method, body) => new Request(`http://x${url}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const putDc = body => directCosts.PUT(req('/api/direct-costs', 'PUT', body))
const postReview = body => review.POST(req('/api/dc-review', 'POST', body))
const row = id => mockState.db.direct_costs.find(r => r.id === id)
const logs = () => mockState.db.change_log || []

const dc = (id, extra) => ({ id, job_id: 'J1', status: 'approved', amount: 100, budget_item_id: null, description: id, draw_request_id: null, drawn_application_id: null, ...extra })

function seed() {
  resetMockState({
    jobs: [{ id: 'J1', job_number: '101', project_name: 'Main', pm_email: null }, { id: 'J2', job_number: '202', project_name: 'Elm', pm_email: null }],
    pm_job_assignments: [{ id: 'a1', job_id: 'J1', user_id: 'pm1' }],
    profiles: [{ id: 'pm1', full_name: 'Pat PM' }],
    budget_items: [{ id: 'L1', job_id: 'J1' }, { id: 'L2', job_id: 'J1' }, { id: 'X1', job_id: 'J2' }],
    draw_requests: [
      { id: 'D_open', job_id: 'J1', draw_number: 1, status: 'open' },
      { id: 'D_closed', job_id: 'J1', draw_number: 2, status: 'closed' },
    ],
    aia_applications: [{ id: 'APP1', job_id: 'J1', app_number: 3 }],
    direct_costs: [
      dc('pend', { status: 'pending', budget_item_id: 'L1' }),
      dc('free', {}),
      dc('onDraw', { budget_item_id: 'L1', draw_request_id: 'D_open' }),
      dc('onDrawNull', { draw_request_id: 'D_open' }),
      dc('onClosed', { budget_item_id: 'L1', draw_request_id: 'D_closed' }),
      dc('onClosedNull', { draw_request_id: 'D_closed' }),
      dc('onGone', { budget_item_id: 'L1', draw_request_id: 'D_gone' }),
      dc('onGoneNull', { draw_request_id: 'D_gone' }),
      dc('onAia', { budget_item_id: 'L1', drawn_application_id: 'APP1' }),
      dc('onAiaNull', { drawn_application_id: 'APP1' }),
      dc('onInv', { budget_item_id: 'L1' }),
      dc('onInvNull', {}),
      dc('onVoid', { budget_item_id: 'L1' }),
    ],
    owner_reimb_invoice_lines: [
      { id: 'il1', direct_cost_id: 'onInv', invoice_id: 'I1', owner_reimb_invoices: { invoice_number: 'R-1', status: 'sent', voided_at: null } },
      { id: 'il1b', direct_cost_id: 'onInvNull', invoice_id: 'I1', owner_reimb_invoices: { invoice_number: 'R-1', status: 'sent', voided_at: null } },
      { id: 'il2', direct_cost_id: 'onVoid', invoice_id: 'I2', owner_reimb_invoices: { invoice_number: 'R-2', status: 'voided', voided_at: '2026-10-01' } },
    ],
    change_log: [],
  })
  mockState.auth = { userId: 'pm1', role: 'pm', email: 'pm1@x.com', error: null }
}
beforeEach(seed)

describe('null -> line on a billed cost', () => {
  test.each(['onDrawNull', 'onClosedNull', 'onGoneNull', 'onInvNull'])('%s → 200, line set, still billed', async id => {
    const before = { ...row(id) }
    const res = await putDc({ id, budget_item_id: 'L2' })
    expect(res.status).toBe(200)
    expect(row(id)).toMatchObject({ budget_item_id: 'L2', draw_request_id: before.draw_request_id, amount: before.amount, status: before.status })
  })
})

describe('line -> line on a billed cost', () => {
  test.each(['onDraw', 'onInv'])('%s (open draw / invoice) → 200', async id => {
    expect((await putDc({ id, budget_item_id: 'L2' })).status).toBe(200)
    expect(row(id).budget_item_id).toBe('L2')
  })
  test.each(['onClosed', 'onGone'])('%s (closed / missing draw) → 409, unchanged, no log', async id => {
    const before = JSON.stringify(row(id))
    const res = await putDc({ id, budget_item_id: 'L2' })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/closed.*Reopen the draw/s)
    expect(JSON.stringify(row(id))).toBe(before)
    expect(logs()).toHaveLength(0)
  })
})

describe('clearing the line on a billed cost', () => {
  test.each([
    ['onDraw', null], ['onDraw', ''], ['onInv', null], ['onInv', ''], ['onClosed', null], ['onClosed', ''],
  ])('%s → %j: 409, unchanged', async (id, value) => {
    const before = JSON.stringify(row(id))
    const res = await putDc({ id, budget_item_id: value })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/can't clear the budget line/)
    expect(JSON.stringify(row(id))).toBe(before)
  })
  test('clearing an unbilled (or voided-invoice) cost still works', async () => {
    expect((await putDc({ id: 'pend', budget_item_id: '' })).status).toBe(200)
    expect(row('pend').budget_item_id).toBeNull()
    expect((await putDc({ id: 'onVoid', budget_item_id: null })).status).toBe(200)
    expect(row('onVoid').budget_item_id).toBeNull()
  })
})

describe('pay-app drawn cost', () => {
  test.each([['onAia', 'L2'], ['onAia', null], ['onAiaNull', 'L2']])('%s → %j: 409, unchanged', async (id, value) => {
    const before = JSON.stringify(row(id))
    const res = await putDc({ id, budget_item_id: value })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('This cost is drawn on owner pay app #3. Use Undo on the pay app first, then change it.')
    expect(JSON.stringify(row(id))).toBe(before)
  })
})

describe('other rules unchanged', () => {
  test('a line from another job → 422 on a billed cost', async () => {
    expect((await putDc({ id: 'onDrawNull', budget_item_id: 'X1' })).status).toBe(422)
    expect((await putDc({ id: 'onInv', budget_item_id: 'X1' })).status).toBe(422)
    expect(row('onDrawNull').budget_item_id).toBeNull()
    expect(row('onInv').budget_item_id).toBe('L1')
  })
  test.each([
    [{ amount: 1 }], [{ status: 'pending' }], [{ draw_request_id: null }], [{ drawn_application_id: null }], [{ drawn_at: null }],
    [{ budget_item_id: 'L2', amount: 5 }],
  ])('raw field %j → 400', async fields => {
    const before = JSON.stringify(row('onDraw'))
    expect((await putDc({ id: 'onDraw', ...fields })).status).toBe(400)
    expect(JSON.stringify(row('onDraw'))).toBe(before)
  })
  test.each(['onClosed', 'onAia', 'onInv'])('job move of %s still refused', async id => {
    mockState.auth = { userId: 'p0', role: 'principal', error: null }
    const before = JSON.stringify(row(id))
    expect((await putDc({ id, job_id: 'J2', budget_item_id: null })).status).toBe(409)
    expect(JSON.stringify(row(id))).toBe(before)
  })
  test('job move off an open draw still works (and does not use the old-line filter)', async () => {
    mockState.auth = { userId: 'p0', role: 'principal', error: null }
    const res = await putDc({ id: 'onDraw', job_id: 'J2', budget_item_id: 'X1' })
    expect(res.status).toBe(200)
    expect(row('onDraw')).toMatchObject({ job_id: 'J2', budget_item_id: 'X1', draw_request_id: null })
    expect(logs()).toHaveLength(0)
  })
  test('dc-review edit with budget_item_id on a billed cost is still 409', async () => {
    for (const id of ['onDraw', 'onDrawNull', 'onInv']) {
      const before = JSON.stringify(row(id))
      expect((await postReview({ action: 'edit', id, budget_item_id: 'L2' })).status).toBe(409)
      expect(JSON.stringify(row(id))).toBe(before)
    }
  })
})

describe('change log', () => {
  test('billed change on a draw writes one change_log row', async () => {
    expect((await putDc({ id: 'onDraw', budget_item_id: 'L2' })).status).toBe(200)
    expect(logs()).toHaveLength(1)
    expect(logs()[0]).toMatchObject({
      job_id: 'J1', entity_type: 'direct_cost', entity_id: 'onDraw', field_name: 'budget_item_id',
      old_value: 'L1', new_value: 'L2', changed_by: 'pm1', note: 'Billed on draw #1 (open)',
    })
  })
  test('null -> line on a closed draw: old_value null, note names the closed draw', async () => {
    expect((await putDc({ id: 'onClosedNull', budget_item_id: 'L1' })).status).toBe(200)
    expect(logs()[0]).toMatchObject({ entity_id: 'onClosedNull', old_value: null, new_value: 'L1', note: 'Billed on draw #2 (closed)' })
  })
  test('invoice-billed change: note names the invoice', async () => {
    expect((await putDc({ id: 'onInv', budget_item_id: 'L2' })).status).toBe(200)
    expect(logs()[0]).toMatchObject({ entity_id: 'onInv', note: 'Billed on owner reimbursement invoice R-1 (sent)' })
  })
  test('unbilled change writes no change_log row', async () => {
    expect((await putDc({ id: 'pend', budget_item_id: 'L2' })).status).toBe(200)
    expect((await putDc({ id: 'free', budget_item_id: 'L1' })).status).toBe(200)
    expect(logs()).toHaveLength(0)
  })
  test('log write fails → 500 and the line is put back', async () => {
    mockState.failWrite.change_log = { insert: 'log down' }
    const res = await putDc({ id: 'onDraw', budget_item_id: 'L2' })
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('Nothing was saved: the change could not be logged. Try again.')
    expect(row('onDraw').budget_item_id).toBe('L1')
  })
  test('log write fails on null -> line → 500, back to null', async () => {
    mockState.failWrite.change_log = { insert: 'log down' }
    expect((await putDc({ id: 'onClosedNull', budget_item_id: 'L2' })).status).toBe(500)
    expect(row('onClosedNull').budget_item_id).toBeNull()
  })
  test('log fails and the revert fails too → 500 saying the line WAS changed', async () => {
    mockState.failWrite.change_log = { insert: 'log down' }
    mockState.failWrite.direct_costs = (op, p) => (op === 'update' && p?.budget_item_id === 'L1' ? 'revert down' : null)
    const res = await putDc({ id: 'onInv', budget_item_id: 'L2' })
    expect(res.status).toBe(500)
    expect((await res.json()).error).toMatch(/WAS changed/)
    expect(row('onInv').budget_item_id).toBe('L2')
  })
})

describe('stale guard', () => {
  test('line set by someone else between check and write → 409, their line kept, no log', async () => {
    mockState.beforeWrite = (t, op) => { if (t === 'direct_costs' && op === 'update') row('onClosedNull').budget_item_id = 'L1' }
    const res = await putDc({ id: 'onClosedNull', budget_item_id: 'L2' })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/budget line/)
    expect(row('onClosedNull').budget_item_id).toBe('L1')
    expect(logs()).toHaveLength(0)
  })
  test('line -> line: old line changed meanwhile → 409, nothing written over it', async () => {
    mockState.db.budget_items.push({ id: 'L3', job_id: 'J1' })
    mockState.beforeWrite = (t, op) => { if (t === 'direct_costs' && op === 'update') row('onDraw').budget_item_id = 'L3' }
    expect((await putDc({ id: 'onDraw', budget_item_id: 'L2' })).status).toBe(409)
    expect(row('onDraw').budget_item_id).toBe('L3')
    expect(logs()).toHaveLength(0)
  })
})

describe('source checks', () => {
  const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8')
  const body = (src, name) => {
    const i = src.indexOf(`async function ${name}(`)
    expect(i).toBeGreaterThan(-1)
    return src.slice(i, src.indexOf('\n  }\n', i))
  }
  test('residential assignDCBudgetItem uses PUT /api/direct-costs, not dc-review edit', () => {
    const fn = body(read('app/residentialjobdetail/page.js'), 'assignDCBudgetItem')
    expect(fn).toContain("'/api/direct-costs'")
    expect(fn).toContain("jsonInit('PUT'")
    expect(fn).not.toContain("callDcReview('edit'")
  })
  test('commercial pickers lock for pay-app costs; assignDcBudgetItem refreshes the period list', () => {
    const src = read('app/jobdetail/page.js')
    const start = src.indexOf('{canReview && !c.budget_item_id && !isReviewing && (')
    expect(start).toBeGreaterThan(-1)
    const pickers = src.slice(start, src.indexOf('— Unassigned —</option>', start) + 40)
    expect(pickers.match(/c\.drawn_application_id/g).length).toBeGreaterThanOrEqual(4)
    expect(pickers.match(/Drawn on pay app — Undo first/g)).toHaveLength(2)
    expect(pickers).toMatch(/<option value="" disabled=\{!!dcBilledLockReason\(c\)\}>— Unassigned —/)
    expect(body(src, 'assignDcBudgetItem')).toContain('refreshPeriodCost(costId)')
  })
})
