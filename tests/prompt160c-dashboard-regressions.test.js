// Prompt 160C: Overview KPI cards and Billing Calendar regressions, visual-only.
// Source scans only (no render, no supabase, no network).
const fs = require('fs')
const path = require('path')

const dash = fs.readFileSync(path.join(__dirname, '..', 'app/dashboard/page.js'), 'utf8')

const between = (src, startMarker, endMarker) => {
  const a = src.indexOf(startMarker)
  const b = src.indexOf(endMarker, a + startMarker.length)
  if (a < 0 || b < 0) throw new Error(`markers not found: ${startMarker} .. ${endMarker}`)
  return src.slice(a, b)
}
const count = (src, needle) => src.split(needle).length - 1

const pageCss = between(dash, '<style>{`\n        /* Nav sidebar interactions */', '`}</style>')
const MARK = '/* Prompt 160C: Overview and Billing Calendar */'
const css = pageCss.slice(pageCss.indexOf(MARK))
const overview = between(dash, "{activeTab === 'overview' && (", '{/* ── MY WORK ── */}')
const calendar = between(dash, '{/* ── CALENDAR ── */}', '{/* ── JOBS ── */}')

// Small parser for this section: [{ media, selectors, decls }]; media is '' outside @media.
const parseRules = src => {
  const rules = []
  const clean = src.replace(/\/\*[\s\S]*?\*\//g, '')
  const add = (media, text) => {
    for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const decls = {}
      for (const d of m[2].split(';')) {
        const i = d.indexOf(':')
        if (i > 0) decls[d.slice(0, i).trim()] = d.slice(i + 1).trim()
      }
      rules.push({ media, selectors: m[1].split(',').map(x => x.trim()), decls })
    }
  }
  const MEDIA = /@media ([^{]+)\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g
  add('', clean.replace(MEDIA, ''))
  for (const m of clean.matchAll(MEDIA)) add(m[1].trim(), m[2])
  return rules
}
const rules = parseRules(css)
const rule = (media, selector) => {
  const hits = rules.filter(r => r.media === media && r.selectors.includes(selector))
  expect([media, selector, hits.length]).toEqual([media, selector, 1])
  return hits[0].decls
}

const PHONE = '(max-width: 640px)'
const CHIP = '.nv-dash-cal-grid .nv-dash-cal-chip'
const KPI = '.rx-stats:has(> .nv-dash-kpi-first)'
const WHOLE_WORDS = { 'word-break': 'normal', 'overflow-wrap': 'normal', hyphens: 'manual' }

describe('prompt160c: section', () => {
  test('one 160C section, last in the page style block', () => {
    expect(count(pageCss, MARK)).toBe(1)
    expect(pageCss.indexOf(MARK)).toBeGreaterThan(pageCss.lastIndexOf('/* Prompt 160B'))
  })
})

describe('prompt160c: Billing Calendar', () => {
  test('seven equal columns; headers and cells can shrink', () => {
    expect(calendar).toContain(`<div className="nv-dash-cal-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)'`)
    expect(count(calendar, 'className="nv-dash-cal-head"')).toBe(1)
    expect(count(calendar, 'className="nv-dash-cal-cell"')).toBe(1)
    expect(rule('', '.nv-dash-cal-grid')['grid-template-columns']).toBe('repeat(7, minmax(0, 1fr)) !important')
    for (const sel of ['.nv-dash-cal-head', '.nv-dash-cal-cell']) {
      expect(rule('', `.nv-dash-cal-grid > ${sel}`)).toMatchObject({ 'min-width': '0', 'box-sizing': 'border-box' })
    }
  })

  test('chips keep their click handlers and text, and have a full-label title', () => {
    const lines = calendar.split('\n')
    const at = lines.map((l, i) => (l.includes('className="nv-dash-cal-chip"') ? i : -1)).filter(i => i >= 0)
    const expected = [
      ["title={'#' + j.job_number + ' Sub'}", 'onClick={() => router.push(jobHref(j))}', '#{j.job_number} Sub'],
      ["title={'#' + j.job_number + ' Owner'}", 'onClick={() => router.push(jobHref(j))}', '#{j.job_number} Owner'],
      ['title={p.title}', "onClick={() => { setActiveTab('estimator'); setEstimatorInnerTab('bids') }}", '{p.title}'],
    ]
    expect(at).toHaveLength(expected.length)
    expected.forEach(([title, click, text], n) => {
      expect(lines[at[n]]).toContain(title)
      expect(lines[at[n]]).toContain(click)
      expect(lines[at[n] + 1].trim()).toBe(text)
    })
  })

  test('phone chips stay on one line with an ellipsis and tighter padding, at 12px', () => {
    expect(rule(PHONE, CHIP)).toMatchObject({
      'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis', padding: '1px 2px', 'font-size': '12px !important',
    })
    expect(rule(PHONE, '.nv-dash-cal-grid > .nv-dash-cal-cell')).toMatchObject({ 'padding-left': '2px', 'padding-right': '2px' })
  })

  test('no mid-word breaks, hidden chips or horizontal scrolling', () => {
    for (const sel of ['.nv-dash-cal-grid > .nv-dash-cal-head', '.nv-dash-cal-grid > .nv-dash-cal-cell', CHIP]) {
      expect(rule('', sel)).toMatchObject(WHOLE_WORDS)
    }
    expect(css).not.toMatch(/anywhere|break-word|break-all|hyphens: auto|display: none|overflow-x/)
  })
})

describe('prompt160c: Overview KPI cards', () => {
  test('only the Overview grid is marked, on its first card', () => {
    expect(count(dash, 'nv-dash-kpi-first"')).toBe(1)
    expect(overview).toMatch(/<div style=\{s\.ovGrid\} className="rx-stats">\s*<div className="nv-stat-card nv-dash-kpi nv-dash-kpi-first" style=\{s\.ovCard\}>\s*<p style=\{s\.ovLabel\}>Active jobs<\/p>/)
  })

  test('4 columns by default, 3 at 901-1199px, 2 at 900px and below', () => {
    const grids = rules.filter(r => r.selectors.includes(KPI)).map(r => [r.media, r.decls['grid-template-columns']])
    expect(grids).toEqual([
      ['', 'repeat(4, minmax(0, 1fr)) !important'],
      ['(min-width: 901px) and (max-width: 1199px)', 'repeat(3, minmax(0, 1fr)) !important'],
      ['(max-width: 900px)', 'repeat(2, minmax(0, 1fr)) !important'],
    ])
  })

  test('every rx-stats rule in this section is scoped to Overview', () => {
    const sels = rules.flatMap(r => r.selectors).filter(x => x.includes('rx-stats'))
    expect(sels.length).toBeGreaterThan(0)
    for (const sel of sels) expect(sel.startsWith(KPI)).toBe(true)
  })

  test('card text wraps only between words', () => {
    for (const sel of [`${KPI} > *`, `${KPI} > * *`]) expect(rule('', sel)).toMatchObject(WHOLE_WORDS)
  })

  test('Direct costs arrow stays with the preceding word in both branches', () => {
    expect(rule('', '.nv-dash-kpi-tail')).toEqual({ 'white-space': 'nowrap' })
    const line = overview.split('\n').find(l => l.includes('queueTotal(dcPending)'))
    expect(line.trim()).toBe(`<p style={s.ovSub}>{dcPending.length ? <>{fmtMoney(queueTotal(dcPending))} · oldest <span className="nv-dash-kpi-tail">{daysWaiting(dcPending[0]) ?? '—'}d →</span></> : <>Nothing <span className="nv-dash-kpi-tail">waiting →</span></>}</p>`)
  })
})

describe('prompt160c: handler counts unchanged', () => {
  test('prompt117 method: 568', () => {
    const expected = { onClick: 260, onChange: 281, onSubmit: 11, onKeyDown: 3, onFocus: 6, onBlur: 1, onInput: 2, onMouseEnter: 2, onMouseLeave: 2 }
    const got = {}
    for (const a of Object.keys(expected)) got[a] = (dash.match(new RegExp(`\\b${a}\\s*=`, 'g')) || []).length
    expect(got).toEqual(expected)
    expect(Object.values(got).reduce((a, b) => a + b, 0)).toBe(568)
  })

  test('prompt127 method: 567', () => {
    const EV = /\bon(Click|DoubleClick|ContextMenu|Change|Input|Submit|KeyDown|KeyUp|KeyPress|Focus|Blur|Mouse[A-Za-z]*|Drag[A-Za-z]*|Drop|Error|Load|Paste|Copy|Cut|Scroll|Touch[A-Za-z]*|Pointer[A-Za-z]*|Wheel)=/g
    expect((dash.match(EV) || []).length).toBe(567)
  })
})
