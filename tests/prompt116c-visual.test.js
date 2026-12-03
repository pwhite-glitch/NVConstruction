// Prompt 116c: job pages visual cleanup, phase 3 (light flush sidebar, flat Overview, one
// type/color system). Source scans only; no behavior changed.
const fs = require('fs')
const path = require('path')

const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8')
const commercial = read('app/jobdetail/page.js')
const residential = read('app/residentialjobdetail/page.js')
const css = read('app/globals.css')
const layout = read('app/layout.js')

const styleBlock = src => {
  const start = src.indexOf('\nconst s = {')
  const end = src.indexOf('\n}\n', start)
  return src.slice(start, end)
}

// The navy .rx-sidebar block as it was before 116c (the dashboard still uses it).
// Prompt 127: navy badge 10px -> 12px (12px floor, phase A); group heading ink 0.28 -> 0.92 + cursor default (phase B, B0c contrast).
const ORIGINAL_SIDEBAR_BLOCK = "/* \u2500\u2500 Navigation sidebar \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500 */\n.rx-sidebar {\n  background: var(--nv-nav-bg) !important;\n  border: 1px solid rgba(0,0,0,0.25) !important;\n  scrollbar-width: none;\n  -ms-overflow-style: none;\n}\n.rx-sidebar::-webkit-scrollbar { display: none; }\n\n/* Section group headings inside the dark sidebar */\n.rx-sidebar-group {\n  font-size: 12px;\n  font-weight: 600;\n  color: rgba(255,255,255,0.92);   /* prompt 127 B0c: ~13.5:1 on #1a2332 (was 0.28, ~2.5:1); a heading, no hover */\n  letter-spacing: 0;\n  text-transform: none;\n  padding: 0 8px;\n  margin-bottom: 4px;\n  cursor: default;\n  user-select: none;\n}\n\n/* Tab buttons inside the dark sidebar */\n.rx-sidebar-btn {\n  display: flex;\n  justify-content: space-between;\n  align-items: center;\n  width: 100%;\n  padding: 7px 10px;\n  margin-bottom: 1px;\n  background: transparent;\n  border: none;\n  border-left: 2px solid transparent;\n  border-radius: 6px;\n  color: var(--nv-nav-text);    /* rgba(255,255,255,0.65) */\n  font-size: 13px;\n  font-weight: 400;\n  cursor: pointer;\n  text-align: left;\n  transition: background 0.1s ease, color 0.1s ease;\n}\n.rx-sidebar-btn:hover {\n  background: rgba(255,255,255,0.07);\n  color: rgba(255,255,255,0.9);\n}\n.rx-sidebar-btn:focus-visible {\n  outline: 2px solid var(--nv-orange);\n  outline-offset: -2px;\n}\n.rx-sidebar-btn.rx-active {\n  background: var(--nv-nav-item-active);   /* rgba(232,89,12,0.14) */\n  border-left-color: var(--nv-orange);\n  color: var(--nv-nav-text-active);        /* #ffffff */\n  font-weight: 600;\n}\n\n/* Badges inside the dark sidebar */\n.rx-sidebar-badge {\n  font-size: 12px;\n  font-weight: 700;\n  padding: 2px 6px;\n  border-radius: 99px;\n  background: rgba(255,255,255,0.08);\n  color: rgba(255,255,255,0.45);\n  border: 1px solid rgba(255,255,255,0.1);\n  letter-spacing: 0.3px;\n  white-space: nowrap;\n  flex-shrink: 0;\n}\n.rx-sidebar-badge-alert {\n  background: rgba(232,89,12,0.18);\n  color: #fb923c;\n  border-color: rgba(232,89,12,0.28);\n}\n\n"

describe('prompt116c: light flush sidebar', () => {
  test('both job-page asides carry rx-sidebar--light and drop the 12px radius/padding', () => {
    for (const src of [commercial, residential]) {
      const m = src.match(/<aside className="rx-sidebar rx-sidebar--light" style=\{\{([^}]*)\}\}>/)
      expect(m).not.toBeNull()
      expect(m[1]).not.toMatch(/borderRadius|padding/)
      expect(m[1]).toMatch(/position: 'sticky'/)
    }
  })

  test('nav badges render only when the item needs action (badge && alert)', () => {
    expect(commercial).toMatch(/\{badge && alert \? \(\s*<span className=\{`rx-sidebar-badge/)
    expect(residential).toMatch(/\{badge && alert \? <span className=\{`rx-sidebar-badge/)
    expect(residential).toContain("{label}{badge && alert ? ` (${badge})` : ''}</option>")
    expect(commercial).not.toMatch(/\{badge \? \(\s*<span className=\{`rx-sidebar-badge/)
  })

  test('globals.css: --nv-font + light modifier rules; the original navy block is unchanged', () => {
    expect(css).toMatch(/--nv-font:\s+var\(--font-inter\), system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;/) // Prompt 127: :root uses the next/font Inter variable
    expect(css).toMatch(/--nv-radius:\s+6px;/)
    expect(css).toMatch(/--nv-radius-card:\s+8px;/)
    expect(css).toContain(ORIGINAL_SIDEBAR_BLOCK)
    expect(css).toMatch(/\.rx-sidebar\.rx-sidebar--light \{[^}]*background: transparent !important;[^}]*border-right: 1px solid var\(--nv-border\) !important;/)
    expect(css).toMatch(/\.rx-sidebar--light \.rx-sidebar-btn\.rx-active \{[^}]*border-left-color: var\(--nv-orange\);/)
    expect(css).toMatch(/\.rx-sidebar--light \.rx-sidebar-badge[^{]*\{[^}]*color: var\(--nv-orange\);[^}]*border: 1px solid var\(--nv-orange-tint\);/)
    expect(css).toMatch(/@media \(max-width: 640px\) \{\s*\/\* Sidebar: hide on mobile \*\/\s*\.rx-sidebar \{ display: none !important; \}/)
  })

  test('the dashboard does not use the light modifier', () => {
    expect(read('app/dashboard/page.js')).not.toContain('rx-sidebar--light')
  })
})

describe('prompt116c: flat Overview', () => {
  test('commercial ovCard is a flat section and the grid has a 2rem gap', () => {
    expect(commercial).toContain(`<div className="nv-ov-sec" style={{ background: 'none', border: 'none', borderRadius: 0, boxShadow: 'none', padding: '1rem 0', margin: 0, ...opts.style }}>`)
    expect(commercial).toContain(`gap: '2rem', alignItems: 'start' }} className="rx-grid-2 nv-ov-grid">`)
    expect(commercial).toMatch(/ct\.daysLeft <= 14 \? 'var\(--nv-yellow\)' : 'var\(--nv-text-primary\)'/)
  })

  test('residential overview widgets are flat cells; s.card is the Prompt 125 panel', () => {
    const start = residential.indexOf("{visibleTab === 'overview' && (")
    const ov = residential.slice(start, residential.indexOf("{visibleTab === 'details' && (", start))
    expect(ov).not.toMatch(/<div style=\{s\.card\}>/)
    expect((ov.match(/className="nv-ov-cell"/g) || []).length).toBe(6)
    expect(ov).not.toContain('s.btnSmGray')
    expect(styleBlock(residential)).toMatch(/\n  card: PANEL,/)
    expect(residential).toMatch(/const PANEL = \{ background: 'var\(--nv-surface\)', border: '1px solid var\(--nv-border\)', borderRadius: 'var\(--nv-radius-panel\)', padding: '20px 22px', marginBottom: '24px', boxShadow: 'var\(--nv-shadow-panel\)' \}/)
  })
})

describe('prompt116c: one type and color system', () => {
  test('layout + both pages use var(--nv-font)', () => {
    expect(layout).toContain("fontFamily: 'var(--nv-font)'")
    // Prompt 125: Inter is loaded with next/font/google as the --font-inter variable only; it is
    // applied through the .nv-job --nv-font override, never through inter.className.
    expect(layout).toContain("import { Inter } from 'next/font/google'")
    expect(layout).toMatch(/variable: '--font-inter'/)
    expect(layout).toContain('<html lang="en" className={inter.variable}>')
    expect(layout).not.toContain('inter.className')
    expect(css).toMatch(/:root \{[^}]*--nv-font:\s+var\(--font-inter\),/) // Prompt 127: promoted from .nv-job to :root
    expect(styleBlock(residential)).toMatch(/\n  page: \{[^}]*fontFamily: 'var\(--nv-font\)', fontSize: '14px'/)
    expect(styleBlock(commercial)).toMatch(/\n  page: \{[^}]*fontFamily: 'var\(--nv-font\)' \}/)
    expect(styleBlock(commercial)).not.toMatch(/\n  page: \{[^}]*fontSize/)
  })

  test('both job titles are 24px / 600', () => {
    for (const src of [commercial, residential]) {
      expect(styleBlock(src)).toMatch(/jobTitle: \{ fontSize: '24px', fontWeight: '600', color: 'var\(--nv-text-primary\)', letterSpacing: 'normal', margin: '0 0 4px' \}/)
      expect(styleBlock(src)).toMatch(/jobMeta: \{ fontSize: '14px', color: 'var\(--nv-text-secondary\)'/)
    }
  })

  test('small/normal buttons share paddings and weights across both s objects', () => {
    const r = styleBlock(residential)
    // Prompt 125: small buttons are 4px 11px / 13px on both pages.
    expect(r).toMatch(/btnSm: \{ padding: '4px 11px'[^}]*fontSize: '13px'[^}]*fontWeight: '600'/)
    expect(r).toMatch(/btnSmGray: \{ padding: '4px 11px'[^}]*fontSize: '13px'[^}]*fontWeight: '500'/)
    expect(r).toMatch(/btnGray: \{ padding: '9px 20px'[^}]*fontWeight: '500'/)
    expect(residential).toMatch(/const NEUTRAL_BTN_SM = \{ padding: '4px 11px'[^}]*fontSize: '13px'/)
    expect(commercial).toMatch(/const NEUTRAL_BTN_SMALL = \{ padding: '4px 11px'[^}]*fontSize: '13px'/)
    for (const k of ['input', 'select', 'textarea']) expect(r).toMatch(new RegExp(`\\n  ${k}: \\{[^}]*padding: '9px 12px'[^}]*fontSize: '14px'`))
  })

  test('no hardcoded gray/brand hexes left in either s object', () => {
    for (const src of [commercial, residential]) {
      expect(styleBlock(src)).not.toMatch(/#(111827|6b7280|9ca3af|e5e7eb|d1d5db|e8590c|f4f6f8|f9fafb)\b/)
    }
  })

  test("on-screen fontFamily: 'monospace' is kept only for codes / ids", () => {
    const kept = src => {
      const out = []
      let i = 0
      while ((i = src.indexOf("fontFamily: 'monospace'", i)) >= 0) {
        const close = src.indexOf('}}', i)
        out.push(src.slice(close + 2, close + 2 + 24).replace(/^>/, '').trim())
        i += 10
      }
      return out
    }
    const ok = /^(\{item\.cost_code|\{line\.cost_code|\{coNumberLabel\(|#\{sub\.number\}|\{d\.sheet_number\})/
    const c = kept(commercial), r = kept(residential)
    // Prompt 119: cost codes (3 budget + 1 G703) and the submittal # moved to the page font
    // with tabular-nums; only CO numbers and drawing sheet numbers keep monospace (8 -> 3).
    expect(c).toHaveLength(3)
    expect(r).toHaveLength(3)
    for (const t of [...c, ...r]) expect(t).toMatch(ok)
  })
})
