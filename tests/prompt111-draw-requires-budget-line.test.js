/**
 * Prompt 111 — a budget line is required before a direct cost / PO / GC entry goes onto a draw.
 *  - /api/draw-requests POST (dc_ids / po_ids / gc_ids) and PATCH add_* refuse unlined items
 *    (409, "Assign a budget line before drawing: <name>"), nothing created or tagged.
 *  - Removes never check the line; an unlined item already on THIS draw re-sent in add_* is fine.
 *  - Billings: no line rule (open question).
 *  - Race: a line cleared between check and write → not tagged, error returned.
 *  - Side doors: PUT /api/purchase-orders can't set a draw (400) or clear the line of a PO on a
 *    draw (409); POST /api/general-conditions onto a draw needs a line (409).
 *  - Source checks on the commercial / residential draw screens.
 * All data is in memory (tests/helpers/mock-db.js).
 */
const fs = require('fs')
const path = require('path')
const { mockState, resetMockState } = require('./helpers/mock-db')

jest.mock('@supabase/supabase-js', () => require('./helpers/mock-db').supabaseModule)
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

const draws = require('../app/api/draw-requests/route')
const po = require('../app/api/purchase-orders/route')
const gc = require('../app/api/general-conditions/route')
const { drawItemProblems, DRAW_ITEM_NAME } = require('../lib/draw-guards')

const J1 = 'J1'
const req = (url, method, body) => new Request(`http://x${url}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const patch = body => draws.PATCH(req('/api/draw-requests', 'PATCH', { id: 'D1', ...body }))
const create = body => draws.POST(req('/api/draw-requests', 'POST', { job_id: J1, ...body }))
const putPo = body => po.PUT(req('/api/purchase-orders', 'PUT', body))
const postGc = body => gc.POST(req('/api/general-conditions', 'POST', body))
const row = (t, id) => mockState.db[t].find(r => r.id === id)
const json = async r => ({ status: r.status, body: await r.json() })
const tagWrites = t => mockState.calls.filter(c => c.table === t && c.op === 'update')

function seed() {
  resetMockState({
    jobs: [{ id: J1, job_number: '101', project_name: 'Main' }],
    pm_job_assignments: [],
    budget_items: [{ id: 'L1', job_id: J1, cost_code: '01', description: 'Framing' }, { id: 'L2', job_id: J1, cost_code: '02', description: 'Roofing' }],
    draw_requests: [
      { id: 'D1', job_id: J1, draw_number: 1, title: 'Draw 1', status: 'open' },
      { id: 'D2', job_id: J1, draw_number: 2, title: 'Draw 2', status: 'open' },
    ],
    direct_costs: [
      { id: 'dcL', job_id: J1, status: 'approved', budget_item_id: 'L1', description: 'Lumber', cost_date: '2026-10-01', amount: 200, draw_request_id: null, drawn_application_id: null },
      { id: 'dcU', job_id: J1, status: 'approved', budget_item_id: null, description: 'Rebar', cost_date: '2026-10-14', amount: 412.5, draw_request_id: null, drawn_application_id: null },
      { id: 'dcOnU', job_id: J1, status: 'approved', budget_item_id: null, description: 'Old cost', cost_date: '2026-09-01', amount: 50, draw_request_id: 'D1', drawn_application_id: null },
    ],
    purchase_orders: [
      { id: 'poL', job_id: J1, status: 'issued', budget_item_id: 'L1', vendor_name: 'Acme Supply', po_number: 'PO-0011', description: 'Studs', amount: 100, draw_request_id: null },
      { id: 'poU', job_id: J1, status: 'issued', budget_item_id: null, vendor_name: 'Acme Supply', po_number: 'PO-0012', description: 'Nails', amount: 100, draw_request_id: null },
      { id: 'poOnU', job_id: J1, status: 'received', budget_item_id: null, vendor_name: 'Bolt Co', po_number: 'PO-0013', description: 'Bolts', amount: 100, draw_request_id: 'D1', drawn_at: '2026-10-01T00:00:00Z' },
      { id: 'poOnL', job_id: J1, status: 'received', budget_item_id: 'L1', vendor_name: 'Bolt Co', po_number: 'PO-0014', description: 'Nuts', amount: 100, draw_request_id: 'D1', drawn_at: '2026-10-01T00:00:00Z' },
    ],
    purchase_order_items: [],
    general_conditions: [
      { id: 'gcL', job_id: J1, budget_item_id: 'L1', description: 'Dumpster', amount: 300, draw_request_id: null },
      { id: 'gcU', job_id: J1, budget_item_id: null, description: 'Porta-john', amount: 120, draw_request_id: null },
      { id: 'gcOnU', job_id: J1, budget_item_id: null, description: 'Fence rental', amount: 80, draw_request_id: 'D1', drawn_at: '2026-10-01T00:00:00Z' },
    ],
    billing_submissions: [
      { id: 'bA', job_id: J1, status: 'approved', amount_billed: 900, draw_request_id: null },
    ],
    change_log: [],
  })
  mockState.auth = { userId: 'u-principal', role: 'principal', email: 'p@nv.com', error: null }
}
beforeEach(seed)

describe('drawItemProblems needsLine', () => {
  const draw = { id: 'D1', job_id: J1 }
  test('add: unlined → named problem; lined → none; remove never checks', () => {
    const rows = [{ id: 'a', job_id: J1, draw_request_id: null, budget_item_id: null, description: 'Rebar', cost_date: '2026-10-14', amount: 412.5 }]
    expect(drawItemProblems({ ids: ['a'], rows, draw, mode: 'add', label: 'Direct cost', needsLine: true, name: DRAW_ITEM_NAME.dc }))
      .toEqual(['Assign a budget line before drawing: Rebar (2026-10-14, $412.50)'])
    expect(drawItemProblems({ ids: ['a'], rows: [{ ...rows[0], budget_item_id: 'L1' }], draw, mode: 'add', label: 'Direct cost', needsLine: true })).toEqual([])
    expect(drawItemProblems({ ids: ['a'], rows: [{ ...rows[0], draw_request_id: 'D1' }], draw, mode: 'remove', label: 'Direct cost', needsLine: true })).toEqual([])
  })
  test('earlier problems win, one per id; create (draw.id null) still checks the line', () => {
    const rows = [{ id: 'a', job_id: J1, draw_request_id: 'D9', budget_item_id: null }]
    expect(drawItemProblems({ ids: ['a'], rows, draw, mode: 'add', label: 'PO', needsLine: true })).toEqual(['PO a is already on another draw'])
    expect(drawItemProblems({ ids: ['a'], rows: [{ ...rows[0], draw_request_id: null }], draw: { id: null, job_id: J1 }, mode: 'add', label: 'PO', needsLine: true }))
      .toEqual(['Assign a budget line before drawing: PO a'])
  })
  test('names', () => {
    expect(DRAW_ITEM_NAME.po({ po_number: 'PO-0012', vendor_name: 'Acme Supply' })).toBe('PO-0012 Acme Supply')
    expect(DRAW_ITEM_NAME.gc({ description: 'Porta-john' })).toBe('Porta-john')
  })
})

describe('PATCH add_* refuses unlined items', () => {
  test.each([
    ['add_dc_ids', 'dcU', 'direct_costs', 'Rebar (2026-10-14, $412.50)'],
    ['add_po_ids', 'poU', 'purchase_orders', 'PO-0012 Acme Supply'],
    ['add_gc_ids', 'gcU', 'general_conditions', 'Porta-john'],
  ])('%s unlined → 409 with the name, nothing tagged', async (key, id, table, name) => {
    const r = await json(await patch({ [key]: [id] }))
    expect(r.status).toBe(409)
    expect(r.body.error).toContain('Assign a budget line before drawing')
    expect(r.body.error).toContain(name)
    expect(row(table, id).draw_request_id).toBeNull()
    expect(tagWrites(table)).toHaveLength(0)
  })
  test.each([
    ['add_dc_ids', ['dcL', 'dcU'], 'direct_costs'],
    ['add_po_ids', ['poL', 'poU'], 'purchase_orders'],
    ['add_gc_ids', ['gcL', 'gcU'], 'general_conditions'],
  ])('%s mixed lined + unlined → whole request refused', async (key, ids, table) => {
    const r = await patch({ [key]: ids })
    expect(r.status).toBe(409)
    for (const id of ids) expect(row(table, id).draw_request_id).toBeNull()
    expect(tagWrites(table)).toHaveLength(0)
  })
  test.each([
    ['add_dc_ids', 'dcL', 'direct_costs'],
    ['add_po_ids', 'poL', 'purchase_orders'],
    ['add_gc_ids', 'gcL', 'general_conditions'],
  ])('%s lined → 200, tagged', async (key, id, table) => {
    const r = await patch({ [key]: [id] })
    expect(r.status).toBe(200)
    expect(row(table, id).draw_request_id).toBe('D1')
  })
  test.each([
    ['add_dc_ids', 'dcOnU', 'direct_costs'],
    ['add_po_ids', 'poOnU', 'purchase_orders'],
    ['add_gc_ids', 'gcOnU', 'general_conditions'],
  ])('%s: an unlined item already on THIS draw re-sent is not refused', async (key, id, table) => {
    const r = await json(await patch({ [key]: [id] }))
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(true)
    expect(row(table, id).draw_request_id).toBe('D1')
  })
  test('add_billing_ids of an approved billing still works (no line rule)', async () => {
    expect((await patch({ add_billing_ids: ['bA'] })).status).toBe(200)
    expect(row('billing_submissions', 'bA').draw_request_id).toBe('D1')
  })
})

describe('removes never check the line', () => {
  test.each([
    ['remove_dc_ids', 'dcOnU', 'direct_costs'],
    ['remove_po_ids', 'poOnU', 'purchase_orders'],
    ['remove_gc_ids', 'gcOnU', 'general_conditions'],
  ])('%s of an unlined item on an open draw → 200, untagged', async (key, id, table) => {
    const r = await patch({ [key]: [id] })
    expect(r.status).toBe(200)
    expect(row(table, id).draw_request_id).toBeNull()
  })
  test('remove_po_ids clears drawn_at too', async () => {
    expect((await patch({ remove_po_ids: ['poOnU'] })).status).toBe(200)
    expect(row('purchase_orders', 'poOnU').drawn_at).toBeNull()
  })
})

describe('POST create', () => {
  test.each([
    ['dc_ids', 'dcU'],
    ['po_ids', 'poU'],
    ['gc_ids', 'gcU'],
  ])('%s unlined → 409, no draw created', async (key, id) => {
    const before = mockState.db.draw_requests.length
    const r = await json(await create({ [key]: [id] }))
    expect(r.status).toBe(409)
    expect(r.body.error).toContain('Assign a budget line before drawing')
    expect(mockState.db.draw_requests).toHaveLength(before)
    expect(mockState.calls.filter(c => c.table === 'draw_requests' && c.op === 'insert')).toHaveLength(0)
  })
  test('lined items → draw created and every item tagged', async () => {
    const r = await json(await create({ dc_ids: ['dcL'], po_ids: ['poL'], gc_ids: ['gcL'] }))
    expect(r.status).toBe(200)
    const id = r.body.draw.id
    expect(mockState.db.draw_requests).toHaveLength(3)
    expect(row('direct_costs', 'dcL').draw_request_id).toBe(id)
    expect(row('purchase_orders', 'poL').draw_request_id).toBe(id)
    expect(row('general_conditions', 'gcL').draw_request_id).toBe(id)
  })
})

describe('race: line cleared between check and write', () => {
  test.each([
    ['add_dc_ids', 'dcL', 'direct_costs'],
    ['add_po_ids', 'poL', 'purchase_orders'],
    ['add_gc_ids', 'gcL', 'general_conditions'],
  ])('%s → not tagged, error returned', async (key, id, table) => {
    mockState.beforeWrite = (t, op) => { if (t === table && op === 'update') row(table, id).budget_item_id = null }
    const r = await json(await patch({ [key]: [id] }))
    expect(r.status).toBe(500)
    expect(r.body.error).toContain(id)
    expect(row(table, id).draw_request_id).toBeNull()
  })
})

describe('PUT /api/purchase-orders side door', () => {
  test('draw_request_id non-null → 400, nothing written', async () => {
    const r = await json(await putPo({ id: 'poL', draw_request_id: 'D1' }))
    expect(r.status).toBe(400)
    expect(r.body.error).toBe('Add POs to a draw from the Draws tab (/api/draw-requests).')
    expect(row('purchase_orders', 'poL').draw_request_id).toBeNull()
    expect(tagWrites('purchase_orders')).toHaveLength(0)
  })
  test('drawn_at non-null → 400', async () => {
    expect((await putPo({ id: 'poL', drawn_at: '2026-11-30T00:00:00Z' })).status).toBe(400)
  })
  test('draw_request_id null still clears (back-compat)', async () => {
    expect((await putPo({ id: 'poOnU', draw_request_id: null, drawn_at: null })).status).toBe(200)
    expect(row('purchase_orders', 'poOnU')).toMatchObject({ draw_request_id: null, drawn_at: null })
  })
  test('clearing the budget line of a PO on a draw → 409', async () => {
    const r = await json(await putPo({ id: 'poOnL', budget_item_id: null }))
    expect(r.status).toBe(409)
    expect(r.body.error).toBe('This PO is on a draw request. Pick another line or take it off the draw first.')
    expect(row('purchase_orders', 'poOnL').budget_item_id).toBe('L1')
  })
  test('changing a PO on a draw to another same-job line → 200', async () => {
    expect((await putPo({ id: 'poOnL', budget_item_id: 'L2' })).status).toBe(200)
    expect(row('purchase_orders', 'poOnL').budget_item_id).toBe('L2')
  })
  test('clearing the line of a PO NOT on a draw still works', async () => {
    expect((await putPo({ id: 'poL', budget_item_id: null })).status).toBe(200)
    expect(row('purchase_orders', 'poL').budget_item_id).toBeNull()
  })
  test('PO tagged to a draw while the clear is in flight → 409, line kept', async () => {
    mockState.beforeWrite = (t, op) => { if (t === 'purchase_orders' && op === 'update') row('purchase_orders', 'poL').draw_request_id = 'D1' }
    expect((await putPo({ id: 'poL', budget_item_id: null })).status).toBe(409)
    expect(row('purchase_orders', 'poL').budget_item_id).toBe('L1')
  })
})

describe('POST /api/general-conditions onto a draw', () => {
  const base = { job_id: J1, description: 'Site toilet', amount: '45' }
  test('draw_request_id without a budget line → 409, nothing inserted', async () => {
    const before = mockState.db.general_conditions.length
    const r = await json(await postGc({ ...base, draw_request_id: 'D1' }))
    expect(r.status).toBe(409)
    expect(r.body.error).toBe('Assign a budget line before drawing: Site toilet')
    expect(mockState.db.general_conditions).toHaveLength(before)
  })
  test('with a line → 200, created on the draw', async () => {
    const r = await json(await postGc({ ...base, draw_request_id: 'D1', budget_item_id: 'L1' }))
    expect(r.status).toBe(200)
    expect(r.body.entry).toMatchObject({ draw_request_id: 'D1', budget_item_id: 'L1' })
  })
  test('no draw, no line → still fine', async () => {
    expect((await postGc(base)).status).toBe(200)
  })
})

describe('source checks', () => {
  const jd = fs.readFileSync(path.join(__dirname, '../app/jobdetail/page.js'), 'utf8')
  const rjd = fs.readFileSync(path.join(__dirname, '../app/residentialjobdetail/page.js'), 'utf8')
  test('PO Remove goes through drawPatch remove_po_ids; no raw PUT clearing draw_request_id', () => {
    expect(jd).toMatch(/drawPatch\(\{ id: dr\.id, remove_po_ids: \[po\.id\] \}\)/)
    expect(jd).not.toMatch(/draw_request_id: null, drawn_at: null/)
  })
  test('billing Remove on the draw panel uses assignBillingToDraw(b.id, null)', () => {
    expect(jd).toContain('Take this billing off Draw #')
    expect(jd).toMatch(/await assignBillingToDraw\(b\.id, null\)/)
  })
  test('add lists carry the "Assign a budget line first" tip and tag', () => {
    expect(jd).toContain("'Assign a budget line first'")
    expect(jd).toContain('No budget line')
    expect(rjd).toContain('Assign a budget line first')
    expect(rjd).toContain('No budget line')
  })
  test('add buttons only clear their selection on success', () => {
    for (const [key, setter] of [['add_dc_ids', 'setDrawAddCostIds'], ['add_po_ids', 'setDrawAddPOIds'], ['add_gc_ids', 'setDrawAddGCIds']]) {
      expect(jd).toMatch(new RegExp(`const ok = await drawPatch\\(\\{ id: dr\\.id, ${key}: [^}]+\\}\\)\\s*\\n\\s*if \\(ok\\) ${setter}\\(\\[\\]\\)`))
    }
    expect(jd).not.toMatch(/await drawPatch\(\{ id: dr\.id, add_(dc|po|gc)_ids: [^}]+\}\)\s*\n\s*setDrawAdd/)
  })
})
