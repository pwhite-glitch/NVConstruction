/**
 * Prompt 130 — a stale single budget line (subcontracts.budget_item_id) must not win over a
 * later split (budget_allocations over 2+ lines).
 *  - Placement: applyBillingToAia (payAppBillingPlacement) and the Budget tab (subBilledByLine)
 *    both go through placeSubBilling: SOV line's own line → the split → the single main line.
 *  - Split chip: billingSplitLineCount counts a split even when a main line is still set.
 *  - Save: /api/subcontracts POST / PUT clear budget_item_id in the SAME write as a 2+ line split
 *    and log the clear (change_log field_name 'budget_item_id') only after that write succeeds.
 * Mocked fixture data only (WeldersToGo / Braum's #7545 shape; ETR from prompt 129). No database.
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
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
  return { ...actual, denyJob: jest.fn(async () => null), denyJobOf: jest.fn(async () => null) }
})
jest.mock('../lib/sub-access', () => ({ canAccessSubcontract: async () => true, ensureContractAssignment: async () => ({ ok: true }) }))
jest.mock('resend', () => ({ Resend: function Resend() { this.emails = { send: async () => ({ data: {}, error: null }) } } }))

const { allocateJobBillings, billingLineWarning, billingSplitLineCount, clearSplitMainLine } = require('../lib/contract-billing')
const { subBilledByLine, placeSubBilling, spreadByContractShare, payAppBillingPlacement, payAppNoMainLinePlacement } = require('../lib/eac-forecast')
const { validateSubcontract } = require('../lib/bot-rules')
const subcontracts = require('../app/api/subcontracts/route')

const root = path.join(__dirname, '..')
const read = p => fs.readFileSync(path.join(root, p), 'utf8')
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)) }
const cents = n => Math.round(n * 100) / 100

// ── WeldersToGo — Braum's Russellville #7545 (mocked) ──────────────────────
const GATES = '20f90af2-f7df-4db8-816b-5a092af8a01c'     // 3100-3 FABRICATED STEEL (Dumpster Gates)
const STRUCT = '4ce44fc6-0f84-4172-a530-797104689dac'    // 3100-3 STRUCTURAL STEEL PACKAGE (stale main line)
const welders = (extra = {}) => ({
  id: '27a12cd3-65f5-4dec-9bfb-56fa013f5a12',
  sub_id: 'welders-sub',
  vendor_name: 'WeldersToGo',
  contract_value: 87000,
  budget_item_id: STRUCT,
  budget_allocations: [
    { budget_item_id: GATES, amount: 12100 },
    { budget_item_id: STRUCT, amount: 74900 },
  ],
  ...extra,
})
const weldersBilling = (amount_billed = 68500, id = 'wtg-68500') => ({
  id, job_id: 'ab417d57-38ed-4467-9fb6-1d5dff2db300', company_name: 'WeldersToGo', sub_id: 'welders-sub',
  amount_billed, status: 'approved', retainage_held: 0,
})
// 68,500 × 12,100 / 87,000 = 9,527.0115 → 9,527.01; Structural takes the remainder 58,972.99.
const WELDERS_68500 = { [GATES]: 9527.01, [STRUCT]: 58972.99 }

// ── ETR 7 Point #124 (prompt 129, mocked) ──────────────────────────────────
const HVAC = '9392b528-21f5-4b83-8e43-364839f1f26d'
const HOODS = 'c20a8ef6-b846-489b-85cf-603c6b7466f5'
const etrContract = () => ({
  id: '1affdcbe-dbef-436e-8e02-02ce33d7eedf', sub_id: 'etr-sub', vendor_name: 'ETR', contract_value: 168100,
  budget_item_id: null, budget_allocations: [{ amount: 84000, budget_item_id: HVAC }, { amount: 84100, budget_item_id: HOODS }],
})
const etrBilling = () => ({ id: 'etr-b', company_name: 'ETR', sub_id: 'etr-sub', amount_billed: 68613.67, status: 'approved' })

const allocFor = (contracts, submissions) => allocateJobBillings({ contracts, submissions, sovLines: [], billingLines: [] })

describe('placement: stale main line never wins over the split', () => {
  test('WeldersToGo $68,500 (no SOV lines): pro rata over the split, not 100% on the stale line', () => {
    const c = welders()
    const g703 = payAppBillingPlacement({ billing: weldersBilling(), contract: c, contracts: [c] })
    expect(g703).toEqual(WELDERS_68500)
    expect(cents(g703[GATES] + g703[STRUCT])).toBe(68500)
    expect(g703).not.toEqual({ [STRUCT]: 68500 })
    expect(g703[GATES]).not.toBe(0)
    // Same from placeSubBilling and subBilledByLine (Budget tab).
    expect(placeSubBilling({ contractAmounts: { [c.id]: 68500 }, contractById: { [c.id]: c } }).byLine).toEqual(WELDERS_68500)
    const budget = subBilledByLine({ contracts: [c], submissions: [weldersBilling()] })
    expect(budget.byLine).toEqual(WELDERS_68500)
    expect(budget.unplaced).toBe(0)
    expect(g703).toEqual(budget.byLine)
    // The prompt 129 name is the same helper.
    expect(payAppNoMainLinePlacement).toBe(payAppBillingPlacement)
  })

  test('WeldersToGo per-billing ($31,250 / $31,250 / $6,000): G703 apply == Budget tab, each billing sums to its amount', () => {
    const c = welders()
    const bills = [weldersBilling(31250, 'e7aad505'), weldersBilling(31250, 'ce717d7c'), weldersBilling(6000, 'c862db0c')]
    let g = 0, s = 0
    for (const b of bills) {
      const placed = payAppBillingPlacement({ billing: b, contract: c, contracts: [c] })
      expect(Object.keys(placed).sort()).toEqual([GATES, STRUCT].sort())
      expect(cents(placed[GATES] + placed[STRUCT])).toBe(b.amount_billed)
      g += placed[GATES]; s += placed[STRUCT]
    }
    expect(spreadByContractShare(c, 31250)).toEqual([[GATES, 4346.26], [STRUCT, 26903.74]])
    expect(spreadByContractShare(c, 6000)).toEqual([[GATES, 834.48], [STRUCT, 5165.52]])
    // Budget tab adds the same per-billing parts (one contract for this sub → allocateJobBillings fallback).
    const budget = subBilledByLine({ contracts: [c], submissions: bills })
    expect(budget.byLine).toEqual({ [GATES]: cents(g), [STRUCT]: cents(s) })
    expect(budget.byLine).toEqual({ [GATES]: 9527, [STRUCT]: 58973 })
  })

  test('prompt 129 ETR fixture (no main line) still places 34286.43 / 34327.24', () => {
    const c = etrContract()
    expect(payAppBillingPlacement({ billing: etrBilling(), contract: c, contracts: [c] })).toEqual({ [HVAC]: 34286.43, [HOODS]: 34327.24 })
    expect(subBilledByLine({ contracts: [c], submissions: [etrBilling()] }).byLine).toEqual({ [HVAC]: 34286.43, [HOODS]: 34327.24 })
  })

  test("SOV lines' own budget lines win even with a stale main line + split; a line without one is spread", () => {
    const c = welders()
    const lines = [
      { amount: 1000, subcontract_sov_lines: { subcontract_id: c.id, budget_item_id: 'SOV-OWN', subcontracts: { budget_item_id: STRUCT } } },
      { amount: 8700, subcontract_sov_lines: { subcontract_id: c.id, budget_item_id: null, subcontracts: { budget_item_id: STRUCT } } },
    ]
    const placed = payAppBillingPlacement({ billing: weldersBilling(9700), lines, contracts: [c] })
    expect(placed).toEqual({ 'SOV-OWN': 1000, [GATES]: 1210, [STRUCT]: 7490 })
    expect(placed[STRUCT]).not.toBe(8700)
    const billingLines = lines.map(l => ({ ...l, billing_submission_id: 'wtg-9700' }))
    const budget = subBilledByLine({ contracts: [c], submissions: [weldersBilling(9700, 'wtg-9700')], billingLines })
    expect(budget.byLine).toEqual(placed)
  })

  test('SOV line whose contract is not loaded on the page falls back to the joined subcontracts row (split first)', () => {
    const lines = [{ amount: 870, subcontract_sov_lines: { subcontract_id: 'not-loaded', budget_item_id: null, subcontracts: { budget_item_id: STRUCT, budget_allocations: welders().budget_allocations } } }]
    expect(payAppBillingPlacement({ billing: weldersBilling(870), lines, contracts: [] })).toEqual({ [GATES]: 121, [STRUCT]: 749 })
    const mainOnly = [{ amount: 50, subcontract_sov_lines: { subcontract_id: 'not-loaded', budget_item_id: null, subcontracts: { budget_item_id: STRUCT } } }]
    expect(payAppBillingPlacement({ billing: weldersBilling(50), lines: mainOnly, contracts: [] })).toEqual({ [STRUCT]: 50 })
  })

  test('main line only (no / empty / zero-total allocations): still 100% on the main line', () => {
    for (const budget_allocations of [null, [], [{ budget_item_id: GATES, amount: 0 }, { budget_item_id: STRUCT, amount: 0 }]]) {
      const c = welders({ budget_allocations })
      expect(payAppBillingPlacement({ billing: weldersBilling(), contract: c, contracts: [c] })).toEqual({ [STRUCT]: 68500 })
      expect(subBilledByLine({ contracts: [c], submissions: [weldersBilling()] }).byLine).toEqual({ [STRUCT]: 68500 })
    }
  })

  test('nothing to place → empty map (manual picker path)', () => {
    const none = welders({ budget_item_id: null, budget_allocations: [] })
    expect(payAppBillingPlacement({ billing: weldersBilling(), contract: none, contracts: [none] })).toEqual({})
    const zero = welders({ budget_item_id: null, budget_allocations: [{ budget_item_id: GATES, amount: 0 }] })
    expect(payAppBillingPlacement({ billing: weldersBilling(), contract: zero, contracts: [zero] })).toEqual({})
    expect(payAppBillingPlacement({ billing: weldersBilling(), contract: null, contracts: [] })).toEqual({})
  })
})

// Same tiny JSX renderer as prompt129-split-line-billing.test.js (jest cannot load @babel/core's ESM build).
const RENDER_SCRIPT = `
import { createRequire } from 'module'
import fs from 'fs'
const require = createRequire(process.cwd() + '/package.json')
const babel = require('@babel/core')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const jsx = ({ types: t }) => {
  const nameOf = n => (/^[a-z]/.test(n.name) ? t.stringLiteral(n.name) : t.identifier(n.name))
  return { visitor: { JSXElement: { exit(p) {
    const open = p.node.openingElement
    const props = open.attributes.map(a => t.objectProperty(t.stringLiteral(a.name.name),
      a.value == null ? t.booleanLiteral(true) : t.isJSXExpressionContainer(a.value) ? a.value.expression : a.value))
    const kids = []
    for (const c of p.node.children) {
      if (t.isJSXText(c)) { const v = c.value.replace(/\\s*\\n\\s*/g, ''); if (v) kids.push(t.stringLiteral(v)) }
      else if (t.isJSXExpressionContainer(c)) kids.push(c.expression)
      else kids.push(c)
    }
    p.replaceWith(t.callExpression(t.memberExpression(t.identifier('React'), t.identifier('createElement')),
      [nameOf(open.name), props.length ? t.objectExpression(props) : t.nullLiteral(), ...kids]))
  } } } }
}
const src = fs.readFileSync('app/components/NoBudgetLinePill.js', 'utf8')
const { code } = babel.transformSync(src, {
  babelrc: false, configFile: false, filename: 'NoBudgetLinePill.js',
  parserOpts: { plugins: ['jsx'] }, plugins: [jsx],
  presets: [[require.resolve('@babel/preset-env'), { targets: { node: 'current' }, modules: 'commonjs' }]],
})
const mod = { exports: {} }
new Function('module', 'exports', 'require', 'React', code)(mod, mod.exports, require, React)
const Pill = mod.exports.default
const cases = JSON.parse(process.argv[1])
process.stdout.write(JSON.stringify(cases.map(props => renderToStaticMarkup(React.createElement(Pill, props)))))
`
const renderPill = cases => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', RENDER_SCRIPT, JSON.stringify(cases)], { cwd: root, encoding: 'utf8' }))

describe('warning / Split chip', () => {
  const pillProps = c => {
    const cs = [c]
    const b = weldersBilling()
    const alloc = allocFor(cs, [b])
    return { warning: billingLineWarning(b, { contracts: cs, alloc }), splitLines: billingSplitLineCount(b, { contracts: cs, alloc }) }
  }

  test('stale main line + 2 positive allocations: no warning (both modes), split count 2', () => {
    const cs = [welders()]
    const b = weldersBilling()
    const alloc = allocFor(cs, [b])
    expect(billingLineWarning(b, { contracts: cs, alloc })).toBe('')
    expect(billingLineWarning(b, { contracts: cs, alloc, mode: 'residential' })).toBe('')
    expect(billingSplitLineCount(b, { contracts: cs, alloc })).toBe(2)
  })

  test('stale main line + 3-line split counts 3', () => {
    const c = welders({ budget_allocations: [...welders().budget_allocations, { budget_item_id: 'THIRD', amount: 1 }] })
    expect(pillProps(c)).toEqual({ warning: '', splitLines: 3 })
  })

  test('main line only: no warning, split count 0; no main line + no / zero allocations: existing wording, 0', () => {
    expect(pillProps(welders({ budget_allocations: [] }))).toEqual({ warning: '', splitLines: 0 })
    expect(pillProps(welders({ budget_allocations: [{ budget_item_id: STRUCT, amount: 87000 }] }))).toEqual({ warning: '', splitLines: 1 })
    const msg = 'Subcontract WeldersToGo has no budget line — assign one so this billing lands on the right G703 line.'
    expect(pillProps(welders({ budget_item_id: null, budget_allocations: [] }))).toEqual({ warning: msg, splitLines: 0 })
    expect(pillProps(welders({ budget_item_id: null, budget_allocations: [{ budget_item_id: GATES, amount: 0 }, { budget_item_id: STRUCT, amount: 0 }] }))).toEqual({ warning: msg, splitLines: 0 })
    const cs = [welders({ budget_item_id: null, budget_allocations: null })]
    const b = weldersBilling()
    expect(billingLineWarning(b, { contracts: cs, alloc: allocFor(cs, [b]), mode: 'residential' }))
      .toBe('Subcontract WeldersToGo has no budget line — assign one so this billing lands on the right budget line.')
  })

  test('unmatched billing still gets "Couldn\'t match…" and no chip', () => {
    const cs = [welders({ sub_id: 'OTHER', vendor_name: 'Someone Else' })]
    const b = weldersBilling()
    const alloc = allocFor(cs, [b])
    expect(billingLineWarning(b, { contracts: cs, alloc })).toBe("Couldn't match this billing to a subcontract — the pay app will ask you to pick its budget line.")
    expect(billingSplitLineCount(b, { contracts: cs, alloc })).toBe(0)
  })

  test('NoBudgetLinePill: stale main line split shows "Split: 2 lines", never "No budget line"; main-line-only renders nothing', () => {
    const [split, mainOnly, noLine] = renderPill([
      pillProps(welders()),
      pillProps(welders({ budget_allocations: [] })),
      pillProps(welders({ budget_item_id: null, budget_allocations: [] })),
    ])
    expect(split).toContain('Split: 2 lines')
    expect(split).not.toContain('No budget line')
    expect(split).not.toContain('#f59e0b')
    expect(mainOnly).toBe('')
    expect(noLine).toContain('No budget line')
    expect(noLine).not.toContain('Split:')
  })
})

describe('save: clear the single line with a 2+ line split (payload builder)', () => {
  const two = [{ budget_item_id: GATES, amount: 12100 }, { budget_item_id: STRUCT, amount: 74900 }]

  test('2+ positive unique allocations + leftover id → same payload has the allocations AND budget_item_id: null', () => {
    const r = clearSplitMainLine({ vendor_name: 'WeldersToGo', budget_item_id: STRUCT, budget_allocations: two })
    expect(r).toEqual({ clear: true, lines: 2, fields: { vendor_name: 'WeldersToGo', budget_item_id: null, budget_allocations: two } })
    // Not clearing when the body sent no budget_item_id key still adds the null (same write).
    expect(clearSplitMainLine({ budget_allocations: two }).fields).toEqual({ budget_allocations: two, budget_item_id: null })
  })

  test('one allocation (or two entries on the same line, or a zero entry) keeps the single line', () => {
    expect(clearSplitMainLine({ budget_item_id: GATES, budget_allocations: [{ budget_item_id: GATES, amount: 5 }] }).clear).toBe(false)
    expect(clearSplitMainLine({ budget_item_id: GATES, budget_allocations: [{ budget_item_id: GATES, amount: 5 }, { budget_item_id: GATES, amount: 6 }] }).clear).toBe(false)
    expect(clearSplitMainLine({ budget_item_id: GATES, budget_allocations: [{ budget_item_id: GATES, amount: 5 }, { budget_item_id: STRUCT, amount: 0 }] }).clear).toBe(false)
  })

  test('budget_item_id only, saved row already split 2+ → cleared', () => {
    const r = clearSplitMainLine({ budget_item_id: STRUCT }, { sent: ['budget_item_id'], savedAllocations: two })
    expect(r).toEqual({ clear: true, lines: 2, fields: { budget_item_id: null } })
  })

  test('status-only / exhibits-only / generator-only / signed-url / overage-pick payloads never add a clear', () => {
    for (const f of [{ status: 'active' }, { generator_fields: { exhibits: [] } }, { signed_contract_url: 'contracts/x/y.pdf' }, { budget_allocations: two }]) {
      const sent = 'budget_allocations' in f ? [] : Object.keys(f) // overage pick sets budget_allocations internally; nothing was sent
      const r = clearSplitMainLine(f, { sent, savedAllocations: two })
      expect(r.clear).toBe(false)
      expect('budget_item_id' in r.fields).toBe(false)
    }
  })

  test('Bot API: a stale budget_item_id with 2 allocations saves null; one allocation sets it', () => {
    const base = { job_id: 'job1', vendor_name: 'WeldersToGo', contract_value: 87000 }
    expect(validateSubcontract({ ...base, budget_item_id: STRUCT, budget_allocations: two }).row.budget_item_id).toBeNull()
    expect(validateSubcontract({ ...base, budget_allocations: [two[0]] }).row.budget_item_id).toBe(GATES)
  })
})

describe('save: /api/subcontracts (mock db)', () => {
  const J = 'job-7545'
  const SC = welders().id
  function seed(extra = {}) {
    resetMockState({
      jobs: [{ id: J }],
      profiles: [{ id: 'pm1', full_name: 'Pat PM' }],
      subcontracts: [{ id: SC, job_id: J, vendor_name: 'WeldersToGo', contract_value: 87000, description: 'Steel', special_terms: null, status: 'active', signed_at: null, signed_contract_url: null, budget_item_id: STRUCT, budget_allocations: welders().budget_allocations, ...extra }],
      signing_requests: [],
      change_log: [],
    })
    mockState.auth = { userId: 'pm1', email: 'pm@nv.test', role: 'pm', error: null }
  }
  const req = (method, body) => new Request('http://x/api/subcontracts', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const put = body => subcontracts.PUT(req('PUT', body))
  const post = body => subcontracts.POST(req('POST', body))
  const scWrites = () => mockState.calls.filter(c => c.table === 'subcontracts' && (c.op === 'update' || c.op === 'insert'))
  const row = () => mockState.db.subcontracts.find(r => r.id === SC)
  const clearLogs = () => (mockState.db.change_log || []).filter(r => r.field_name === 'budget_item_id')
  const two = [{ budget_item_id: GATES, amount: 12100 }, { budget_item_id: STRUCT, amount: 74900 }]

  test('PUT with allocations + leftover id: ONE update carries both, then one change_log row', async () => {
    seed()
    const res = await put({ id: SC, budget_item_id: STRUCT, budget_allocations: two, retainage_pct: 10 })
    expect(res.status).toBe(200)
    expect(scWrites()).toHaveLength(1)
    expect(scWrites()[0].payload).toMatchObject({ budget_item_id: null, budget_allocations: two })
    expect(row().budget_item_id).toBeNull()
    await flush()
    expect(clearLogs()).toHaveLength(1)
    expect(clearLogs()[0]).toMatchObject({ entity_type: 'subcontract', entity_id: SC, field_name: 'budget_item_id', old_value: STRUCT, new_value: null, changed_by: 'pm1' })
    expect(clearLogs()[0].note).toBe('Main budget line cleared — subcontract is split across 2 budget lines — WeldersToGo')
  })

  test('PUT with budget_item_id only while the saved row is split 2+: cleared in that one update', async () => {
    seed()
    expect((await put({ id: SC, budget_item_id: STRUCT, vendor_name: 'WeldersToGo' })).status).toBe(200)
    expect(scWrites()).toHaveLength(1)
    expect(scWrites()[0].payload.budget_item_id).toBeNull()
    expect('budget_allocations' in scWrites()[0].payload).toBe(false)
    await flush()
    expect(clearLogs()).toHaveLength(1)
  })

  test('PUT one allocation keeps budget_item_id; no clear log', async () => {
    seed()
    expect((await put({ id: SC, budget_item_id: GATES, budget_allocations: [{ budget_item_id: GATES, amount: 87000 }] })).status).toBe(200)
    expect(row().budget_item_id).toBe(GATES)
    await flush()
    expect(clearLogs()).toHaveLength(0)
  })

  test('status-only, exhibits-only and overage-pick PUTs leave the stale id alone (no backfill)', async () => {
    seed({ status: 'draft' })
    expect((await put({ id: SC, status: 'active' })).status).toBe(200)
    expect(row().budget_item_id).toBe(STRUCT)
    expect((await put({ id: SC, exhibits: [] })).status).toBe(200)
    expect(row().budget_item_id).toBe(STRUCT)
    mockState.db.budget_items = [{ id: GATES, job_id: J, cost_code: '3100-3', description: 'FABRICATED STEEL' }]
    expect((await put({ id: SC, overage_line_budget_item_id: GATES })).status).toBe(200)
    expect(row().budget_item_id).toBe(STRUCT)
    for (const w of scWrites()) expect('budget_item_id' in w.payload).toBe(false)
    await flush()
    expect(clearLogs()).toHaveLength(0)
  })

  test('a row that already has a null main line: allocations save writes null, but nothing to log', async () => {
    seed({ budget_item_id: null })
    expect((await put({ id: SC, budget_allocations: two })).status).toBe(200)
    expect(scWrites()[0].payload).toMatchObject({ budget_item_id: null, budget_allocations: two })
    await flush()
    expect(clearLogs()).toHaveLength(0)
  })

  test('atomic failure: the update rejects → no change_log row, no second subcontract write, row unchanged', async () => {
    seed()
    const attempts = []
    mockState.failWrite = { subcontracts: (op, payload) => { attempts.push({ op, payload }); return op === 'update' ? 'boom' : null } }
    const res = await put({ id: SC, budget_item_id: STRUCT, budget_allocations: two })
    expect(res.status).toBe(500)
    expect(attempts).toHaveLength(1)
    expect(attempts[0].payload).toMatchObject({ budget_item_id: null, budget_allocations: two })
    expect(row().budget_item_id).toBe(STRUCT)
    await flush()
    expect(mockState.db.change_log).toEqual([])
  })

  test('POST with a 2+ split + leftover id inserts budget_item_id null in the same insert', async () => {
    seed()
    const res = await post({ job_id: J, vendor_name: 'NewSteel', contract_value: 87000, budget_item_id: STRUCT, budget_allocations: two, status: 'draft' })
    expect(res.status).toBe(200)
    const ins = mockState.calls.filter(c => c.table === 'subcontracts' && c.op === 'insert')
    expect(ins).toHaveLength(1)
    expect(ins[0].payload).toMatchObject({ budget_item_id: null, budget_allocations: two })
    const one = await post({ job_id: J, vendor_name: 'OneLine', contract_value: 5, budget_item_id: GATES, budget_allocations: [{ budget_item_id: GATES, amount: 5 }], status: 'draft' })
    expect(one.status).toBe(200)
    expect(mockState.db.subcontracts.find(r => r.vendor_name === 'OneLine').budget_item_id).toBe(GATES)
  })

  test('POST insert failure writes nothing else', async () => {
    seed()
    mockState.failWrite = { subcontracts: { insert: 'boom' } }
    expect((await post({ job_id: J, vendor_name: 'X', contract_value: 1, budget_item_id: STRUCT, budget_allocations: two, status: 'draft' })).status).toBe(500)
    await flush()
    expect(mockState.db.change_log).toEqual([])
    expect(mockState.calls.filter(c => c.table === 'subcontracts')).toHaveLength(0)
  })
})

describe('source checks', () => {
  const jd = read('app/jobdetail/page.js')
  const route = read('app/api/subcontracts/route.js')
  const fnBody = (src, sig) => {
    const start = src.indexOf(sig)
    return src.slice(start, src.indexOf('\n  }\n', start))
  }
  const routeFn = sig => {
    const start = route.indexOf(sig)
    return route.slice(start, route.indexOf('\n}\n', start))
  }

  test('applyBillingToAia: no main-line-first dump; one helper for SOV lines and the fallback', () => {
    const f = fnBody(jd, 'async function applyBillingToAia')
    expect(f).not.toMatch(/if \(contract\?\.budget_item_id\) \{\s*\n\s*byBudgetItem\[contract\.budget_item_id\] = Number\(billing\.amount_billed \|\| 0\)/)
    expect(f).not.toMatch(/byBudgetItem\[contract\.budget_item_id\]/)
    expect(f).not.toMatch(/subcontracts\?\.budget_item_id/)
    expect(f).toMatch(/payAppBillingPlacement\(\{ billing, lines: sovLines, contracts \}\)/)
    expect(f).toMatch(/payAppBillingPlacement\(\{ billing, contract, contracts \}\)/)
    expect(f).toMatch(/setManualMapBillingId\(billing\.id\)/)
    expect(f).not.toMatch(/\.(update|insert|upsert|delete)\(/)
    for (const g of ['function applyGCToAia', 'function applyPOToAia']) {
      expect(fnBody(jd, g)).not.toMatch(/payAppBillingPlacement|payAppNoMainLinePlacement|placeSubBilling|spreadByContractShare/)
    }
  })

  test('addContract / updateContract send budget_item_id: null for a 2+ line split', () => {
    for (const [sig, form] of [['async function addContract', 'contractForm'], ['async function updateContract', 'editContractForm']]) {
      const f = fnBody(jd, sig)
      expect(f).toContain('const splitLineCount = allocationLineIds({ budget_allocations: validAllocs }).length')
      expect(f).toContain(`const singleBudgetId = splitLineCount >= 2 ? null : validAllocs.length === 1 ? validAllocs[0].budget_item_id : (${form}.budget_item_id || null)`)
      expect(f).toMatch(/budget_item_id: singleBudgetId, budget_allocations: validAllocs\.length > 0 \? validAllocs : null/)
    }
  })

  test('route: POST/PUT each do ONE subcontracts insert/update carrying both columns; log after it succeeds', () => {
    const postFn = routeFn('export async function POST')
    expect(postFn.match(/from\('subcontracts'\)\.(insert|update)\(/g)).toEqual(["from('subcontracts').insert("])
    expect(postFn).toMatch(/const body = clearSplitMainLine\(pick\(await request\.json\(\)\)\)\.fields/)
    const putFn = routeFn('export async function PUT')
    expect(putFn.match(/from\('subcontracts'\)\.(insert|update)\(/g)).toEqual(["from('subcontracts').update("])
    expect(putFn).toMatch(/select\('[^']*\bbudget_item_id, budget_allocations'\)/)
    const writeAt = putFn.indexOf("from('subcontracts').update(")
    const errAt = putFn.indexOf("return Response.json({ error: error.message }, { status: 500 })", writeAt)
    const logAt = putFn.indexOf("field_name: 'budget_item_id'")
    expect(writeAt).toBeGreaterThan(0)
    expect(errAt).toBeGreaterThan(writeAt)
    expect(logAt).toBeGreaterThan(errAt)
    expect(putFn).toMatch(/if \(mainLineCleared\) \{\s*\n\s*logChange\(\{[^}]*field_name: 'budget_item_id'/)
    // The clear is decided on what the caller sent, before the overage pick touches fields.
    expect(putFn.indexOf('clearSplitMainLine(fields')).toBeLessThan(putFn.indexOf('applyOverageLinePick(raw.overage_line_budget_item_id'))
  })

  test('no backfill: no migration, script or new code bulk-updates subcontracts.budget_item_id', () => {
    const migDirs = ['migrations', 'supabase/migrations'].filter(d => fs.existsSync(path.join(root, d)))
    for (const d of migDirs) {
      const files = fs.readdirSync(path.join(root, d))
      expect(files.filter(f => /^085_|prompt.?130|stale.?line|split.?main/i.test(f))).toEqual([])
    }
    for (const p of ['lib/contract-billing.js', 'lib/eac-forecast.js', 'lib/bot-rules.js', 'app/components/NoBudgetLinePill.js']) {
      expect(read(p)).not.toMatch(/supabase|\.update\(|\.insert\(|\.upsert\(/)
    }
    // The route clears only inside the PUT/POST write of the row being saved (eq('id', id)).
    expect(route).not.toMatch(/\.update\(\{\s*budget_item_id/)
    expect(fs.existsSync(path.join(root, 'scripts')) ? fs.readdirSync(path.join(root, 'scripts')).filter(f => /prompt.?130|stale|budget.?item/i.test(f)) : []).toEqual([])
  })

  test('scope check: touched files have no undefined identifiers', () => {
    for (const p of ['app/jobdetail/page.js', 'app/residentialjobdetail/page.js', 'app/components/NoBudgetLinePill.js', 'lib/contract-billing.js', 'lib/eac-forecast.js', 'lib/bot-rules.js', 'app/api/subcontracts/route.js']) {
      const out = JSON.parse(execFileSync(process.execPath, [path.join(root, 'tests/helpers/scope-check.js'), path.join(root, p)], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
      expect({ p, ...out }).toEqual({ p, ok: true, hits: [] })
    }
  })
})
