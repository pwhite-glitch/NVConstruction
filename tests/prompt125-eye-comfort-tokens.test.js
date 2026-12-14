// Prompt 125: eye comfort on the commercial + residential job pages, Direction A ("warm paper").
// Source scans only (no render, no supabase, no network). Styling / tokens only.
// Prompt 127: the Direction A tokens were promoted from .nv-job to :root (one warm theme for the
// whole portal); .nv-job stays on the job pages as a marker and declares no tokens.
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const css = read('app/globals.css')
const layout = read('app/layout.js')
const commercial = read('app/jobdetail/page.js')
const residential = read('app/residentialjobdetail/page.js')
const admin = read('app/admin/page.js')

const block = (text, selector) => {
  const i = text.indexOf(`${selector} {`)
  if (i < 0) throw new Error(`no ${selector} block`)
  return text.slice(i, text.indexOf('}', i) + 1)
}
const tokenRe = (name, value) => new RegExp(`${name}:\\s*${value.replace(/[()|.\\]/g, m => '\\' + m)};`)

const DIRECTION_A = {
  '--nv-page': '#F6F5F2',
  '--nv-surface': '#ffffff',
  '--nv-surface-alt': '#FAF9F6',
  '--nv-surface-inset': '#EFEDE7',
  '--nv-border': '#E3E0D8',
  '--nv-border-dim': '#ECE9E2',
  '--nv-border-strong': '#D7D3C9',
  '--nv-text-primary': '#1F2328',
  '--nv-text-secondary': '#565A60',
  '--nv-text-tertiary': '#6A6E75',
  '--nv-red': '#B42318',
  '--nv-red-bg': '#FEF3F2',
  '--nv-red-border': '#FDD5D1',
  '--nv-yellow': '#8A5A00',
  '--nv-radius-panel': '10px',
  '--nv-shadow-panel': '0 1px 2px rgba(31,35,40,.05)',
}

describe('prompt125: Direction A tokens (Prompt 127: promoted to :root)', () => {
  const job = block(css, '.nv-job')

  test(':root sets every Direction A token and the Inter font chain; .nv-job keeps 14px and no tokens', () => {
    const root = block(css, ':root')
    for (const [name, value] of Object.entries(DIRECTION_A)) expect([name, tokenRe(name, value).test(root)]).toEqual([name, true])
    expect(root).toMatch(/--nv-font:\s+var\(--font-inter\), system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;/)
    expect(job).toMatch(/font-size: 14px;/)
    expect(job).not.toMatch(/--nv-[a-z-]+\s*:/) // declares no token (uses them only)
  })

  test(':root no longer carries the old cool-gray values (Prompt 127: one warm theme)', () => {
    const root = block(css, ':root')
    for (const old of ['#f4f6f8', '#f9fafb', '#f3f4f6', '#e5e7eb', '#f0f0f0', '#111827', '#6b7280', '#9ca3af', '#dc2626', '#fee2e2', '#fecaca', '#a16207']) expect([old, root.includes(old)]).toEqual([old, false])
    expect(root).toMatch(/--nv-orange:\s+#e8590c;/)
    expect(root).toMatch(/--nv-radius:\s+6px;/)
  })

  test('orange is not redefined for the job pages (primary actions / active tab only)', () => {
    expect(job).not.toContain('--nv-orange')
  })

  test('row hover, neutral Del with red hover (global since Prompt 127), and the banner classes under .nv-job', () => {
    expect(css).toMatch(/\n\.nv-row:hover \{ background: #F8F7F3; \}/)
    expect(css).toMatch(/\n\.nv-del \{ color: var\(--nv-text-secondary\)/)
    expect(css).toMatch(/\n\.nv-del:hover \{ color: var\(--nv-red\)/)
    const box = block(css, '.nv-job .nv-attention')
    expect(box).toContain('background: var(--nv-tint-amber);') // Prompt 127: #FFF6E5 as a token
    expect(box).toContain('border: 1px solid var(--nv-st-pending-bd);') // #F0D9A8
    expect(box).toContain('border-left: 3px solid #C98A12;')
    expect(box).toContain('border-radius: 8px;')
    expect(box).toContain('padding: 12px 16px;')
    expect(box).toContain('margin-bottom: 18px;')
    const row = block(css, '.nv-job .nv-attention-row')
    expect(row).toContain('font-size: 14px;')
    expect(row).toContain('color: var(--nv-text-primary);') // Prompt 127: #1F2328 as a token
    expect(row).toContain('padding: 7px 0;')
    expect(css).toMatch(/\.nv-job \.nv-attention-row \+ \.nv-attention-row \{ border-top: 1px solid var\(--nv-st-pending-bd\); \}/)
    // no banner selector escapes the .nv-job scope (Prompt 127 made only .nv-row / .nv-del global)
    for (const cls of ['nv-attention']) {
      const unscoped = css.split('\n').filter(l => new RegExp(`^\\.${cls}\\b`).test(l.trim()))
      expect([cls, unscoped]).toEqual([cls, []])
    }
  })

  test('light job sidebar: 15px/700 primary groups (Prompt 127), 14px items, white active tab with the orange tick', () => {
    const group = block(css, '.rx-sidebar--light .rx-sidebar-group')
    expect(group).toContain('font-size: 15px;')
    expect(group).toContain('font-weight: 700;')
    expect(group).toContain('color: var(--nv-text-primary);')
    const item = block(css, '.rx-sidebar--light .rx-sidebar-btn')
    expect(item).toContain('font-size: 14px;')
    expect(item).toContain('padding: 8px 10px;')
    const active = block(css, '.rx-sidebar--light .rx-sidebar-btn.rx-active')
    expect(active).toContain('background: var(--nv-surface);')
    expect(active).toContain('box-shadow: 0 1px 2px rgba(31,35,40,.06);')
    expect(active).toContain('border-left-color: var(--nv-orange);')
    expect(block(css, '.rx-sidebar--light .rx-sidebar-btn:hover')).toContain('background: var(--nv-surface-inset);')
    for (const src of [commercial, residential]) expect(src).toMatch(/<aside className="rx-sidebar rx-sidebar--light" style=\{\{ width: '(196|180)px'/)
  })
})

describe('prompt125: Inter is loaded as a variable only', () => {
  test('next/font/google Inter, latin, swap, variable --font-inter', () => {
    expect(layout).toContain("import { Inter } from 'next/font/google'")
    expect(layout).toMatch(/Inter\(\{ subsets: \['latin'\], display: 'swap', variable: '--font-inter' \}\)/)
  })

  test('only inter.variable on <html>; never inter.className; body style uses the tokens (Prompt 127)', () => {
    expect(layout).toContain('<html lang="en" className={inter.variable}>')
    expect(layout).not.toContain('inter.className')
    expect(layout).toContain("<body style={{ backgroundColor: 'var(--nv-page)', fontFamily: 'var(--nv-font)', color: 'var(--nv-text-primary)', margin: 0 }}>")
  })
})

describe('prompt125: .nv-job on both job pages', () => {
  test('page roots carry nv-job and keep nv-ask-open', () => {
    for (const src of [commercial, residential]) {
      expect(src).toContain("<div style={s.page} className={'nv-job' + (aiOpen ? ' nv-ask-open' : '')}>")
    }
  })

  test('early-return screens (loading / not assigned / error / not found) use nv-job too', () => {
    expect(commercial).toMatch(/if \(loading\) return <div className="nv-job"/)
    expect(commercial).toMatch(/if \(notAssigned\) return \(\s*<div className="nv-job"/)
    expect(commercial).toMatch(/if \(errMsg && !job\) return \(\s*<div className="nv-job"/)
    expect(residential).toMatch(/if \(loading\) return <div className="nv-job"/)
    expect(residential).toMatch(/if \(jobErrMsg && !job\) return \(\s*<div className="nv-job"/)
    expect(residential).toMatch(/if \(notAssigned\) return \(\s*<div className="nv-job"/)
    expect(residential).toMatch(/if \(!job\) return <div className="nv-job"/)
  })

  test('ActionsMenu portal root carries nv-job so the tokens reach the menu', () => {
    expect(read('app/components/ActionsMenu.js')).toMatch(/ref=\{menuRef\}\s+className="nv-job"\s+role="menu"/)
  })
})

describe('prompt125: calm "Needs attention" banner', () => {
  const budgetBlock = (src, start, end) => src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)))
  const c = budgetBlock(commercial, "{activeTab === 'budget' && !hideBudget && (", "{activeTab === 'contracts' && (")
  const r = budgetBlock(residential, 'Prompt 125: one calm "Needs attention" banner', 'BUDGET_COLS')

  test('both Budget tabs wrap the warnings in one banner with the "Needs attention · N items" header', () => {
    for (const b of [c, r]) {
      expect(b).toContain('<div className="nv-attention" role="status">')
      expect(b).toContain("<div className=\"nv-attention-head\">Needs attention · {n} {n === 1 ? 'item' : 'items'}</div>")
      expect((b.match(/className="nv-attention-row/g) || []).length).toBeGreaterThanOrEqual(4)
      // messages are no longer red paragraphs
      expect(b.slice(b.indexOf('nv-attention'), b.indexOf('nv-attention') + 4000)).not.toContain("color: '#dc2626'")
    }
  })

  test('N counts every message in the banner', () => {
    expect(c).toContain('const n = billedOverContracts.length + (totalUnassignedOverage > 0 ? 1 : 0) + overageUnassigned.items.length + overageUnplacedSubs.length + (unplacedBilledNoteText ? 1 : 0)')
    expect(r).toContain('const n = billedOverContracts.length + (overageUnassigned.total > 0 ? 1 : 0) + overageUnassigned.items.length + overageUnassigned.subs.length')
  })

  test('OverageLinePicker still renders inline in both banners (props unchanged)', () => {
    expect(c).toContain('<OverageLinePicker')
    expect(c).toContain('onSaved={loadContracts}')
    expect(c).toContain('canEdit={atLeastPM(userRole)}')
    expect(r).toContain('<OverageLinePicker')
    expect(r).toContain('canEdit={canPM}')
  })

  test('same message text; dollar amounts wrapped in <strong>', () => {
    expect(c).toContain('<BoldMoney text={billedOverNoteText(o)} />')
    expect(c).toContain('<BoldMoney text={unassignedOverageNoteText(x)} />')
    expect(c).toContain('<BoldMoney text={unplacedSubNoteText(u)} />')
    expect(c).toContain('<strong>${fmtCents(totalUnassignedOverage)}</strong> overage not on a budget line (counted in the totals)')
    expect(r).toContain('<strong>${fmtWhole(overageUnassigned.total)}</strong> overage not on a budget line (counted in Committed)')
    for (const src of [commercial, residential]) expect(src).toContain('const BoldMoney = ({ text }) =>')
  })

  test('BoldMoney splits only the dollar amounts (text content identical)', () => {
    const MONEY_SPLIT = /((?<!\(\+?)\$[\d,]+(?:\.\d+)?)/
    const text = 'WeldersToGo billed $42,000.00 vs $17,500.00 contract (+$24,500.00)'
    const parts = text.split(MONEY_SPLIT)
    expect(parts.join('')).toBe(text)
    expect(parts.filter((_, i) => i % 2)).toEqual(['$42,000.00', '$17,500.00'])
    for (const src of [commercial, residential]) expect(src).toContain('const MONEY_SPLIT = /((?<!\\(\\+?)\\$[\\d,]+(?:\\.\\d+)?)/')
  })

  test('the Overview "Needs attention" sections stay (new cardTitle type only)', () => {
    expect(commercial).toContain("ovSec('Needs attention')")
    expect(residential).toContain('<p style={s.cardTitle}>Needs attention</p>')
  })
})

describe('prompt125: panels, type and rows', () => {
  const styleBlock = src => { const a = src.indexOf('\nconst s = {'); return src.slice(a, src.indexOf('\n}\n', a)) }
  const PANEL = "const PANEL = { background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: 'var(--nv-radius-panel)', padding: '20px 22px', marginBottom: '24px', boxShadow: 'var(--nv-shadow-panel)' }"

  test('one shared panel recipe; s.card / s.section use it', () => {
    expect(commercial).toContain(PANEL)
    expect(residential).toContain(PANEL)
    expect(styleBlock(commercial)).toContain('\n  card: PANEL,')
    expect(styleBlock(commercial)).toContain('\n  section: PANEL,')
    expect(styleBlock(residential)).toContain('\n  card: PANEL,')
  })

  test('header KPI strip stays unboxed; tab-level stat strips sit in a panel', () => {
    expect(commercial).toContain('<div style={s.statRow} className="rx-stats">')
    expect(styleBlock(commercial)).toContain("statPanel: { ...PANEL, display: 'grid'")
    expect((commercial.match(/s\.statPanel\b/g) || []).length).toBeGreaterThanOrEqual(10)
    expect((residential.match(/className="rx-stats" style=\{\{ \.\.\.PANEL,/g) || []).length).toBe(8)
  })

  test('type scale: 15px titles, 13px labels, 22px stats, 14px tabs', () => {
    for (const src of [commercial, residential]) {
      const sb = styleBlock(src)
      expect(sb).toMatch(/cardTitle: \{ fontSize: '15px', fontWeight: '600', color: 'var\(--nv-text-primary\)'/)
      expect(sb).toMatch(/label: \{ display: 'block', fontSize: '13px', fontWeight: '500', color: 'var\(--nv-text-secondary\)'/)
      expect(sb).toMatch(/statLabel: \{ fontSize: '13px'/)
      expect(sb).toMatch(/statValue: \((accent|color)\) => \(\{ fontSize: '22px'[^}]*fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.01em'/)
    }
    expect(styleBlock(commercial)).toMatch(/tabRow: \{ display: 'flex', gap: '6px'/)
    expect(styleBlock(commercial)).toMatch(/padding: '9px 16px', fontSize: '14px'/)
    expect(styleBlock(commercial)).toContain("borderBottom: active ? '2px solid var(--nv-orange)'")
  })

  test('budget table: tinted header band (Prompt 127), 52px rows, hover class on body rows', () => {
    const sb = styleBlock(commercial)
    expect(sb).toMatch(/budgetTableHeader: \{[^\n]*padding: '11px 10px 11px 14px'[^\n]*background: 'var\(--nv-tint-header\)', whiteSpace: 'nowrap'/)
    expect(sb).toMatch(/budgetTableRow: \{[^\n]*padding: '14px 10px 14px 14px', minHeight: '52px'[^\n]*borderBottom: '1px solid var\(--nv-border-dim\)'/)
    expect(commercial).toContain('<div className="nv-row" style={{ ...s.budgetTableRow,')
    for (const k of ['billingRow', 'subRow', 'coRow']) expect(sb).toMatch(new RegExp(`${k}: \\{[^\\n]*padding: '14px 0', borderBottom: '1px solid var\\(--nv-border-dim\\)'`))
  })

  test('chips: 4px outline, white fill, 12px, token text (Prompt 127: via the shared pillStyle)', () => {
    for (const src of [commercial, residential]) {
      expect(src).toContain('const chipStyle = (tone) => ({ ...pillStyle(tone), borderRadius: CHIP_RADIUS })')
    }
    const tones = read('app/components/statusTones.js')
    expect(tones).toContain("const PILL_BASE = { display: 'inline-block', padding: '2px 8px', borderRadius: '4px', fontSize: '12px', fontWeight: '500', letterSpacing: 0 }")
    expect(tones).toMatch(/background: 'var\(--nv-surface\)',\s*color: tone === 'alert' \? 'var\(--nv-red\)' : tone === 'warning' \? 'var\(--nv-yellow\)' : 'var\(--nv-text-secondary\)',/)
  })

  test('row Del buttons are neutral + nv-del; real destructive primaries stay red', () => {
    expect(styleBlock(commercial)).toContain("btnSmallDel: { ...NEUTRAL_BTN_SMALL, color: 'var(--nv-text-secondary)' }")
    expect(styleBlock(commercial)).toContain("btnSmallRed: { ...NEUTRAL_BTN_SMALL, color: 'var(--nv-red)' }")
    expect(styleBlock(residential)).toContain("btnSmDel: { ...NEUTRAL_BTN_SM, color: 'var(--nv-text-secondary)' }")
    expect(commercial).toContain('<button style={s.btnSmallDel} className="nv-del" onClick={() => deleteBudgetItem(item.id)}>Del</button>')
    expect(residential).toContain('<button style={s.btnSmDel} className="nv-del" onClick={() => deleteBudgetItem(item.id)}>×</button>')
    // no "Del" row button is still red
    expect(commercial.split('\n').filter(l => /s\.btnSmallRed[^\n]*>Del<\/button>/.test(l))).toEqual([])
    // Delete all keeps the red destructive button
    const delAll = commercial.slice(commercial.indexOf('Delete all') - 400, commercial.indexOf('Delete all'))
    expect(delAll).toContain('s.btnSmallRed')
  })

  test('STAT_ALERT / STAT_WARNING lists keep the old hexes so statColor still maps', () => {
    for (const src of [commercial, residential]) {
      expect(src).toContain("const STAT_ALERT = ['#dc2626', '#b91c1c', '#ef4444']")
      expect(src).toContain("const STAT_WARNING = ['#d97706', '#a16207', '#c2410c']")
    }
  })

  test('residential Financial summary: 12px 14px rows, tabular money at weight 500', () => {
    expect(residential).toContain("<div key={k} className=\"nv-row\" style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', padding: '12px 14px', borderBottom: '1px solid var(--nv-border-dim)', fontSize: '14px' }}>")
    expect(residential).toContain("<span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: '500', color: 'var(--nv-text-primary)', whiteSpace: 'nowrap' }}>{v}</span>")
  })

  test('no 9/10/11px left in rendered job-page JSX outside the lookahead tab, sidebar and MINI_TAG', () => {
    const render = commercial.replace(/`<!DOCTYPE[\s\S]*?<\/html>/g, '``')
    const la = render.indexOf("{activeTab === 'lookahead' && (() => {")
    const outsideLookahead = render.slice(0, la) + render.slice(render.indexOf("{activeTab === '", la + 10))
    const small = l => /fontSize: '(9|10|11)px'/.test(l) && !/^const MINI_TAG/.test(l.trim()) && !/^\s*[.<]/.test(l) && !/<style>|\{font-size/.test(l)
    expect(outsideLookahead.split('\n').filter(small).length).toBe(0)
    expect(residential.split('\n').filter(small).length).toBe(0)
  })
})

describe('prompt125: contrast (WCAG 2.x relative luminance)', () => {
  const lum = hex => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
  const EXPECTED = {
    primary: ['#1F2328', 15.80, 14.49],
    secondary: ['#565A60', 6.94, 6.36],
    tertiary: ['#6A6E75', 5.12, 4.70],
    red: ['#B42318', 6.57, 6.03],
    amber: ['#8A5A00', 5.93, 5.44],
  }
  for (const [name, [hex, onSurface, onPage]] of Object.entries(EXPECTED)) {
    test(`${name} ${hex}: ${onSurface} on #ffffff, ${onPage} on #F6F5F2 (both >= 4.5)`, () => {
      expect(Number(ratio(hex, '#ffffff').toFixed(2))).toBe(onSurface)
      expect(Number(ratio(hex, '#F6F5F2').toFixed(2))).toBe(onPage)
      expect(onSurface).toBeGreaterThanOrEqual(4.5)
      expect(onPage).toBeGreaterThanOrEqual(4.5)
    })
  }
  test('banner ink and header amber on #FFF6E5 pass AA', () => {
    expect(ratio('#1F2328', '#FFF6E5')).toBeGreaterThanOrEqual(4.5)
    expect(ratio('#8A5A00', '#FFF6E5')).toBeGreaterThanOrEqual(4.5)
  })
  test('orange #e8590c stays as-is (3.58 on white: buttons / active tab only, never body text)', () => {
    expect(Number(ratio('#e8590c', '#ffffff').toFixed(2))).toBe(3.58)
    expect(css).toMatch(/--nv-orange:\s+#e8590c;/)
  })
})

// Same method as the spec's before-table: word-boundary `attr=` / `attr =` on DOM event attrs.
describe('prompt125: JSX event handlers unchanged (styling only)', () => {
  const KEYS = ['onClick', 'onChange', 'onSubmit', 'onKeyDown', 'onFocus', 'onBlur', 'onMouseEnter', 'onMouseLeave', 'onDrop', 'onDragOver', 'onDragStart', 'onDragEnd', 'onDragLeave', 'onError']
  const count = src => {
    const out = {}
    for (const k of KEYS) { const n = (src.match(new RegExp(`\\b${k}\\s*=`, 'g')) || []).length; if (n) out[k] = n }
    return out
  }
  const total = o => Object.values(o).reduce((a, n) => a + n, 0)
  // Prompt 128: +2 onClick on each job page (closed PO Reopen + Delete).
  // Prompt153: +1 onChange (State of organization input).
  test('app/jobdetail/page.js: 810', () => {
    const c = count(commercial)
    expect(c).toEqual({ onClick: 407, onChange: 370, onSubmit: 13, onKeyDown: 4, onFocus: 5, onBlur: 3, onMouseEnter: 1, onMouseLeave: 1, onDrop: 1, onDragOver: 1, onDragStart: 1, onDragEnd: 1, onDragLeave: 1, onError: 1 })
    expect(total(c)).toBe(810)
  })
  // Prompt 138: +1 onClick (Mark ready to pay), +1 onChange (PO payment filter)
  test('app/residentialjobdetail/page.js: 282', () => {
    const c = count(residential)
    expect(c).toEqual({ onClick: 166, onChange: 113, onSubmit: 2, onKeyDown: 1 })
    expect(total(c)).toBe(282)
  })
  test('app/admin/page.js: 114 (not touched)', () => {
    const c = count(admin)
    expect(c).toEqual({ onClick: 55, onChange: 57, onSubmit: 2 })
    expect(total(c)).toBe(114)
  })
})

describe('prompt125: Prompt 124 budget-line chips still render, restyled', () => {
  test('commercial noLineTag / dcLineChip are 12px chipStyle chips with no leftover grays', () => {
    const tag = commercial.slice(commercial.indexOf('const noLineTag = () => ('), commercial.indexOf('const drawPickRow'))
    expect(tag).toContain('>No budget line</span>')
    expect(tag).toContain("chipStyle('neutral')")
    expect((tag.match(/fontSize: '12px'/g) || []).length).toBe(2)
    expect(tag).not.toMatch(/11px|#6b7280|#9ca3af/)
  })

  test('residential dcLineChip, PO row label and add-to-draw tag are 12px chips', () => {
    const chip = residential.slice(residential.indexOf('const dcLineChip = (dc, extra) => {'), residential.indexOf('function printDraw'))
    expect(chip).toContain("chipStyle('neutral')")
    expect(chip).toContain("fontSize: '12px'")
    expect(chip).not.toMatch(/11px|#6b7280|#9ca3af/)
    expect(residential).toContain("<span style={{ ...chipStyle('neutral'), fontSize: '12px', padding: '1px 7px', whiteSpace: 'nowrap' }}>No budget line</span>}")
    expect(residential).toContain("{!lined && <span title=\"Assign a budget line first\" style={{ ...chipStyle('neutral'), fontSize: '12px', padding: '1px 7px', whiteSpace: 'nowrap' }}>No budget line</span>}")
    expect(residential).toContain('{dcLineChip(c)}')
  })

  // Prompt 127 B3 restyled admin (tokens, 12px floor, the job pages' neutral chip); admin still has no .nv-job marker.
  test('admin "No budget line" cell uses the job pages\' neutral chip (prompt 127 B)', () => {
    const cell = admin.split('\n').find(l => l.includes('{c.budget_items ?'))
    expect(cell).toContain("<span style={{ color: 'var(--nv-text-secondary)', fontSize: '12px' }}>{c.budget_items.cost_code} · </span>")
    expect(cell).toContain("<span style={{ ...pillStyle('neutral'), padding: '1px 7px', whiteSpace: 'nowrap' }}>No budget line</span>")
    expect(admin).not.toContain('nv-job')
  })

  test('lib/budget-label.js stays layout-only (no colors)', () => {
    expect(read('lib/budget-label.js')).not.toMatch(/#[0-9a-fA-F]{3,6}\b|var\(--nv-/)
  })
})

describe('prompt125: other surfaces untouched', () => {
  test('dashboard / field / sub portal do not use the job-page scope class', () => {
    for (const rel of ['app/dashboard/page.js', 'app/field/page.js', 'app/submit/page.js']) {
      if (!fs.existsSync(path.join(ROOT, rel))) continue
      expect([rel, read(rel).includes('nv-job')]).toEqual([rel, false])
    }
  })
})

// ── scope check (same pattern as prompt119 / prompt124) ─────────────────────
function babelScopeCheck(rel) {
  const out = execFileSync(process.execPath, [path.join(__dirname, 'helpers', 'scope-check.js'), path.join(ROOT, rel)], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  return JSON.parse(out)
}

function undefinedStyleConsts(text) {
  const imported = new Set()
  for (const m of text.matchAll(/^import\s+(?:(\w+)\s*,?\s*)?(?:\{([^}]*)\})?\s*from/gm)) {
    if (m[1]) imported.add(m[1])
    for (const part of (m[2] || '').split(',')) {
      const local = part.trim().split(/\s+as\s+/).pop().trim()
      if (local) imported.add(local)
    }
  }
  const hits = []
  for (const m of text.matchAll(/style=\{([A-Z][A-Za-z0-9_$]*)\}/g)) {
    const name = m[1]
    if (imported.has(name)) continue
    if (new RegExp(`(?:const|let|var)\\s+${name}\\s*=`).test(text)) continue
    hits.push(`${name} (line ${text.slice(0, m.index).split('\n').length})`)
  }
  return hits
}

const TOUCHED = [
  'app/jobdetail/page.js',
  'app/residentialjobdetail/page.js',
  'app/layout.js',
  'app/components/ActionsMenu.js',
  'app/jobdetail/DailyReportExport.js',
  'app/jobdetail/DailyReportForm.js',
  'app/jobdetail/EditPOForm.js',
  'app/jobdetail/JobPhotoPicker.js',
  'app/jobdetail/LookaheadActivityModal.js',
  'app/jobdetail/MeetingsTab.js',
  'app/jobdetail/NewPOForm.js',
  'app/jobdetail/POInvoicesPanel.js',
  'app/jobdetail/POPayerSelector.js',
  'app/jobdetail/ReportVersionsModal.js',
]

describe('prompt125: no unbound identifiers on touched files', () => {
  for (const rel of TOUCHED) {
    test(`${rel}: babel scope check → { ok: true, hits: [] }`, () => {
      expect(babelScopeCheck(rel)).toEqual({ ok: true, hits: [] })
    })
  }
  for (const rel of ['app/jobdetail/page.js', 'app/residentialjobdetail/page.js']) {
    test(`${rel}: every style={UPPERCASE} has a declaration or import`, () => {
      expect(undefinedStyleConsts(read(rel))).toEqual([])
    })
  }
})
