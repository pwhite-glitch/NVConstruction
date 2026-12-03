// Prompt 121: the 2-week lookahead shows Saturday and Sunday (14 calendar days,
// two 7-column weeks) on the PM board, the field app and the Download PDF.
// Durations stay on working days; only weekend-dated work is drawn on Sat/Sun.
// Print HTML is built in-process; UI files are checked as source text. No network,
// no email, no database.
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const { buildLookaheadPrintHtml } = require('../lib/lookahead-print')

const ROOT = path.join(__dirname, '..')
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8')

// ── Print ──────────────────────────────────────────────────────────────────
describe('prompt121: Download PDF has 7-day weeks', () => {
  const thuTue = { id: 'tt', description: 'Frame span THU-TUE', planned_date: '2026-11-05', end_date: '2026-11-10', responsible_type: 'own_crew' }
  const satOnly = { id: 'sa', description: 'Saturday pour SAT-ONLY', planned_date: '2026-11-07', responsible_type: 'sub' }
  const html = buildLookaheadPrintHtml({
    job: { project_name: 'Test Job' }, lookahead: {}, weekStart: '2026-11-02', contracts: [],
    activities: [thuTue, satOnly],
    forecast: { '2026-11-07': { low: 30, high: 45, precip: 0, label: 'Clear', icon: '' } },
  })
  const weeks = html.split('<div class="week">').slice(1)
  const colsOf = wk => wk.split(/<div class="col(?: [a-z]+)?">/).slice(1)
  const colBody = col => col.split('<div class="col-body">')[1] || ''

  test('header range runs through the second Sunday (Nov 15)', () => {
    expect(html).toMatch(/Nov 2 – Nov 15, 2026/)
    expect(html).not.toMatch(/Nov 2 – Nov 13, 2026/)
  })

  test('grid is 7 columns; no leftover repeat(5,1fr)', () => {
    expect(html).toMatch(/grid-template-columns:repeat\(7,/)
    expect(html).not.toMatch(/repeat\(5,1fr\)/)
    expect(read('lib/lookahead-print.js')).not.toMatch(/repeat\(5,1fr\)/)
  })

  test('two week sections, each with 7 day columns, labelled Mon–Sun', () => {
    expect(weeks).toHaveLength(2)
    for (const wk of weeks) expect(colsOf(wk)).toHaveLength(7)
    expect(html).toMatch(/Week 1 — Nov 2 – Nov 8/)
    expect(html).toMatch(/Week 2 — Nov 9 – Nov 15/)
  })

  test('Saturday and Sunday columns carry the weekend class; weekdays do not', () => {
    for (const wk of weeks) {
      const heads = wk.match(/<div class="col(?: [a-z]+)?">/g)
      expect(heads.slice(0, 5).every(h => !h.includes('weekend'))).toBe(true)
      expect(heads[5]).toContain('weekend')
      expect(heads[6]).toContain('weekend')
    }
    expect(html).toMatch(/\.col\.weekend[^{]*\{background:#f3f4f6\}/)
  })

  test('a Thu–Tue span is not rendered on Sat/Sun; a Saturday-only activity is', () => {
    const wk1 = colsOf(weeks[0])
    const sat = colBody(wk1[5]), sun = colBody(wk1[6]), thu = colBody(wk1[3])
    expect(sat).not.toMatch(/THU-TUE/)
    expect(sun).not.toMatch(/THU-TUE/)
    expect(thu).toMatch(/THU-TUE/)
    expect(sat).toMatch(/SAT-ONLY/)
    expect(sun).not.toMatch(/SAT-ONLY/)
    expect(colBody(wk1[4])).not.toMatch(/SAT-ONLY/)
  })

  test('freeze risk on a Saturday-only activity shows under Saturday', () => {
    const sat = colBody(colsOf(weeks[0])[5])
    expect(sat).toMatch(/❄ Freeze risk \(low 30°\)/)
  })

  test('week 1 stats count the Saturday activity', () => {
    expect(weeks[0]).toMatch(/2 activities/)
    expect(weeks[1]).toMatch(/1 activity</)
  })
})

// ── Source checks ──────────────────────────────────────────────────────────
describe('prompt121: UI grids are 7 columns', () => {
  const job = read('app/jobdetail/page.js')
  const start = job.indexOf('{/* ── LOOKAHEAD TAB ── */}')
  const end = job.indexOf('{showActivityModal && (', start)
  const tab = job.slice(start, end)

  test('job page lookahead tab slices 7-day weeks and uses repeat(7', () => {
    expect(start).toBeGreaterThan(0)
    expect(tab).toMatch(/days\.slice\(0, 7\)/)
    expect(tab).toMatch(/days\.slice\(7, 14\)/)
    expect(tab).toMatch(/gridTemplateColumns: 'repeat\(7,/)
    expect(tab).not.toMatch(/week[12]\[4\]/)
    expect(tab).not.toMatch(/slice\(0, 5\)|slice\(5, 10\)/)
    expect(tab).not.toMatch(/repeat\(5, 1fr\)/)
    expect(tab).toMatch(/Week of/)
    expect(tab).toMatch(/\+ Add/)
    expect(tab).toMatch(/overflowX: 'auto'/)
    // Prompt 125: weekend / weekday cell fills moved to the (warm, .nv-job-scoped) surface tokens.
    expect(tab).toMatch(/weekend \? 'var\(--nv-surface-inset\)' : 'var\(--nv-surface-alt\)'/)
    expect(tab).toMatch(/isDropTarget \? 'var\(--nv-blue-bg\)' : weekend/) // Prompt 127: drop-target fill is the blue-bg token
  })

  test('field app lookahead slices 7-day weeks and labels through the last day', () => {
    const field = read('app/field/page.js')
    expect(field).toMatch(/weekDays\.slice\(w \* 7, w \* 7 \+ 7\)/)
    expect(field).toMatch(/gridTemplateColumns: 'repeat\(7,/)
    expect(field).toMatch(/weekDays\[weekDays\.length - 1\]/)
    expect(field).not.toMatch(/weekDays\[9\]/)
    expect(field).not.toMatch(/slice\(w \* 5/)
    expect(field).toMatch(/const weekend = !isToday && isWeekend\(dateStr\)/)
  })

  test('print uses the last day and 7-day slices', () => {
    const print = read('lib/lookahead-print.js')
    expect(print).toMatch(/days\[days\.length - 1\]/)
    expect(print).toMatch(/wkDays\[wkDays\.length - 1\]/)
    expect(print).toMatch(/days\.slice\(0, 7\)/)
    expect(print).toMatch(/days\.slice\(7, 14\)/)
    expect(print).not.toMatch(/days\[9\]|wkDays\[4\]|slice\(0, 5\)|slice\(5, 10\)/)
  })

  test('sub portal Upcoming groups with activityOnDay so weekend work gets a section', () => {
    const submit = read('app/submit/page.js')
    expect(submit).toMatch(/import \{[^}]*activityOnDay[^}]*\} from '\.\.\/\.\.\/lib\/lookahead-dates'/)
    expect(submit).toMatch(/activityOnDay\(a, d\)/)
    expect(submit).not.toMatch(/workingDaysOf\(a\)\.filter/)
  })
})

// ── Scope check on touched pages ──────────────────────────────────────────
const TOUCHED = ['app/jobdetail/page.js', 'app/field/page.js', 'app/submit/page.js']

function babelScopeCheck(rel) {
  const out = execFileSync(process.execPath, [path.join(__dirname, 'helpers', 'scope-check.js'), path.join(ROOT, rel)], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  return JSON.parse(out)
}

function undefinedStyleConsts(src) {
  const imported = new Set()
  for (const m of src.matchAll(/^import\s+(?:(\w+)\s*,?\s*)?(?:\{([^}]*)\})?\s*from/gm)) {
    if (m[1]) imported.add(m[1])
    for (const part of (m[2] || '').split(',')) {
      const local = part.trim().split(/\s+as\s+/).pop().trim()
      if (local) imported.add(local)
    }
  }
  const hits = []
  for (const m of src.matchAll(/style=\{([A-Z][A-Za-z0-9_$]*)\}/g)) {
    const name = m[1]
    if (imported.has(name)) continue
    if (new RegExp(`(?:const|let|var)\\s+${name}\\s*=`).test(src)) continue
    hits.push(`${name} (line ${src.slice(0, m.index).split('\n').length})`)
  }
  return hits
}

describe('prompt121: touched pages have no unbound identifiers', () => {
  for (const rel of TOUCHED) {
    test(`${rel}: babel scope check`, () => {
      const res = babelScopeCheck(rel)
      expect(res.ok).toBe(true)
      if (res.hits.length) throw new Error(`${rel}: unbound identifier(s): ${res.hits.join(', ')}`)
      expect(res.hits).toEqual([])
    })

    test(`${rel}: every style={UPPERCASE} is declared or imported`, () => {
      expect(undefinedStyleConsts(read(rel))).toEqual([])
    })
  }
})
