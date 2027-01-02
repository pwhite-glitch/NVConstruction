// Prompt 160A: dashboard Overview, Billing Calendar and shared shell, visual-only cleanup.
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
const styleLine = key => dash.split('\n').find(l => l.startsWith(`  ${key}:`)) || ''

const pageCss = between(dash, '<style>{`\n        /* Nav sidebar interactions */', '`}</style>')
const overview = between(dash, "{activeTab === 'overview' && (", '{/* ── MY WORK ── */}')
const calendar = between(dash, '{/* ── CALENDAR ── */}', '{/* ── JOBS ── */}')
const sidebar = between(dash, '{/* ── SIDEBAR ── */}', '{/* ── BOTTOM NAV (mobile only) ── */}')
const mobileNav = between(dash, '{/* ── BOTTOM NAV (mobile only) ── */}', '{/* ── MAIN CONTENT ── */}')

describe('prompt160a: Overview KPI cards', () => {
  test('ovGrid auto-fits and the grid keeps rx-stats (2 columns on phones)', () => {
    expect(styleLine('ovGrid')).toContain("gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))'")
    expect(overview).toContain('<div style={s.ovGrid} className="rx-stats">')
  })

  test('Active jobs is default ink; Lookaheads uses the warning ink, same condition', () => {
    expect(overview).toContain('<div style={s.ovValue()}>{activeJobs.length}</div>')
    expect(overview).not.toContain('--nv-blue')
    expect(overview).toContain("s.ovValue(lookaheadsToReview.length ? 'var(--nv-yellow)' : null)")
    expect(overview).not.toContain('--nv-green')
  })

  test('other value colors are unchanged', () => {
    expect(overview).toContain("s.ovValue(pending.length ? 'var(--nv-orange-text)' : null)")
    expect(overview).toContain("(expiredCOIs.length + expiringSoonCOIs.length + missingCOIs.length) ? 'var(--nv-red)' : null")
    expect(overview).toContain("s.ovValue(unsignedWaivers.length ? 'var(--nv-yellow)' : null)")
    expect(overview).toContain("s.ovValue(dcPending.length ? 'var(--nv-orange-text)' : null)")
    expect(overview).toContain("s.ovValue(pendingApps > 0 ? 'var(--nv-orange-text)' : null)")
  })

  test('hover rules have no orange glow and override the shared globals.css glow', () => {
    for (const sel of ['.nv-stat-card:hover', '.nv-metric-card:hover']) {
      const rules = pageCss.split('\n').filter(l => l.trim().startsWith(`${sel} {`))
      expect(rules).toHaveLength(1)
      expect(rules[0]).not.toMatch(/0 0 0 3px|232,\s*89,\s*12/)
      expect(rules[0]).toMatch(/border-color: [^;]+ !important; box-shadow: [^;]+ !important;/)
    }
    expect(pageCss).not.toContain('0 0 0 3px')
  })

  test('exactly the 3 clickable KPI cards carry nv-dash-kpi-link', () => {
    const cards = overview.match(/<div className="nv-stat-card[^\n]*/g) || []
    expect(cards).toHaveLength(7)
    for (const c of cards) {
      expect(c).toMatch(/className="nv-stat-card nv-dash-kpi[ "]/)
      expect([c, c.includes('nv-dash-kpi-link')]).toEqual([c, c.includes('onClick=')])
    }
    expect(cards.filter(c => c.includes('nv-dash-kpi-link'))).toHaveLength(3)
    expect(count(dash, 'nv-dash-kpi-link"')).toBe(3)
    expect(pageCss).toContain('.nv-stat-card.nv-dash-kpi-link:hover { border-color: var(--nv-border-strong) !important; }')
  })

  test('KPI cards tighten on phones only', () => {
    expect(pageCss).toContain('@media (max-width: 640px) { .nv-dash-kpi { padding: 14px !important; } }')
    expect(styleLine('ovCard')).toContain("padding: '20px 22px'")
  })

  test('labels and sub-lines are unchanged', () => {
    for (const label of ['Active jobs', 'Pending billing', 'COI alerts', 'Unsigned waivers', 'Lookaheads to review', 'Direct costs to approve', 'Pending applications']) {
      expect(overview).toContain(`<p style={s.ovLabel}>${label}</p>`)
    }
    expect(overview).toContain('click to review</p>')
    expect(overview).toContain('<p style={s.ovSub}>Open 2-week lookahead →</p>')
  })
})

describe('prompt160a: Billing Calendar', () => {
  test('one hairline grid with a panel radius', () => {
    expect(calendar).toContain("gridTemplateColumns: 'repeat(7, 1fr)', gap: 0, background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: 'var(--nv-radius-panel)', overflow: 'hidden'")
    const cell = calendar.split('\n').find(l => l.includes('className="nv-dash-cal-cell"'))
    expect(cell).toBeTruthy()
    expect(cell).not.toContain('borderRadius')
  })

  test('day headers: no uppercase, no tracking', () => {
    expect(calendar).not.toContain('uppercase')
    expect(calendar).not.toContain('letterSpacing')
    expect(calendar).toContain("fontSize: '12px', fontWeight: '600', color: 'var(--nv-text-secondary)'")
  })

  test('today keeps the orange border without a glow', () => {
    expect(calendar).toContain("const todayLine = '1px solid var(--nv-orange)'")
    expect(calendar).not.toContain('boxShadow')
    expect(calendar).not.toContain('rgba(232,89,12')
  })

  test('no off-palette purple; every swatch has a border', () => {
    for (const hex of ['#faf5ff', '#7c3aed', '#e9d5ff']) expect(calendar).not.toContain(hex)
    const swatches = calendar.match(/<div style=\{\{ width: '12px', height: '12px'[^}]*\}\} \/>/g) || []
    expect(swatches).toHaveLength(3)
    for (const sw of swatches) expect(sw).toContain("border: '1px solid var(--nv-")
  })

  test('chips wrap, and padding lives in the classes so the phone rule applies', () => {
    const chips = calendar.split('\n').filter(l => l.includes('className="nv-dash-cal-chip"'))
    expect(chips).toHaveLength(3)
    for (const c of chips) {
      expect(c).not.toContain('padding')
      expect(c).toContain("fontSize: '12px'")
    }
    expect(pageCss).toContain('.nv-dash-cal-chip { padding: 2px 5px; overflow-wrap: anywhere; }')
    expect(pageCss).toContain('.nv-dash-cal-cell { min-width: 0; min-height: 80px; padding: 6px; }')
    expect(pageCss).toMatch(/@media \(max-width: 640px\) \{\s*\.nv-dash-cal-cell \{ min-height: 56px; padding: 3px; \}\s*\.nv-dash-cal-chip \{ padding: 1px 3px; \}/)
  })

  test('click targets and text are unchanged', () => {
    expect(count(calendar, 'router.push(jobHref(j))')).toBe(2)
    expect(count(calendar, "setActiveTab('estimator'); setEstimatorInnerTab('bids')")).toBe(1)
    for (const text of ['#{j.job_number} Sub', '#{j.job_number} Owner', '{p.title}', '‹ Prev', 'Next ›', 'Sub billing due', 'Owner billing due', 'Bid deadline']) expect(calendar).toContain(text)
  })
})

describe('prompt160a: shell', () => {
  test('navy rail and PM Dashboard label unchanged; user name uses the rail ink', () => {
    expect(styleLine('sidebar')).toContain("background: '#1a2332'")
    expect(sidebar).toContain('<p style={s.sidebarRole}>PM Dashboard</p>')
    expect(styleLine('sidebarUser')).toContain("color: 'rgba(255,255,255,0.65)'")
  })

  test('Divisions icons are 15px in both places; More icon is 16px', () => {
    expect(count(sidebar, '<svg width="15" height="15"')).toBe(2)
    expect(count(mobileNav, '<svg width="15" height="15"')).toBe(2)
    expect(count(mobileNav, '<svg width="16" height="16"')).toBe(1)
    expect(mobileNav).not.toContain('<svg width="20"')
  })

  test('nav buttons show a focus ring that beats the inline outline: none', () => {
    expect(pageCss).toContain('.nv-nav-btn:focus-visible { outline: 2px solid #e8590c !important; outline-offset: -2px; }')
  })
})

describe('prompt160a: handler counts unchanged', () => {
  test('prompt117 method: 568', () => {
    const expected = { onClick: 260, onChange: 281, onSubmit: 11, onKeyDown: 3, onFocus: 6, onBlur: 1, onInput: 2, onMouseEnter: 2, onMouseLeave: 2 }
    const got = {}
    for (const a of Object.keys(expected)) got[a] = (dash.match(new RegExp(`\\b${a}\\s*=`, 'g')) || []).length
    expect(got).toEqual(expected)
  })

  test('prompt127 method: 567', () => {
    const EV = /\bon(Click|DoubleClick|ContextMenu|Change|Input|Submit|KeyDown|KeyUp|KeyPress|Focus|Blur|Mouse[A-Za-z]*|Drag[A-Za-z]*|Drop|Error|Load|Paste|Copy|Cut|Scroll|Touch[A-Za-z]*|Pointer[A-Za-z]*|Wheel)=/g
    expect((dash.match(EV) || []).length).toBe(567)
  })
})
