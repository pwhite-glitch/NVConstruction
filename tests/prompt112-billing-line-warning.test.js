/**
 * Prompt 112 — warn (never block) when a sub billing's subcontract has no budget line.
 *  - billingLineWarning (lib/contract-billing.js): warns when the subcontract has no main
 *    budget_item_id and no budget_allocations totalling > 0 (prompt 129: a split is placed by
 *    contractShare on G703 and the Budget tab, so it no longer warns in either mode).
 *    Commercial wording names the G703 line, residential the budget line.
 *  - Source checks: both draw screens show the "No budget line" pill and alert "Heads up"
 *    only after a successful add; no API route behaviour changes.
 */
const fs = require('fs')
const path = require('path')
const { allocateJobBillings, billingLineWarning } = require('../lib/contract-billing')

const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8')

const sub = (over = {}) => ({ id: 'B1', sub_id: 'S1', company_name: 'Acme Dirt', amount_billed: 1000, status: 'approved', ...over })
const contract = (over = {}) => ({ id: 'C1', sub_id: 'S1', vendor_name: 'Acme Dirt', budget_item_id: null, budget_allocations: [], ...over })
const allocFor = (contracts, submissions, sovLines = [], billingLines = []) =>
  allocateJobBillings({ contracts, submissions, sovLines, billingLines })
const warn = (s, contracts, mode, alloc = allocFor(contracts, [s])) => billingLineWarning(s, { contracts, alloc, mode })

describe('billingLineWarning', () => {
  test('contract with budget_item_id -> no warning (both modes)', () => {
    const cs = [contract({ budget_item_id: 'BI1' })]
    expect(warn(sub(), cs, 'commercial')).toBe('')
    expect(warn(sub(), cs, 'residential')).toBe('')
  })

  test('default mode is commercial', () => {
    const cs = [contract()]
    expect(billingLineWarning(sub(), { contracts: cs, alloc: allocFor(cs, [sub()]) })).toMatch(/G703/)
  })

  test('no line, no allocations -> "has no budget line" (commercial mentions G703, residential says budget line)', () => {
    const cs = [contract()]
    expect(warn(sub(), cs, 'commercial')).toBe('Subcontract Acme Dirt has no budget line — assign one so this billing lands on the right G703 line.')
    expect(warn(sub(), cs, 'residential')).toBe('Subcontract Acme Dirt has no budget line — assign one so this billing lands on the right budget line.')
  })

  test('explicit allocations only (positive total) -> no warning in either mode (prompt 129)', () => {
    const cs = [contract({ budget_allocations: [{ budget_item_id: 'BI1', amount: 500 }] })]
    expect(warn(sub(), cs, 'commercial')).toBe('')
    expect(warn(sub(), cs, 'residential')).toBe('')
  })

  test('SOV-derived allocations (commercial loadContracts merge) count as allocations', () => {
    // loadContracts puts SOV-line budget items into budget_allocations when there are no explicit ones.
    const cs = [contract({ budget_allocations: [{ budget_item_id: 'BI2', amount: 1200 }] })]
    expect(warn(sub(), cs, 'commercial')).toBe('')
  })

  test('zero-total allocations still warn with the no-budget-line wording (prompt 129)', () => {
    const cs = [contract({ budget_allocations: [{ budget_item_id: 'BI1', amount: 0 }] })]
    expect(warn(sub(), cs, 'commercial')).toBe('Subcontract Acme Dirt has no budget line — assign one so this billing lands on the right G703 line.')
    expect(warn(sub(), cs, 'residential')).toBe('Subcontract Acme Dirt has no budget line — assign one so this billing lands on the right budget line.')
  })

  test('unassigned + pay-app fallback (first contract by sub_id) finds a lined contract -> no warning', () => {
    // Two contracts for the same sub -> allocateJobBillings leaves it unassigned; the pay app takes the first.
    const cs = [contract({ id: 'C1', budget_item_id: 'BI1' }), contract({ id: 'C2' })]
    const s = sub()
    const alloc = allocFor(cs, [s])
    expect(alloc.bySubmission.B1.unassigned).toBe(true)
    expect(warn(s, cs, 'commercial', alloc)).toBe('')
  })

  test('unassigned + pay-app fallback by exact lower-case vendor name', () => {
    const cs = [contract({ id: 'C1', sub_id: null, vendor_name: 'ACME DIRT', budget_item_id: 'BI1' }), contract({ id: 'C2', sub_id: null, vendor_name: 'Acme Dirt' })]
    const s = sub({ sub_id: null })
    const alloc = { bySubmission: { B1: { contractAmounts: {}, unassigned: true } } }
    expect(warn(s, cs, 'commercial', alloc)).toBe('')
  })

  test('unassigned + fallback contract without a line -> warns for it', () => {
    const cs = [contract({ id: 'C1' }), contract({ id: 'C2', budget_item_id: 'BI1' })]
    const alloc = allocFor(cs, [sub()])
    expect(warn(sub(), cs, 'commercial', alloc)).toMatch(/^Subcontract Acme Dirt has no budget line/)
  })

  test('nothing matched -> "Couldn\'t match"', () => {
    const cs = [contract({ id: 'C9', sub_id: 'OTHER', vendor_name: 'Someone Else', budget_item_id: 'BI1' })]
    const msg = "Couldn't match this billing to a subcontract — the pay app will ask you to pick its budget line."
    expect(warn(sub(), cs, 'commercial')).toBe(msg)
    expect(warn(sub(), cs, 'residential')).toBe(msg)
    expect(warn(sub(), [], 'commercial', { bySubmission: {} })).toBe(msg)
  })

  test('SOV lines split across two contracts, only one unlined -> warns for that one only', () => {
    const cs = [
      contract({ id: 'C1', vendor_name: 'Acme Dirt', budget_item_id: 'BI1' }),
      contract({ id: 'C2', vendor_name: 'Acme Dirt Phase 2' }),
    ]
    const sovLines = [{ id: 'L1', subcontract_id: 'C1' }, { id: 'L2', subcontract_id: 'C2' }]
    const billingLines = [
      { billing_submission_id: 'B1', sov_line_id: 'L1', amount: 600 },
      { billing_submission_id: 'B1', sov_line_id: 'L2', amount: 400 },
    ]
    const alloc = allocFor(cs, [sub()], sovLines, billingLines)
    const w = warn(sub(), cs, 'commercial', alloc)
    expect(w).toBe('Subcontract Acme Dirt Phase 2 has no budget line — assign one so this billing lands on the right G703 line.')
  })

  test('several problem contracts -> one sentence each, joined with a space', () => {
    const cs = [
      contract({ id: 'C1', vendor_name: 'A', budget_allocations: [{ budget_item_id: 'X', amount: 1 }] }),
      contract({ id: 'C2', vendor_name: 'B' }),
    ]
    const alloc = { bySubmission: { B1: { contractAmounts: { C1: 1, C2: 2 }, unassigned: false } } }
    const w = warn(sub(), cs, 'commercial', alloc)
    // Prompt 129: A is split (allocations total > 0) -> no sentence for it.
    expect(w).toBe('Subcontract B has no budget line — assign one so this billing lands on the right G703 line.')
    expect(warn(sub(), cs, 'residential', alloc)).toBe('Subcontract B has no budget line — assign one so this billing lands on the right budget line.')
    const cs2 = [contract({ id: 'C1', vendor_name: 'A' }), contract({ id: 'C2', vendor_name: 'B' })]
    expect(warn(sub(), cs2, 'commercial', alloc)).toBe('Subcontract A has no budget line — assign one so this billing lands on the right G703 line. Subcontract B has no budget line — assign one so this billing lands on the right G703 line.')
  })
})

describe('source checks', () => {
  const commercial = read('app/jobdetail/page.js')
  const residential = read('app/residentialjobdetail/page.js')
  const pill = read('app/components/NoBudgetLinePill.js')

  test('pill component says "No budget line" with the full warning as title', () => {
    expect(pill).toMatch(/No budget line/)
    expect(pill).toMatch(/title=\{warning\}/)
    // Prompt 129: no warning -> the neutral Split chip (2+ lines) or nothing; never "No budget line".
    expect(pill).toMatch(/if \(!warning\) \{[\s\S]*?if \(n < 2\) return null/)
  })

  test('both pages import billingLineWarning and the pill', () => {
    for (const src of [commercial, residential]) {
      expect(src).toMatch(/import \{[^}]*billingLineWarning[^}]*\} from '\.\.\/\.\.\/lib\/contract-billing'/)
      expect(src).toMatch(/import NoBudgetLinePill from '\.\.\/components\/NoBudgetLinePill'/)
    }
  })

  test('commercial draw billing rows and Draw: select show the pill', () => {
    const drawRows = commercial.slice(commercial.indexOf('Billing submissions ({drawBillings.length})'))
    expect(drawRows.slice(0, 2400)).toMatch(/<NoBudgetLinePill warning=\{billingLineWarning\(b, \{ contracts, alloc: billingAlloc \}\)\} splitLines=\{billingSplitLineCount\(b, \{ contracts, alloc: billingAlloc \}\)\} \/>/)
    const sel = commercial.slice(commercial.indexOf('— Unassigned —'))
    expect(sel.slice(0, 800)).toMatch(/\(b\.draw_request_id \|\| b\.status === 'approved'\) && \(\s*<NoBudgetLinePill/)
  })

  test('commercial assignBillingToDraw alerts "Heads up" only after a successful add', () => {
    const start = commercial.indexOf('async function assignBillingToDraw')
    const fn = commercial.slice(start, commercial.indexOf('\n  }\n', start))
    expect(fn).toMatch(/if \(!r\.ok\) alert\('Could not change the draw: ' \+ r\.error\)\s*\n\s*\/\/[^\n]*\n\s*else if \(drawRequestId && b\)/)
    expect(fn).toMatch(/alert\('Added to the draw\. Heads up: ' \+ warning\)/)
    // never stops the add: the PATCH is sent before any warning logic
    expect(fn.indexOf("jsonInit('PATCH'")).toBeLessThan(fn.indexOf('billingLineWarning'))
  })

  test('residential draw billings and "Add sub billings" lists show the residential pill; checkboxes not disabled', () => {
    const uses = residential.match(/<NoBudgetLinePill warning=\{billingLineWarning\(b, \{ contracts, alloc: billingAlloc, mode: 'residential' \}\)\} splitLines=\{billingSplitLineCount\(b, \{ contracts, alloc: billingAlloc \}\)\} \/>/g) || []
    expect(uses.length).toBe(2)
    const add = residential.slice(residential.indexOf('Add sub billings'))
    expect(add.slice(0, 1500)).not.toMatch(/type="checkbox"[^>]*disabled/)
  })

  test('residential saveDrawBillings warns only for successful adds, after the PATCHes', () => {
    const start = residential.indexOf('async function saveDrawBillings')
    const fn = residential.slice(start, residential.indexOf('\n  }\n', start))
    expect(fn).toMatch(/\.filter\(\(_, i\) => results\[i\]\?\.ok\)/)
    expect(fn).toMatch(/alert\('Added\. Heads up: '/)
    expect(fn).toMatch(/mode: 'residential'/)
    expect(fn.indexOf('await Promise.all(drawAddBillingIds.map')).toBeLessThan(fn.indexOf('billingLineWarning'))
    expect(fn).toMatch(/billing\(s\) were not added to the draw: /)
  })

  test('API routes untouched: no billingLineWarning on the server; draw-requests comment points at the UI', () => {
    for (const p of ['app/api/billing-entry/route.js', 'app/api/draw-requests/route.js']) {
      expect(read(p)).not.toMatch(/billingLineWarning\(/)
    }
    const dr = read('app/api/draw-requests/route.js')
    expect(dr).toMatch(/billingLineWarning in lib\/contract-billing\.js/)
    expect(dr).toMatch(/NEVER blocked/)
    expect(dr).not.toMatch(/TODO\(prompt111/)
  })
})
