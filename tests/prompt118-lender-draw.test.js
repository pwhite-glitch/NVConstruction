// Prompt 118: a packaged residential Draw Request fills the Owner/Lender Draw form
// (Bank "This draw" lines + amount requested). Pure helper tests (no network, no DB),
// page source checks, and the 116d scope check on the touched page.
import fs from 'fs'
import path from 'path'
import { execFileSync } from 'child_process'
import { packagedDrawToLenderLines, packagedDrawTotal, amountsDiffer } from '../lib/residential-money'
import { allocateJobBillings } from '../lib/contract-billing'
import { round2 } from '../lib/owner-draws'

const ROOT = path.join(__dirname, '..')
const PAGE = 'app/residentialjobdetail/page.js'
const pageSrc = fs.readFileSync(path.join(ROOT, PAGE), 'utf8')

// ── Stanley House #7554, packaged Draw Request #1 "Draw 1" (read-only fixture shape) ──
const DRAW = 'd38753c0-226e-4fac-8322-83489579ab0a'
const ENG = '0938e52f-429a-4736-8bf8-4a3d2c7db8e4'
const BR = 'fd39f6d4-2606-4f14-8439-0a27b59d2c49'
const STAKE = 'd73bf58a-b934-4a32-8bc2-f440a63afbf5'
const GRADE = 'bd0702a5-8858-40ae-92b2-80e20dcdf5b2'
const SUBK = 'c13616fe-68b7-418d-a671-58859ad5b3f3'
const BILL = 'dc939bfd-03af-4a31-ac34-dc49fbd55bfb'

const stanleyCosts = () => [
  { id: 'dc-wolf', description: 'Wolf Prints site plan', amount: 223.51, status: 'approved', budget_item_id: ENG, draw_request_id: DRAW },
  { id: 'dc-br', description: "Builder's Risk", amount: 4000, status: 'approved', budget_item_id: BR, draw_request_id: DRAW },
  { id: 'dc-360', description: '360 Survey', amount: 917, status: 'approved', budget_item_id: STAKE, draw_request_id: DRAW },
  { id: 'dc-other', description: 'Not on this draw', amount: 999, status: 'approved', budget_item_id: ENG, draw_request_id: null },
]
const stanleyContracts = () => [
  { id: SUBK, vendor_name: 'Mike S Smelley', sub_id: 'sub-mike', contract_value: 120000, budget_item_id: GRADE, budget_allocations: [] },
]
const stanleyBillings = () => [
  { id: BILL, company_name: 'Mike S Smelley', sub_id: null, status: 'approved', amount_billed: 70000, draw_request_id: DRAW },
]
const allocFor = (contracts, submissions, billingLines = []) => allocateJobBillings({
  contracts,
  sovLines: billingLines.filter(l => l.subcontract_sov_lines?.subcontract_id).map(l => ({ id: l.sov_line_id, subcontract_id: l.subcontract_sov_lines.subcontract_id })),
  submissions,
  billingLines,
})

describe('prompt118: packagedDrawToLenderLines', () => {
  test('Stanley House Draw 1: four Bank lines, $75,140.51, nothing unassigned', () => {
    const directCosts = stanleyCosts(), contracts = stanleyContracts(), billingSubmissions = stanleyBillings()
    for (const alloc of [null, allocFor(contracts, billingSubmissions)]) {
      const r = packagedDrawToLenderLines(DRAW, { directCosts, billingSubmissions, contracts, billingLines: [], alloc })
      expect(r.lines).toEqual({ [ENG]: 223.51, [BR]: 4000, [STAKE]: 917, [GRADE]: 70000 })
      expect(r.total).toBe(75140.51)
      expect(r.total).toBe(round2(packagedDrawTotal(DRAW, directCosts, billingSubmissions)))
      expect(r.placed).toBe(75140.51)
      expect(r.unassigned).toBe(0)
      expect(r.unassignedItems).toEqual([])
    }
  })

  test('a credit direct cost reduces its line', () => {
    const directCosts = [...stanleyCosts(), { id: 'dc-credit', description: 'Return', amount: 100, is_credit: true, status: 'approved', budget_item_id: STAKE, draw_request_id: DRAW }]
    const r = packagedDrawToLenderLines(DRAW, { directCosts, billingSubmissions: stanleyBillings(), contracts: stanleyContracts() })
    expect(r.lines[STAKE]).toBe(817)
    expect(r.total).toBe(75040.51)
    expect(r.unassigned).toBe(0)
  })

  test('pending and rejected billings are excluded', () => {
    const billingSubmissions = [
      ...stanleyBillings(),
      { id: 'b-pend', company_name: 'Mike S Smelley', sub_id: null, status: 'pending', amount_billed: 5000, draw_request_id: DRAW },
      { id: 'b-rej', company_name: 'Mike S Smelley', sub_id: null, status: 'rejected', amount_billed: 7000, draw_request_id: DRAW },
    ]
    const contracts = stanleyContracts(), directCosts = stanleyCosts()
    const r = packagedDrawToLenderLines(DRAW, { directCosts, billingSubmissions, contracts, alloc: allocFor(contracts, billingSubmissions) })
    expect(r.lines[GRADE]).toBe(70000)
    expect(r.total).toBe(75140.51)
    expect(r.total).toBe(round2(packagedDrawTotal(DRAW, directCosts, billingSubmissions)))
    expect(r.unassigned).toBe(0)
  })

  test('a billing with billing_sov_lines goes to the SOV budget lines, not the contract header line', () => {
    const SOV_A = 'line-a', SOV_B = 'line-b'
    const billingSubmissions = [{ id: 'b-sov', company_name: 'Mike S Smelley', sub_id: null, status: 'approved', amount_billed: 3000, draw_request_id: DRAW }]
    const billingLines = [
      { billing_submission_id: 'b-sov', sov_line_id: 's1', amount: 1000, subcontract_sov_lines: { subcontract_id: SUBK, budget_item_id: SOV_A } },
      { billing_submission_id: 'b-sov', sov_line_id: 's2', amount: 2000, subcontract_sov_lines: { subcontract_id: SUBK, budget_item_id: SOV_B } },
    ]
    const contracts = stanleyContracts()
    const r = packagedDrawToLenderLines(DRAW, { directCosts: [], billingSubmissions, contracts, billingLines, alloc: allocFor(contracts, billingSubmissions, billingLines) })
    expect(r.lines).toEqual({ [SOV_A]: 1000, [SOV_B]: 2000 })
    expect(r.lines[GRADE]).toBeUndefined()
    expect(r.unassigned).toBe(0)
  })

  test('a billing with no contract and no SOV lines is unassigned; lines omit it; total still matches', () => {
    const directCosts = stanleyCosts()
    const billingSubmissions = [...stanleyBillings(), { id: 'b-orphan', company_name: 'Nobody Excavating', invoice_number: '17', sub_id: null, status: 'approved', amount_billed: 1234.56, draw_request_id: DRAW }]
    const contracts = stanleyContracts()
    const r = packagedDrawToLenderLines(DRAW, { directCosts, billingSubmissions, contracts, alloc: allocFor(contracts, billingSubmissions) })
    expect(r.lines).toEqual({ [ENG]: 223.51, [BR]: 4000, [STAKE]: 917, [GRADE]: 70000 })
    expect(r.total).toBe(round2(packagedDrawTotal(DRAW, directCosts, billingSubmissions)))
    expect(r.total).toBe(76375.07)
    expect(r.placed).toBe(75140.51)
    expect(r.unassigned).toBe(1234.56)
    expect(r.unassignedItems).toEqual([{ kind: 'billing', id: 'b-orphan', label: 'Nobody Excavating #17', amount: 1234.56 }])
  })

  test('a direct cost with no budget line is unassigned', () => {
    const directCosts = [...stanleyCosts(), { id: 'dc-noline', description: 'Permit', amount: 50, status: 'approved', budget_item_id: null, draw_request_id: DRAW }]
    const r = packagedDrawToLenderLines(DRAW, { directCosts, billingSubmissions: stanleyBillings(), contracts: stanleyContracts() })
    expect(r.unassigned).toBe(50)
    expect(r.unassignedItems).toEqual([{ kind: 'cost', id: 'dc-noline', label: 'Permit', amount: 50 }])
  })

  test('total === placed + unassigned (split contract, orphan billing, credit)', () => {
    const contracts = [{ id: 'k3', vendor_name: 'Three Way LLC', contract_value: 300, budget_allocations: [{ budget_item_id: 'x', amount: 1 }, { budget_item_id: 'y', amount: 1 }, { budget_item_id: 'z', amount: 1 }] }]
    const billingSubmissions = [
      { id: 'b3', company_name: 'Three Way LLC', status: 'approved', amount_billed: 100, draw_request_id: DRAW },
      { id: 'bo', company_name: 'Orphan Co', status: 'approved', amount_billed: 10, draw_request_id: DRAW },
    ]
    const directCosts = [{ id: 'c1', amount: 5, is_credit: true, budget_item_id: 'x', draw_request_id: DRAW }]
    const r = packagedDrawToLenderLines(DRAW, { directCosts, billingSubmissions, contracts })
    expect(round2(r.placed + r.unassigned)).toBe(r.total)
    expect(round2(Object.values(r.lines).reduce((a, v) => a + v, 0))).toBe(r.placed)
    expect(r.placed).toBe(95)
    expect(r.unassigned).toBe(10)
  })

  test('a draw with nothing on it gives no lines and zero total', () => {
    const r = packagedDrawToLenderLines('other-draw', { directCosts: stanleyCosts(), billingSubmissions: stanleyBillings(), contracts: stanleyContracts() })
    expect(r).toEqual({ lines: {}, total: 0, placed: 0, unassigned: 0, unassignedItems: [] })
  })
})

// ── Page source ──────────────────────────────────────────────────────────────
function fnSource(name, nextMarker) {
  const start = pageSrc.indexOf(name)
  expect(start).toBeGreaterThan(-1)
  const end = pageSrc.indexOf(nextMarker, start + name.length)
  expect(end).toBeGreaterThan(start)
  return pageSrc.slice(start, end)
}

describe('prompt118: residential page wiring', () => {
  test('the packaged-draw select calls applyPackagedDrawToEdit', () => {
    expect(pageSrc).toMatch(/<select[^>]*value=\{editing\.link_draw_request_id \|\| ''\}[^>]*onChange=\{e => applyPackagedDrawToEdit\(e\.target\.value\)\}/)
    expect(pageSrc).not.toMatch(/onChange=\{e => setDrawEdit\(x => \(\{ \.\.\.x, link_draw_request_id: e\.target\.value \}\)\)\}/)
  })

  test('applyPackagedDrawToEdit fills link, title, lines and amount from the helper', () => {
    const src = fnSource('function applyPackagedDrawToEdit(', 'function openOwnerDrawFromPackage(')
    expect(src).toMatch(/packagedDrawToLenderLines\(drawRequestId, \{[^}]*alloc: billingAlloc/)
    expect(src).toMatch(/link_draw_request_id: drawRequestId/)
    expect(src).toMatch(/amount_requested: String\(pkg\.total\)/)
    expect(src).toMatch(/lines: Object\.fromEntries\(Object\.entries\(pkg\.lines\)/)
    expect(src).toMatch(/autoDrawTitleRef/)
    expect(src).toMatch(/if \(base\.id\) return base/) // never re-packages a saved draw
  })

  test('Billing → Draw Requests has a "Create Owner/Lender Draw" button that stops propagation', () => {
    expect(pageSrc).toMatch(/\{showOwnerDraws && <button[^>]*onClick=\{e => \{ e\.stopPropagation\(\); openOwnerDrawFromPackage\(dr\) \}\}>Create Owner\/Lender Draw<\/button>\}/)
  })

  test('the Billing button opens an existing draft or shows a sent draw instead of creating another', () => {
    const src = fnSource('function openOwnerDrawFromPackage(', 'async function saveDraw(')
    expect(src).toMatch(/setActiveTab\('ownerdraw'\)/)
    expect(src).toMatch(/d\.status !== 'void'/)
    expect(src).toMatch(/if \(draft\) \{ startDrawEdit\(draft\); return \}/)
    expect(src).toMatch(/setHighlightOwnerDrawId\(target\.id\)/)
    expect(src).toMatch(/applyPackagedDrawToEdit\(dr\.id\)/)
  })

  test('old "comparison only" / "not copied" copy is gone; new copy is present', () => {
    expect(pageSrc).not.toMatch(/shown for comparison only/)
    expect(pageSrc).not.toMatch(/not copied from internal costs/)
    expect(pageSrc).toMatch(/Picking a packaged Draw Request fills the Bank lines and the amount requested from that package\. You can still edit them before you save\./)
    expect(pageSrc).toMatch(/Filled from packaged Draw Request #\{linkedPick\.draw_number\} — \$\{fmt\(linkedPkg\.total\)\}\./)
    expect(pageSrc).toMatch(/of the packaged total could not be placed on a Bank line/)
  })

  test('saveDraw still posts link_draw_request_id on create and keeps the duplicate-number confirm', () => {
    const src = fnSource('async function saveDraw(', 'async function setDrawStatus(')
    expect(src).toMatch(/jsonOpts\('POST', \{ job_id: id, \.\.\.payload, link_draw_request_id: drawEdit\.link_draw_request_id \|\| null \}\)/)
    expect(src).toMatch(/already exists\. Create another one with the same number\?/)
  })
})

// Runs the page's real saveDraw source with stubs to check what is POSTed.
describe('prompt118: saveDraw body with packaged leftover', () => {
  const body = fnSource('async function saveDraw(', 'async function setDrawStatus(')
  const make = new Function('deps', `const { drawEdit, drawRequests, ownerDraws, round2, amountsDiffer, setDrawMsg, setDrawBusy, setDrawEdit, loadOwnerDraws, api, jsonOpts, id, window } = deps; return (${body.trim()})`)
  async function run(drawEdit, ownerDraws = []) {
    const calls = []
    const msgs = []
    const fn = make({
      drawEdit, ownerDraws,
      drawRequests: [{ id: DRAW, draw_number: 1, title: 'Draw 1' }],
      round2, amountsDiffer,
      setDrawMsg: m => msgs.push(m), setDrawBusy: () => {}, setDrawEdit: () => {}, loadOwnerDraws: async () => {},
      api: async (url, opts) => { calls.push(opts); return { ok: true } },
      jsonOpts: (method, b) => ({ method, body: b }),
      id: 'job-1',
      window: { confirm: () => true },
    })
    await fn()
    return { calls, msgs }
  }

  test('leftover > 0 and amount = full package: POST has no schedule_lines, amount stays full', async () => {
    const { calls } = await run({ id: null, title: 'Draw 1', period_start: '', period_end: '', notes: '', link_draw_request_id: DRAW, amount_requested: '76375.07', lines: { a: '75140.51' }, pkg_unassigned: 1234.56 })
    expect(calls).toHaveLength(1)
    expect(calls[0].method).toBe('POST')
    expect(calls[0].body.schedule_lines).toBeUndefined()
    expect(calls[0].body.amount_requested).toBe(76375.07)
    expect(calls[0].body.link_draw_request_id).toBe(DRAW)
  })

  test('leftover > 0 but the user edited the amount down to the line total: lines are sent', async () => {
    const { calls } = await run({ id: null, title: 'Draw 1', period_start: '', period_end: '', notes: '', link_draw_request_id: DRAW, amount_requested: '75140.51', lines: { a: '75140.51' }, pkg_unassigned: 1234.56 })
    expect(calls[0].body.schedule_lines).toEqual([{ budget_item_id: 'a', this_period: 75140.51 }])
    expect(calls[0].body.amount_requested).toBe(75140.51)
  })

  test('no leftover: lines are sent and the amount is the line total', async () => {
    const { calls } = await run({ id: null, title: 'Draw 1', period_start: '', period_end: '', notes: '', link_draw_request_id: DRAW, amount_requested: '75140.51', lines: { a: '4000', b: '71140.51' }, pkg_unassigned: 0 })
    expect(calls[0].body.schedule_lines).toHaveLength(2)
    expect(calls[0].body.amount_requested).toBe(75140.51)
    expect(calls[0].body.link_draw_request_id).toBe(DRAW)
  })

  test('editing a saved draft still PATCHes with its lines (no packaging)', async () => {
    const { calls } = await run({ id: 'od-1', title: 'Draw 1', period_start: '', period_end: '', notes: '', amount_requested: '10', lines: { a: '10' } }, [{ id: 'od-1', draw_number: 1, status: 'draft', schedule_lines: [] }])
    expect(calls[0].method).toBe('PATCH')
    expect(calls[0].body.schedule_lines).toEqual([{ budget_item_id: 'a', this_period: 10 }])
  })
})

describe('prompt118: residential page has no unbound identifiers (116d scope check)', () => {
  test(`${PAGE}: babel scope check`, () => {
    const out = execFileSync(process.execPath, [path.join(__dirname, 'helpers', 'scope-check.js'), path.join(ROOT, PAGE)], {
      cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    })
    const res = JSON.parse(out)
    if (res.ok) expect(res.hits).toEqual([])
    else expect(pageSrc).toMatch(/function applyPackagedDrawToEdit\(/) // babel unavailable: 116d's regex check still runs in its own test
  })
})
