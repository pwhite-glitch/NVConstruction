// Prompt 119: commercial job inner tabs (Budget, Billing, Contracts, Change Orders, Direct
// Costs, POs, Prime / AIA, Lien Log, plus a light pass on the rest) — visual-only cleanup.
// Source scans only (no render, no supabase, no network). Print / HTML report templates
// inside page.js are excluded from the "rendered UI" scans.
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const REL = 'app/jobdetail/page.js'
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const src = read(REL)

// Drop `<!DOCTYPE ... </html>` template literals (AIA PDFs, completion reports, waivers...).
const render = src.replace(/`<!DOCTYPE[\s\S]*?<\/html>/g, '``')

const between = (text, startMarker, endMarker) => {
  const a = text.indexOf(startMarker)
  const b = text.indexOf(endMarker, a + startMarker.length)
  if (a < 0 || b < 0) throw new Error(`markers not found: ${startMarker} .. ${endMarker}`)
  return text.slice(a, b)
}
const budget = between(render, "{activeTab === 'budget' && !hideBudget && (", "{activeTab === 'contracts' && (")
const contracts = between(render, "{activeTab === 'contracts' && (", "{activeTab === 'changeorders' && (")
const changeOrders = between(render, "{activeTab === 'changeorders' && (", "{activeTab === 'billing' && (")
const billing = between(render, "{activeTab === 'billing' && (", "{activeTab === 'field' && (")
const costs = between(render, "{activeTab === 'costs' && (", "{activeTab === 'prime' && (")
const prime = between(render, "{activeTab === 'prime' && (", "{activeTab === 'schedule' && (")
const prelim = between(render, "{activeTab === 'prelim' && (", "{/* ── CASH FLOW TAB ── */}")
const po = between(render, "{activeTab === 'po' && (() => {", "{activeTab === 'gc' && (() => {")
const punch = between(render, "{activeTab === 'punch' && (", "{/* ── RETAINAGE TAB ── */}")
const touched = { budget, contracts, changeOrders, billing, costs, prime, prelim, po, punch }

// The style object `s` (from "const s = {" to the first line that closes it).
const styleBlock = (() => {
  const start = src.indexOf('\nconst s = {')
  return src.slice(start, src.indexOf('\n}\n', start))
})()
const styleLine = key => styleBlock.split('\n').find(l => l.trimStart().startsWith(`${key}:`)) || ''

describe('prompt119: shared tokens', () => {
  // Prompt 125 (Direction A): s.card and s.section are the shared PANEL (warm hairline, 10px
  // panel radius token, 1px panel shadow token) instead of the flat 119 hairline / unwrapped section.
  const panel = (src.match(/\nconst PANEL = \{[^\n]*\}/) || [''])[0]
  test('s.card is the shared panel (panel shadow + panel radius tokens)', () => {
    expect(styleLine('card')).toBe('  card: PANEL,')
    expect(panel).toContain("boxShadow: 'var(--nv-shadow-panel)'")
    expect(panel).toContain("borderRadius: 'var(--nv-radius-panel)'")
    expect(panel).toContain("padding: '20px 22px'")
    expect(panel).toContain("marginBottom: '24px'")
  })

  test('s.section (now the same panel) and s.moneyCell are defined in the style object', () => {
    expect(styleLine('section')).toBe('  section: PANEL,')
    const money = styleLine('moneyCell')
    expect(money).toContain("textAlign: 'right'")
    expect(money).toContain("fontVariantNumeric: 'tabular-nums'")
    expect(money).toContain("fontWeight: '600'")
    expect(money).toContain("fontFamily: 'inherit'")
    expect(money).toContain('color: statColor(accent)')
  })

  test('budget table keeps the 116d grid tracks; header sits on the surface-alt band (Prompt 125)', () => {
    const grid = "gridTemplateColumns: '3fr 1fr 1fr 1fr 1fr 1fr 72px 130px'"
    expect(styleLine('budgetTableHeader')).toContain(grid)
    expect(styleLine('budgetTableRow')).toContain(grid)
    expect(styleLine('budgetTableHeader')).toContain("background: 'var(--nv-tint-header)'") // Prompt 127: warm header band
    expect(styleLine('budgetTableHeader')).toContain("fontWeight: '600'")
  })

  test('money cells are used on Budget, Billing, POs, Costs (and the other money tabs)', () => {
    for (const [name, block] of Object.entries({ budget, billing, po, costs, contracts, changeOrders, prime })) {
      expect([name, (block.match(/s\.moneyCell\(/g) || []).length > 0]).toEqual([name, true])
    }
  })
})

describe('prompt119: Budget', () => {
  test('no traffic-light row accent, bars, monospace codes or dark CO tag', () => {
    expect(budget).not.toContain('rowAccent')
    expect(budget).not.toContain('#ff4444')
    expect(budget).not.toMatch(/height: '[34]px'[^}]*\}\}>\s*<div style=\{\{ height: '100%'/)
    expect(budget).not.toMatch(/pct > 85 \? '#e8590c'/)
    expect(budget).not.toMatch(/pct >= 100 \? '#16a34a'/)
    expect(budget).not.toContain("fontFamily: 'monospace'")
    expect(budget).not.toContain('#1a1000')
  })

  test('no unlinked-contracts wash, no helper captions, no orange committed $', () => {
    expect(budget).not.toContain('#fff7ed')
    expect(budget).not.toContain('Your actual cost target')
    expect(budget).not.toContain('What owner sees on AIA')
    expect(budget).not.toMatch(/committed > 0 \? '#e8590c'/)
    expect(budget).not.toContain("'#f0fdf4'")
  })

  test('sub-tabs use s.tab; drilldown sections are not a rainbow', () => {
    expect(budget).toContain('style={s.tab(budgetView === key)}')
    expect(budget).not.toMatch(/DrillSection label="[^"]+" color="#/)
  })
})

describe('prompt119: Billing', () => {
  test('open draws are flat hairline rows, not peach', () => {
    expect(billing).not.toMatch(/dr\.status === 'open' \? '#fed7aa'/)
    expect(billing).not.toMatch(/dr\.status === 'open' \? '#fff7ed'/)
  })

  test('billing submissions are not painted green / peach when ready to pay', () => {
    expect(billing).not.toMatch(/b\.ready_to_pay \? '(#f0fdf4|#dcfce7|1px solid #bbf7d0)'/)
    expect(billing).not.toMatch(/b\.nv_cuts_check \? '#fff7ed'/)
  })

  test('route / package totals and amounts are weight 600 money cells', () => {
    expect(billing).not.toContain("fontWeight: '800'")
  })
})

describe('prompt119: dark leftovers and status chips', () => {
  test('no near-black leftover fills in rendered UI', () => {
    for (const hex of ['#1a1000', '#1a0800', '#1a2a1a', '#1a3a5c', '#2a2000', '#3a1a1a', '#4a3800', '#1a5a1a']) {
      expect([hex, render.includes(hex)]).toEqual([hex, false])
    }
  })

  test('Prime AIA pills are not the filled peach / green recipe', () => {
    expect(prime).not.toMatch(/isActivePill \? '#fff7ed'/)
    expect(prime).not.toMatch(/isCert \? '#f0fdf4'/)
    expect((prime.match(/\.\.\.filterChipStyle\(isActivePill\)/g) || []).length).toBe(2)
  })

  test('Lien Log statuses are outline chips, not pink / green fills', () => {
    expect(prelim).not.toContain('#dcfce7')
    expect(prelim).not.toContain('#fef2f2')
    expect(prelim).toContain("chipStyle(notice.status === 'active' ? 'alert' : 'neutral')")
  })

  test('PO received / closed are not filled green / blue', () => {
    expect(po).not.toMatch(/received:\s*\{[^}]*#dcfce7/)
    expect(po).not.toMatch(/closed:\s*\{[^}]*#eff6ff/)
    expect(po).not.toContain("fontWeight: '800'")
  })

  test('Punch has no per-status rainbow map', () => {
    expect(punch).not.toContain('const statusColor')
  })

  test('no 99px pills and no uppercase + tracking in the touched tabs', () => {
    for (const [name, block] of Object.entries(touched)) {
      expect([name, /99px/.test(block)]).toEqual([name, false])
      expect([name, /textTransform: 'uppercase'/.test(block)]).toEqual([name, false])
    }
  })
})

// Same method as the spec's before-table: word-boundary `attr=` / `attr =` on DOM event attrs.
describe('prompt119: JSX event handlers unchanged (visual only)', () => {
  // Prompt 128 adds 2 onClick (Reopen + Delete on legacy closed POs; Cancel/Close swapped for Delete).
  // Prompt153: +1 onChange (State of organization input).
  const BEFORE = {
    onClick: 407, onChange: 370, onSubmit: 13, onKeyDown: 4, onFocus: 5, onBlur: 3,
    onMouseEnter: 1, onMouseLeave: 1, onDrop: 1, onDragOver: 1, onDragStart: 1, onDragEnd: 1, onDragLeave: 1, onError: 1,
  }
  test('per-type counts match the 57b67cf baseline + prompt 128 + prompt153 (810 total)', () => {
    const after = {}
    for (const k of Object.keys(BEFORE)) after[k] = (src.match(new RegExp(`\\b${k}\\s*=`, 'g')) || []).length
    expect(after).toEqual(BEFORE)
    expect(Object.values(after).reduce((a, n) => a + n, 0)).toBe(810)
  })
})

// Copied from prompt116d (commercial page only here; 116d already covers residential).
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

describe('prompt119: no unbound identifiers on the commercial job page', () => {
  test(`${REL}: babel scope check finds no unbound identifiers`, () => {
    const res = babelScopeCheck(REL)
    if (!res.ok) {
      const hits = undefinedStyleConsts(src)
      if (hits.length) throw new Error(`${REL}: style={NAME} with no declaration: ${hits.join(', ')}`)
      return
    }
    if (res.hits.length) throw new Error(`${REL}: unbound identifier(s): ${res.hits.join(', ')}`)
    expect(res.hits).toEqual([])
  })

  test(`${REL}: every style={UPPERCASE} has a matching declaration or import`, () => {
    const hits = undefinedStyleConsts(src)
    if (hits.length) throw new Error(`${REL}: style={NAME} with no declaration: ${hits.join(', ')}`)
    expect(hits).toEqual([])
  })
})
