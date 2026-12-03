// Prompt 116b: job pages visual cleanup, phase 2 (one accent color, neutral buttons/chips,
// typographic KPI strip). Source scans only; no behavior is tested here because none changed.
const fs = require('fs')
const path = require('path')

const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8')
const commercial = read('app/jobdetail/page.js')
const residential = read('app/residentialjobdetail/page.js')
const pill = read('app/components/NoBudgetLinePill.js')

// The style object `s` (from "const s = {" to the first line that closes it).
const styleBlock = src => {
  const start = src.indexOf('\nconst s = {')
  const end = src.indexOf('\n}\n', start)
  return src.slice(start, end)
}

describe('prompt116b: neutral buttons', () => {
  test('commercial btnSmall / btnSmallGreen / btnSmallOrange are the same neutral button', () => {
    const s = styleBlock(commercial)
    expect(s).toContain('btnSmall: NEUTRAL_BTN_SMALL,')
    expect(s).toContain('btnSmallGreen: NEUTRAL_BTN_SMALL,')
    expect(s).toContain('btnSmallOrange: NEUTRAL_BTN_SMALL,')
    expect(commercial).toMatch(/const NEUTRAL_BTN_SMALL = \{[^}]*background: 'var\(--nv-surface\)'[^}]*border: '1px solid var\(--nv-border-strong\)'[^}]*fontWeight: '500'/)
  })

  test('residential btnGreen / btnSmall / btnSmallGreen / btnSmallOrange are the same neutral button', () => {
    const s = styleBlock(residential)
    for (const k of ['btnGreen', 'btnSmall', 'btnSmallGreen', 'btnSmallOrange']) expect(s).toContain(`${k}: NEUTRAL_BTN_SM,`)
    expect(residential).toMatch(/const NEUTRAL_BTN_SM = \{[^}]*background: 'var\(--nv-surface\)'[^}]*border: '1px solid var\(--nv-border-strong\)'[^}]*fontWeight: '500'/)
  })

  test('red buttons are neutral with red text (no pink fill)', () => {
    expect(styleBlock(commercial)).toContain("btnSmallRed: { ...NEUTRAL_BTN_SMALL, color: 'var(--nv-red)' }")
    expect(styleBlock(residential)).toContain("btnSmallRed: { ...NEUTRAL_BTN_SM, color: 'var(--nv-red)' }")
    expect(styleBlock(residential)).toContain("btnRed: { ...NEUTRAL_BTN_SM, color: 'var(--nv-red)' }")
  })

  test('the primary buttons stay solid orange', () => {
    expect(styleBlock(commercial)).toMatch(/\n  btn: \{ padding: '9px 20px', background: 'var\(--nv-orange\)'/)
    expect(styleBlock(commercial)).toMatch(/btnSmallPrimary: \{ padding: '4px 11px', background: 'var\(--nv-orange\)'/) // Prompt 125 row-button size
    expect(styleBlock(residential)).toMatch(/\n  btn: \{ padding: '9px 20px', background: 'var\(--nv-orange\)'/)
  })
})

describe('prompt116b: chips', () => {
  test("no 99px / 999px pills left on the two pages or NoBudgetLinePill (JSX styles)", () => {
    for (const src of [commercial, residential, pill]) {
      expect(src).not.toContain("borderRadius: '99px'")
      expect(src).not.toContain("borderRadius: '999px'")
    }
  })

  test('the only "99px" left on the commercial page is the generated report HTML .badge CSS', () => {
    const hits = commercial.split('\n').filter(l => /99px/.test(l) && !/^\s*\/\//.test(l))
    expect(hits).toHaveLength(1)
    expect(hits[0]).toContain('.badge { padding: 3px 10px; border-radius: 99px;')
  })

  test('NoBudgetLinePill is a 4px outline chip that keeps its amber warning colors', () => {
    expect(pill).toContain("borderRadius: '4px'")
    expect(pill).toContain("background: 'transparent'")
    expect(pill).toContain("border: '1px solid var(--nv-yellow-border)'") // prompt 127 B: amber border token (was #f59e0b)
    expect(pill).toContain("color: 'var(--nv-yellow)'")
    expect(pill).toContain('title={warning}')
  })

  test('both pages share the outline chip shape', () => {
    for (const src of [commercial, residential]) {
      expect(src).toContain("const CHIP_RADIUS = '4px'")
      // Prompt 127: chipStyle delegates to the shared pill recipe (same 4px / 2px 8px / 12px / 500 shape)
      expect(src).toContain('const chipStyle = (tone) => ({ ...pillStyle(tone), borderRadius: CHIP_RADIUS })')
    }
    expect(residential).toContain("badge: (color) => chipStyle(color === 'red' ? 'alert' : color === 'amber' ? 'warning' : 'neutral')")
  })
})

describe('prompt116b: one accent color', () => {
  test("no '#7c3aed' purple left on the two pages", () => {
    expect(commercial).not.toContain('#7c3aed')
    expect(residential).not.toContain('#7c3aed')
  })

  test('no decorative statValue colors', () => {
    const bad = /statValue\('#(16a34a|15803d|2563eb|1d4ed8|e8590c)'\)/
    expect(commercial).not.toMatch(bad)
    expect(residential).not.toMatch(bad)
  })

  test('statValue ignores decorative accents and keeps red/amber for real problems', () => {
    for (const src of [commercial, residential]) {
      expect(src).toContain("const STAT_ALERT = ['#dc2626', '#b91c1c', '#ef4444']")
      expect(src).toContain("const STAT_WARNING = ['#d97706', '#a16207', '#c2410c']")
      // Prompt 125: 22px with -0.01em tracking.
      expect(src).toMatch(/statValue: \((accent|color)\) => \(\{ fontSize: '22px', fontWeight: '600', fontFamily: 'inherit', fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.01em', color: statColor\((accent|color)\), margin: 0 \}\)/)
    }
  })

  test("residential statValue has no 'monospace'", () => {
    const line = styleBlock(residential).split('\n').find(l => l.includes('statValue:'))
    expect(line).toBeTruthy()
    expect(line).not.toContain('monospace')
  })
})

describe('prompt116b: KPI strip', () => {
  test('statCard has no card chrome on either page', () => {
    for (const src of [commercial, residential]) {
      expect(styleBlock(src)).toContain("statCard: { background: 'transparent', border: 'none', borderRadius: 0, padding: '0', boxShadow: 'none' }")
    }
  })

  test('commercial statRow is a hairline strip; header keeps className rx-stats', () => {
    expect(styleBlock(commercial)).toContain("statRow: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '1.5rem', padding: '0.75rem 0 1rem', borderTop: '1px solid var(--nv-border)', borderBottom: '1px solid var(--nv-border)', background: 'none', marginBottom: '1.25rem' }")
    expect(commercial).toContain('<div style={s.statRow} className="rx-stats">')
  })

  test('residential header strip has hairlines and keeps auto-fit minmax(150px, 1fr)', () => {
    expect(residential).toContain("className=\"rx-stats\" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '1rem 1.5rem', padding: '0.75rem 0 1rem', borderTop: '1px solid var(--nv-border)', borderBottom: '1px solid var(--nv-border)', marginBottom: '1.5rem' }}")
  })
})
