// Prompt 117: dashboard Commercial / Residential job lists, visual-only cleanup, plus quiet
// dashboard nav typography. Source scans only (no render, no supabase, no network).
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const DASH = 'app/dashboard/page.js'
const dash = read(DASH)
const css = read('app/globals.css')

const between = (src, startMarker, endMarker) => {
  const a = src.indexOf(startMarker)
  const b = src.indexOf(endMarker, a + startMarker.length)
  if (a < 0 || b < 0) throw new Error(`markers not found: ${startMarker} .. ${endMarker}`)
  return src.slice(a, b)
}
const jobsTab = between(dash, "{activeTab === 'jobs' && (", '{/* ── RESIDENTIAL JOBS ── */}')
const resTab = between(dash, "{activeTab === 'residential' && (", "{activeTab === 'estimator' && <EstimatingHeader")
const tabs = [['commercial', jobsTab], ['residential', resTab]]

// The style object `s` (from "const s = {" to the first line that closes it).
const styleBlock = (() => {
  const start = dash.indexOf('\nconst s = {')
  return dash.slice(start, dash.indexOf('\n}\n', start))
})()
const styleLine = key => styleBlock.split('\n').find(l => l.trimStart().startsWith(`${key}:`)) || ''
const cssRule = sel => {
  const m = css.match(new RegExp(`${sel.replace(/[.:]/g, m => '\\' + m)}\\s*\\{([^}]*)\\}`))
  return m ? m[1] : null
}

describe('prompt117: helpers copied from the 116 job pages', () => {
  test('sentenceLabel / CHIP_RADIUS / chipStyle / filterChipStyle / statColor live at module level', () => {
    expect(dash).toMatch(/^const sentenceLabel = v => \{/m)
    expect(dash).toContain("const CHIP_RADIUS = '4px'")
    // Prompt 127 B: chipStyle delegates to the shared pillStyle (12px outline chip for alert / warning / neutral), like both job pages.
    expect(dash).toContain('const chipStyle = (tone) => ({ ...pillStyle(tone), borderRadius: CHIP_RADIUS })')
    expect(dash).toMatch(/const filterChipStyle = \(active\) => \(\{\s*padding: '3px 11px', borderRadius: CHIP_RADIUS/)
    expect(dash).toContain("background: active ? 'var(--nv-surface-inset)' : 'transparent'")
    expect(dash).toContain("const statColor = (accent) => STAT_ALERT.includes(accent) ? 'var(--nv-red)'")
  })
})

describe('prompt117 item 1: filter chips and Grid/List', () => {
  test.each(tabs)('%s tab: Grid/List and Active/Starred/Completed use filterChipStyle', (_, src) => {
    expect(src).toContain("style={filterChipStyle(viewMode === m)}")
    expect((src.match(/style=\{filterChipStyle\(/g) || []).length).toBe(4)
    expect(src).toContain("localStorage.setItem('nvc_proj_view', m)")
    expect(src).toContain('★ Starred (')
    expect(src).toContain('Completed / archived (')
  })

  // The toolbar is everything above the (out-of-scope) new-job form.
  const toolbars = [
    ['commercial', jobsTab.slice(0, jobsTab.indexOf('{showNewJobForm && ('))],
    ['residential', resTab.slice(0, resTab.indexOf('{showNewResJobForm && ('))],
  ]
  test.each(toolbars)('%s tab: no black selected toggle and no orange / yellow / green filter fills', (_, src) => {
    expect(src.length).toBeGreaterThan(500)
    expect(src).not.toContain('#111827')
    for (const c of ['#fff7ed', '#fefce8', '#dcfce7', '#16a34a', '#d97706', "'#e8590c' : '#d1d5db'"]) expect(src).not.toContain(c)
  })
})

describe('prompt117 item 2: outline chips, sentence case, no 99px', () => {
  test('s.jobBadge is the neutral outline chip (no uppercase, no pastel fills)', () => {
    const line = styleLine('jobBadge')
    expect(line).toContain("chipStyle('neutral')")
    expect(styleBlock).not.toMatch(/jobBadge: \(status\) => \(\{/)
    const jb = styleBlock.slice(styleBlock.indexOf('jobBadge:'), styleBlock.indexOf('\n', styleBlock.indexOf('jobBadge:')))
    expect(jb).not.toContain('uppercase')
    expect(jb).not.toMatch(/#eff6ff|#dcfce7|#fefce8|#f3f4f6/)
  })

  test.each(tabs)('%s tab: status text goes through sentenceLabel or is "Archived"', (_, src) => {
    const calls = src.match(/<span style=\{s\.jobBadge\([^)]*\)\}>[^<]*<\/span>/g) || []
    expect(calls.length).toBe(2)
    for (const c of calls) expect(c).toContain("{j.archived ? 'Archived' : sentenceLabel(j.status)}")
  })

  test.each(tabs)('%s tab: no 99px / 999px radius', (_, src) => {
    expect(src).not.toMatch(/borderRadius: '99?9px'/)
    expect(src).not.toContain('99px')
  })

  test('sentence-case tags', () => {
    expect(jobsTab).toContain("<span style={chipStyle('neutral')}>Sub</span>")
    expect(resTab).toContain("<span style={chipStyle('neutral')}>Residential</span>")
    for (const [, src] of tabs) {
      expect(src).not.toMatch(/>SUB<|>RESIDENTIAL</)
      expect(src).toContain("{pendingCount > 0 && <span style={chipStyle('warning')}>{pendingCount} pending</span>}")
    }
  })
})

describe('prompt117 item 2: completion chips', () => {
  test("completionBadgeStyle returns chipStyle('alert' | 'warning') only", () => {
    const m = dash.match(/const completionBadgeStyle = f => ([^\n]*)/)
    expect(m).toBeTruthy()
    expect(m[1]).toBe("chipStyle(f.kind === 'overdue' ? 'alert' : 'warning')")
  })

  test('completion chips keep the title and label and are used without a 99px spread', () => {
    const uses = dash.match(/<span title="Current contract completion \(original \+ approved CO days\)" style=\{completionBadgeStyle\(completion\)\}>\{completion\.label\}<\/span>/g) || []
    expect(uses.length).toBe(2)
    expect(dash).not.toContain('...completionBadgeStyle(')
  })

  test('completionFlag is still used (contract time unchanged)', () => {
    expect(dash).toContain('completionFlag(daysLeftFromToday(')
  })
})

describe('prompt117 item 3: banners are typographic strips', () => {
  test('commercial banner is no longer the blue wash', () => {
    expect(jobsTab).not.toContain('#eff6ff')
    expect(jobsTab).not.toContain('#2563eb')
    expect(jobsTab).not.toContain('#bfdbfe')
  })

  test('residential banner is no longer the green wash', () => {
    expect(resTab).not.toContain('#f0fdf4')
    expect(resTab).not.toContain('#15803d')
    expect(resTab).not.toContain('#bbf7d0')
  })

  test('strip styles: hairlines, no fill, sentence-case 12px labels, 600 tabular-nums values', () => {
    const strip = styleLine('jobsStrip')
    expect(strip).toContain("borderTop: '1px solid var(--nv-border)'")
    expect(strip).toContain("borderBottom: '1px solid var(--nv-border)'")
    expect(strip).toContain("background: 'none'")
    expect(strip).not.toMatch(/borderRadius/)
    const label = styleLine('jobsStripLabel')
    expect(label).toContain("fontSize: '13px'") // prompt 127 type scale: labels 13px
    expect(label).toContain("fontWeight: '500'")
    expect(label).toContain("textTransform: 'none'")
    expect(label).toContain('letterSpacing: 0')
    const value = styleLine('jobsStripValue')
    expect(value).toContain("fontWeight: '600'")
    expect(value).toContain("fontVariantNumeric: 'tabular-nums'")
    expect(value).toContain('color: statColor(accent)')
  })

  test('both banners use the strip and keep every figure and condition', () => {
    for (const [, src] of tabs) expect(src).toContain('<div style={s.jobsStrip}>')
    for (const l of ['Active contract sum', 'GC contracts', 'Sub contracts', 'Sub-billed (approved)', 'In progress']) expect(jobsTab).toContain(`<div style={s.jobsStripLabel}>${l}</div>`)
    for (const c of ['{gcTotal > 0 && <div>', '{subTotal > 0 && <div>', '{billedTotal > 0 && <div>', 'if (activeContractTotal === 0) return null', '{!showCompletedJobs && !showStarredJobs && (() => {']) expect(jobsTab).toContain(c)
    for (const l of ['Active revised contracts', 'Draws requested', 'Funded (recorded)', '% funded', 'In progress']) expect(resTab).toContain(`<div style={s.jobsStripLabel}>${l}</div>`)
    expect(resTab).toContain("{resDraws.unknownFields ? 'Unknown' : fmtMoney(totals.funded)}{!resDraws.unknownFields && totals.unknown > 0 ? ` + ${totals.unknown} unknown` : ''}")
    expect(resTab).toContain('const banner = !showCompletedResJobs && !showStarredResJobs && activeRes.length > 0 ?')
    for (const [, src] of tabs) expect(src).not.toMatch(/letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '2px' \}\}>/)
  })
})

describe('prompt117 item 4: list views are a flat hairline table', () => {
  const headers = {
    commercial: ['Job', 'Location', 'PM', 'Status', 'Contract', 'Billed', '%'],
    residential: ['Job', 'Location', 'PM', 'Status', 'Contract', 'Funded', '%'],
  }

  test.each(tabs)('%s tab: header row in order, wrapped in rx-scroll-x', (name, src) => {
    expect(src).toContain('<div className="rx-scroll-x">')
    expect(src).toContain('<table style={s.jobsTable}>')
    const ths = [...src.matchAll(/<th style=\{s\.jobsTh\((?:'right')?\)\}>([^<]*)<\/th>/g)].map(m => m[1])
    expect(ths).toEqual(headers[name])
  })

  test.each(tabs)('%s tab: no › chevron and no traffic-light bars', (_, src) => {
    expect(src).not.toContain('›')
    expect(src).not.toContain("pct > 85 ? '#e8590c' : '#16a34a'")
    expect(src).not.toContain("st.pct > 100 ? '#dc2626' : '#16a34a'")
    expect(src).not.toContain('#16a34a')
  })

  test('money cells are right-aligned tabular-nums with one formatter', () => {
    const td = styleLine('jobsTdMoney')
    expect(td).toContain("textAlign: 'right'")
    expect(td).toContain("fontVariantNumeric: 'tabular-nums'")
    expect(td).toContain('color: statColor(accent)')
    expect(jobsTab).not.toContain('billed.toLocaleString()')
    expect(jobsTab).toContain("{!isSub && contract > 0 ? fmtMoney(billed) : '—'}")
    expect(jobsTab).toContain("{contract > 0 ? fmtMoney(contract) : '—'}")
    expect(resTab).toContain("{st.revised > 0 ? fmtMoney(st.revised) : '—'}")
  })

  test('only overages are colored (alert ink)', () => {
    expect(jobsTab).toContain("s.jobsTdMoney(!isSub && over ? '#dc2626' : null)")
    expect(resTab).toContain("s.jobsTdMoney(fundedOver ? '#dc2626' : null)")
    expect(resTab).toContain('const fundedOver = st.pct !== null && st.pct > 100')
  })

  test('rows keep the same click-through, star, thumb, PM and owner', () => {
    for (const [, src] of tabs) {
      expect(src).toContain('<tr key={j.id} onClick={() => router.push(jobHref(j))}')
      expect(src).toContain("<button onClick={e => { e.stopPropagation(); toggleStar(j.id) }} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '15px'")
      expect(src).toContain("title={isStarred ? 'Unstar' : 'Star'}")
    }
    expect(jobsTab).toContain("const pmFirst = teamByEmail[j.pm_email]?.full_name?.split(' ')[0] || null")
    expect(resTab).toContain('{j.owner_name ||')
    expect(resTab).toContain('{fundedLine(st)}')
  })
})

describe('prompt117 item 5: grid cards', () => {
  test.each(tabs)('%s tab: card is a 6-8px hairline card with no shadow', (_, src) => {
    const m = src.match(/className="nv-project-card" style=\{\{([^}]*)\}\}/)
    expect(m).toBeTruthy()
    expect(m[1]).toMatch(/borderRadius: '[678]px'/)
    expect(m[1]).toContain("border: '1px solid var(--nv-border)'")
    expect(m[1]).toContain("boxShadow: 'none'")
  })

  test.each(tabs)('%s tab: pending chip is off the photo and the star has no glass circle', (_, src) => {
    expect(src).not.toMatch(/position: 'absolute'[^}]*\}\}>\{pendingCount\} pending/)
    expect(src).not.toContain('rgba(0,0,0,0.28)')
    expect(src).not.toContain('#fbbf24')
    expect(src).toContain("e.stopPropagation(); openCoverPicker(j)")
    expect(src).toContain('+ Add cover')
    expect(src).toContain('Change cover')
  })

  test('typographic contract / billed (commercial) and contract / funded (residential) figures', () => {
    expect(jobsTab).toContain("<div style={s.jobsFigLabel}>{j.nv_role === 'sub' ? 'Our contract' : 'Contract'}</div>")
    expect(jobsTab).toContain('<div style={s.jobsFigLabel}>Billed</div>')
    expect(jobsTab).toContain("<div style={s.jobsFigValue(over ? '#dc2626' : null)}>{fmtMoney(billed)}</div>")
    expect(resTab).toContain('<div style={s.jobsFigLabel}>Contract</div>')
    expect(resTab).toContain('<div style={s.jobsFigLabel}>Funded</div>')
    expect(styleLine('jobsFigValue')).toContain("fontVariantNumeric: 'tabular-nums'")
    expect(styleLine('jobsTrackFill')).toContain("background: over ? 'var(--nv-red)' : 'var(--nv-text-tertiary)'")
  })

  test('globals.css .nv-project-card:hover changes border-color only', () => {
    const hover = cssRule('.nv-project-card:hover')
    expect(hover).toBeTruthy()
    expect(hover).not.toMatch(/box-shadow/)
    expect(hover).toContain('border-color: var(--nv-border-strong)')
    expect(cssRule('.nv-project-card')).toContain('transition: border-color')
  })
})

describe('prompt117 item 6: one accent', () => {
  test('"+ New job" / "+ New residential job" stay the solid orange primary', () => {
    expect(jobsTab).toMatch(/<button style=\{s\.btnSm\('orange'\)\} onClick=\{\(\) => \{ const opening = !showNewJobForm;/)
    expect(jobsTab).toContain("{showNewJobForm ? 'Cancel' : '+ New job'}")
    expect(resTab).toMatch(/<button style=\{s\.btnSm\('orange'\)\} onClick=\{\(\) => \{ const opening = !showNewResJobForm;/)
    expect(resTab).toContain("{showNewResJobForm ? 'Cancel' : '+ New residential job'}")
  })

  test('s.btnSm itself is unchanged', () => {
    // Prompt 127 B: same shape, warm tokens (orange keeps its #fff7ed tint).
    expect(styleBlock).toContain("background: color === 'red' ? 'var(--nv-red-bg)' : color === 'green' ? 'var(--nv-green-bg)' : color === 'orange' ? '#fff7ed' : 'var(--nv-surface-alt)',")
  })
})

describe('prompt117 item 7: dashboard nav typography', () => {
  test('sidebarRole and group labels have no uppercase / wide tracking', () => {
    expect(styleLine('sidebarRole')).not.toContain('uppercase')
    expect(styleLine('sidebarRole')).not.toContain('1.5px')
    expect(styleLine('navGroupLabel')).not.toContain('uppercase')
    expect(styleLine('navGroupLabel')).not.toContain('1.5px')
    expect(dash).toContain('<p style={s.sidebarRole}>PM Dashboard</p>')
    expect(dash).toContain("<div style={{ ...s.navGroupLabel, padding: gi === 0 ? '10px 1rem 4px' : '14px 1rem 4px' }}>")
    expect(dash).toContain("<div style={{ ...s.navGroupLabel, padding: '14px 1rem 4px' }}>Divisions</div>")
    const sidebar = between(dash, '<nav style={s.sidebar} className="rx-sidebar">', '</nav>')
    expect(sidebar).not.toContain('uppercase')
    expect(sidebar).not.toContain("letterSpacing: '1.5px'")
  })

  test('no pulse / shimmer markup or rules on the page or in globals.css', () => {
    expect(dash).not.toContain('nv-badge-pulse')
    expect(dash).not.toContain('nv-sidebar-shimmer')
    expect(dash).not.toContain('@keyframes nv-pulse')
    expect(css).not.toMatch(/\.nv-badge-pulse\s*\{/)
    expect(css).not.toMatch(/@keyframes nv-pulse/)
    expect(css).not.toMatch(/\.nv-sidebar-shimmer\s*\{/)
  })

  test('nav counts are not solid orange 99px pills (sidebar and mobile more-drawer)', () => {
    const nb = styleLine('navBadge')
    expect(nb).not.toContain("background: '#e8590c'")
    expect(nb).not.toContain('99px')
    expect(nb).toContain("background: 'transparent'")
    expect(dash).toContain('{badge ? <span style={s.navBadge}>{badge}</span> : null}')
    expect(dash).not.toMatch(/background: '#e8590c', color: '#fff', fontSize: '9px', fontWeight: '700', borderRadius: '99px'/)
  })

  test('the navy rail is still navy and not the light sidebar', () => {
    expect(styleLine('sidebar')).toContain("background: '#1a2332'")
    expect(dash).not.toContain('rx-sidebar--light')
    expect(styleLine('navItem')).toBeTruthy()
    expect(dash).toContain("borderLeft: active ? '3px solid #e8590c' : '3px solid transparent'")
  })
})

describe('prompt117: behavior guards', () => {
  test('JSX handler counts on the dashboard are unchanged (568)', () => {
    const expected = { onClick: 260, onChange: 281, onSubmit: 11, onKeyDown: 3, onFocus: 6, onBlur: 1, onInput: 2, onMouseEnter: 2, onMouseLeave: 2 }
    const got = {}
    for (const a of Object.keys(expected)) got[a] = (dash.match(new RegExp(`\\b${a}\\s*=`, 'g')) || []).length
    expect(got).toEqual(expected)
    expect(Object.values(got).reduce((a, b) => a + b, 0)).toBe(568)
  })

  test('filters, search and sort are unchanged', () => {
    expect(jobsTab).toContain('if (showStarredJobs) return starredJobIds.has(j.id)')
    expect(jobsTab).toContain('if (!(showCompletedJobs ? inCompletedJobList(j) : inActiveJobList(j))) return false')
    expect(resTab).toContain('if (showStarredResJobs) return starredJobIds.has(j.id)')
    expect(resTab).toContain('if (!(showCompletedResJobs ? inCompletedJobList(j) : inActiveJobList(j))) return false')
    expect(jobsTab).toContain("No starred commercial jobs. Click ☆ on any job to star it.")
    expect(resTab).toContain("No starred residential projects. Click ☆ on any project to star it.")
  })
})

// Prompt 116d scope check, run against the dashboard as well.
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

describe('prompt117: dashboard has no unbound identifiers', () => {
  test(`${DASH}: babel scope check finds no unbound identifiers`, () => {
    const res = babelScopeCheck(DASH)
    if (!res.ok) {
      const hits = undefinedStyleConsts(dash)
      if (hits.length) throw new Error(`${DASH}: style={NAME} with no declaration: ${hits.join(', ')}`)
      return
    }
    if (res.hits.length) throw new Error(`${DASH}: unbound identifier(s): ${res.hits.join(', ')}`)
    expect(res.hits).toEqual([])
  })

  test(`${DASH}: every style={UPPERCASE} has a matching declaration or import`, () => {
    expect(undefinedStyleConsts(dash)).toEqual([])
  })
})
