/**
 * Prompt 128 — delete POs at any stage, no more Close / Cancel, every non-draft PO counts in
 * budget committed and cash flow.
 *  - DELETE /api/purchase-orders: allowed on draft / issued / received / closed when nothing
 *    depends on the PO; refused for supers (403), a PM not on the job (403), no session,
 *    a PO on a draw, an invoice with a payment / approval, any invoice, an approved linked
 *    direct cost (only when direct_costs.purchase_order_id exists — migration 067).
 *    change_log is written first; a failed log write deletes nothing. The supplier-order
 *    link is cleared, lines are deleted, the attachment file is kept.
 *  - PUT status 'closed' → 400; Reopen (closed → received) still works and is logged.
 *  - PO numbers: highest existing suffix + 1, retry on a unique conflict.
 *  - lib/po-cash.js: isCommittedPO / isOpenPO, Unassigned POs, poPaidOutByMonth.
 *  - Page sources: no "Close PO" / "Cancel PO"; Unassigned POs row; Cash Flow paid column.
 * In-memory DB only (tests/helpers/mock-db.js). No network, no live rows, no email.
 *
 * Fixtures mirror two live cases (amounts only — nothing is queried or changed):
 *  - job 7558: one PO, $2,459.44, paid, legacy closed → must count in committed and show
 *    $2,459.44 paid in November on Cash Flow.
 *  - job 1247: PO $11,189.46 next to a $11,500.98 linked direct cost → $0 extra PO payment
 *    (the Direct costs column already carries the larger number).
 */
const fs = require('fs')
const path = require('path')
const { mockState, resetMockState } = require('./helpers/mock-db')
jest.mock('@supabase/supabase-js', () => require('./helpers/mock-db').supabaseModule)
jest.mock('resend', () => ({ Resend: function () { this.emails = { send: async () => { throw new Error('no email in tests') } } } }))
jest.mock('../lib/server-auth', () => {
  const { mockState } = require('./helpers/mock-db')
  const PM = new Set(['principal', 'pm', 'apm', 'super', 'admin'])
  return {
    requireAuth: async () => mockState.auth || { error: Response.json({ error: 'Unauthorized' }, { status: 401 }) },
    requirePM: async () => {
      if (!mockState.auth) return { error: Response.json({ error: 'Unauthorized' }, { status: 401 }) }
      return PM.has(mockState.auth.role) ? mockState.auth : { error: Response.json({ error: 'Forbidden' }, { status: 403 }) }
    },
    isPM: r => PM.has(r),
  }
})
jest.mock('../lib/central-date', () => ({ ...jest.requireActual('../lib/central-date'), todayCentral: () => '2026-12-03' }))

const po = require('../app/api/purchase-orders/route')
const { isOpenPO, isCommittedPO, COMMITTED_PO_STATUSES, poCommittedOnLine, unassignedCommittedPOs, poPaidOutByMonth, poCashOutByMonth } = require('../lib/po-cash')
const { nextPONumber, PO_CANT_CLOSE_MESSAGE, PO_DELETE_MESSAGES } = require('../lib/po-delete')
const { poDeleteConfirmMessage, canDeletePO, PO_CLOSED_LEGACY_LABEL } = require('../lib/po-edit-guards')
const { committedForBudgetLine } = require('../lib/eac-forecast')
const { DRAWABLE } = require('../lib/draw-guards')

const J1 = 'job-1'
const J2 = 'job-2'
const req = (method, body) => new Request('http://x/api/purchase-orders', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const as = (role, extra = {}) => { mockState.auth = { userId: `u-${role}`, email: `${role}@nv.com`, role, error: null, ...extra } }
const json = async r => ({ status: r.status, body: await r.json() })
const row = id => (mockState.db.purchase_orders || []).find(p => p.id === id)
const logs = () => mockState.db.change_log || []
const destructive = () => mockState.calls.filter(c => ['update', 'delete'].includes(c.op))
const del = id => po.DELETE(req('DELETE', { id }))

const base = { job_id: J1, vendor_name: 'Acme', payment_type: 'check', budget_item_id: 'b1', amount: 100, draw_request_id: null }
function seed() {
  resetMockState({
    jobs: [
      { id: J1, job_number: '7558', project_name: 'Shop', job_type: 'commercial', pm_email: null },
      { id: J2, job_number: '1247', project_name: 'Other', job_type: 'commercial', pm_email: null },
    ],
    pm_job_assignments: [{ id: 'a1', job_id: J1, user_id: 'u-pm' }, { id: 'a2', job_id: J1, user_id: 'u-super' }],
    profiles: [{ id: 'u-principal', full_name: 'Owner Person' }],
    purchase_orders: [
      { ...base, id: 'pD', po_number: 'PO-7558-001', status: 'draft', attachment_url: null },
      { ...base, id: 'pI', po_number: 'PO-7558-002', status: 'issued', attachment_url: `${J1}/i.pdf` },
      { ...base, id: 'pR', po_number: 'PO-7558-003', status: 'received', attachment_url: `${J1}/r.pdf` },
      { ...base, id: 'pC', po_number: 'PO-7558-004', status: 'closed', amount: 2459.44, attachment_url: `${J1}/c.pdf` },
      { ...base, id: 'pW', po_number: 'PO-7558-005', status: 'issued', draw_request_id: 'd3' },
      { ...base, id: 'pX', po_number: 'PO-7558-006', status: 'issued', draw_request_id: 'd-gone' },
    ],
    purchase_order_items: [
      { id: 'i1', po_id: 'pI', description: 'Lumber', qty: 1, unit_price: 60, amount: 60, sort_order: 0 },
      { id: 'i2', po_id: 'pI', description: 'Nails', qty: 1, unit_price: 40, amount: 40, sort_order: 1 },
      { id: 'i3', po_id: 'pR', description: 'Lumber', qty: 1, unit_price: 100, amount: 100, sort_order: 0 },
    ],
    po_invoices: [],
    direct_costs: [],
    draw_requests: [{ id: 'd3', job_id: J1, draw_number: 3, status: 'open' }],
    sales_supplier_orders: [
      { id: 'so1', order_id: 'o1', linked_purchase_order_id: 'pI' },
      { id: 'so2', order_id: 'o1', linked_purchase_order_id: 'pR' },
    ],
    budget_items: [{ id: 'b1', job_id: J1, cost_code: '01', description: 'Framing' }],
    change_log: [],
  })
  mockState.files[`purchase-order-docs/${J1}/i.pdf`] = Buffer.from('%PDF')
  as('principal')
}
beforeEach(seed)

// ── DELETE allowed ───────────────────────────────────────────────────────────
describe('DELETE at any status', () => {
  test.each(['pD', 'pI', 'pR', 'pC'])('%s (no invoice, no draw, no linked DC) → 200, row and lines removed', async id => {
    const r = await json(await del(id))
    expect(r).toEqual({ status: 200, body: { ok: true } })
    expect(row(id)).toBeUndefined()
    expect(mockState.db.purchase_order_items.filter(i => i.po_id === id)).toEqual([])
  })

  test('a PM on the job can delete an issued PO', async () => {
    as('pm')
    expect((await del('pI')).status).toBe(200)
    expect(row('pI')).toBeUndefined()
  })

  test('change_log is written FIRST, with PO# · vendor · $amount · status and attachment + line count', async () => {
    expect((await del('pI')).status).toBe(200)
    const writes = mockState.calls.filter(c => ['insert', 'update', 'delete'].includes(c.op))
    expect(writes[0]).toMatchObject({ table: 'change_log', op: 'insert' })
    expect(logs()).toHaveLength(1)
    expect(logs()[0]).toMatchObject({
      job_id: J1, entity_type: 'purchase_order', entity_id: 'pI', field_name: 'deleted',
      old_value: 'PO-7558-002 · Acme · $100.00 · issued', new_value: null,
      note: `attachment: ${J1}/i.pdf · 2 lines`, changed_by: 'u-principal', changed_by_name: 'Owner Person',
    })
    // then supplier link, then lines, then the PO
    expect(writes.slice(1).map(c => `${c.table}:${c.op}`)).toEqual(['sales_supplier_orders:update', 'purchase_order_items:delete', 'purchase_orders:delete'])
  })

  test('a failed change_log write deletes nothing', async () => {
    mockState.failWrite = { change_log: { insert: 'log down' } }
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
    const r = await json(await del('pI'))
    spy.mockRestore()
    expect(r.status).toBe(500)
    expect(r.body.error).toMatch(/change log/)
    expect(r.body.error).not.toMatch(/log down/) // no raw DB error
    expect(row('pI')).toBeTruthy()
    expect(mockState.db.purchase_order_items.filter(i => i.po_id === 'pI')).toHaveLength(2)
    expect(destructive()).toEqual([])
    expect(mockState.db.sales_supplier_orders.find(s => s.id === 'so1').linked_purchase_order_id).toBe('pI')
  })

  test('sales_supplier_orders.linked_purchase_order_id is nulled for this PO only', async () => {
    await del('pI')
    expect(mockState.db.sales_supplier_orders.find(s => s.id === 'so1').linked_purchase_order_id).toBeNull()
    expect(mockState.db.sales_supplier_orders.find(s => s.id === 'so2').linked_purchase_order_id).toBe('pR')
  })

  test('the storage attachment is kept', async () => {
    await del('pI')
    expect(mockState.files[`purchase-order-docs/${J1}/i.pdf`]).toBeTruthy()
    expect(mockState.calls.filter(c => c.op === 'remove')).toEqual([])
  })

  test('the delete is scoped by id AND job_id; only { id } is read from the body', async () => {
    const r = await po.DELETE(req('DELETE', { id: 'pI', job_id: J2, status: 'draft' }))
    expect(r.status).toBe(200)
    expect(row('pI')).toBeUndefined()
    expect(mockState.db.purchase_orders.filter(p => p.job_id === J1)).toHaveLength(5)
  })

  test('migration 067 missing (no direct_costs.purchase_order_id) → check skipped, delete works', async () => {
    mockState.missingSelectCols = { direct_costs: ['purchase_order_id'] }
    expect((await del('pR')).status).toBe(200)
    expect(row('pR')).toBeUndefined()
  })

  test('po_invoices table missing (082 not applied) → no invoices, delete works', async () => {
    delete mockState.db.po_invoices
    mockState.failSelect = { po_invoices: 'relation "public.po_invoices" does not exist' }
    expect((await del('pR')).status).toBe(200)
  })
})

// ── DELETE refused ───────────────────────────────────────────────────────────
describe('DELETE refusals', () => {
  const kept = id => { expect(row(id)).toBeTruthy(); expect(destructive()).toEqual([]); expect(logs()).toEqual([]) }

  test('no session → 401, nothing written', async () => {
    mockState.auth = null
    expect((await del('pI')).status).toBe(401)
    kept('pI')
  })

  test('a super is refused (403) even on the job', async () => {
    as('super')
    const r = await json(await del('pD'))
    expect(r.status).toBe(403)
    kept('pD')
  })

  test('a PM not on the job → 403', async () => {
    as('pm', { userId: 'u-other-pm', email: 'other@nv.com' })
    const r = await json(await del('pI'))
    expect(r.status).toBe(403)
    kept('pI')
  })

  test('a sub / client role → 403', async () => {
    as('subcontractor')
    expect((await del('pI')).status).toBe(403)
    kept('pI')
  })

  test('on a draw → 409 "Take it off Draw #3 first"', async () => {
    const r = await json(await del('pW'))
    expect(r).toEqual({ status: 409, body: { error: 'Take it off Draw #3 first' } })
    kept('pW')
  })

  test('on a draw whose number cannot be loaded → "Take it off the draw first" (no raw error)', async () => {
    expect((await json(await del('pX'))).body.error).toBe('Take it off the draw first')
    mockState.failSelect = { draw_requests: 'permission denied for table draw_requests' }
    const r = await json(await del('pW'))
    expect(r).toEqual({ status: 409, body: { error: 'Take it off the draw first' } })
    kept('pW')
  })

  test.each([
    ['paid_amount > 0', { paid_amount: 10 }],
    ['paid_at', { paid_at: '2026-11-20T12:00:00Z' }],
    ['approved_at', { approved_at: '2026-11-20T12:00:00Z' }],
    ['ready_to_pay', { approved_at: '2026-11-20T12:00:00Z', ready_to_pay: true }],
    ['paid_by_owner', { paid_by_owner: true }],
  ])('invoice with %s → 409 payment/approval message', async (_l, extra) => {
    mockState.db.po_invoices = [{ id: 'inv1', po_id: 'pR', amount: 100, paid_amount: 0, ready_to_pay: false, paid_by_owner: false, ...extra }]
    const r = await json(await del('pR'))
    expect(r).toEqual({ status: 409, body: { error: 'A payment or approval is recorded on this PO. Remove that first.' } })
    kept('pR')
    expect(mockState.db.po_invoices).toHaveLength(1)
  })

  test('any invoice row (no payment) → 409 "Delete the invoice first"', async () => {
    mockState.db.po_invoices = [{ id: 'inv1', po_id: 'pI', amount: 100, paid_amount: 0, ready_to_pay: false, paid_by_owner: false }]
    const r = await json(await del('pI'))
    expect(r).toEqual({ status: 409, body: { error: 'Delete the invoice first' } })
    kept('pI')
  })

  test('draw is checked before invoices', async () => {
    mockState.db.po_invoices = [{ id: 'inv1', po_id: 'pW', amount: 100, paid_amount: 100, paid_at: '2026-11-01' }]
    expect((await json(await del('pW'))).body.error).toBe('Take it off Draw #3 first')
  })

  test('an approved linked direct cost (067 present) → 409; a pending one does not block', async () => {
    mockState.db.direct_costs = [{ id: 'dc1', job_id: J1, purchase_order_id: 'pR', status: 'approved', amount: 100 }]
    const r = await json(await del('pR'))
    expect(r).toEqual({ status: 409, body: { error: PO_DELETE_MESSAGES.linkedDc } })
    kept('pR')
    mockState.db.direct_costs = [{ id: 'dc1', job_id: J1, purchase_order_id: 'pR', status: 'pending', amount: 100 }]
    expect((await del('pR')).status).toBe(200)
  })

  test('unknown id → 404; missing id → 400', async () => {
    expect((await del('nope')).status).toBe(404)
    expect((await po.DELETE(req('DELETE', {}))).status).toBe(400)
  })

  test('a draw add that lands after the checks keeps the PO (and its lines)', async () => {
    mockState.beforeWrite = (table, op) => { if (table === 'purchase_orders' && op === 'delete') row('pI').draw_request_id = 'd3' }
    const r = await json(await del('pI'))
    expect(r.status).toBe(409)
    expect(row('pI')).toBeTruthy()
    expect(mockState.db.purchase_order_items.filter(i => i.po_id === 'pI')).toHaveLength(2)
  })
})

// ── PUT: no closing ──────────────────────────────────────────────────────────
describe('PUT closed', () => {
  test.each(['pD', 'pI', 'pR', 'pC'])('%s → status closed is 400 with the plain message', async id => {
    const before = row(id).status
    const r = await json(await po.PUT(req('PUT', { id, status: 'closed' })))
    expect(r).toEqual({ status: 400, body: { error: "POs can't be closed. Delete a wrong PO instead." } })
    expect(PO_CANT_CLOSE_MESSAGE).toBe("POs can't be closed. Delete a wrong PO instead.")
    expect(row(id).status).toBe(before)
    expect(destructive()).toEqual([])
  })

  test('Reopen (closed → received) still works and is logged', async () => {
    const r = await po.PUT(req('PUT', { id: 'pC', status: 'received' }))
    expect(r.status).toBe(200)
    expect(row('pC').status).toBe('received')
    expect(logs()[0]).toMatchObject({ field_name: 'status', old_value: 'closed', new_value: 'received' })
  })

  test('closed-edit gate still holds (any other field → 409)', async () => {
    const r = await json(await po.PUT(req('PUT', { id: 'pC', notes: 'x' })))
    expect(r.status).toBe(409)
    expect(r.body.error).toBe('This purchase order is closed and cannot be edited.')
  })

  test('closed → draft is refused (a legacy closed PO only reopens)', async () => {
    expect((await po.PUT(req('PUT', { id: 'pC', status: 'draft' }))).status).toBe(409)
    expect(row('pC').status).toBe('closed')
  })

  test('POST with status closed → 400', async () => {
    const r = await json(await po.POST(req('POST', { job_id: J1, vendor_name: 'Z', status: 'closed', items: [] })))
    expect(r).toEqual({ status: 400, body: { error: PO_CANT_CLOSE_MESSAGE } })
  })
})

// ── Numbering ────────────────────────────────────────────────────────────────
describe('PO numbering: highest suffix + 1', () => {
  test('nextPONumber parses this job\'s numbers only', () => {
    expect(nextPONumber('7558', ['PO-7558-001', 'PO-7558-003', 'PO-1247-009', 'junk', null]).po_number).toBe('PO-7558-004')
    expect(nextPONumber('7558', []).po_number).toBe('PO-7558-001')
    expect(nextPONumber('75.8', ['PO-7558-007', 'PO-75.8-002']).po_number).toBe('PO-75.8-003')
    expect(nextPONumber(null, ['PO-XX-002']).po_number).toBe('PO-XX-003')
    expect(nextPONumber('1', ['PO-1-999']).po_number).toBe('PO-1-1000')
  })

  test('deleting a middle PO does not reuse or collide with an existing number', async () => {
    expect((await del('pR')).status).toBe(200) // PO-7558-003
    const r = await json(await po.POST(req('POST', { job_id: J1, vendor_name: 'New', items: [{ description: 'x', qty: 1, unit_price: 5 }] })))
    expect(r.status).toBe(200)
    expect(r.body.purchase_order.po_number).toBe('PO-7558-007')
    const nums = mockState.db.purchase_orders.filter(p => p.job_id === J1).map(p => p.po_number)
    expect(new Set(nums).size).toBe(nums.length)
  })

  test('a unique conflict (23505) takes the next number and retries', async () => {
    let first = true
    mockState.triggers = { purchase_orders: ({ op }) => {
      if (op === 'insert' && first) { first = false; return { code: '23505', message: 'duplicate key value violates unique constraint' } }
      return null
    } }
    const r = await json(await po.POST(req('POST', { job_id: J1, vendor_name: 'New', items: [] })))
    expect(r.status).toBe(200)
    expect(r.body.purchase_order.po_number).toBe('PO-7558-008')
  })
})

// ── Committed rule ───────────────────────────────────────────────────────────
describe('isCommittedPO / isOpenPO / budget committed', () => {
  test('closed and every non-draft status count; draft and blank do not', () => {
    for (const fn of [isCommittedPO, isOpenPO]) {
      expect(['draft', 'issued', 'received', 'closed', undefined, ''].map(status => fn({ status }))).toEqual([false, true, true, true, false, false])
    }
    expect(isCommittedPO(null)).toBe(false)
    expect(COMMITTED_PO_STATUSES).toEqual(['issued', 'received', 'closed'])
  })

  test('assigned non-draft POs count on their line, closed included (7558: $2,459.44)', () => {
    const pos = [
      { id: 'a', status: 'closed', budget_item_id: 'b1', amount: 2459.44 },
      { id: 'b', status: 'issued', budget_item_id: 'b1', amount: 100 },
      { id: 'c', status: 'draft', budget_item_id: 'b1', amount: 999 },
      { id: 'd', status: 'received', budget_item_id: 'b2', amount: 50 },
    ]
    expect(poCommittedOnLine(pos, 'b1')).toBe(2559.44)
    expect(committedForBudgetLine({ itemId: 'b1', purchaseOrders: pos })).toBeCloseTo(2559.44, 2)
    expect(committedForBudgetLine({ itemId: 'b2', purchaseOrders: pos })).toBe(50)
  })

  test('Unassigned POs: non-draft with no budget line', () => {
    const r = unassignedCommittedPOs([
      { id: 'a', status: 'closed', budget_item_id: null, amount: 200 },
      { id: 'b', status: 'issued', amount: 11189.46 },
      { id: 'c', status: 'draft', budget_item_id: null, amount: 5 },
      { id: 'd', status: 'received', budget_item_id: 'b1', amount: 7 },
    ])
    expect(r.count).toBe(2)
    expect(r.total).toBe(11389.46)
    expect(r.items.map(p => p.id)).toEqual(['a', 'b'])
  })

  test('draw picker rule (lib/draw-guards DRAWABLE.po) takes closed, not draft', () => {
    expect(['draft', 'issued', 'received', 'closed'].map(status => DRAWABLE.po({ status }))).toEqual([false, true, true, true])
  })
})

// ── Cash Flow: what's been paid ──────────────────────────────────────────────
describe('poPaidOutByMonth', () => {
  const nv = { payer_override: 'nv' }
  test('7558: $2,459.44 paid invoice on a closed PO, no linked DC → $2,459.44 in November', () => {
    const pos = [{ id: 'P', status: 'closed', amount: 2459.44, ...nv }]
    const invs = [{ id: 'i', po_id: 'P', amount: 2459.44, paid_amount: 2459.44, last_payment_date: '2026-11-14', paid_at: '2026-11-15T03:00:00Z' }]
    expect(poPaidOutByMonth(pos, [], { poInvoices: invs })).toEqual({ '2026-11': 2459.44 })
    // and nothing still owed on it
    expect(poCashOutByMonth(pos, [], { invoicePaidByPO: { P: 2459.44 } })).toEqual({})
  })

  test('1247: $11,189.46 invoice next to a $11,500.98 linked DC → $0 PO payments (larger of the two, never the sum)', () => {
    const pos = [{ id: 'P', status: 'issued', amount: 11189.46, ...nv }]
    const invs = [{ id: 'i', po_id: 'P', amount: 11189.46, paid_amount: 11189.46, last_payment_date: '2026-10-02' }]
    const dcs = [{ id: 'd', purchase_order_id: 'P', status: 'approved', amount: 11500.98 }]
    expect(poPaidOutByMonth(pos, dcs, { poInvoices: invs })).toEqual({})
  })

  test('invoice larger than linked DC → only the difference; floors at 0', () => {
    const pos = [{ id: 'P', status: 'received', amount: 1000, ...nv }]
    const invs = [{ id: 'i', po_id: 'P', paid_amount: 1000, last_payment_date: '2026-11-01' }]
    expect(poPaidOutByMonth(pos, [{ purchase_order_id: 'P', status: 'approved', amount: 400 }], { poInvoices: invs })).toEqual({ '2026-11': 600 })
    expect(poPaidOutByMonth(pos, [{ purchase_order_id: 'P', status: 'approved', amount: 1400 }], { poInvoices: invs })).toEqual({})
    // a pending DC does not offset
    expect(poPaidOutByMonth(pos, [{ purchase_order_id: 'P', status: 'pending', amount: 400 }], { poInvoices: invs })).toEqual({ '2026-11': 1000 })
  })

  test('month = last_payment_date, else paid_at; no date → no month invented', () => {
    const pos = [{ id: 'P', status: 'issued', amount: 900, ...nv }]
    expect(poPaidOutByMonth(pos, [], { poInvoices: [
      { po_id: 'P', paid_amount: 100, last_payment_date: '2026-09-30', paid_at: '2026-10-01T00:00:00Z' },
      { po_id: 'P', paid_amount: 200, paid_at: '2026-10-05T00:00:00Z' },
      { po_id: 'P', paid_amount: 300 },
    ] })).toEqual({ '2026-09': 100, '2026-10': 200 })
  })

  test('skips owner-pays POs, paid_by_owner invoices, drafts and unpaid invoices', () => {
    const pos = [
      { id: 'O', status: 'issued', amount: 100, payer_override: 'owner' },
      { id: 'L', status: 'issued', amount: 100, payment_type: 'check' }, // legacy owner check
      { id: 'N', status: 'issued', amount: 100, ...nv },
      { id: 'D', status: 'draft', amount: 100, ...nv },
    ]
    const invs = [
      { po_id: 'O', paid_amount: 100, last_payment_date: '2026-11-01' },
      { po_id: 'L', paid_amount: 100, last_payment_date: '2026-11-01' },
      { po_id: 'N', paid_amount: 100, last_payment_date: '2026-11-01', paid_by_owner: true },
      { po_id: 'N', paid_amount: 0, last_payment_date: '2026-11-01' },
      { po_id: 'D', paid_amount: 100, last_payment_date: '2026-11-01' },
    ]
    expect(poPaidOutByMonth(pos, [], { poInvoices: invs })).toEqual({})
    // the job's payer decides when the PO has no override
    expect(poPaidOutByMonth([{ id: 'J', status: 'issued', amount: 50 }], [], { job: { po_payer: 'nv' }, poInvoices: [{ po_id: 'J', paid_amount: 50, paid_at: '2026-11-03' }] })).toEqual({ '2026-11': 50 })
  })
})

// ── Copy / UI helpers ────────────────────────────────────────────────────────
describe('confirm copy and button rules', () => {
  test('confirm text names the PO, vendor and amount; stronger once it left draft', () => {
    const d = poDeleteConfirmMessage({ po_number: 'PO-7558-001', vendor_name: 'Acme', amount: 2459.44, status: 'draft' })
    expect(d).toBe("Delete PO-7558-001 (Acme, $2,459.44)? This permanently removes it and takes it out of the budget and cash flow. This can't be undone.")
    for (const status of ['issued', 'received', 'closed']) {
      const m = poDeleteConfirmMessage({ po_number: 'PO-1', vendor_name: 'V', amount: 1, status })
      expect(m).toMatch(/^This PO is /)
      expect(m).toMatch(/Only delete it if it was entered by mistake/)
      expect(m).toContain("This permanently removes it and takes it out of the budget and cash flow. This can't be undone.")
    }
  })
  test('supers do not see Delete', () => {
    expect(canDeletePO('super')).toBe(false)
    expect(['principal', 'admin', 'pm', 'apm'].every(canDeletePO)).toBe(true)
    expect(PO_CLOSED_LEGACY_LABEL).toBe('Closed (legacy)')
  })
})

// ── Page / route sources ─────────────────────────────────────────────────────
describe('source wiring', () => {
  const src = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8')
  const com = src('app/jobdetail/page.js')
  const res = src('app/residentialjobdetail/page.js')

  test('"Close PO" and "Cancel PO" are gone from both job pages; no status → closed button', () => {
    for (const page of [com, res]) {
      expect(page).not.toContain('Close PO')
      expect(page).not.toContain('Cancel PO')
      expect(page).not.toMatch(/updatePOStatus\(po\.id, 'closed'\)/)
      expect(page).not.toContain('{CLOSED_LOCKED_MESSAGE}')
      expect(page).toContain('{PO_CLOSED_LEGACY_LABEL}')
      expect(page).toContain('poDeleteConfirmMessage(po)')
      expect(page).toMatch(/canDeletePO\(userRole\) && <button[^>]*onClick=\{\(\) => deletePO\(po\)\}>Delete<\/button>/)
      expect(page).not.toContain("'Delete this purchase order?'")
    }
  })

  test('commercial budget: Unassigned POs row, counted in totalCommitted and the PDF', () => {
    expect(com).toMatch(/const unassignedPOs = unassignedCommittedPOs\(purchaseOrders\)/)
    expect(com).toMatch(/const totalCommitted = budgetItems\.reduce\(\(a, b\) => a \+ committedForItem\(b\.id\), 0\) \+ totalUnassignedOverage \+ unassignedPOs\.total/)
    expect(com).toMatch(/escapeHtml\(unassignedPOsLabel\)/)
    expect(com).toContain('{unassignedPOsLabel}')
    // the contract-overage row is untouched
    expect(com).toContain('{unassignedRowLabel}')
  })

  test('residential budget: POs on their line + Unassigned POs in total committed; POs load with the page', () => {
    expect(res).toMatch(/return subCommittedOnLine\(itemId, billed\) \+ poCommittedOnLine\(purchaseOrders, itemId\)/)
    expect(res).toMatch(/resUnassignedOverage\(billed, alloc\)\.total \+ unassignedCommittedPOs\(purchaseOrders\)\.total/)
    expect(res).toContain('Unassigned POs ({unassignedPOs.count} with no budget line)')
    const loadAll = res.slice(res.indexOf('async function loadAll()'), res.indexOf('async function loadBudget('))
    expect(loadAll).toContain('loadPurchaseOrders()')
  })

  test('PO tab totals and draw pickers use the non-draft rule; tab badges stay issued-only', () => {
    for (const page of [com, res]) {
      expect(page).toContain('purchaseOrders.filter(isCommittedPO).reduce(')
      expect(page).toMatch(/badge: purchaseOrders\.filter\(p => p\.status === 'issued'\)/)
    }
    expect(com.match(/const undrawnPOs = purchaseOrders\.filter\(po => isCommittedPO\(po\) && !po\.draw_request_id\)/g)).toHaveLength(2)
    expect(com).not.toMatch(/po\.status === 'issued' \|\| po\.status === 'received'/)
  })

  test('Cash Flow: PO payments added to the POs column, link note when 067 is missing', () => {
    const start = com.indexOf("{activeTab === 'cashflow' && (() => {")
    const block = com.slice(start, start + 14000)
    expect(block).toContain('poPaidOutByMonth(purchaseOrders, directCosts, { job, poInvoices: poInv.invoices })')
    expect(block).toContain("'POs (owed + paid)'")
    expect(block).toContain('Link a direct cost to its PO to avoid double counting')
    expect(com).toContain('setPoLinkMissing(isMissingPoLinkColumn(linkErr))')
  })

  test('routes: job profit and cash outlook read every non-draft PO', () => {
    expect(src('app/api/job-profit/route.js')).toContain(".in('status', COMMITTED_PO_STATUSES)")
    expect(src('app/api/cash-outlook/route.js')).toContain(".in('status', COMMITTED_PO_STATUSES)")
    expect(src('app/api/cash-outlook/route.js')).not.toContain("['issued', 'received']")
  })

  test('admin filter labels closed as legacy', () => {
    expect(src('app/admin/page.js')).toContain("st === 'closed' ? 'Closed (legacy)'")
  })

  test('no new migration for this prompt', () => {
    const dirs = ['migrations', 'supabase/migrations'].filter(d => fs.existsSync(path.join(__dirname, '..', d)))
    for (const d of dirs) {
      const files = fs.readdirSync(path.join(__dirname, '..', d))
      // Only guard prompt128's own scope: no PO-delete migration (later prompts may add unrelated ones)
      expect(files.filter(f => /po_delete|po-delete|prompt128/i.test(f))).toEqual([])
    }
  })
})
