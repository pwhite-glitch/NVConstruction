// Prompt 160B: dashboard sibling tabs and responsive layout, visual-only cleanup.
// Source scans only (no render, no supabase, no network).
const fs = require('fs')
const path = require('path')

const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8')
const dash = read('app/dashboard/page.js')
const home = read('app/components/estimating/EstimatorHome.js')

const between = (src, startMarker, endMarker) => {
  const a = src.indexOf(startMarker)
  const b = src.indexOf(endMarker, a + startMarker.length)
  if (a < 0 || b < 0) throw new Error(`markers not found: ${startMarker} .. ${endMarker}`)
  return src.slice(a, b)
}
const count = (src, needle) => src.split(needle).length - 1
const styleLine = key => dash.split('\n').find(l => l.startsWith(`  ${key}:`)) || ''

const pageCss = between(dash, '<style>{`\n        /* Nav sidebar interactions */', '`}</style>')
const css = pageCss.slice(pageCss.indexOf('/* Prompt 160B'))
// Top-level @media blocks of the 160B rules, and the rules outside any media query.
const media = {}
let base = ''
for (let i = 0; i < css.length;) {
  const at = css.indexOf('@media', i)
  if (at < 0) { base += css.slice(i); break }
  base += css.slice(i, at)
  const open = css.indexOf('{', at)
  let depth = 1
  let j = open + 1
  for (; depth > 0 && j < css.length; j++) depth += css[j] === '{' ? 1 : css[j] === '}' ? -1 : 0
  const q = css.slice(at + 6, open).trim()
  media[q] = (media[q] || '') + css.slice(open + 1, j - 1)
  i = j
}
const PHONE = media['(max-width: 640px)']
const TABLET = media['(min-width: 641px) and (max-width: 900px)']
const NARROW = media['(max-width: 1100px)']

const overview = between(dash, "{activeTab === 'overview' && (", '{/* ── MY WORK ── */}')
const jobs = between(dash, "{activeTab === 'jobs' && (", '{/* ── RESIDENTIAL JOBS ── */}')
const estMetrics = between(dash, '{/* Metrics bar */}', '{/* Kanban columns */}')
const employees = between(dash, '<h2 style={s.sectionTitle}>Employees</h2>', '{inactiveEmps.length > 0 && (')
const tools = between(dash, "{ label: 'Total Tools'", '))}')
const toolsGrid = dash.slice(dash.indexOf("{ label: 'Total Tools'") - 220, dash.indexOf("{ label: 'Total Tools'"))
const orders = between(dash, '>Orders</h2>', '{/* Orders List */}')
const ordersStats = between(orders, '{/* Stats */}', '{/* New Order Form */}')
const permissions = between(dash, "{activeTab === 'permissions' && isPrincipal(profile?.role) && (", "{activeTab === 'maintenance' && isLandon && (")

const AUTO_FIT = "gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))'"

describe('prompt160b: headings', () => {
  test('s.sectionTitle is defined once and both uses resolve', () => {
    expect(styleLine('sectionTitle')).toContain("{ fontSize: '18px', fontWeight: '700', color: 'var(--nv-text-primary)', margin: 0 }")
    expect(count(dash, '\n  sectionTitle:')).toBe(1)
    expect(dash).toContain('<h2 style={s.sectionTitle}>Employees</h2>')
    expect(dash).toContain('<h2 style={s.sectionTitle}>Role Permissions</h2>')
  })

  test('tab headings are 18px / 700', () => {
    for (const title of ['My Vehicle', 'Fleet', 'Orders', 'Maintenance Report ']) {
      const line = dash.split('\n').find(l => l.includes('<h2 ') && l.includes(`>${title}`))
      expect([title, line]).toEqual([title, expect.stringContaining("fontSize: '18px', fontWeight: '700'")])
    }
  })
})

describe('prompt160b: metric cards', () => {
  test('Orders and Estimator labels: 13px / 600, no uppercase or wide tracking', () => {
    for (const src of [ordersStats, estMetrics]) {
      expect(src).not.toContain('uppercase')
      expect(src).not.toContain('letterSpacing')
      expect(src).not.toContain("fontWeight: '800'")
      expect(src).toContain("fontSize: '13px', fontWeight: '600', color: 'var(--nv-text-secondary)'")
    }
    expect(ordersStats).toContain("fontSize: '28px', fontWeight: '700', color, fontVariantNumeric: 'tabular-nums'")
  })

  test('Orders, Tools and Estimator grids auto-fit and carry rx-stats', () => {
    for (const src of [ordersStats, toolsGrid, estMetrics]) {
      expect(src).toContain(AUTO_FIT)
      expect(src).toMatch(/className="(rx-grid-4 )?rx-stats"/)
    }
  })

  test('label text is unchanged', () => {
    for (const l of ['Open Orders', 'Delivered This Week', 'Total Orders']) expect(ordersStats).toContain(`label: '${l}'`)
    for (const l of ['Total Tools', 'Checked Out', 'In Repair', 'Fleet Value']) expect(tools).toContain(`label: '${l}'`)
    for (const l of ['Pipeline Value', 'Under Construction', 'Won YTD', 'Win Rate', 'Avg $/SqFt']) expect(estMetrics).toContain(`label: '${l}'`)
  })
})

describe('prompt160b: content padding', () => {
  test('main cannot outgrow the viewport; tablet padding is 16px', () => {
    expect(base).toContain('main.rx-content { min-width: 0; box-sizing: border-box; }')
    expect(TABLET).toContain('main.rx-content { padding-left: 16px !important; padding-right: 16px !important; }')
    expect(styleLine('content')).toContain("padding: '2rem'")
  })

  test('Estimator main has padding at every width', () => {
    expect(base).toContain('main.rx-content.nv-estimator { padding: 32px !important; }')
    expect(TABLET).toContain('main.rx-content.nv-estimator { padding: 16px !important; }')
    expect(PHONE).toContain('main.rx-content.nv-estimator { padding: calc(1rem + env(safe-area-inset-top)) 12px 0 !important; }')
  })

  test('phone bottom padding clears the nav and safe area, Estimator included, and wins by order', () => {
    const bottom = 'main.rx-content, main.rx-content.nv-estimator { padding-bottom: calc(96px + env(safe-area-inset-bottom)) !important; }'
    expect(PHONE).toContain(bottom)
    expect(PHONE.indexOf(bottom)).toBeGreaterThan(PHONE.indexOf('12px 0 !important'))
  })
})

describe('prompt160b: Estimator list', () => {
  test('names wrap in full; metadata wraps normally', () => {
    expect(home).toContain('<p style={s.name} className="nv-est-name">')
    expect(home).toContain('<p style={s.meta} className="nv-est-meta">')
    expect(base).toContain('.nv-est-name { white-space: normal !important; overflow: visible !important; overflow-wrap: break-word; }')
    expect(base).toContain('.nv-est-meta { white-space: normal; overflow-wrap: break-word; }')
  })

  test('rows stack at tablet and phone widths', () => {
    expect(home).toContain('className="nv-table-row nv-est-row" onClick={() => onOpen(est)}')
    expect(home).toContain('<div style={s.left} className="nv-est-left">')
    expect(home).toContain('<div style={s.right} className="nv-est-right">')
    expect(NARROW).toMatch(/\.nv-est-row \{ flex-direction: column !important;[^}]*gap: 10px; \}/)
    expect(NARROW).toContain('.nv-est-right { margin-left: 0 !important; flex-wrap: wrap; }')
  })

  test('search is full width on phones with its original placeholder; Open still stops propagation', () => {
    expect(home).toMatch(/className="nv-est-search"\s+placeholder="Search by project, owner, estimate number…"/)
    expect(PHONE).toMatch(/\.nv-est-search \{ flex: 1 1 100% !important; width: 100%; min-width: 0 !important;/)
    expect(home).toContain('onClick={e => { e.stopPropagation(); onOpen(est) }}')
  })
})

describe('prompt160b: Employees table', () => {
  test('scrolls in its own wrapper with a tablet / phone minimum width', () => {
    expect(employees).toMatch(/className="nv-dash-table-scroll">\s*<table [^>]*className="nv-dash-emp-table">/)
    expect(base).toMatch(/\.nv-dash-table-scroll \{ width: 100%; max-width: 100%; min-width: 0; overflow-x: auto;/)
    expect(NARROW).toContain('.nv-dash-emp-table { min-width: 1080px; }')
  })

  test('only the Name header and name cells are sticky; colspan cells are not', () => {
    expect(base).toContain('.nv-dash-emp-name { position: sticky; left: 0; z-index: 2; background: var(--nv-surface); }')
    expect(count(dash, 'nv-dash-emp-name"')).toBe(2)
    expect(employees).toContain(`background: 'var(--nv-surface-alt)' }} className="nv-dash-emp-name">Name</th>`)
    expect(employees).toMatch(/<td [^\n]*className="nv-dash-emp-name">\s*\{e\.name\}/)
    expect(employees).toContain("<td colSpan={11} style={{ padding: '16px 12px' }}>")
    expect(employees).toContain('<td colSpan={99} style={{ padding: 0 }}>')
  })

  test('type badges never break', () => {
    expect(employees).toContain('<span className="nv-dash-emp-type"')
    expect(base).toContain('.nv-dash-emp-type { display: inline-block; white-space: nowrap; word-break: normal; }')
  })

  test('both totals and the label span remain', () => {
    expect(employees).toMatch(/<td colSpan=\{7\} [^\n]*<span className="nv-dash-emp-total">Total \(\{activeEmps\.length\} employees\)<\/span><\/td>/)
    expect(employees).toContain('{fmtW(activeEmps.reduce((a, e) => a + weeklyTotal(e), 0))}')
    expect(employees).toContain('{fmtW(activeEmps.reduce((a, e) => a + weeklyTotal(e) * 52, 0))}')
  })
})

describe('prompt160b: Permissions table', () => {
  test('scrolls in its own wrapper with a sticky, opaque first column', () => {
    expect(permissions).toMatch(/className="nv-dash-table-scroll">\s*<table [^>]*minWidth: '820px'/)
    const cells = permissions.split('\n').filter(l => l.includes('className="nv-dash-perm-feature"'))
    expect(cells).toHaveLength(2)
    for (const c of cells) expect(c).toMatch(/position: 'sticky', left: 0, zIndex: 2, background: /)
    expect(PHONE).toMatch(/\.nv-dash-perm-feature \{ width: 132px !important;/)
  })

  test('toggles are a fixed 34 x 19 and call the same handler for every role', () => {
    const rule = base.split('\n').find(l => l.trim().startsWith('.nv-dash-perm-toggle {'))
    for (const p of ['width', 'min-width', 'max-width']) expect(rule).toContain(` ${p}: 34px !important;`)
    for (const p of ['height', 'min-height', 'max-height']) expect(rule).toContain(` ${p}: 19px !important;`)
    expect(rule).toContain('flex-shrink: 0;')
    expect(permissions).toMatch(/PERM_ROLES\.map\(r => \{[\s\S]*className="nv-dash-perm-toggle"\s+onClick=\{\(\) => togglePermission\(r\.key, f\.key, enabled\)\}/)
    expect((between(dash, 'const PERM_ROLES = [', '\n]').match(/key: '/g) || [])).toHaveLength(8)
  })
})

describe('prompt160b: Jobs (Commercial)', () => {
  test('card figures wrap as whole figures', () => {
    expect(jobs).toContain('className="nv-dash-job-figs"')
    expect(base).toContain('.nv-dash-job-figs { flex-wrap: wrap; gap: 8px 20px !important; }')
    expect(base).toContain('.nv-dash-job-figs > div > div:last-child { white-space: nowrap; }')
  })

  test('grid columns can shrink; the strip stays inside its column', () => {
    expect(jobs).toContain('<div className="nv-project-grid nv-dash-jobs-grid">')
    expect(base).toContain('repeat(3, minmax(0, 1fr))')
    expect(NARROW).toContain('repeat(2, minmax(0, 1fr))')
    expect(styleLine('jobsStrip')).toContain("maxWidth: '100%', boxSizing: 'border-box'")
    expect(styleLine('jobsStripValue')).toContain("maxWidth: '100%'")
  })

  test('search is full width on tablets with its original placeholder', () => {
    expect(jobs).toMatch(/className="rx-full-sm nv-dash-jobs-search"[^\n]*placeholder="Search by name, number, or location…"/)
    expect(media['(min-width: 641px) and (max-width: 1100px)']).toMatch(/\.nv-dash-jobs-search \{ flex: 1 1 100% !important; width: 100%; min-width: 0 !important;/)
  })
})

describe('prompt160b: Orders job filter and pending billing', () => {
  test('the job select draws an inline chevron on phones and fits the screen', () => {
    expect(count(dash, 'className="nv-dash-orders-job"')).toBe(1)
    expect(orders).toContain('<select value={ordersJobFilter} onChange={e => setOrdersJobFilter(e.target.value)} style={s.filterSelect} className="nv-dash-orders-job">')
    const rule = PHONE.split('\n').find(l => l.includes('.nv-dash-orders-job {'))
    expect(base).toContain('.nv-dash-orders-job { max-width: 100%; min-width: 0; text-overflow: ellipsis; }')
    expect(rule).toContain('padding-right: 36px !important;')
    expect(rule).toContain('background-image: url("data:image/svg+xml,')
  })

  test('pending billing uses fmtMoney (2 decimals) under the same condition', () => {
    expect(overview).toContain('{pending.length > 0 && <p style={s.ovSub}>{fmtMoney(pendingTotal)} waiting</p>}')
    expect(between(dash, 'function fmtMoney(val) {', '\n}')).toContain("'$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })")
  })
})

describe('prompt160b: handler counts unchanged', () => {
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
