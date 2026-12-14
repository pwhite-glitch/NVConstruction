/**
 * Prompt 139: purchase orders count against profit on the job completion report.
 *  1. lib/completion-report-pos.js completionReportPOs (committed rule, max rule, linked-DC
 *     exclusion, owner pays, unassigned, by vendor) + dcsAfterPOLinks.
 *  2. purchaseOrdersSectionHtml (labels, notes, escaping).
 *  3. app/jobdetail/page.js buildCompletionReportHtml wiring (source checks); residential frozen.
 *  4. lib/eac-forecast.js jobEacSummary: non-draft POs with no budget line count in totals.
 *  5. /api/job-profit counts an unassigned PO exactly once (mock db, no network).
 *  6. Handler counts unchanged. 7. Scope check.
 *  Braum's Clarksville (#7553) fixture: total costs 3,178,767.00, gross profit 22,402.76, 0.70%.
 * No network, no DB, no email.
 */
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { execFileSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8')

const {
  completionReportPOs, dcsAfterPOLinks, purchaseOrdersSectionHtml, escapeReportHtml, PO_LINK_MISSING_NOTE,
} = require('../lib/completion-report-pos')
const { poCommittedOnLine, unassignedCommittedPOs } = require('../lib/po-cash')
const { jobEacSummary } = require('../lib/eac-forecast')

const fmt = n => '$' + Math.abs(Number(n || 0)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100
const NV_JOB = { id: 'job1', po_payer: 'nv' }

// ── 1. completionReportPOs ──────────────────────────────────────────────────
describe('1. completionReportPOs', () => {
  test('issued / received / closed count; draft never; closed $0 counts as 0; draft listed', () => {
    const r = completionReportPOs({
      job: NV_JOB, budgetItemIds: ['b1'],
      purchaseOrders: [
        { id: 'p1', status: 'issued', amount: 100, budget_item_id: 'b1', vendor_name: 'A' },
        { id: 'p2', status: 'received', amount: 200, budget_item_id: 'b1', vendor_name: 'B' },
        { id: 'p3', status: 'closed', amount: 300, budget_item_id: 'b1', vendor_name: 'C' },
        { id: 'p4', status: 'closed', amount: 0, budget_item_id: 'b1', vendor_name: 'D' },
        { id: 'p5', status: 'draft', amount: 5000, budget_item_id: 'b1', vendor_name: 'E' },
      ],
    })
    expect(r.total).toBe(600)
    expect(r.items.map(i => i.po.id)).toEqual(['p1', 'p2', 'p3', 'p4'])
    expect(r.items.find(i => i.po.id === 'p4').cost).toBe(0)
    expect(r.draft).toEqual({ count: 1, total: 5000 })
    expect(r.byLine).toEqual({ b1: 600 })
  })

  test('R5 parity: no links / invoices → Σ poCommittedOnLine over lines + unassignedCommittedPOs total', () => {
    const lines = ['b1', 'b2', 'b3']
    const pos = [
      { id: 'p1', status: 'issued', amount: 1234.56, budget_item_id: 'b1' },
      { id: 'p2', status: 'received', amount: 789.01, budget_item_id: 'b2' },
      { id: 'p3', status: 'closed', amount: 50, budget_item_id: 'b2' },
      { id: 'p4', status: 'issued', amount: 4321.09, budget_item_id: 'b3' },
      { id: 'p5', status: 'issued', amount: 999.99, budget_item_id: null },
      { id: 'p6', status: 'draft', amount: 7777, budget_item_id: 'b1' },
    ]
    const r = completionReportPOs({ purchaseOrders: pos, job: NV_JOB, budgetItemIds: lines })
    const budgetSide = r2(lines.reduce((a, l) => a + poCommittedOnLine(pos, l), 0) + unassignedCommittedPOs(pos).total)
    expect(r.total).toBe(budgetSide)
    expect(r.total).toBe(7394.65)
    expect(r.unassigned).toEqual({ count: 1, total: 999.99, ownerTotal: 0 })
  })

  test('max rule: larger of PO amount and paid / linked; never the sum', () => {
    const po = (id, extra = {}) => ({ id, status: 'issued', amount: 10000, budget_item_id: 'b1', ...extra })
    const dc = (id, poId, amount, extra = {}) => ({ id, purchase_order_id: poId, status: 'approved', amount, ...extra })
    const r = completionReportPOs({
      job: NV_JOB, budgetItemIds: ['b1'],
      purchaseOrders: [po('a'), po('b'), po('c'), po('d')],
      directCosts: [dc('d1', 'a', 11500.98), dc('d2', 'c', 11000)],
      poInvoices: [{ po_id: 'b', paid_amount: 12000 }, { po_id: 'c', paid_amount: 12500 }, { po_id: 'd', paid_amount: 3000 }],
    })
    const cost = id => r.items.find(i => i.po.id === id).cost
    expect(cost('a')).toBe(11500.98)
    expect(cost('b')).toBe(12000)
    expect(cost('c')).toBe(12500)
    expect(cost('d')).toBe(10000)
    expect(r.total).toBe(r2(11500.98 + 12000 + 12500 + 10000))
  })

  test('owner-paid invoices still count in the max (PO is counted either way)', () => {
    const r = completionReportPOs({
      job: NV_JOB, budgetItemIds: [],
      purchaseOrders: [{ id: 'a', status: 'issued', amount: 100, payer_override: 'owner' }],
      poInvoices: [{ po_id: 'a', paid_amount: 150, status: 'paid_by_owner', paid_by_owner: true }],
    })
    expect(r.total).toBe(150)
    expect(r.ownerTotal).toBe(150)
  })

  test('linked DC credit subtracts; pending / rejected linked DCs ignored', () => {
    const r = completionReportPOs({
      job: NV_JOB, budgetItemIds: ['b1'],
      purchaseOrders: [{ id: 'a', status: 'issued', amount: 1000, budget_item_id: 'b1' }],
      directCosts: [
        { id: 'd1', purchase_order_id: 'a', status: 'approved', amount: 1500 },
        { id: 'd2', purchase_order_id: 'a', status: 'approved', amount: 200, is_credit: true },
        { id: 'd3', purchase_order_id: 'a', status: 'pending', amount: 9000 },
        { id: 'd4', purchase_order_id: 'a', status: 'rejected', amount: 9000 },
      ],
    })
    expect(r.items[0].dcPaid).toBe(1300)
    expect(r.total).toBe(1300)
    expect([...r.excludedDcIds].sort()).toEqual(['d1', 'd2'])
    expect(r.excludedDcTotal).toBe(1300)
  })

  test('excludedDcIds: committed-PO links only; dcsAfterPOLinks filters exactly those', () => {
    const dcs = [
      { id: 'x1', purchase_order_id: 'issued1', status: 'approved', amount: 100 },
      { id: 'x2', purchase_order_id: 'draft1', status: 'approved', amount: 200 },
      { id: 'x3', purchase_order_id: 'other-job-po', status: 'approved', amount: 300 },
      { id: 'x4', purchase_order_id: null, status: 'approved', amount: 400 },
    ]
    const r = completionReportPOs({
      job: NV_JOB, budgetItemIds: [],
      purchaseOrders: [{ id: 'issued1', status: 'issued', amount: 50 }, { id: 'draft1', status: 'draft', amount: 70 }],
      directCosts: dcs,
    })
    expect([...r.excludedDcIds]).toEqual(['x1'])
    expect(r.excludedDcTotal).toBe(100)
    expect(r.total).toBe(100) // max(50, 100)
    expect(dcsAfterPOLinks(dcs, r).map(d => d.id)).toEqual(['x2', 'x3', 'x4'])
  })

  test('pre-067 shape (no purchase_order_id key): nothing excluded, total = Σ PO cost', () => {
    const dcs = [{ id: 'd1', status: 'approved', amount: 500 }, { id: 'd2', status: 'approved', amount: 700 }]
    const r = completionReportPOs({
      job: NV_JOB, budgetItemIds: ['b1'],
      purchaseOrders: [{ id: 'a', status: 'issued', amount: 400, budget_item_id: 'b1' }, { id: 'b', status: 'received', amount: 600 }],
      directCosts: dcs,
    })
    expect(r.excludedDcIds.size).toBe(0)
    expect(r.excludedDcTotal).toBe(0)
    expect(r.total).toBe(1000)
    expect(dcsAfterPOLinks(dcs, r)).toEqual(dcs)
  })

  test('owner pays: override / job payer / legacy payment_type; owner POs are IN total', () => {
    const a = completionReportPOs({
      job: { po_payer: 'nv' }, budgetItemIds: [],
      purchaseOrders: [{ id: 'o', status: 'issued', amount: 300, payer_override: 'owner' }, { id: 'n', status: 'issued', amount: 200 }],
    })
    expect(a).toMatchObject({ ownerTotal: 300, nvTotal: 200, total: 500 })
    const b = completionReportPOs({
      job: { po_payer: 'owner' }, budgetItemIds: [],
      purchaseOrders: [{ id: 'n', status: 'issued', amount: 80, payer_override: 'nv' }, { id: 'o', status: 'issued', amount: 20 }],
    })
    expect(b).toMatchObject({ ownerTotal: 20, nvTotal: 80, total: 100 })
    const c = completionReportPOs({
      job: { id: 'legacy' }, budgetItemIds: [],
      purchaseOrders: [{ id: 'o', status: 'issued', amount: 11, payment_type: 'check' }, { id: 'n', status: 'issued', amount: 22, payment_type: 'reimbursement' }],
    })
    expect(c).toMatchObject({ ownerTotal: 11, nvTotal: 22, total: 33 })
    for (const r of [a, b, c]) expect(r.total).toBe(r2(r.ownerTotal + r.nvTotal))
  })

  test('unassigned: no budget_item_id, or a line not on the job; byLine has only real lines', () => {
    const r = completionReportPOs({
      job: NV_JOB, budgetItemIds: new Set(['b1']),
      purchaseOrders: [
        { id: 'a', status: 'issued', amount: 10, budget_item_id: 'b1' },
        { id: 'b', status: 'issued', amount: 20, budget_item_id: null },
        { id: 'c', status: 'issued', amount: 30, budget_item_id: 'deleted-line', payer_override: 'owner' },
      ],
    })
    expect(r.byLine).toEqual({ b1: 10 })
    expect(r.unassigned).toEqual({ count: 2, total: 50, ownerTotal: 30 })
    expect(r.items.find(i => i.po.id === 'c').lineId).toBe(null)
  })

  test('byVendor groups trimmed / case-insensitive vendor, splits owner vs NV, sorted by amount', () => {
    const r = completionReportPOs({
      job: NV_JOB, budgetItemIds: [],
      purchaseOrders: [
        { id: '1', status: 'issued', amount: 100, vendor_name: 'Acme Supply', po_number: 'PO-1' },
        { id: '2', status: 'issued', amount: 50, vendor_name: '  acme supply ', po_number: 'PO-2' },
        { id: '3', status: 'issued', amount: 500, vendor_name: 'ACME SUPPLY', po_number: 'PO-3', payer_override: 'owner' },
        { id: '4', status: 'issued', amount: 150, vendor_name: 'Beta', po_number: 'PO-4' },
        { id: '5', status: 'issued', amount: 150, vendor_name: '', po_number: 'PO-5' },
      ],
    })
    expect(r.byVendor).toEqual([
      { vendor: 'ACME SUPPLY', ownerPays: true, count: 1, poNumbers: ['PO-3'], amount: 500 },
      { vendor: '(no vendor)', ownerPays: false, count: 1, poNumbers: ['PO-5'], amount: 150 },
      { vendor: 'Acme Supply', ownerPays: false, count: 2, poNumbers: ['PO-1', 'PO-2'], amount: 150 },
      { vendor: 'Beta', ownerPays: false, count: 1, poNumbers: ['PO-4'], amount: 150 },
    ])
  })
})

// ── 2. purchaseOrdersSectionHtml ─────────────────────────────────────────────
describe('2. purchaseOrdersSectionHtml', () => {
  const report = (pos, extra = {}) => completionReportPOs({ job: NV_JOB, budgetItemIds: ['b1'], purchaseOrders: pos, ...extra })

  test("'' when nothing to show", () => {
    expect(purchaseOrdersSectionHtml(report([]), { fmt })).toBe('')
  })

  test('"Paid by owner" only when an owner PO is present', () => {
    const nvOnly = purchaseOrdersSectionHtml(report([{ id: 'a', status: 'issued', amount: 10, vendor_name: 'V', budget_item_id: 'b1' }]), { fmt })
    expect(nvOnly).toContain('Purchase Orders — $10.00 committed')
    expect(nvOnly).toContain('Total purchase orders')
    expect(nvOnly).not.toContain('Paid by owner')
    const withOwner = purchaseOrdersSectionHtml(report([
      { id: 'a', status: 'issued', amount: 10, vendor_name: 'V', budget_item_id: 'b1' },
      { id: 'b', status: 'issued', amount: 30, vendor_name: 'W', budget_item_id: 'b1', payer_override: 'owner' },
    ]), { fmt })
    expect(withOwner).toContain('<span style="color:#888"> · Paid by owner</span>')
    expect(withOwner).toContain('of which Paid by owner')
    expect(withOwner).toContain('of which paid by NV')
  })

  test('escapes vendor, PO number and load error', () => {
    const html = purchaseOrdersSectionHtml(report([
      { id: 'a', status: 'issued', amount: 10, vendor_name: 'A&B <Co>', po_number: '<script>alert(1)</script>', budget_item_id: 'b1' },
    ]), { fmt, loadError: `<script>x</script>"'` })
    expect(html).toContain('A&amp;B &lt;Co&gt;')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;&quot;&#39;')
    expect(html).not.toMatch(/<script>/)
    expect(escapeReportHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;')
  })

  test('load-error red block comes first and is shown even with no POs', () => {
    const html = purchaseOrdersSectionHtml(report([]), { fmt, loadError: 'Not found.' })
    expect(html).toContain('color:#cc0000')
    expect(html).toContain('Purchase orders could not be loaded (Not found.). Total Project Costs and Gross Profit do NOT include purchase orders.')
    const both = purchaseOrdersSectionHtml(report([{ id: 'a', status: 'issued', amount: 10, budget_item_id: 'b1' }]), { fmt, loadError: 'x' })
    expect(both.indexOf('could not be loaded')).toBeGreaterThan(both.indexOf('section-title'))
    expect(both.indexOf('could not be loaded')).toBeLessThan(both.indexOf('<table'))
  })

  test('draft note, unassigned note, excluded-DC note, pre-067 note only when linkMissing', () => {
    const r = report([
      { id: 'a', status: 'issued', amount: 10, budget_item_id: null },
      { id: 'd', status: 'draft', amount: 99 },
    ], { directCosts: [{ id: 'x', purchase_order_id: 'a', status: 'approved', amount: 25 }] })
    const html = purchaseOrdersSectionHtml(r, { fmt })
    expect(html).toContain('Includes 1 purchase order(s) not on a budget line ($25.00)')
    expect(html).toContain('1 draft purchase order(s) ($99.00) are not counted.')
    expect(html).toContain('$25.00 of direct costs linked to these purchase orders is counted here, not under Direct Costs.')
    expect(html).not.toContain(PO_LINK_MISSING_NOTE)
    expect(purchaseOrdersSectionHtml(r, { fmt, linkMissing: true })).toContain('Direct costs cannot be linked to purchase orders yet. If a PO purchase was also entered as a direct cost, it is counted in both places.')
    // drafts only: section shows, no pre-067 note (no committed POs)
    const draftsOnly = purchaseOrdersSectionHtml(report([{ id: 'd', status: 'draft', amount: 5 }]), { fmt, linkMissing: true })
    expect(draftsOnly).toContain('draft purchase order(s)')
    expect(draftsOnly).not.toContain(PO_LINK_MISSING_NOTE)
  })
})

// ── Braum's Clarksville (#7553) fixture ──────────────────────────────────────
describe("Braum's Clarksville fixture (mirrors #7553)", () => {
  test('total costs 3,178,767.00, gross profit 22,402.76, margin 0.70%', () => {
    const revenue = 3201169.76, subs = 2213919.52, dcTotal = 869818.87, labor = 10123.05
    const pos = [
      { id: 'p1', status: 'issued', amount: 20000.00, budget_item_id: 'l1', vendor_name: 'Supply A' },
      { id: 'p2', status: 'received', amount: 15000.00, budget_item_id: 'l2', vendor_name: 'Supply B' },
      { id: 'p3', status: 'issued', amount: 12500.00, budget_item_id: 'l3', vendor_name: 'Supply C' },
      { id: 'p4', status: 'closed', amount: 10079.84, budget_item_id: 'l1', vendor_name: 'Supply A' },
      { id: 'p5', status: 'issued', amount: 9500.00, budget_item_id: 'l2', vendor_name: 'Supply D' },
      { id: 'p6', status: 'received', amount: 8000.00, budget_item_id: 'l3', vendor_name: 'Supply E' },
      { id: 'p7', status: 'issued', amount: 9825.72, budget_item_id: null, vendor_name: 'Supply F' },
      { id: 'p8', status: 'closed', amount: 0, budget_item_id: null, vendor_name: 'Supply G' },
    ]
    // Pre-067 direct costs (no purchase_order_id key): nothing is excluded.
    const dcs = [{ id: 'd1', status: 'approved', amount: dcTotal, budget_item_id: 'l1' }]
    const r = completionReportPOs({ purchaseOrders: pos, directCosts: dcs, job: { po_payer: 'nv' }, budgetItemIds: ['l1', 'l2', 'l3'] })
    expect(r.items).toHaveLength(8)
    expect(r.total).toBe(84905.56)
    expect(r.unassigned).toEqual({ count: 2, total: 9825.72, ownerTotal: 0 })
    const dcsNet = dcsAfterPOLinks(dcs, r)
    const dcNet = dcsNet.reduce((a, c) => a + (c.is_credit ? -1 : 1) * Number(c.amount || 0), 0)
    // Same formula as buildCompletionReportHtml.
    const totalCosts = subs + dcNet + r.total + labor
    const grossProfit = revenue - totalCosts
    const margin = grossProfit / revenue * 100
    expect(r2(totalCosts)).toBe(3178767.00)
    expect(r2(grossProfit)).toBe(22402.76)
    expect(margin.toFixed(2)).toBe('0.70')
  })
})

// ── 3. page source ───────────────────────────────────────────────────────────
describe('3. app/jobdetail/page.js buildCompletionReportHtml', () => {
  const page = read('app/jobdetail/page.js')
  const start = page.indexOf('async function buildCompletionReportHtml')
  const rest = page.slice(start + 10)
  const nextFn = rest.search(/\n {2}(async )?function \w+\(/)
  const body = page.slice(start, start + 10 + nextFn)

  test('loads POs / invoices and wires the helpers', () => {
    expect(start).toBeGreaterThan(0)
    for (const s of ['/api/purchase-orders?job_id=', '/api/po-invoices?job_id=', 'completionReportPOs(', 'dcsAfterPOLinks(', 'purchaseOrdersSectionHtml(']) expect(body).toContain(s)
    expect(body).toContain('totalCosts = subCostsTotal + dcTotal + poTotal + laborTotal')
    expect(page).toContain("import { completionReportPOs, dcsAfterPOLinks, purchaseOrdersSectionHtml } from '../../lib/completion-report-pos'")
  })

  test('dcTotal / dcByCategory / dcByBudgetItem come from dcsNet, not dcs', () => {
    expect(body).toMatch(/const dcTotal = dcsNet\.reduce/)
    expect(body).toMatch(/const dcByCategory = \{\}\s*;dcsNet\.forEach/)
    expect(body).toMatch(/const dcByBudgetItem = \{\}\s*;dcsNet\.forEach/)
    expect(body).not.toMatch(/\(dcs \|\| \[\]\)\.(reduce|forEach)/)
  })

  test('template has the Purchase Orders column and the unassigned row', () => {
    expect(body).toContain('<th class="r">Purchase Orders</th>')
    expect(body).toContain('Unassigned purchase orders')
    expect(body).toContain('incl. Paid by owner')
  })

  test('EAC tab passes purchaseOrders and shows the unassigned PO note', () => {
    expect(page).toMatch(/billingLines: jobBillingLines, alloc: billingAlloc,\s*purchaseOrders,\s*\}\)/)
    expect(page).toContain('Includes ${fmtCents(T.unassignedPOs)} of purchase orders not on a budget line')
  })

  test('residential files unchanged', () => {
    const sha = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'lib/residential-print.js'))).digest('hex')
    expect(sha).toBe('518c920196ec93b184f2abb6cff6a4e7eab4dc0677e71226403b5605798e1fae')
    const diff = execFileSync('git', ['diff', '--stat', 'HEAD', '--', 'app/residentialjobdetail/page.js', 'lib/residential-print.js'], { cwd: ROOT, encoding: 'utf8' })
    expect(diff.trim()).toBe('')
  })
})

// ── 4. jobEacSummary ─────────────────────────────────────────────────────────
describe('4. jobEacSummary unassigned POs', () => {
  const items = [{ id: 'b1', budget_amount: 10000, owner_amount: 12000, cost_code: '0100', description: 'Framing' }]
  const base = extra => jobEacSummary({ items, directCosts: [], contracts: [], ...extra })

  test('non-draft PO with no line adds to costEac and reduces projProfit', () => {
    const before = base({})
    const after = base({ purchaseOrders: [{ id: 'p', status: 'issued', amount: 1500, budget_item_id: null }] })
    expect(after.totals.unassignedPOs).toBe(1500)
    expect(after.totals.costEac).toBe(before.totals.costEac + 1500)
    expect(after.totals.variance).toBe(before.totals.variance - 1500)
    expect(after.totals.projProfit).toBe(before.totals.projProfit - 1500)
    expect(after.rows).toEqual(before.rows)
  })

  test('draft PO with no line does not count', () => {
    const before = base({})
    const after = base({ purchaseOrders: [{ id: 'p', status: 'draft', amount: 1500, budget_item_id: null }] })
    expect(after.totals).toEqual(before.totals)
    expect(after.totals.unassignedPOs).toBe(0)
  })

  test('assigned PO is unchanged (counted on its line, not again)', () => {
    const pos = [{ id: 'p', status: 'issued', amount: 15000, budget_item_id: 'b1' }]
    const r = base({ purchaseOrders: pos })
    expect(r.totals.unassignedPOs).toBe(0)
    expect(r.rows[0].committed).toBe(15000)
    expect(r.totals.costEac).toBe(15000)
  })

  test('no POs: rows and every other total equal to before (unassignedPOs 0)', () => {
    const r = base({})
    const { unassignedPOs, ...rest } = r.totals
    expect(unassignedPOs).toBe(0)
    expect(rest).toEqual({ budget: 10000, revenue: 12000, spent: 0, committed: 0, contracted: 0, eac: 10000, costEac: 10000, variance: 0, projProfit: 2000, unassignedOverage: 0, unassignedOverageNoLine: 0 })
  })
})

// ── 5. /api/job-profit (mock db) ─────────────────────────────────────────────
const JOB = '8ae26b84-c4df-4a75-a466-48ee7bed9f0c'
const SCHEMA = {
  jobs: ['id', 'contract_value', 'project_name'],
  budget_items: ['id', 'job_id', 'budget_amount', 'owner_amount', 'forecast_eac', 'cost_code', 'description'],
  direct_costs: ['id', 'job_id', 'budget_item_id', 'amount', 'status', 'is_credit'],
  subcontracts: ['id', 'job_id', 'sub_id', 'contract_value', 'description', 'status', 'budget_item_id', 'vendor_name', 'budget_allocations'],
  subcontract_summary: ['id', 'job_id', 'sub_id', 'contract_value', 'description', 'onedrive_url', 'status', 'created_at', 'approved_change_orders', 'adjusted_contract_value', 'remaining_balance'],
  subcontract_sov_lines: ['id', 'subcontract_id', 'budget_item_id', 'scheduled_value'],
  change_orders: ['id', 'subcontract_id', 'status', 'amount', 'sov'],
  purchase_orders: ['id', 'job_id', 'budget_item_id', 'amount', 'status'],
  employee_job_allocations: ['id', 'job_id', 'allocation_type', 'percentage', 'start_date', 'end_date', 'budget_item_id', 'budget_line',
    'employees(weekly_salary', 'weekly_truck', 'weekly_healthcare', 'weekly_taxes)'],
  billing_submissions: ['id', 'job_id', 'sub_id', 'company_name', 'amount_billed', 'status', 'retainage_held', 'submitted_at'],
  billing_sov_lines: ['billing_submission_id', 'sov_line_id', 'amount'],
}
let db, mockAuth

function mockQuery(table) {
  const filters = []
  let cols = ''
  let rangeArgs = null
  let limitN = null
  const run = () => {
    if (!SCHEMA[table]) return { data: null, error: { code: 'PGRST205', message: `Could not find the table 'public.${table}' in the schema cache` } }
    const wanted = cols.split(',').map(c => c.trim()).filter(Boolean)
    const missing = wanted.find(c => !SCHEMA[table].includes(c))
    if (missing) return { data: null, error: { code: '42703', message: `column ${table}.${missing} does not exist` } }
    let rows = (db[table] || []).filter(r => filters.every(f => f(r)))
    if (rangeArgs) rows = rows.slice(rangeArgs[0], rangeArgs[1] + 1)
    if (limitN != null) rows = rows.slice(0, limitN)
    return { data: rows.map(r => Object.fromEntries(wanted.map(c => [c, r[c] ?? null]))), error: null }
  }
  const q = {
    select: c => { cols = c; return q },
    order: () => q,
    limit: n => { limitN = n; return q },
    range: (a, b) => { rangeArgs = [a, b]; return q },
    eq: (c, v) => { filters.push(r => r[c] === v); return q },
    in: (c, vs) => { filters.push(r => vs.includes(r[c])); return q },
    then: (res, rej) => Promise.resolve(run()).then(res, rej),
  }
  return q
}

jest.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: t => mockQuery(t) }) }))
jest.mock('../lib/server-auth', () => {
  const actual = jest.requireActual('../lib/server-auth')
  return { ...actual, requirePM: async () => (actual.isPM(mockAuth.role) ? mockAuth : { error: Response.json({ error: 'Forbidden' }, { status: 403 }) }) }
})

describe('5. /api/job-profit counts an unassigned PO once', () => {
  const route = require('../app/api/job-profit/route')
  const post = () => route.POST(new Request('http://x/api/job-profit', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ job_ids: [JOB] }),
  }))
  beforeEach(() => {
    mockAuth = { userId: 'u1', email: 'me@nv.co', role: 'principal', error: null }
    db = {
      jobs: [{ id: JOB, contract_value: 50000 }],
      budget_items: [{ id: 'b1', job_id: JOB, budget_amount: 10000, owner_amount: 10000, forecast_eac: null, cost_code: '0100', description: 'Framing' }],
      direct_costs: [],
      subcontracts: [{ id: 'sc1', job_id: JOB, budget_item_id: 'b1', contract_value: 30000 }],
      subcontract_summary: [{ id: 'sc1', job_id: JOB, contract_value: 30000, approved_change_orders: 0, adjusted_contract_value: 30000 }],
    }
    jest.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => console.error.mockRestore())

  test('issued $1,000 unassigned PO in eac exactly once; $5,000 draft not counted', async () => {
    const without = (await (await post()).json()).profits[JOB]
    db.purchase_orders = [
      { id: 'po1', job_id: JOB, budget_item_id: null, amount: 1000, status: 'issued' },
      { id: 'po2', job_id: JOB, budget_item_id: null, amount: 5000, status: 'draft' },
    ]
    const res = await post()
    expect(res.status).toBe(200)
    const withPO = (await res.json()).profits[JOB]
    expect(without.eac).toBe(30000)
    expect(withPO.eac).toBe(without.eac + 1000)
    expect(withPO.projected_profit).toBe(without.projected_profit - 1000)
  })
})

// ── 6. handler counts ────────────────────────────────────────────────────────
describe('6. handler counts unchanged', () => {
  const RE = /\bon(Click|DoubleClick|ContextMenu|Change|Input|Submit|KeyDown|KeyUp|KeyPress|Focus|Blur|Mouse[A-Za-z]*|Drag[A-Za-z]*|Drop|Error|Load|Paste|Copy|Cut|Scroll|Touch[A-Za-z]*|Pointer[A-Za-z]*|Wheel)=/g
  test.each([
    ['app/jobdetail/page.js', 810], // prompt153: +1 onChange (State of organization input)
    ['app/residentialjobdetail/page.js', 282],
    ['app/admin/page.js', 114],
    ['app/dashboard/page.js', 567],
    ['app/bid/[id]/page.js', 77],
    ['app/submit/page.js', 98],
  ])('%s → %i', (rel, n) => {
    expect((read(rel).match(RE) || []).length).toBe(n)
  })
  test('new / touched lib files have no handlers', () => {
    for (const rel of ['lib/completion-report-pos.js', 'lib/eac-forecast.js', 'lib/po-cash.js', 'app/api/job-profit/route.js']) {
      expect((read(rel).match(RE) || []).length).toBe(0)
    }
  })
  test('no new import path with sign / draw / invite in the new lib', () => {
    const imports = read('lib/completion-report-pos.js').match(/from '[^']+'/g)
    expect(imports).toEqual(["from './po-cash'", "from './po-invoices'"])
  })
})

// ── 7. scope check ───────────────────────────────────────────────────────────
describe('7. scope check', () => {
  test.each(['app/jobdetail/page.js', 'lib/completion-report-pos.js', 'lib/eac-forecast.js'])('%s', rel => {
    const out = execFileSync(process.execPath, [path.join(__dirname, 'helpers', 'scope-check.js'), path.join(ROOT, rel)], {
      cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    })
    expect(JSON.parse(out)).toEqual({ ok: true, hits: [] })
  })
})
