/**
 * Prompt 129 — a split subcontract (no main budget_item_id, budget_allocations totalling > 0)
 * must not show "No budget line", and "Apply to G703" places it like the Budget tab.
 *  - billingLineWarning: '' for a split in both modes; zero-total / no allocations still warn.
 *  - placeSubBilling / spreadByContractShare (lib/eac-forecast.js): one helper shared by
 *    subBilledByLine and applyBillingToAia (payAppNoMainLinePlacement).
 *  - NoBudgetLinePill: amber "No budget line" for a warning, neutral "Split: N lines" for a split.
 * Mocked fixture data only (ETR 7 Point #124 numbers); no database.
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const { allocateJobBillings, billingLineWarning, billingSplitLineCount, allocationLineIds } = require('../lib/contract-billing')
const { subBilledByLine, placeSubBilling, spreadByContractShare, payAppNoMainLinePlacement } = require('../lib/eac-forecast')

const root = path.join(__dirname, '..')
const read = p => fs.readFileSync(path.join(root, p), 'utf8')

// ── ETR 7 Point #124 fixture (mocked) ───────────────────────────────────────
const HVAC = '9392b528-21f5-4b83-8e43-364839f1f26d' // cost_code 230000
const HOODS = 'c20a8ef6-b846-489b-85cf-603c6b7466f5' // cost_code 233800
const etrContract = () => ({
  id: '1affdcbe-dbef-436e-8e02-02ce33d7eedf',
  sub_id: '4d8e1c42-52e5-4a21-b81b-ccbae596e512',
  vendor_name: 'ETR',
  contract_value: 168100.0,
  budget_item_id: null,
  budget_allocations: [
    { amount: 84000, budget_item_id: HVAC },
    { amount: 84100, budget_item_id: HOODS },
  ],
})
const etrBilling = () => ({
  id: 'e6b3d1d9-d5f0-45e8-8556-a1c09940bde7',
  job_id: 'dea0ca1a-bc0b-4976-b49c-a528206dad0d',
  company_name: 'ETR',
  amount_billed: 68613.67,
  status: 'approved',
  sub_id: '4d8e1c42-52e5-4a21-b81b-ccbae596e512',
  retainage_held: 0,
  draw_request_id: '3cb3c949-961d-498c-adf8-3ae5b02372c5',
})
const allocFor = (contracts, submissions, billingLines = []) =>
  allocateJobBillings({ contracts, submissions, sovLines: [], billingLines })

describe('billingLineWarning (prompt 129)', () => {
  test('ETR split: no warning in commercial or residential mode', () => {
    const cs = [etrContract()]
    const b = etrBilling()
    const alloc = allocFor(cs, [b])
    expect(billingLineWarning(b, { contracts: cs, alloc })).toBe('')
    expect(billingLineWarning(b, { contracts: cs, alloc, mode: 'commercial' })).toBe('')
    expect(billingLineWarning(b, { contracts: cs, alloc, mode: 'residential' })).toBe('')
  })

  test('ETR split counts 2 lines for the chip', () => {
    const cs = [etrContract()]
    const b = etrBilling()
    expect(billingSplitLineCount(b, { contracts: cs, alloc: allocFor(cs, [b]) })).toBe(2)
    expect(allocationLineIds(etrContract())).toEqual([HVAC, HOODS])
  })

  test('no main line + no allocations -> existing wording (both modes)', () => {
    const cs = [{ ...etrContract(), budget_allocations: [] }]
    const b = etrBilling()
    const alloc = allocFor(cs, [b])
    expect(billingLineWarning(b, { contracts: cs, alloc })).toBe('Subcontract ETR has no budget line — assign one so this billing lands on the right G703 line.')
    expect(billingLineWarning(b, { contracts: cs, alloc, mode: 'residential' })).toBe('Subcontract ETR has no budget line — assign one so this billing lands on the right budget line.')
    expect(billingSplitLineCount(b, { contracts: cs, alloc })).toBe(0)
  })

  test('no main line + zero-total allocations still warns (both modes)', () => {
    const cs = [{ ...etrContract(), budget_allocations: [{ amount: 0, budget_item_id: HVAC }, { amount: 0, budget_item_id: HOODS }] }]
    const b = etrBilling()
    const alloc = allocFor(cs, [b])
    expect(billingLineWarning(b, { contracts: cs, alloc })).toBe('Subcontract ETR has no budget line — assign one so this billing lands on the right G703 line.')
    expect(billingLineWarning(b, { contracts: cs, alloc, mode: 'residential' })).toBe('Subcontract ETR has no budget line — assign one so this billing lands on the right budget line.')
    expect(billingSplitLineCount(b, { contracts: cs, alloc })).toBe(0)
  })

  test('null allocations still warn', () => {
    const cs = [{ ...etrContract(), budget_allocations: null }]
    const b = etrBilling()
    expect(billingLineWarning(b, { contracts: cs, alloc: allocFor(cs, [b]) })).toMatch(/^Subcontract ETR has no budget line/)
  })

  test('unmatched billing still gets "Couldn\'t match"', () => {
    const cs = [{ ...etrContract(), sub_id: 'OTHER', vendor_name: 'Someone Else' }]
    const b = etrBilling()
    expect(billingLineWarning(b, { contracts: cs, alloc: allocFor(cs, [b]) }))
      .toBe("Couldn't match this billing to a subcontract — the pay app will ask you to pick its budget line.")
    expect(billingSplitLineCount(b, { contracts: cs, alloc: allocFor(cs, [b]) })).toBe(0)
  })

  test('stale main line + 2 allocations (prompt 130): no warning, split chip still counts 2', () => {
    const cs = [{ ...etrContract(), budget_item_id: HVAC }]
    const b = etrBilling()
    const alloc = allocFor(cs, [b])
    expect(billingLineWarning(b, { contracts: cs, alloc })).toBe('')
    expect(billingSplitLineCount(b, { contracts: cs, alloc })).toBe(2)
  })

  test('contract with a main line and no allocations: no warning and no split chip', () => {
    const cs = [{ ...etrContract(), budget_item_id: HVAC, budget_allocations: [] }]
    const b = etrBilling()
    const alloc = allocFor(cs, [b])
    expect(billingLineWarning(b, { contracts: cs, alloc })).toBe('')
    expect(billingSplitLineCount(b, { contracts: cs, alloc })).toBe(0)
  })
})

describe('shared placement helper (Budget tab + G703)', () => {
  test('subBilledByLine on the ETR fixture: 34286.43 HVAC + 34327.24 Vent Hoods = 68613.67', () => {
    const cs = [etrContract()]
    const r = subBilledByLine({ contracts: cs, submissions: [etrBilling()], billingLines: [] })
    expect(r.byLine[HVAC]).toBe(34286.43)
    expect(r.byLine[HOODS]).toBe(34327.24)
    expect(Math.round((r.byLine[HVAC] + r.byLine[HOODS]) * 100) / 100).toBe(68613.67)
    expect(r.byContract[etrContract().id]).toBe(68613.67)
    expect(r.unplaced).toBe(0)
  })

  test('spreadByContractShare on the ETR fixture', () => {
    expect(spreadByContractShare(etrContract(), 68613.67)).toEqual([[HVAC, 34286.43], [HOODS, 34327.24]])
  })

  test('last-line remainder: three equal thirds of 100 sum to exactly 100', () => {
    const c = { id: 'C3', budget_item_id: null, budget_allocations: [{ budget_item_id: 'A', amount: 1 }, { budget_item_id: 'B', amount: 1 }, { budget_item_id: 'C', amount: 1 }] }
    // Independent round2 would give 33.33 × 3 = 99.99.
    expect(spreadByContractShare(c, 100)).toEqual([['A', 33.33], ['B', 33.33], ['C', 33.34]])
    const sub = { id: 'S3', sub_id: 'X', company_name: 'X', amount_billed: 100, status: 'approved' }
    const r = subBilledByLine({ contracts: [{ ...c, sub_id: 'X' }], submissions: [sub] })
    expect(r.byLine).toEqual({ A: 33.33, B: 33.33, C: 33.34 })
    const g703 = payAppNoMainLinePlacement({ billing: sub, contract: c, contracts: [c] })
    expect(g703).toEqual(r.byLine)
  })

  test('applyBillingToAia placement: no main line + no SOV lines -> the ETR two-line split', () => {
    const cs = [etrContract()]
    const placed = payAppNoMainLinePlacement({ billing: etrBilling(), contract: cs[0], contracts: cs })
    expect(placed).toEqual({ [HVAC]: 34286.43, [HOODS]: 34327.24 })
  })

  test('G703 and Budget tab give the same numbers (same helper)', () => {
    const cs = [etrContract()]
    const budget = subBilledByLine({ contracts: cs, submissions: [etrBilling()] }).byLine
    const g703 = payAppNoMainLinePlacement({ billing: etrBilling(), contract: cs[0], contracts: cs })
    expect(g703).toEqual(budget)
  })

  test('nothing to place -> empty map (manual picker path)', () => {
    const noLine = { ...etrContract(), budget_allocations: [] }
    expect(payAppNoMainLinePlacement({ billing: etrBilling(), contract: noLine, contracts: [noLine] })).toEqual({})
    const zero = { ...etrContract(), budget_allocations: [{ amount: 0, budget_item_id: HVAC }] }
    expect(payAppNoMainLinePlacement({ billing: etrBilling(), contract: zero, contracts: [zero] })).toEqual({})
    expect(payAppNoMainLinePlacement({ billing: etrBilling(), contract: null, contracts: [] })).toEqual({})
  })

  test('SOV lines with their own budget_item_id win; SOV lines without one are spread', () => {
    const c = etrContract()
    const lines = [
      { amount: 1000, subcontract_sov_lines: { subcontract_id: c.id, budget_item_id: 'SOV-LINE', subcontracts: { budget_item_id: null } } },
      { amount: 168.1, subcontract_sov_lines: { subcontract_id: c.id, budget_item_id: null, subcontracts: { budget_item_id: null } } },
    ]
    const placed = payAppNoMainLinePlacement({ billing: etrBilling(), lines, contract: c, contracts: [c] })
    expect(placed).toEqual({ 'SOV-LINE': 1000, [HVAC]: 84, [HOODS]: 84.1 })
    // Same as subBilledByLine for the same lines.
    const billingLines = lines.map(l => ({ ...l, billing_submission_id: etrBilling().id }))
    const budget = subBilledByLine({ contracts: [c], submissions: [{ ...etrBilling(), amount_billed: 1168.1 }], billingLines })
    expect(budget.byLine).toEqual(placed)
  })

  test('placeSubBilling: no lines and no contract -> amount_billed unplaced', () => {
    const r = placeSubBilling({ lines: [], contractAmounts: {}, amountBilled: 500, contractById: {} })
    expect(r.parts).toEqual([])
    expect(r.unplaced).toBe(500)
  })
})

// Render the pill in a plain Node child process: jest's runtime cannot load the ESM build of
// @babel/core (same reason as tests/helpers/scope-check.js). A tiny JSX → React.createElement
// transform is enough for this component; react-dom/server renders it.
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
function renderPill(cases) {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', RENDER_SCRIPT, JSON.stringify(cases)], { cwd: root, encoding: 'utf8' })
  return JSON.parse(out)
}

describe('NoBudgetLinePill', () => {
  const cs = [etrContract()]
  const b = etrBilling()
  const alloc = allocFor(cs, [b])
  const etrProps = { warning: billingLineWarning(b, { contracts: cs, alloc }), splitLines: billingSplitLineCount(b, { contracts: cs, alloc }) }
  const [warnOut, warnWins, etrOut, none, single] = renderPill([
    { warning: 'Subcontract X has no budget line — assign one so this billing lands on the right G703 line.', splitLines: 0 },
    { warning: 'w', splitLines: 2 },
    etrProps,
    { warning: '' },
    { warning: '', splitLines: 1 },
  ])

  test('a warning still shows the amber "No budget line" pill', () => {
    expect(warnOut).toContain('No budget line')
    expect(warnOut).toContain('var(--nv-yellow-border)')
  })

  test('warning wins over a split count', () => {
    expect(warnWins).toContain('No budget line')
  })

  test('ETR split shows a neutral "Split: 2 lines" chip, never "No budget line"', () => {
    expect(etrProps).toEqual({ warning: '', splitLines: 2 })
    expect(etrOut).toContain('Split: 2 lines')
    expect(etrOut).toContain('This subcontract is split across 2 budget lines.')
    expect(etrOut).not.toContain('No budget line')
    expect(etrOut).not.toContain('var(--nv-yellow-border)')
    expect(etrOut).not.toMatch(/cursor:\s*pointer/)
  })

  test('no warning and no split (or a single line) renders nothing', () => {
    expect(none).toBe('')
    expect(single).toBe('')
  })
})

describe('source checks', () => {
  const jd = read('app/jobdetail/page.js')
  const rjd = read('app/residentialjobdetail/page.js')
  const fnBody = (src, sig) => {
    const start = src.indexOf(sig)
    return src.slice(start, src.indexOf('\n  }\n', start))
  }

  test('jobdetail Draw list and Sub Billing tab render the pill with the split count', () => {
    const uses = jd.match(/<NoBudgetLinePill warning=\{billingLineWarning\(b, \{ contracts, alloc: billingAlloc \}\)\} splitLines=\{billingSplitLineCount\(b, \{ contracts, alloc: billingAlloc \}\)\} \/>/g) || []
    expect(uses.length).toBe(2)
    expect(jd).toMatch(/import \{[^}]*billingSplitLineCount[^}]*\} from '\.\.\/\.\.\/lib\/contract-billing'/)
  })

  test('residential Draw list and "Add sub billings" render the pill with the split count', () => {
    const uses = rjd.match(/<NoBudgetLinePill warning=\{billingLineWarning\(b, \{ contracts, alloc: billingAlloc, mode: 'residential' \}\)\} splitLines=\{billingSplitLineCount\(b, \{ contracts, alloc: billingAlloc \}\)\} \/>/g) || []
    expect(uses.length).toBe(2)
    expect(rjd).toMatch(/import \{[^}]*billingSplitLineCount[^}]*\} from '\.\.\/\.\.\/lib\/contract-billing'/)
  })

  test('assignBillingToDraw / saveDrawBillings alert only when billingLineWarning is non-empty', () => {
    const a = fnBody(jd, 'async function assignBillingToDraw')
    expect(a).toMatch(/const warning = billingLineWarning\(b, \{ contracts, alloc: billingAlloc \}\)\s*\n\s*if \(warning\) alert\('Added to the draw\. Heads up: ' \+ warning\)/)
    const s = fnBody(rjd, 'async function saveDrawBillings')
    expect(s).toMatch(/warning: billingLineWarning\(b, \{ contracts, alloc: billingAlloc, mode: 'residential' \}\) \}\)\)\s*\n\s*\.filter\(x => x\.warning\)/)
    expect(s).toMatch(/if \(headsUp\.length\) alert\('Added\. Heads up: '/)
  })

  test('applyBillingToAia uses the shared helper for every billing and keeps the picker fallback', () => {
    // Prompt 130: the main line is no longer placed first (see prompt130-stale-single-line.test.js).
    const f = fnBody(jd, 'async function applyBillingToAia')
    expect(f).toMatch(/subcontract_sov_lines\(subcontract_id, budget_item_id, subcontracts\(budget_item_id, budget_allocations\)\)/)
    expect(f).toMatch(/payAppBillingPlacement\(\{ billing, lines: sovLines, contracts \}\)/)
    expect(f).not.toMatch(/byBudgetItem\[contract\.budget_item_id\]/)
    expect(f).toMatch(/payAppBillingPlacement\(\{ billing, contract, contracts \}\)/)
    expect(f).toMatch(/if \(Object\.keys\(byBudgetItem\)\.length === 0\) \{\s*\n\s*setManualMapBillingId\(billing\.id\)/)
    expect(f).not.toMatch(/\.(update|insert|upsert|delete)\(/)
  })

  test('"No budget line linked" copy stays: billing picker fallback and the untouched GC picker', () => {
    const hits = jd.split('No budget line linked — pick one manually').length - 1
    expect(hits).toBe(2)
    const billingPicker = jd.slice(jd.indexOf('onClick={() => applyBillingToAia(b)}'))
    expect(billingPicker.slice(0, 1500)).toMatch(/\{needsManual && \([\s\S]*No budget line linked — pick one manually<\/p>\s*\n\s*<p[^>]*>To auto-map in future, assign a budget line item to this subcontract in the Contracts tab\./)
    const gcPicker = jd.slice(jd.indexOf('onClick={() => applyGCToAia(e)}'))
    expect(gcPicker.slice(0, 1500)).toMatch(/No budget line linked — pick one manually<\/p>\s*\n\s*<p[^>]*>Assign a budget line to this GC entry to auto-map in future\./)
    expect(fnBody(jd, 'function applyGCToAia')).not.toMatch(/payAppNoMainLinePlacement|payAppBillingPlacement|placeSubBilling/)
    expect(fnBody(jd, 'function applyPOToAia')).not.toMatch(/payAppNoMainLinePlacement|payAppBillingPlacement|placeSubBilling/)
  })

  test('subBilledByLine uses the shared helper', () => {
    const lib = read('lib/eac-forecast.js')
    const f = lib.slice(lib.indexOf('export function subBilledByLine'), lib.indexOf('// Prompt 114: revised value'))
    expect(f).toMatch(/placeSubBilling\(\{/)
  })

  test('no dummy main line: nothing new writes subcontracts.budget_item_id', () => {
    for (const p of ['lib/contract-billing.js', 'lib/eac-forecast.js', 'app/components/NoBudgetLinePill.js']) {
      const src = read(p)
      expect(src).not.toMatch(/supabase|\.update\(|\.insert\(|\.upsert\(/)
    }
    expect(fnBody(jd, 'async function applyBillingToAia')).not.toMatch(/from\('subcontracts'\)/)
    // Writes of budget_item_id on subcontracts stay where they were (the contract edit form), not in the billing paths.
    for (const sig of ['async function assignBillingToDraw', 'async function applyBillingToAia']) {
      expect(fnBody(jd, sig)).not.toMatch(/budget_item_id\s*:/)
    }
    expect(fnBody(rjd, 'async function saveDrawBillings')).not.toMatch(/budget_item_id/)
    const migrations = fs.readdirSync(path.join(root, 'migrations')).filter(f => /prompt.?129|split.?line/i.test(f))
    expect(migrations).toEqual([])
  })

  test('scope check: touched files have no undefined identifiers', () => {
    for (const p of ['app/jobdetail/page.js', 'app/residentialjobdetail/page.js', 'app/components/NoBudgetLinePill.js']) {
      const out = JSON.parse(execFileSync(process.execPath, [path.join(root, 'tests/helpers/scope-check.js'), path.join(root, p)], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
      expect(out).toEqual({ ok: true, hits: [] })
    }
  })
})
