/**
 * Prompt 140: labor always counts on the job completion report, even if the Labor tab was never opened.
 *  1. lib/completion-report-labor.js math parity with the ORIGINAL page allocWeeks / allocWeeklyRate / allocCost.
 *  2. completionReportLabor (every allocation_type, byType, openEnded, payHidden, empty).
 *  3. Braum's Clarksville (#7553) fixture with the Prompt 139 figures.
 *  4. laborWarningHtml (load error, pay hidden, escaping).
 *  5. app/jobdetail/page.js buildCompletionReportHtml wiring (source checks).
 *  6. /api/employee-allocations route unchanged.
 *  7. Handler counts unchanged. 8. Scope check.
 * No network, no DB, no email.
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8')

const {
  laborAllocWeeks, laborAllocWeeklyRate, laborAllocCost, completionReportLabor,
  LABOR_PAY_HIDDEN_NOTE, laborWarningHtml,
} = require('../lib/completion-report-labor')

const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100

// Verbatim copies of the page bodies at b6499fb / 6def044 (app/jobdetail/page.js).
function allocWeeks(alloc) {
  const ms = new Date(alloc.end_date) - new Date(alloc.start_date)
  return Math.max(0, Math.round(ms / (7 * 24 * 60 * 60 * 1000) * 10) / 10)
}

function allocWeeklyRate(alloc) {
  const e = alloc.employees
  if (!e) return 0
  return Number(e.weekly_salary || 0) + Number(e.weekly_truck || 0) + Number(e.weekly_healthcare || 0) + Number(e.weekly_taxes || 0)
}

function allocCost(alloc) {
  return allocWeeklyRate(alloc) * allocWeeks(alloc)
}

const EMP = { weekly_salary: 1000, weekly_truck: 150, weekly_healthcare: 200, weekly_taxes: 96.15 }

const PARITY = [
  { name: 'closed range', a: { allocation_type: 'profit', start_date: '2026-01-05', end_date: '2026-03-02', employees: EMP } },
  { name: '7.0-week range', a: { allocation_type: 'profit', start_date: '2026-05-27', end_date: '2026-07-15', employees: { weekly_salary: 1446.15 } } },
  { name: '1.1-week range', a: { allocation_type: 'pm_allocation', percentage: 50, start_date: '2026-02-01', end_date: '2026-02-09', employees: EMP } },
  { name: 'null end_date', a: { allocation_type: 'pm_allocation', percentage: 33, start_date: '2026-06-01', end_date: null, employees: EMP } },
  { name: 'missing employees', a: { allocation_type: 'profit', start_date: '2026-01-01', end_date: '2026-02-01', employees: null } },
  { name: 'string numbers', a: { allocation_type: 'profit', start_date: '2026-03-01', end_date: '2026-04-12', employees: { weekly_salary: '900.50', weekly_truck: '75', weekly_healthcare: null, weekly_taxes: '68.89' } } },
  { name: 'end before start', a: { allocation_type: 'profit', start_date: '2026-04-01', end_date: '2026-03-01', employees: EMP } },
]

// ── 1. math parity ───────────────────────────────────────────────────────────
describe('1. math parity with the original page helpers', () => {
  test.each(PARITY.map(p => [p.name, p.a]))('%s', (_n, a) => {
    expect(laborAllocWeeks(a)).toBe(allocWeeks(a))
    expect(laborAllocWeeklyRate(a)).toBe(allocWeeklyRate(a))
    expect(laborAllocCost(a)).toBe(allocCost(a))
  })

  test('expected week values', () => {
    expect(laborAllocWeeks(PARITY[1].a)).toBe(7)
    expect(laborAllocWeeks(PARITY[2].a)).toBe(1.1)
    expect(laborAllocWeeks(PARITY[3].a)).toBe(0)
    expect(laborAllocWeeklyRate(PARITY[4].a)).toBe(0)
    expect(laborAllocWeeklyRate(PARITY[5].a)).toBeCloseTo(1044.39, 10)
  })

  test('percentage is ignored (33% costs the full weekly rate × weeks)', () => {
    const base = { allocation_type: 'pm_allocation', start_date: '2026-01-05', end_date: '2026-02-02', employees: EMP }
    const full = laborAllocCost({ ...base, percentage: 100 })
    expect(laborAllocCost({ ...base, percentage: 33 })).toBe(full)
    expect(full).toBeCloseTo(1446.15 * 4, 6)
  })
})

// ── 2. completionReportLabor ────────────────────────────────────────────────
describe('2. completionReportLabor', () => {
  test('sums every allocation_type, splits byType, counts open-ended', () => {
    const allocations = PARITY.map(p => p.a)
    const r = completionReportLabor({ allocations })
    const expected = allocations.reduce((s, a) => s + allocCost(a), 0)
    expect(r.total).toBe(r2(expected))
    expect(r.count).toBe(allocations.length)
    expect(r.openEnded).toBe(1)
    expect(r.payHidden).toBe(false)
    const profit = allocations.filter(a => a.allocation_type === 'profit').reduce((s, a) => s + allocCost(a), 0)
    const pm = allocations.filter(a => a.allocation_type === 'pm_allocation').reduce((s, a) => s + allocCost(a), 0)
    expect(r.byType).toEqual({ profit: r2(profit), pm_allocation: r2(pm) })
    expect(pm).toBeGreaterThan(0)
  })

  test('missing allocation_type goes under other', () => {
    const r = completionReportLabor({ allocations: [{ start_date: '2026-01-05', end_date: '2026-01-12', employees: { weekly_salary: 500 } }] })
    expect(r.byType).toEqual({ other: 500 })
    expect(r.total).toBe(500)
  })

  test('payHidden passes through', () => {
    expect(completionReportLabor({ allocations: [], payHidden: true }).payHidden).toBe(true)
    expect(completionReportLabor({ payHidden: 1 }).payHidden).toBe(true)
  })

  test('empty → total 0', () => {
    for (const r of [completionReportLabor(), completionReportLabor({}), completionReportLabor({ allocations: null })]) {
      expect(r).toEqual({ total: 0, count: 0, byType: {}, openEnded: 0, payHidden: false })
    }
  })
})

// ── 3. #7553 fixture ─────────────────────────────────────────────────────────
describe("3. Braum's Clarksville (#7553)", () => {
  const allocations = [
    { allocation_type: 'profit', start_date: '2026-05-27', end_date: '2026-07-15', employees: { weekly_salary: 1446.15 } },
    { allocation_type: 'pm_allocation', percentage: 33, start_date: '2026-06-01', end_date: null, employees: { weekly_salary: 1644.49 } },
  ]
  const revenue = 3201169.76, subs = 2213919.52, dc = 869818.87, po = 84905.56

  test('labor 10,123.05 (profit 7.0 weeks; open-ended pm $0)', () => {
    expect(laborAllocWeeks(allocations[0])).toBe(7)
    expect(r2(laborAllocCost(allocations[0]))).toBe(10123.05)
    expect(laborAllocCost(allocations[1])).toBe(0)
    const r = completionReportLabor({ allocations })
    expect(r.total).toBe(10123.05)
    expect(r.byType).toEqual({ profit: 10123.05, pm_allocation: 0 })
    expect(r.openEnded).toBe(1)
  })

  test('with labor: total costs 3,178,767.00, GP 22,402.76, 0.70%', () => {
    const laborTotal = completionReportLabor({ allocations }).total
    const totalCosts = subs + dc + po + laborTotal
    const gp = revenue - totalCosts
    expect(r2(totalCosts)).toBe(3178767.00)
    expect(r2(gp)).toBe(22402.76)
    expect((gp / revenue * 100).toFixed(2)).toBe('0.70')
  })

  test('labor $0 (old behaviour, tab not opened): GP 32,525.81, 1.02%', () => {
    const laborTotal = completionReportLabor({ allocations: [] }).total
    const gp = revenue - (subs + dc + po + laborTotal)
    expect(r2(gp)).toBe(32525.81)
    expect((gp / revenue * 100).toFixed(2)).toBe('1.02')
  })
})

// ── 4. laborWarningHtml ─────────────────────────────────────────────────────
describe('4. laborWarningHtml', () => {
  const OPEN = '<p style="color:#cc0000;font-weight:700;margin-bottom:10px">'
  test("'' by default", () => {
    expect(laborWarningHtml()).toBe('')
    expect(laborWarningHtml({})).toBe('')
    expect(laborWarningHtml({ loadError: '', payHidden: false })).toBe('')
  })
  test('load error, escaped, in a red bold block', () => {
    const h = laborWarningHtml({ loadError: '<b>&"' })
    expect(h).toBe(`${OPEN}Labor could not be loaded (&lt;b&gt;&amp;&quot;). Total Project Costs and Gross Profit do NOT include labor.</p>`)
    expect(h).not.toContain('<b>')
  })
  test('pay hidden note', () => {
    expect(laborWarningHtml({ payHidden: true })).toBe(`${OPEN}${LABOR_PAY_HIDDEN_NOTE}</p>`)
    expect(LABOR_PAY_HIDDEN_NOTE).toBe('Labor costs are visible to Owners only, so Total Project Costs and Gross Profit on this report do NOT include labor. Ask an Owner to generate the report for actual profit.')
  })
  test('load error wins over payHidden', () => {
    const h = laborWarningHtml({ loadError: 'boom', payHidden: true })
    expect(h).toContain('Labor could not be loaded (boom)')
    expect(h).not.toContain(LABOR_PAY_HIDDEN_NOTE)
    expect(h.match(/<p /g)).toHaveLength(1)
  })
  test('lib imports only escapeReportHtml from completion-report-pos', () => {
    const src = read('lib/completion-report-labor.js')
    expect(src.match(/^import .+$/gm)).toEqual(["import { escapeReportHtml } from './completion-report-pos'"])
    expect(src).not.toMatch(/require\(/)
  })
})

// ── 5. page source ───────────────────────────────────────────────────────────
describe('5. app/jobdetail/page.js', () => {
  const page = read('app/jobdetail/page.js')
  const start = page.indexOf('async function buildCompletionReportHtml')
  const rest = page.slice(start + 10)
  const nextFn = rest.search(/\n {2}(async )?function \w+\(/)
  const body = page.slice(start, start + 10 + nextFn)

  test('report loads labor itself and uses the lib', () => {
    expect(start).toBeGreaterThan(0)
    expect(body).toContain('fetchJson(authFetch, `/api/employee-allocations?job_id=${id}`)')
    expect(body).toContain('completionReportLabor(')
    expect(body).toContain('const laborTotal = reportLabor.total')
    const warn = body.indexOf('laborWarningHtml(')
    const grid = body.indexOf('<div class="summary-grid">')
    expect(warn).toBeGreaterThan(0)
    expect(grid).toBeGreaterThan(warn)
    expect(body.slice(warn, grid)).toBe('laborWarningHtml({ loadError: laborLoadError, payHidden: laborPayHidden })}\n')
  })

  test('report reads / writes no labor page state', () => {
    expect(body).not.toContain('laborAllocations')
    expect(body).not.toContain('setLabor')
    expect(body).not.toContain('laborLoaded')
  })

  test('139 pieces still there', () => {
    expect(body).toContain('completionReportPOs(')
    expect(body).toContain('totalCosts = subCostsTotal + dcTotal + poTotal + laborTotal')
    expect(body).toContain('Labor costs')
  })

  test('alloc helpers delegate to the lib', () => {
    expect(page).toContain("import { laborAllocWeeks, laborAllocWeeklyRate, laborAllocCost, completionReportLabor, laborWarningHtml } from '../../lib/completion-report-labor'")
    expect(page).toContain('function allocWeeks(alloc) { return laborAllocWeeks(alloc) }')
    expect(page).toContain('function allocWeeklyRate(alloc) { return laborAllocWeeklyRate(alloc) }')
    expect(page).toContain('function allocCost(alloc) { return laborAllocCost(alloc) }')
    expect(page).not.toContain('const ms = new Date(alloc.end_date) - new Date(alloc.start_date)')
    expect(page).not.toMatch(/function allocWeeklyRate\(alloc\) \{\s*const e = alloc\.employees/)
  })
})

// ── 6. route unchanged ───────────────────────────────────────────────────────
describe('6. /api/employee-allocations unchanged', () => {
  test('git diff empty and payHidden branch present', () => {
    const diff = execFileSync('git', ['diff', 'HEAD', '--', 'app/api/employee-allocations/route.js'], { cwd: ROOT, encoding: 'utf8' })
    expect(diff.trim()).toBe('')
    expect(read('app/api/employee-allocations/route.js')).toContain('payHidden: true')
  })
})

// ── 7. handler counts ────────────────────────────────────────────────────────
describe('7. handler counts unchanged', () => {
  const RE = /\bon(Click|DoubleClick|ContextMenu|Change|Input|Submit|KeyDown|KeyUp|KeyPress|Focus|Blur|Mouse[A-Za-z]*|Drag[A-Za-z]*|Drop|Error|Load|Paste|Copy|Cut|Scroll|Touch[A-Za-z]*|Pointer[A-Za-z]*|Wheel)=/g
  test.each([
    ['app/jobdetail/page.js', 810], // prompt153: +1 onChange (State of organization input)
    ['app/residentialjobdetail/page.js', 282],
    ['app/admin/page.js', 114],
    ['app/dashboard/page.js', 567],
    ['app/bid/[id]/page.js', 77],
    ['app/submit/page.js', 98],
    ['lib/completion-report-labor.js', 0],
  ])('%s → %i', (rel, n) => {
    expect((read(rel).match(RE) || []).length).toBe(n)
  })
})

// ── 8. scope check ───────────────────────────────────────────────────────────
describe('8. scope check', () => {
  test.each(['app/jobdetail/page.js', 'lib/completion-report-labor.js'])('%s', rel => {
    const out = execFileSync(process.execPath, [path.join(__dirname, 'helpers', 'scope-check.js'), path.join(ROOT, rel)], {
      cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    })
    expect(JSON.parse(out)).toEqual({ ok: true, hits: [] })
  })
})
