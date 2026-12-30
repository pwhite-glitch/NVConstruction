// Prompt 127: ONE warm theme across the whole portal. Source scans only (no render, no network,
// no database). Phase A: shared tokens + job pages + the two leftovers + left-nav group labels.
// Phases B and C append their own describe blocks below; do not rewrite Phase A's.
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { execFileSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const css = read('app/globals.css')
const layout = read('app/layout.js')
const commercial = read('app/jobdetail/page.js')
const residential = read('app/residentialjobdetail/page.js')
const devSwitcher = read('app/components/DevRoleSwitcher.js')
const tonesSrc = read('app/components/statusTones.js')
const {
  statusTone, pillStyle, pillClassName, pctUsedTone, pctUsedColor, netTone, netColor, cardTintClass,
} = require('../app/components/statusTones')

const block = (text, selector) => {
  const i = text.indexOf(`${selector} {`)
  if (i < 0) throw new Error(`no ${selector} block`)
  return text.slice(i, text.indexOf('}', i) + 1)
}
const esc = s => s.replace(/[()|.\\[\]*+?^$]/g, m => '\\' + m)
const hasToken = (text, name, value) => new RegExp(`${esc(name)}:\\s*${esc(value)};`).test(text)
const root = block(css, ':root')

// ── WCAG 2.x contrast ────────────────────────────────────────────────────────
const lum = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }

const DIRECTION_A = {
  '--nv-page': '#F6F5F2', '--nv-surface': '#ffffff', '--nv-surface-alt': '#FAF9F6', '--nv-surface-inset': '#EFEDE7',
  '--nv-border': '#E3E0D8', '--nv-border-dim': '#ECE9E2', '--nv-border-strong': '#D7D3C9',
  '--nv-text-primary': '#1F2328', '--nv-text-secondary': '#565A60', '--nv-text-tertiary': '#6A6E75',
  '--nv-red': '#B42318', '--nv-red-bg': '#FEF3F2', '--nv-red-border': '#FDD5D1', '--nv-yellow': '#8A5A00',
  '--nv-radius-panel': '10px', '--nv-shadow-panel': '0 1px 2px rgba(31,35,40,.05)',
  '--nv-green': '#166534', '--nv-green-bg': '#dcfce7', '--nv-green-border': '#bbf7d0',
  '--nv-orange-text': '#C2410C', '--nv-blue': '#1d4ed8', '--nv-orange': '#e8590c',
}
const STATUS = {
  approved: ['#166534', '#E7F5EC', '#BFE3CB'],
  ready: ['#0E7490', '#E3F3F7', '#B5DDE7'],
  funded: ['#1D4ED8', '#EAF0FE', '#C4D5F8'],
  pending: ['#8A5A00', '#FFF3DB', '#F0D9A8'],
  rejected: ['#B42318', '#FEF3F2', '#FDD5D1'],
  draft: ['#565A60', '#F0EEE9', '#D7D3C9'],
}
const TINTS = {
  '--nv-tint-blue': '#EFF4FE', '--nv-tint-green': '#EEF7F1', '--nv-tint-red': '#FEF3F2', '--nv-tint-amber': '#FFF6E5',
  '--nv-tint-header': '#F1EEE6', '--nv-tint-total': '#F7F1E1',
  '--nv-col-committed': '#FFF8EA', '--nv-col-billed': '#F1F5FE', '--nv-col-uncommitted-pos': '#F0F8F2', '--nv-col-uncommitted-neg': '#FEF5F4',
}

describe('prompt127 A: one set of tokens in :root', () => {
  test(':root carries every Direction A value plus --nv-green / --nv-orange-text', () => {
    for (const [name, value] of Object.entries(DIRECTION_A)) expect([name, hasToken(root, name, value)]).toEqual([name, true])
  })

  test('--nv-font starts with the next/font Inter variable; warm shadows', () => {
    expect(root).toMatch(/--nv-font:\s+var\(--font-inter\), system-ui/)
    expect(root).toMatch(/--nv-shadow-sm:\s+0 1px 3px rgba\(31,35,40,0\.06\)/)
    expect(root).toMatch(/--nv-shadow:\s+0 4px 6px rgba\(31,35,40,0\.05\)/)
  })

  test('single definition: .nv-job (and nothing else) declares no --nv-* token', () => {
    expect(block(css, '.nv-job')).not.toMatch(/--nv-[a-z-]+\s*:/)
    const afterRoot = css.slice(css.indexOf('}', css.indexOf(':root {')) + 1)
    expect(afterRoot).not.toMatch(/--nv-[a-z0-9-]+\s*:/)
  })

  test('body rule: warm page, primary ink, Inter, 14px', () => {
    const body = block(css, '\nbody')
    expect(body).toContain('background: var(--nv-page);')
    expect(body).toContain('color: var(--nv-text-primary);')
    expect(body).toContain('font-family: var(--nv-font);')
    expect(body).toContain('font-size: 14px;')
  })

  test('layout.js: token body style, inter.variable on <html>, never inter.className', () => {
    expect(layout).toContain("<body style={{ backgroundColor: 'var(--nv-page)', fontFamily: 'var(--nv-font)', color: 'var(--nv-text-primary)', margin: 0 }}>")
    expect(layout).toContain('<html lang="en" className={inter.variable}>')
    expect(layout).toMatch(/Inter\(\{ subsets: \['latin'\], display: 'swap', variable: '--font-inter' \}\)/)
    expect(layout).not.toContain('inter.className')
    expect(layout).not.toMatch(/#f4f6f8|#111827/)
  })

  test('both job pages keep the .nv-job marker', () => {
    for (const src of [commercial, residential]) expect(src).toContain("className={'nv-job' + (aiOpen ? ' nv-ask-open' : '')}")
  })
})

describe('prompt127 A: global classes', () => {
  test('.nv-row / .nv-del are global', () => {
    expect(css).toMatch(/\n\.nv-row:hover \{ background: #F8F7F3; \}/)
    expect(css).toMatch(/\n\.nv-del \{ color: var\(--nv-text-secondary\) !important; \}/)
    expect(css).toMatch(/\n\.nv-del:hover \{ color: var\(--nv-red\) !important; \}/)
    expect(css).toMatch(/\.nv-table-row:hover \{\s*background: #F8F7F3 !important;/)
  })

  test('.nv-tabrow scrolls inside its own box with nowrap children', () => {
    const r = block(css, '\n.nv-tabrow')
    for (const d of ['display: flex;', 'gap: 4px;', 'flex-wrap: nowrap;', 'overflow-x: auto;', '-webkit-overflow-scrolling: touch;', 'scrollbar-width: none;']) expect(r).toContain(d)
    expect(css).toMatch(/\.nv-tabrow > \* \{ white-space: nowrap; flex-shrink: 0; \}/)
  })

  test('panel recipe: tokens + .nv-panel class (flat inside a panel, 16px on phones)', () => {
    const p = block(css, '\n.nv-panel')
    for (const d of ['background: var(--nv-surface);', 'border: 1px solid var(--nv-border);', 'border-radius: var(--nv-radius-panel);', 'padding: 20px 22px;', 'box-shadow: var(--nv-shadow-panel);', 'margin-bottom: 24px;']) expect(p).toContain(d)
    expect(css).toContain('.nv-panel .nv-panel { background: transparent; border: none; box-shadow: none; padding: 0; }')
    expect(css).toContain('@media (max-width: 640px) { .nv-panel { padding: 16px; } }')
  })

  test('pill / tint / band / column classes use the tokens', () => {
    for (const tone of Object.keys(STATUS)) expect(css).toContain(`.nv-pill--${tone}`)
    expect(css).toMatch(/\.nv-pill--paid::before \{ content: '✓'; margin-right: 4px; font-weight: 700 \}/)
    for (const t of ['blue', 'green', 'red', 'amber']) expect(css).toMatch(new RegExp(`\\.nv-tint--${t}\\s+\\{ background: var\\(--nv-tint-${t}\\)`))
    expect(css).toContain('.nv-band-header { background: var(--nv-tint-header) !important; }')
    expect(block(css, '\n.nv-band-total')).toContain('border-top: 2px solid var(--nv-border-strong) !important;')
    for (const c of ['committed', 'billed', 'uncommitted-pos', 'uncommitted-neg']) expect(css).toContain(`.nv-col--${c}`)
  })
})

describe('prompt127 A: status + tint tokens and contrast', () => {
  test('every --nv-st-* / --nv-tint-* / --nv-col-* / --nv-pct-* value is in :root verbatim', () => {
    for (const [tone, [fg, bg, bd]] of Object.entries(STATUS)) {
      expect([tone, hasToken(root, `--nv-st-${tone}-fg`, fg), hasToken(root, `--nv-st-${tone}-bg`, bg), hasToken(root, `--nv-st-${tone}-bd`, bd)]).toEqual([tone, true, true, true])
    }
    expect(hasToken(root, '--nv-st-paid-bg', '#166534')).toBe(true)
    expect(hasToken(root, '--nv-st-paid-fg', '#ffffff')).toBe(true)
    for (const [name, value] of Object.entries(TINTS)) expect([name, hasToken(root, name, value)]).toEqual([name, true])
    expect(hasToken(root, '--nv-pct-ok', 'var(--nv-green)')).toBe(true)
    expect(hasToken(root, '--nv-pct-warn', 'var(--nv-yellow)')).toBe(true)
    expect(hasToken(root, '--nv-pct-over', 'var(--nv-red)')).toBe(true)
  })

  test('each pill fg on its own bg >= 4.5; paid white on #166534 >= 4.5', () => {
    for (const [tone, [fg, bg]] of Object.entries(STATUS)) expect([tone, ratio(fg, bg) >= 4.5]).toEqual([tone, true])
    expect(ratio('#ffffff', '#166534')).toBeGreaterThanOrEqual(4.5)
  })

  test('text colors on every tint / band / column background >= 4.5', () => {
    const TEXT = { primary: '#1F2328', secondary: '#565A60', green: '#166534', red: '#B42318', amber: '#8A5A00', blue: '#1D4ED8' }
    for (const [name, bg] of Object.entries(TINTS)) {
      for (const [t, fg] of Object.entries(TEXT)) expect([name, t, ratio(fg, bg) >= 4.5]).toEqual([name, t, true])
    }
  })

  test('the new hues pass on white and on the page', () => {
    for (const hex of ['#166534', '#C2410C', '#1d4ed8', '#6A6E75']) {
      expect([hex, ratio(hex, '#ffffff') >= 4.5, ratio(hex, '#F6F5F2') >= 4.5]).toEqual([hex, true, true])
    }
  })
})

describe('prompt127 A: statusTones.js', () => {
  test('pure module: no React, no handlers', () => {
    expect(tonesSrc).not.toMatch(/from 'react'|useState|useEffect|onClick/)
  })

  test('status map', () => {
    expect(statusTone('approved')).toBe('approved')
    for (const s of ['paid', 'paid_by_owner']) expect(statusTone(s)).toBe('paid')
    expect(statusTone('ready_to_pay')).toBe('ready')
    for (const s of ['owner_to_pay', 'funded']) expect(statusTone(s)).toBe('funded')
    for (const s of ['pending', 'submitted', 'resubmit', 'needs_approval', 'sub_complete']) expect(statusTone(s)).toBe('pending')
    expect(statusTone('rejected')).toBe('rejected')
    expect(statusTone('void')).toBe('rejected')
    expect(statusTone('draft')).toBe('draft')
    for (const s of ['issued', 'closed', 'received', 'no_invoice', 'active', undefined, null]) expect(statusTone(s)).toBe('neutral')
  })

  test('approved / ready / funded / paid are told apart', () => {
    const pick = t => { const p = pillStyle(t); return `${p.color}|${p.background}` }
    const all = ['approved', 'ready', 'funded', 'paid'].map(pick)
    expect(new Set(all).size).toBe(4)
    for (const [a, b] of [['approved', 'ready'], ['approved', 'funded'], ['ready', 'funded']]) {
      expect(STATUS[a][0]).not.toBe(STATUS[b][0])
      expect(STATUS[a][1]).not.toBe(STATUS[b][1])
    }
    expect(pillStyle('paid').background).toBe('var(--nv-st-paid-bg)')
    expect(pillClassName('paid')).toContain('nv-pill--paid')
    expect(pillClassName('neutral')).toBe('')
    expect(cardTintClass('blue')).toBe('nv-tint nv-tint--blue')
    expect(cardTintClass(undefined)).toBe('')
  })

  test('chipStyle on both job pages delegates to pillStyle; old tones keep the outline chip', () => {
    for (const src of [commercial, residential]) expect(src).toContain('const chipStyle = (tone) => ({ ...pillStyle(tone), borderRadius: CHIP_RADIUS })')
    expect(pillStyle('neutral')).toMatchObject({ background: 'var(--nv-surface)', color: 'var(--nv-text-secondary)', border: '1px solid var(--nv-border-strong)', fontSize: '12px', padding: '2px 8px' })
    expect(pillStyle('alert').color).toBe('var(--nv-red)')
    expect(pillStyle('warning').color).toBe('var(--nv-yellow)')
  })

  test('pill label text unchanged', () => {
    expect(commercial).toContain("<span style={chipStyle('ready')} className={pillClassName('ready')}>Ready to pay</span>")
    expect(commercial).toContain("<span style={chipStyle('approved')} className={pillClassName('approved')}>Approved</span>")
    expect(commercial).toContain('>Waiver signed</span>')
    expect(residential).toContain("<span style={chipStyle('paid')} className={pillClassName('paid')}>Paid {new Date(b.paid_at).toLocaleDateString()}</span>")
    expect(commercial).toContain('{sentenceLabel(b.status)}</span>')
  })
})

describe('prompt127 A: % used and net colors (presentation only)', () => {
  test('pct thresholds', () => {
    expect(pctUsedTone(0)).toBe('ok')
    expect(pctUsedTone(89.9)).toBe('ok')
    expect(pctUsedTone(90)).toBe('warn')
    expect(pctUsedTone(99.99)).toBe('warn')
    expect(pctUsedTone(100)).toBe('warn')
    expect(pctUsedTone(100.01)).toBe('over')
    expect(pctUsedTone(110)).toBe('over')
    expect(pctUsedColor(50)).toBe('var(--nv-pct-ok)')
    expect(pctUsedColor(120)).toBe('var(--nv-pct-over)')
    expect(netTone(5)).toBe('pos')
    expect(netTone(-0.01)).toBe('neg')
    expect(netTone(0)).toBe('zero')
    expect(netColor(-1)).toBe('var(--nv-red)')
    expect(netColor(1)).toBe('var(--nv-green)')
  })

  test('commercial % Used and Uncommitted cells use the helpers on the existing variables', () => {
    expect(commercial).toContain("color: pctUsedColor(pct) }}>{pct.toFixed(0)}%</div>")
    expect(commercial).toContain('color: netColor(uncommitted)')
  })

  test('the committed / uncommitted / pct computations are byte-identical to origin/main', () => {
    for (const line of [
      '                    const committed = committedForItem(item.id)',
      '                    const uncommitted = Number(item.budget_amount) - committed',
      '                    const pct = Number(item.budget_amount) > 0 ? Math.min(110, (committed / Number(item.budget_amount)) * 100) : 0',
    ]) expect(commercial).toContain('\n' + line + '\n')
  })
})

describe('prompt127 A: left-nav group labels', () => {
  test('group label 15px / 700 / primary ink, default cursor, no hover rule', () => {
    const g = block(css, '.rx-sidebar--light .rx-sidebar-group')
    for (const d of ['font-size: 15px;', 'font-weight: 700;', 'color: var(--nv-text-primary);', 'letter-spacing: 0;', 'text-transform: none;', 'padding: 0 10px;', 'margin-bottom: 6px;', 'cursor: default;', 'user-select: none;']) expect(g).toContain(d)
    expect(css).not.toMatch(/\.rx-sidebar-group:hover/)
  })

  test('items stay 14px / 400 / secondary ink', () => {
    const b = block(css, '.rx-sidebar--light .rx-sidebar-btn')
    expect(b).toContain('font-size: 14px;')
    expect(b).toContain('font-weight: 400;')
    expect(b).toContain('color: var(--nv-text-secondary);')
  })

  test('both job pages render the group as a plain div and items as buttons', () => {
    for (const src of [commercial, residential]) {
      expect(src).toContain('<div className="rx-sidebar-group">{group}</div>')
      expect(src).not.toMatch(/<(button|a)[^>]*className="rx-sidebar-group"/)
      expect(src).toMatch(/<button[^>]*\n?\s*className=\{`rx-sidebar-btn\$\{active \? ' rx-active' : ''\}`\}/)
    }
  })
})

describe('prompt127 A: leftovers', () => {
  test('1. residential Budget: the Edit / × column is no longer a bare 80px; wrapper pads right; buttons align right', () => {
    expect(residential).toContain("const BUDGET_COLS = '3fr 1fr 1fr 1fr 1fr 1fr 1fr minmax(104px, auto)'")
    expect(residential).not.toContain("1fr 80px'")
    expect(residential).toContain("<div style={{ overflowX: 'auto', paddingRight: '4px' }}>")
    expect(residential).toContain('minWidth: \'800px\'')
    const budget = residential.slice(residential.indexOf('BUDGET_COLS, gap'), residential.indexOf('budgetTotal - committedTotal'))
    expect((budget.match(/display: 'flex', gap: '6px', justifyContent: 'flex-end'/g) || []).length).toBe(2)
    // milestones / waivers trailing button cells widened the same way
    expect((residential.match(/minmax\(140px, auto\)/g) || []).length).toBe(4)
  })

  test('2a. commercial Budget sub-tab row scrolls; title row and button group wrap', () => {
    expect(commercial).toMatch(/<div className="nv-tabrow" style=\{\{ display: 'flex', gap: '4px'[^\n]*\n\s*\{\[\n\s*\{ key: 'lines',\s+label: 'Budget Lines' \}/)
    const head = commercial.slice(commercial.indexOf("{budgetView === 'lines' && <div style={s.section}>"))
    expect(head.slice(0, 400)).toContain("justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px'")
    expect(head.slice(0, 600)).toContain('...s.cardTitle, margin: 0, minWidth: 0')
    expect(head.slice(0, 700)).toContain("display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap'")
    expect(commercial).toContain('<div className="rx-scroll-x">\n                  <div style={s.budgetTableHeader}>')
    expect(css).toContain('.rx-stats > * { min-width: 0; overflow-wrap: anywhere; }')
  })

  test('2b. DEV badge is static at <= 640px and fixed bottom-left above; 12px floor; Inter', () => {
    const phone = css.slice(css.indexOf('@media (max-width: 640px) {', css.indexOf('.rx-scroll-x {')))
    expect(phone).toContain('.nv-dev-badge { position: static !important; margin: 16px 16px calc(80px + env(safe-area-inset-bottom)); max-width: none !important; }')
    expect(devSwitcher).toMatch(/className="nv-dev-badge" style=\{\{ position: 'fixed', bottom: [^}]*left: '16px'[^}]*fontFamily: 'var\(--nv-font\)'/)
  })
})

describe('prompt127 A: minimum size and one font', () => {
  const FILES = ['app/jobdetail/page.js', 'app/residentialjobdetail/page.js', 'app/components/DevRoleSwitcher.js', 'app/components/ActionsMenu.js', 'app/components/statusTones.js', 'app/layout.js']
  for (const rel of FILES) {
    test(`${rel}: no fontSize literal below 12; no system font literal`, () => {
      const src = read(rel)
      const small = []
      src.split('\n').forEach((l, i) => { const re = /fontSize:\s*'?(\d+(?:\.\d+)?)(?:px)?'?/g; let m; while ((m = re.exec(l))) if (Number(m[1]) < 12) small.push(i + 1) })
      expect(small).toEqual([])
      expect(src).not.toMatch(/fontFamily: ['"][^'"]*(system-ui|Helvetica|Arial|sans-serif|Segoe)/)
    })
  }
  test('globals.css: no font-size 8-11px', () => {
    expect(css).not.toMatch(/font-size:\s*([89]|1[01])px/)
  })
})

describe('prompt127 A: hardcoded colors left on the converted files', () => {
  const parser = require('@babel/parser')
  // #rrggbb / #rgb inside JS style objects (any object property value), outside HTML/print templates.
  // Hand-rolled walk (jest cannot require the ESM build of @babel/traverse here).
  const styleHexes = src => {
    const ast = parser.parse(src, { sourceType: 'module', plugins: ['jsx'] })
    const out = []
    const grab = s => { for (const h of s.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g) || []) out.push(h.toLowerCase()) }
    const walk = (node, inObj, inHtml) => {
      if (!node || typeof node.type !== 'string') return
      if (/Statement$|Declaration$/.test(node.type) && node.type !== 'ExportNamedDeclaration') inObj = false
      if (node.type === 'ObjectProperty') inObj = true
      if (node.type === 'TemplateLiteral' && node.quasis.some(q => q.value.raw.includes('<'))) inHtml = true
      if (inObj && !inHtml) {
        if (node.type === 'StringLiteral') grab(node.value)
        if (node.type === 'TemplateLiteral') node.quasis.forEach(q => grab(q.value.raw))
      }
      for (const k of Object.keys(node)) {
        if (k === 'loc' || k === 'leadingComments' || k === 'trailingComments') continue
        const v = node[k]
        if (Array.isArray(v)) v.forEach(x => walk(x, inObj, inHtml))
        else if (v && typeof v.type === 'string') walk(v, inObj, inHtml)
      }
    }
    walk(ast.program, false, false)
    return out
  }
  // Numbers left after Phase A (white text on orange/dark, checkbox accentColor orange, orange/amber
  // tints kept by hue, weather + material status dots, photo overlays, the DEV badge's dark panel).
  const CEILING = { 'app/jobdetail/page.js': 43, 'app/residentialjobdetail/page.js': 12, 'app/components/ActionsMenu.js': 0, 'app/components/DevRoleSwitcher.js': 31, 'app/components/statusTones.js': 0, 'app/layout.js': 0 }
  for (const [rel, max] of Object.entries(CEILING)) {
    test(`${rel}: <= ${max} hex literals in style objects; none of the old cool grays`, () => {
      const hex = styleHexes(read(rel))
      expect(hex.length).toBeLessThanOrEqual(max)
      for (const bad of ['#f4f6f8', '#6b7280', '#9ca3af', '#111827', '#e5e7eb']) expect([bad, hex.includes(bad)]).toEqual([bad, false])
    })
  }
})

describe('prompt127 A: print / PDF / email untouched', () => {
  const SHA = {
    'app/print/subcontract/page.js': '2320e8101f1555d3f916db928a0d21e568838099bb6cdda76ea6bb1b801c959a',
    'lib/buildSubcontractHtml.js': 'd905db7324e9eba2c88eedaca709eaaf8581c380ef03a2d048c320bc8251da4e',
    'lib/residential-print.js': '518c920196ec93b184f2abb6cff6a4e7eab4dc0677e71226403b5605798e1fae',
    'lib/generate-estimate-pdf.js': '6cbd624cb54d1a16cfd47010e24528bd890abf80ee997a9b983d79ad5a7fd6e6',
    'lib/lookahead-print.js': '612328204722d8486b88c8ba4a08d0ae94922ca5e80d24129af56f5027b04ffb',
    'lib/lien-waiver.js': '577ecdea5d6594693e51419197ad3714c10afd11c5144b61aee5262693814209',
    'lib/daily-report-pdf.js': 'a7896884edc491c9e7e859a4794eebc6360e96a02dab618ec8f00d6b2c86b788',
    'lib/rfi-notify.js': 'b27be25f771777eb5c0bd050433dd36a235819abda786d0a1af9535e0cf1d2c7',
  }
  for (const [rel, sha] of Object.entries(SHA)) {
    test(`${rel} sha256 unchanged`, () => {
      expect(crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex')).toBe(sha)
    })
  }
})

// Same counting regex as tests/prompt125-eye-comfort-tokens.test.js (word-boundary DOM event attrs).
describe('prompt127 A: JSX event handlers unchanged (styling only)', () => {
  const KEYS = ['onClick', 'onChange', 'onSubmit', 'onKeyDown', 'onFocus', 'onBlur', 'onMouseEnter', 'onMouseLeave', 'onDrop', 'onDragOver', 'onDragStart', 'onDragEnd', 'onDragLeave', 'onError']
  const total = src => KEYS.reduce((a, k) => a + (src.match(new RegExp(`\\b${k}\\s*=`, 'g')) || []).length, 0)
  // Prompt 138: +1 onClick (Mark ready to pay), +1 onChange (PO payment filter)
  const BASE = { 'app/jobdetail/page.js': 810, 'app/residentialjobdetail/page.js': 282, 'app/admin/page.js': 114, 'app/components/DevRoleSwitcher.js': 7, 'app/components/ActionsMenu.js': 6, 'app/layout.js': 0, 'app/components/statusTones.js': 0 }
  for (const [rel, n] of Object.entries(BASE)) test(`${rel}: ${n}`, () => expect(total(read(rel))).toBe(n))
})

describe('prompt127 A: no unbound identifiers on touched pages', () => {
  for (const rel of ['app/jobdetail/page.js', 'app/residentialjobdetail/page.js', 'app/components/DevRoleSwitcher.js', 'app/components/ActionsMenu.js']) {
    test(`${rel}: babel scope check`, () => {
      const out = execFileSync(process.execPath, [path.join(__dirname, 'helpers', 'scope-check.js'), path.join(ROOT, rel)], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
      expect(JSON.parse(out)).toEqual({ ok: true, hits: [] })
    })
  }
})

// ─────────────────────────────────────────────────────────────────────────────
// Phase B: dashboard (+ residential list, cash outlook, shared components) and admin.
// ─────────────────────────────────────────────────────────────────────────────
const dash = read('app/dashboard/page.js')
const admin = read('app/admin/page.js')
const cashCard = read('app/components/CashOutlookCard.js')
const NAVY = '#1a2332'
// rgba(255,255,255,a) painted on the navy rail, as #rrggbb.
const whiteOn = (a, bg) => '#' + [1, 3, 5].map(i => Math.round(a * 255 + (1 - a) * parseInt(bg.slice(i, i + 2), 16)).toString(16).padStart(2, '0')).join('')
const alphaOf = rule => { const m = /rgba\(255,\s*255,\s*255,\s*(0?\.\d+|1)\)/.exec(rule); return m ? Number(m[1]) : null }
const PHASE_B_FILES = [
  'app/dashboard/page.js', 'app/admin/page.js', 'app/admin/BotAccessPanel.js',
  'app/components/CashOutlookCard.js', 'app/components/MobileTopBar.js', 'app/components/NotificationBell.js',
  'app/components/ActionsMenu.js', 'app/components/CompanyCamLinkBar.js', 'app/components/ExpectedPayDateEditor.js',
  'app/components/JobNumberHint.js', 'app/components/NoBudgetLinePill.js', 'app/components/OverageLinePicker.js',
  'app/components/PreviewBanner.js', 'app/components/RfiCommentThread.js', 'app/components/NvIcon.js',
  'app/components/lookahead/LookaheadShared.js',
]

describe('prompt127 B: leftovers from the Phase A review', () => {
  test('B0a. jobdetail draw-request billing chip carries pillClassName (Paid gets the CSS check)', () => {
    const drawRows = commercial.slice(commercial.indexOf('Billing submissions ({drawBillings.length})'))
    const span = drawRows.slice(0, 2400)
    expect(span).toContain('<span style={chipStyle(statusTone(b.status))} className={pillClassName(statusTone(b.status))}>{sentenceLabel(b.status)}</span>')
    expect(commercial).not.toMatch(/<span style=\{chipStyle\(statusTone\(b\.status\)\)\}>/)
  })

  test('B0b. dashboard navGroupLabel is a 15px / 700 heading, >= 4.5:1 on navy, no pointer', () => {
    const line = dash.split('\n').find(l => l.trimStart().startsWith('navGroupLabel:'))
    expect(line).toContain("fontSize: '15px'")
    expect(line).toContain("fontWeight: '700'")
    expect(line).toContain("cursor: 'default'")
    expect(line).not.toMatch(/uppercase|pointer|textDecoration/)
    const a = alphaOf(line)
    expect(a).toBeGreaterThanOrEqual(0.92)
    expect(ratio(whiteOn(a, NAVY), NAVY)).toBeGreaterThanOrEqual(4.5)
    // brighter than the items (rgba 0.72)
    expect(a).toBeGreaterThan(alphaOf(dash.slice(dash.indexOf('  navItem: (active)'), dash.indexOf('  navBadge:'))))
    // both labels still use it; no hover handler on them
    expect(dash).toContain("<div style={{ ...s.navGroupLabel, padding: '14px 1rem 4px' }}>Divisions</div>")
    expect(dash).toContain("<div style={{ ...s.navGroupLabel, padding: gi === 0 ? '10px 1rem 4px' : '14px 1rem 4px' }}>")
  })

  test('B0c. navy .rx-sidebar-group ink >= 4.5:1 on #1a2332; a heading (no hover, default cursor)', () => {
    const g = block(css, '\n.rx-sidebar-group')
    const a = alphaOf(g)
    expect(ratio(whiteOn(a, NAVY), NAVY)).toBeGreaterThanOrEqual(4.5)
    expect(g).toContain('cursor: default;')
    expect(css).not.toMatch(/\.rx-sidebar-group:hover/)
    // the light-sidebar group rule from Phase A is unchanged
    const light = block(css, '.rx-sidebar--light .rx-sidebar-group')
    for (const d of ['font-size: 15px;', 'font-weight: 700;', 'color: var(--nv-text-primary);', 'cursor: default;']) expect(light).toContain(d)
  })
})

describe('prompt127 B: dashboard', () => {
  test('imports the shared tones; chipStyle delegates like the job pages', () => {
    expect(dash).toContain("import { statusTone, pillStyle, pillClassName } from '../components/statusTones'")
    expect(dash).toContain('const chipStyle = (tone) => ({ ...pillStyle(tone), borderRadius: CHIP_RADIUS })')
  })

  test('status pills go through statusTone (billing queue badge, lookahead badge)', () => {
    expect(dash).toMatch(/badge: \(status\) => \(\{ \.\.\.pillStyle\(statusTone\(status\)\)/)
    expect(dash).toContain('<span style={s.badge(sub.status)} className={pillClassName(statusTone(sub.status))}>{sub.status}</span>')
    expect(dash).toContain("const tone = statusTone(st === 'sent' ? 'approved' : st)")
    expect(dash).toContain("{la ? stageLabel(la) : 'Not started'}</span>")
  })

  test('page / panel / table recipes', () => {
    const styleBlock = dash.slice(dash.indexOf('\nconst s = {'), dash.indexOf('\n}\n', dash.indexOf('\nconst s = {')))
    const line = k => styleBlock.split('\n').find(l => l.trimStart().startsWith(`${k}:`)) || ''
    expect(line('page')).toContain("background: 'var(--nv-page)'")
    for (const k of ['ovCard', 'card']) {
      for (const d of ["background: 'var(--nv-surface)'", "border: '1px solid var(--nv-border)'", "borderRadius: 'var(--nv-radius-panel)'", "padding: '20px 22px'", "boxShadow: 'var(--nv-shadow-panel)'"]) expect([k, line(k).includes(d)]).toEqual([k, true])
    }
    expect(line('sectionCard')).toContain("boxShadow: 'var(--nv-shadow-panel)'")
    const th = line('jobsTh')
    expect(th).toContain("fontWeight: '600'")
    expect(th).toContain("background: 'var(--nv-surface-alt)'")
    expect(th).not.toMatch(/uppercase|letterSpacing: '/)
    // no <th> on the page is uppercase or letter-spaced any more
    const ths = dash.match(/<th\b[^>]*style=\{\{[^}]*\}\}/g) || []
    expect(ths.length).toBeGreaterThan(10)
    for (const t of ths) expect(t).not.toMatch(/textTransform: 'uppercase'|letterSpacing: '1px'/)
    expect(dash).not.toMatch(/\.dcq-head \{[^}]*uppercase/)
    expect((dash.match(/<tr key=\{j\.id\} onClick=\{\(\) => router\.push\(jobHref\(j\)\)\} style=\{\{ cursor: 'pointer' \}\} className="nv-row">/g) || []).length).toBe(2)
  })

  test('navy rail stays navy; row delete buttons are neutral until hover (nv-del)', () => {
    expect(dash).toContain("sidebar: { width: '224px', flexShrink: 0, background: '#1a2332'")
    expect((dash.match(/className="nv-del"/g) || []).length).toBe(16)
  })

  test('kanban cards stay white cards with a light hover shadow', () => {
    expect(dash).toContain("const cardStyle = { background: 'var(--nv-surface)', border: '1px solid var(--nv-border)'")
    expect(dash).toContain('.nv-kanban-card:hover { box-shadow: 0 1px 3px rgba(31,35,40,0.08) !important;')
  })
})

describe('prompt127 B: cash outlook card (tokens only)', () => {
  test('panel recipe; positive / negative via netColor; header row normal case', () => {
    expect(cashCard).toContain("const card = { background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: 'var(--nv-radius-panel)', padding: '20px 22px', boxShadow: 'var(--nv-shadow-panel)', margin: '0 0 24px' }")
    expect(cashCard).toContain("import { netColor } from './statusTones'")
    expect(cashCard).toContain('<td style={{ ...td, color: netColor(w.net) }}>{money(w.net)}</td>')
    expect(cashCard).toContain("<td style={{ ...td, color: 'var(--nv-green)' }}>{money(w.in)}</td>")
    expect(cashCard).toContain("<td style={{ ...td, color: 'var(--nv-red)' }}>{money(w.out)}</td>")
    expect(cashCard).not.toMatch(/uppercase/)
    expect(cashCard).not.toMatch(/#[0-9a-fA-F]{3,6}\b/)
  })
})

describe('prompt127 B: admin', () => {
  test('queues and every status chip use statusTone / pillStyle', () => {
    expect(admin).toContain("import { statusTone, pillStyle, pillClassName } from '../components/statusTones'")
    expect(admin).toMatch(/badge: \(st\) => \(\{ \.\.\.pillStyle\(st === 'expired' \? 'rejected' : st === 'warning' \? 'pending' : statusTone\(st\)\)/)
    expect(admin).toContain("const pill = st => { const tone = statusTone(st); return <span style={{ ...pillStyle(tone)")
    expect(admin).toContain("className={pillClassName(tone)}>{PO_PAY_LABELS[st] || st}</span>")
    // Ready to pay is cyan, distinct from Approved green; Pending headings are amber.
    expect(admin).toContain("{sub.ready_to_pay && <span style={{ ...pillStyle('ready'), fontWeight: '700' }} className={pillClassName('ready')}>✓ Ready to Pay</span>}")
    expect(admin).toContain("sub.ready_to_pay ? 'var(--nv-st-ready-bd)'")
    expect(admin).toContain("sub.ready_to_pay ? 'var(--nv-st-ready-bg)'")
    expect((admin.match(/color: 'var\(--nv-st-pending-fg\)' \}\}>Pending — \{pendingBills\.length\}<\/span>/g) || []).length).toBe(2)
    expect(admin).not.toContain('PO_PAY_COLORS')
  })

  test('table header: 13px / 600, normal case, warm alt band', () => {
    const th = admin.split('\n').find(l => l.trimStart().startsWith('th: {'))
    expect(th).toContain("fontSize: '13px'")
    expect(th).toContain("fontWeight: '600'")
    expect(th).toContain("background: 'var(--nv-surface-alt)'")
    expect(th).not.toMatch(/uppercase|letterSpacing: '0\.5px'/)
  })

  test('"No budget line" is the job pages\' neutral chip; navy sidebar text >= 4.5:1', () => {
    expect(admin).toContain("<span style={{ ...pillStyle('neutral'), padding: '1px 7px', whiteSpace: 'nowrap' }}>No budget line</span>")
    expect(admin).toContain("sidebar: { width: '220px', flexShrink: 0, background: '#1a2332'")
    expect(admin).not.toContain('#64748b')
    expect(ratio(whiteOn(0.65, NAVY), NAVY)).toBeGreaterThanOrEqual(4.5)
  })
})

describe('prompt127 B: minimum size and one font', () => {
  for (const rel of PHASE_B_FILES) {
    test(`${rel}: no fontSize literal below 12; no system font literal`, () => {
      const src = read(rel)
      const small = []
      src.split('\n').forEach((l, i) => { const re = /fontSize:\s*'?(\d+(?:\.\d+)?)(?:px)?'?/g; let m; while ((m = re.exec(l))) if (Number(m[1]) < 12) small.push(i + 1) })
      expect(small).toEqual([])
      expect(src).not.toMatch(/fontFamily: ['"][^'"]*(system-ui|Helvetica|Arial|sans-serif|Segoe)/)
    })
  }
  test('dashboard JSX <style> block: no font-size 8-11px', () => {
    const tag = dash.slice(dash.indexOf('<style>{`\n        /* Nav sidebar interactions */'), dash.indexOf('`}</style>', dash.indexOf('/* Nav sidebar interactions */')))
    expect(tag.length).toBeGreaterThan(500)
    expect(tag).not.toMatch(/font-size:\s*([89]|1[01])px/)
  })
})

describe('prompt127 B: hardcoded colors left on the converted files', () => {
  const parser = require('@babel/parser')
  const styleHexes = src => {
    const ast = parser.parse(src, { sourceType: 'module', plugins: ['jsx'] })
    const out = []
    const grab = s => { for (const h of s.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g) || []) out.push(h.toLowerCase()) }
    const walk = (node, inObj, inHtml) => {
      if (!node || typeof node.type !== 'string') return
      if (/Statement$|Declaration$/.test(node.type) && node.type !== 'ExportNamedDeclaration') inObj = false
      if (node.type === 'ObjectProperty') inObj = true
      if (node.type === 'TemplateLiteral' && node.quasis.some(q => q.value.raw.includes('<'))) inHtml = true
      if (inObj && !inHtml) {
        if (node.type === 'StringLiteral') grab(node.value)
        if (node.type === 'TemplateLiteral') node.quasis.forEach(q => grab(q.value.raw))
      }
      for (const k of Object.keys(node)) {
        if (k === 'loc' || k === 'leadingComments' || k === 'trailingComments') continue
        const v = node[k]
        if (Array.isArray(v)) v.forEach(x => walk(x, inObj, inHtml))
        else if (v && typeof v.type === 'string') walk(v, inObj, inHtml)
      }
    }
    walk(ast.program, false, false)
    return out
  }
  // Numbers left after Phase B: navy rail (#1a2332, #94a3b8), white text on orange / dark buttons (#fff),
  // orange primaries + active nav tick (#e8590c), the orange "selected / chip" tint family kept by hue
  // (#fff7ed / #fed7aa / #fdba74), purple bid / BD accents (#faf5ff / #e9d5ff / #7c3aed), the permission
  // toggle track (#bbf7d0 / #86efac), PreviewBanner's dark dev strip + role colors, NotificationBell's dark variant.
  const CEILING = {
    'app/dashboard/page.js': 67, 'app/admin/page.js': 25, 'app/admin/BotAccessPanel.js': 2,
    'app/components/CashOutlookCard.js': 0, 'app/components/MobileTopBar.js': 2, 'app/components/NotificationBell.js': 4,
    'app/components/CompanyCamLinkBar.js': 2, 'app/components/ExpectedPayDateEditor.js': 1, 'app/components/JobNumberHint.js': 0,
    'app/components/NoBudgetLinePill.js': 0, 'app/components/OverageLinePicker.js': 1, 'app/components/PreviewBanner.js': 14,
    'app/components/RfiCommentThread.js': 2, 'app/components/NvIcon.js': 0, 'app/components/lookahead/LookaheadShared.js': 2,
  }
  for (const [rel, max] of Object.entries(CEILING)) {
    test(`${rel}: <= ${max} hex literals in style objects; none of the old cool grays`, () => {
      const hex = styleHexes(read(rel))
      expect(hex.length).toBeLessThanOrEqual(max)
      for (const bad of ['#f4f6f8', '#6b7280', '#9ca3af', '#111827', '#e5e7eb']) expect([bad, hex.includes(bad)]).toEqual([bad, false])
    })
  }
})

describe('prompt127 B: print / PDF / email untouched; handlers unchanged', () => {
  const SHA = {
    'app/print/subcontract/page.js': '2320e8101f1555d3f916db928a0d21e568838099bb6cdda76ea6bb1b801c959a',
    'lib/buildSubcontractHtml.js': 'd905db7324e9eba2c88eedaca709eaaf8581c380ef03a2d048c320bc8251da4e',
    'lib/residential-print.js': '518c920196ec93b184f2abb6cff6a4e7eab4dc0677e71226403b5605798e1fae',
    'lib/generate-estimate-pdf.js': '6cbd624cb54d1a16cfd47010e24528bd890abf80ee997a9b983d79ad5a7fd6e6',
    'lib/lookahead-print.js': '612328204722d8486b88c8ba4a08d0ae94922ca5e80d24129af56f5027b04ffb',
    'lib/lien-waiver.js': '577ecdea5d6594693e51419197ad3714c10afd11c5144b61aee5262693814209',
    'lib/daily-report-pdf.js': 'a7896884edc491c9e7e859a4794eebc6360e96a02dab618ec8f00d6b2c86b788',
    'lib/rfi-notify.js': 'b27be25f771777eb5c0bd050433dd36a235819abda786d0a1af9535e0cf1d2c7',
  }
  test('print sha256 unchanged', () => {
    for (const [rel, sha] of Object.entries(SHA)) expect([rel, crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex')]).toEqual([rel, sha])
  })

  // Same word-boundary DOM-event regex as tests/prompt125-eye-comfort-tokens.test.js and the baseline script.
  const EV = /\bon(Click|DoubleClick|ContextMenu|Change|Input|Submit|KeyDown|KeyUp|KeyPress|Focus|Blur|Mouse[A-Za-z]*|Drag[A-Za-z]*|Drop|Error|Load|Paste|Copy|Cut|Scroll|Touch[A-Za-z]*|Pointer[A-Za-z]*|Wheel)=/g
  const BASE = {
    'app/dashboard/page.js': 567, 'app/admin/page.js': 114, 'app/admin/BotAccessPanel.js': 9, 'app/components/CashOutlookCard.js': 7, // prompt159: additional named keys
    'app/components/MobileTopBar.js': 2, 'app/components/NotificationBell.js': 4, 'app/components/ActionsMenu.js': 6,
    'app/components/CompanyCamLinkBar.js': 10, 'app/components/ExpectedPayDateEditor.js': 5, 'app/components/OverageLinePicker.js': 2,
    'app/components/PreviewBanner.js': 1, 'app/components/RfiCommentThread.js': 3, 'app/components/lookahead/LookaheadShared.js': 12,
    'app/components/JobNumberHint.js': 0, 'app/components/NoBudgetLinePill.js': 0, 'app/components/NvIcon.js': 0,
    'app/jobdetail/page.js': 810, // prompt153: +1 onChange (State of organization input)
  }
  for (const [rel, n] of Object.entries(BASE)) test(`${rel}: ${n} handler attributes`, () => expect((read(rel).match(EV) || []).length).toBe(n))

  for (const rel of ['app/dashboard/page.js', 'app/admin/page.js', 'app/admin/BotAccessPanel.js', 'app/components/CashOutlookCard.js', 'app/components/lookahead/LookaheadShared.js']) {
    test(`${rel}: babel scope check`, () => {
      const out = execFileSync(process.execPath, [path.join(__dirname, 'helpers', 'scope-check.js'), path.join(ROOT, rel)], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
      expect(JSON.parse(out)).toEqual({ ok: true, hits: [] })
    })
  }
})

// ─────────────────────────────────────────────────────────────────────────────
// Phase C: field, sub portal, owner, bid, sales, estimator, public / e-sign pages, job-page modals.
// ─────────────────────────────────────────────────────────────────────────────
const PHASE_C_FILES = [
  'app/field/page.js',
  'app/field/FieldInspections.js',
  'app/submit/page.js',
  'app/components/SubCompanyPeople.js',
  'app/owner/page.js',
  'app/bid/[id]/page.js',
  'app/components/bid/LevelingMatrix.js',
  'app/sales/page.js',
  'app/sales/[id]/page.js',
  'app/sales/[id]/MbWorkflowPanel.js',
  'app/sales/MbCommissionTabs.js',
  'app/estimate/[id]/page.js',
  'app/components/estimating/EstimateWorkspace.js',
  'app/components/estimating/EstimatingWorkspace.js',
  'app/components/estimating/EstimatorHome.js',
  'app/components/estimating/LinkToJobPanel.js',
  'app/login/page.js',
  'app/register/page.js',
  'app/apply/page.js',
  'app/set-password/page.js',
  'app/sign/page.js',
  'app/portal/[token]/page.js',
  'app/companycam/page.js',
  'app/page.js',
  'app/jobdetail/DailyReportForm.js',
  'app/jobdetail/DailyReportExport.js',
  'app/jobdetail/EditPOForm.js',
  'app/jobdetail/NewPOForm.js',
  'app/jobdetail/POInvoicesPanel.js',
  'app/jobdetail/POPayerSelector.js',
  'app/jobdetail/PaymentTypeSelector.js',
  'app/jobdetail/JobPhotoPicker.js',
  'app/jobdetail/LookaheadActivityModal.js',
  'app/jobdetail/MeetingsTab.js',
  'app/jobdetail/ReportVersionsModal.js',
]
const walkApp = dir => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })
  .flatMap(e => (e.isDirectory() ? walkApp(path.join(dir, e.name)) : [path.join(dir, e.name)]))
// Blank every template literal that contains '<' (print / email / PDF / HTML strings stay as they are).
const stripHtmlTemplates = src => {
  const parser = require('@babel/parser')
  const ast = parser.parse(src, { sourceType: 'module', plugins: ['jsx'] })
  const spans = []
  const visit = n => {
    if (!n || typeof n.type !== 'string') return
    if (n.type === 'TemplateLiteral' && n.quasis.some(q => q.value.raw.includes('<'))) { spans.push([n.start, n.end]); return }
    for (const k of Object.keys(n)) {
      if (k === 'loc' || k === 'leadingComments' || k === 'trailingComments') continue
      const v = n[k]
      if (Array.isArray(v)) v.forEach(visit)
      else if (v && typeof v.type === 'string') visit(v)
    }
  }
  visit(ast.program)
  let out = src
  for (const [s, e] of spans.sort((a, b) => b[0] - a[0])) out = out.slice(0, s) + out.slice(s, e).replace(/[^\n]/g, ' ') + out.slice(e)
  return out
}

describe('prompt127 C: 12px floor and one font across the whole app (print strings excepted)', () => {
  const all = walkApp('app').filter(f => /\.(js|css)$/.test(f) && !f.startsWith(path.join('app', 'print') + path.sep))
  test('walks every app/ .js and .css file', () => {
    expect(all.length).toBeGreaterThan(80)
    expect(all).toContain(path.join('app', 'components', 'estimating', 'estimating.css'))
  })
  test('no fontSize literal below 12, no font-size 8-11px, no system fontFamily literal', () => {
    const hits = []
    for (const rel of all) {
      let src = read(rel)
      if (rel.endsWith('.js')) src = stripHtmlTemplates(src)
      src.split('\n').forEach((l, i) => {
        const re = /fontSize:\s*'?(\d+(?:\.\d+)?)(?:px)?'?/g
        let m
        while ((m = re.exec(l))) if (Number(m[1]) < 12) hits.push(`${rel}:${i + 1} fontSize ${m[1]}`)
        if (/font-size:\s*([89]|1[01])(\.\d+)?px/.test(l)) hits.push(`${rel}:${i + 1} font-size`)
        if (/fontFamily:\s*['"][^'"]*(system-ui|Helvetica|Arial|sans-serif|Segoe)/.test(l)) hits.push(`${rel}:${i + 1} fontFamily`)
      })
    }
    expect(hits).toEqual([])
  })
  test('estimating.css consumes the shared tokens (no cool grays, no 11px eyebrow)', () => {
    const est = read('app/components/estimating/estimating.css')
    expect(est).toContain('.nv-estimator { color: var(--nv-text-primary); --est-border: var(--nv-border); --est-muted: var(--nv-text-secondary); --est-surface: var(--nv-surface); }')
    expect(est).toContain('.est-eyebrow { color: var(--nv-orange-text); font-size: 12px;')
    expect(est).not.toMatch(/#111827|#e5e7eb|#6b7280|#9ca3af|#374151|#d1d5db|#f9fafb/)
    expect(est).not.toMatch(/--nv-[a-z0-9-]+\s*:/)
  })
})

describe('prompt127 C: dark pages are warm and light now', () => {
  const sign = read('app/sign/page.js')
  const setPw = read('app/set-password/page.js')
  const rootPage = read('app/page.js')
  const apply = read('app/apply/page.js')
  test('set-password / sign / root loader no longer use #0a0a0a / #141414 (or the other dark-era hexes)', () => {
    for (const src of [sign, setPw, rootPage]) expect(src).not.toMatch(/#0a0a0a|#141414|#0f0f0f|#f1f1f1|#ff6b6b|#4ade80|#2a2a2a/)
    expect(apply).not.toMatch(/#4ade80|#2a5a2a|'#444'|'#333'|#f1f1f1/)
  })
  test('page = warm page, card = panel recipe, input white + strong border, error red on red-bg', () => {
    expect(setPw).toContain("background: 'var(--nv-page)', padding: '1rem' }")
    expect(setPw).toContain("card: { width: '100%', maxWidth: '420px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: 'var(--nv-radius-panel)', padding: '2.5rem', boxShadow: 'var(--nv-shadow-panel)' }")
    expect(setPw).toContain("border: '1px solid var(--nv-border-strong)', borderRadius: '8px', fontSize: '14px', color: 'var(--nv-text-primary)'")
    expect(setPw).toContain("err: { background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', color: 'var(--nv-red)'")
    expect(setPw).toContain("btn: { width: '100%', padding: '13px', background: '#e8590c', color: 'white'")
    expect(rootPage).toContain("background: 'var(--nv-page)', color: 'var(--nv-text-secondary)', fontFamily: 'var(--nv-font)', fontSize: '14px' }}>Loading...</div>")
    expect(sign).toContain("      background: 'var(--nv-page)',\n      color: 'var(--nv-text-primary)',")
    expect(sign).toContain("      borderRadius: 'var(--nv-radius-panel)',\n      boxShadow: 'var(--nv-shadow-panel)',")
    expect(sign).toContain("color: 'var(--nv-red)', background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)'")
    for (const rel of ['app/login/page.js', 'app/register/page.js']) expect(read(rel)).toContain("borderRadius: 'var(--nv-radius-panel)', padding: '2.5rem', boxShadow: 'var(--nv-shadow-panel)' }")
  })
  test('app/sign: the contract document itself is untouched (srcDoc={docHtml})', () => {
    expect(sign).toContain('\n              srcDoc={docHtml}\n')
    expect(sign).toContain('sandbox="allow-same-origin"')
    expect(sign).toContain("const [docHtml, setDocHtml] = useState('')")
    expect(sign).toContain("setDocHtml(json.data.document_html || '')")
    expect((sign.match(/docHtml/g) || []).length).toBe(3) // same as origin: state, the guard, srcDoc
    // the frame chrome is a white panel with a warm border
    expect(sign).toContain("style={{ width: '100%', height: '600px', border: '1px solid var(--nv-border)', borderRadius: '8px', background: 'var(--nv-surface)', display: 'block' }}")
  })
})

describe('prompt127 C: status pills use the shared map', () => {
  const po = read('app/jobdetail/POInvoicesPanel.js')
  const submit = read('app/submit/page.js')
  const owner = read('app/owner/page.js')
  const field = read('app/field/page.js')
  const bid = read('app/bid/[id]/page.js')
  const sales = read('app/sales/page.js')
  const salesId = read('app/sales/[id]/page.js')

  test('POInvoicesPanel: PaymentBadge goes through statusTone / pillStyle / pillClassName; labels unchanged', () => {
    expect(po).toContain("import { statusTone, pillStyle, pillClassName } from '../components/statusTones'")
    expect(po).toContain('const tone = statusTone(status)')
    expect(po).toContain("return <span title={title} className={pillClassName(tone)} style={{ ...pillStyle(tone), whiteSpace: 'nowrap' }}>{STATUS_LABELS[status] || status}</span>")
    expect(po).not.toMatch(/STATUS_COLORS/)
    // the PO pay statuses on that panel map to the agreed tones
    expect(statusTone('ready_to_pay')).toBe('ready')
    expect(statusTone('paid')).toBe('paid')
    expect(statusTone('paid_by_owner')).toBe('paid')
    expect(statusTone('owner_to_pay')).toBe('funded')
    expect(statusTone('needs_approval')).toBe('pending')
    expect(statusTone('no_invoice')).toBe('neutral')
    expect(pillClassName(statusTone('paid_by_owner'))).toContain('nv-pill--paid')
    // label text still comes from lib/po-invoices and is unchanged
    const lib = read('lib/po-invoices.js')
    for (const l of ["ready_to_pay: 'Ready to pay'", "paid: 'Paid'", "owner_to_pay: 'Owner pays'", "paid_by_owner: 'Paid by owner'", "needs_approval: 'Needs approval'", "no_invoice: 'No invoice'"]) expect(lib).toContain(l)
    // Owner pays tag + note use the funded (blue) tokens; action buttons are tokens
    expect(po).toContain("payer === 'owner' ? 'var(--nv-st-funded-bg)'")
    expect(po).toContain("style={btn('var(--nv-red-bg)', 'var(--nv-red)', 'var(--nv-red-border)')}>Send back</button>")
    expect(po).not.toMatch(/#6d28d9|#f5f3ff|#ddd6fe|#16a34a|#dc2626|#1d4ed8/)
  })

  test('sub portal: billing / draw / RFI / punch chips', () => {
    expect(submit).toContain("import { statusTone, pillStyle, pillClassName } from '../components/statusTones'")
    expect(submit).toContain('...pillStyle(statusTone(status)),')
    expect(submit).toContain('<span style={s.badge(s2.status)} className={pillClassName(statusTone(s2.status))}>{s2.status}</span>')
    expect(submit).toContain("<span style={{ ...pillStyle(statusTone(sub.status)), fontWeight: '700' }} className={pillClassName(statusTone(sub.status))}>{sub.status}</span>")
    expect(submit).toContain("const rfiTone = statusTone(rfi.status === 'answered' ? 'approved' : rfi.status === 'open' ? 'pending' : rfi.status)")
    expect(submit).toContain('const punchTone = statusTone(item.status)')
    // navy sidebar stays navy with the orange active tick
    expect(submit).toContain("sidebar: { width: '220px', flexShrink: 0, background: '#1a2332'")
    expect(submit).toContain("color: active ? '#e8590c' : 'rgba(255,255,255,0.58)',")
  })

  test('owner: draws funded blue / paid solid via the shared map; RFI rows are light again', () => {
    expect(owner).toContain("import { statusTone, pillStyle, pillClassName } from '../components/statusTones'")
    expect(owner).toContain('return { ...pillStyle(ownerTone(status)),')
    expect(owner).toContain('<span style={statusBadge(d.status)} className={pillClassName(ownerTone(d.status))}>{d.status}</span>')
    expect(statusTone('funded')).toBe('funded')
    expect(owner).not.toContain("background: '#1a2332' }}>")
    expect(owner).not.toMatch(/#e6e8f0|#64748b|#f4f6f8/)
    expect(owner).toContain("sidebar: { width: '240px', flexShrink: 0, background: '#1a2332'")
  })

  test('owner: panel recipe, normal-case card titles and table headers', () => {
    const line = k => owner.split('\n').find(l => l.trimStart().startsWith(`${k}:`)) || ''
    for (const d of ["background: 'var(--nv-surface)'", "border: '1px solid var(--nv-border)'", "borderRadius: 'var(--nv-radius-panel)'", "padding: '20px 22px'", "boxShadow: 'var(--nv-shadow-panel)'", "marginBottom: '24px'"]) expect(line('card')).toContain(d)
    for (const k of ['cardTitle', 'th', 'statLabel', 'detailLabel']) expect([k, /uppercase|letterSpacing/.test(line(k))]).toEqual([k, false])
  })

  test('field: status chips via statusTone; row deletes are neutral until hover; tap targets kept', () => {
    expect(field).toContain("import { statusTone, pillStyle } from '../components/statusTones'")
    expect(field).toContain("...pillStyle(statusTone(st === 'received' || st === 'complete' || st === 'answered' ? 'approved' : st === 'open' || st === 'partial' ? 'pending' : st === 'delayed' ? 'rejected' : st)),")
    expect((field.match(/className="rx-row-del nv-del"/g) || []).length).toBe(5)
    expect((field.match(/className="nv-del"/g) || []).length).toBe(3)
    expect(field).toContain("minHeight: '44px', padding: 0 }}>×</button>")
  })

  test('bid / sales: pipeline statuses become soft pills only where they map', () => {
    expect(bid).toContain("const BID_TONE_ALIAS = { awarded: 'approved', won: 'approved', lost: 'rejected', sent: 'pending', open_rfi: 'pending', answered: 'approved', accepted: 'approved', question: 'pending', invited: 'neutral' }")
    expect(bid).toContain("badge:     (st) => ({ ...pillStyle(bidTone(st)),")
    for (const src of [sales, salesId]) {
      expect(src).toContain("const SALES_STAGE_TONE = { quoted: 'pending', contract_signed: 'approved', installed: 'approved', completed: 'approved', cancelled: 'rejected' }")
      expect(src).toMatch(/badge: +\(stage\) => \(\{ \.\.\.pillStyle\(salesStageTone\(stage\)\)/)
    }
    // special-order chip keeps a hex base because it is concatenated with alpha suffixes
    expect(salesId).toContain("background: statusColor + '18', color: statusColor, border: `1px solid ${statusColor}40`")
    expect(salesId).toMatch(/const statusColor = \{ pending: '#565a60', ordered: '#1d4ed8', confirmed: '#0e7490', received: '#166534', cancelled: '#b42318' \}/)
  })

  test('no uppercase / letter-spaced table headers on the Phase C pages', () => {
    for (const rel of PHASE_C_FILES) {
      const ths = read(rel).match(/<th\b[^>]*style=\{\{[^}]*\}\}/g) || []
      for (const t of ths) expect([rel, /textTransform: 'uppercase'|letterSpacing:/.test(t)]).toEqual([rel, false])
    }
    expect(read('app/sales/page.js').split('\n').find(l => l.trimStart().startsWith('th:'))).not.toMatch(/uppercase|letterSpacing/)
  })

  test('tab rows that can overflow on phones scroll inside .nv-tabrow', () => {
    expect(owner).toContain('<nav className="nv-tabrow" style={s.tabNav}>')
    expect(salesId).toContain('<nav className="nv-tabrow" style={s.tabNav}>')
    expect(read('app/components/estimating/EstimateWorkspace.js')).toContain('<div className="nv-tabrow" style={s.tabNav}>')
  })
})

describe('prompt127 C: hardcoded colors left on the converted files', () => {
  const parser = require('@babel/parser')
  const styleHexes = src => {
    const ast = parser.parse(src, { sourceType: 'module', plugins: ['jsx'] })
    const out = []
    const grab = s => { for (const h of s.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g) || []) out.push(h.toLowerCase()) }
    const walk = (node, inObj, inHtml) => {
      if (!node || typeof node.type !== 'string') return
      if (/Statement$|Declaration$/.test(node.type) && node.type !== 'ExportNamedDeclaration') inObj = false
      if (node.type === 'ObjectProperty') inObj = true
      if (node.type === 'TemplateLiteral' && node.quasis.some(q => q.value.raw.includes('<'))) inHtml = true
      if (inObj && !inHtml) {
        if (node.type === 'StringLiteral') grab(node.value)
        if (node.type === 'TemplateLiteral') node.quasis.forEach(q => grab(q.value.raw))
      }
      for (const k of Object.keys(node)) {
        if (k === 'loc' || k === 'leadingComments' || k === 'trailingComments') continue
        const v = node[k]
        if (Array.isArray(v)) v.forEach(x => walk(x, inObj, inHtml))
        else if (v && typeof v.type === 'string') walk(v, inObj, inHtml)
      }
    }
    walk(ast.program, false, false)
    return out
  }
  // Numbers left after Phase C. Only these categories remain: brand orange on primaries / active tabs / ticks
  // (#e8590c), white text on orange or dark buttons (#fff), the orange selection / chip tint family kept by hue
  // (#fff7ed / #fed7aa / #fdba74 / #ffedd5 / #fef3ee / #fffbf5), purple BD / bid / e-sign accents (#7e22ce family,
  // #7c3aed), the sales stage identity colors (indigo / purple / teal lookups), the navy rails (#1a2332 / #94a3b8),
  // the special-order chip's hex-alpha bases (sales/[id]), and the photo-overlay text on a dark scrim (field).
  const CEILING = {
    'app/field/page.js': 52,
    'app/field/FieldInspections.js': 2,
    'app/submit/page.js': 41,
    'app/components/SubCompanyPeople.js': 4,
    'app/owner/page.js': 8,
    'app/bid/[id]/page.js': 12,
    'app/components/bid/LevelingMatrix.js': 0,
    'app/sales/page.js': 24,
    'app/sales/[id]/page.js': 30,
    'app/sales/[id]/MbWorkflowPanel.js': 2,
    'app/sales/MbCommissionTabs.js': 2,
    'app/estimate/[id]/page.js': 0,
    'app/components/estimating/EstimateWorkspace.js': 12,
    'app/components/estimating/EstimatingWorkspace.js': 0,
    'app/components/estimating/EstimatorHome.js': 6,
    'app/components/estimating/LinkToJobPanel.js': 3,
    'app/login/page.js': 1,
    'app/register/page.js': 1,
    'app/apply/page.js': 7,
    'app/set-password/page.js': 1,
    'app/sign/page.js': 3,
    'app/portal/[token]/page.js': 4,
    'app/companycam/page.js': 1,
    'app/page.js': 0,
    'app/jobdetail/DailyReportForm.js': 3,
    'app/jobdetail/DailyReportExport.js': 1,
    'app/jobdetail/EditPOForm.js': 1,
    'app/jobdetail/NewPOForm.js': 2,
    'app/jobdetail/POInvoicesPanel.js': 2,
    'app/jobdetail/POPayerSelector.js': 3,
    'app/jobdetail/PaymentTypeSelector.js': 3,
    'app/jobdetail/JobPhotoPicker.js': 8,
    'app/jobdetail/LookaheadActivityModal.js': 0,
    'app/jobdetail/MeetingsTab.js': 5,
    'app/jobdetail/ReportVersionsModal.js': 0,
  }
  for (const [rel, max] of Object.entries(CEILING)) {
    test(`${rel}: <= ${max} hex literals in style objects; none of the old cool grays`, () => {
      const hex = styleHexes(read(rel))
      expect(hex.length).toBeLessThanOrEqual(max)
      for (const bad of ['#f4f6f8', '#6b7280', '#9ca3af', '#111827', '#e5e7eb']) expect([bad, hex.includes(bad)]).toEqual([bad, false])
    })
  }
})

describe('prompt127 C: print / PDF / email untouched; handlers unchanged across the app', () => {
  const SHA = {
    'app/print/subcontract/page.js': '2320e8101f1555d3f916db928a0d21e568838099bb6cdda76ea6bb1b801c959a',
    'lib/buildSubcontractHtml.js': 'd905db7324e9eba2c88eedaca709eaaf8581c380ef03a2d048c320bc8251da4e',
    'lib/residential-print.js': '518c920196ec93b184f2abb6cff6a4e7eab4dc0677e71226403b5605798e1fae',
    'lib/generate-estimate-pdf.js': '6cbd624cb54d1a16cfd47010e24528bd890abf80ee997a9b983d79ad5a7fd6e6',
    'lib/lookahead-print.js': '612328204722d8486b88c8ba4a08d0ae94922ca5e80d24129af56f5027b04ffb',
    'lib/lien-waiver.js': '577ecdea5d6594693e51419197ad3714c10afd11c5144b61aee5262693814209',
    'lib/daily-report-pdf.js': 'a7896884edc491c9e7e859a4794eebc6360e96a02dab618ec8f00d6b2c86b788',
    'lib/rfi-notify.js': 'b27be25f771777eb5c0bd050433dd36a235819abda786d0a1af9535e0cf1d2c7',
  }
  test('print sha256 unchanged', () => {
    for (const [rel, sha] of Object.entries(SHA)) expect([rel, crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex')]).toEqual([rel, sha])
  })

  // Every line of /workspace/portal-fixes/prompt127-baseline-handlers.txt (same word-boundary regex as the baseline script).
  const EV = /\bon(Click|DoubleClick|ContextMenu|Change|Input|Submit|KeyDown|KeyUp|KeyPress|Focus|Blur|Mouse[A-Za-z]*|Drag[A-Za-z]*|Drop|Error|Load|Paste|Copy|Cut|Scroll|Touch[A-Za-z]*|Pointer[A-Za-z]*|Wheel)=/g
  const BASE = {
    'app/admin/BotAccessPanel.js': 9, // prompt159: additional named keys
    'app/admin/page.js': 114,
    'app/apply/page.js': 24,
    'app/bid/[id]/page.js': 77,
    'app/companycam/page.js': 6,
    'app/components/ActionsMenu.js': 6,
    'app/components/CashOutlookCard.js': 7,
    'app/components/CompanyCamLinkBar.js': 10,
    'app/components/DevRoleSwitcher.js': 7,
    'app/components/ExpectedPayDateEditor.js': 5,
    'app/components/MobileTopBar.js': 2,
    'app/components/NotificationBell.js': 4,
    'app/components/OverageLinePicker.js': 2,
    'app/components/PreviewBanner.js': 1,
    'app/components/RfiCommentThread.js': 3,
    'app/components/SubCompanyPeople.js': 23,
    'app/components/bid/LevelingMatrix.js': 3,
    'app/components/estimating/EstimateWorkspace.js': 57,
    'app/components/estimating/EstimatingWorkspace.js': 17,
    'app/components/estimating/EstimatorHome.js': 5,
    'app/components/estimating/LinkToJobPanel.js': 12,
    'app/components/lookahead/LookaheadShared.js': 12,
    'app/dashboard/page.js': 567,
    'app/field/FieldInspections.js': 19,
    'app/field/page.js': 221,
    'app/jobdetail/DailyReportExport.js': 15,
    'app/jobdetail/DailyReportForm.js': 39,
    'app/jobdetail/EditPOForm.js': 16,
    'app/jobdetail/JobPhotoPicker.js': 12,
    'app/jobdetail/LookaheadActivityModal.js': 28,
    'app/jobdetail/MeetingsTab.js': 20,
    'app/jobdetail/NewPOForm.js': 16,
    'app/jobdetail/POInvoicesPanel.js': 16,
    'app/jobdetail/POPayerSelector.js': 1,
    'app/jobdetail/PaymentTypeSelector.js': 1,
    'app/jobdetail/ReportVersionsModal.js': 5,
    'app/jobdetail/page.js': 810, // prompt153: +1 onChange (State of organization input)
    'app/login/page.js': 4,
    'app/owner/page.js': 8,
    'app/portal/[token]/page.js': 3,
    'app/register/page.js': 12,
    // Prompt 138: +1 onClick (Mark ready to pay), +1 onChange (PO payment filter)
    'app/residentialjobdetail/page.js': 282,
    'app/sales/MbCommissionTabs.js': 11,
    'app/sales/[id]/MbWorkflowPanel.js': 17,
    'app/sales/[id]/page.js': 110,
    'app/sales/page.js': 38,
    'app/set-password/page.js': 6,
    'app/sign/page.js': 4,
    'app/submit/page.js': 98,
  }
  for (const [rel, n] of Object.entries(BASE)) test(`${rel}: ${n} handler attributes`, () => expect((read(rel).match(EV) || []).length).toBe(n))
  test('no other app/ file gained a handler attribute', () => {
    const extra = walkApp('app').filter(f => f.endsWith('.js') && !f.startsWith(path.join('app', 'api') + path.sep))
      .map(f => f.split(path.sep).join('/'))
      .filter(f => !(f in BASE) && (read(f).match(EV) || []).length > 0)
    expect(extra).toEqual([])
  })

  for (const rel of PHASE_C_FILES) {
    test(`${rel}: babel scope check`, () => {
      const out = execFileSync(process.execPath, [path.join(__dirname, 'helpers', 'scope-check.js'), path.join(ROOT, rel)], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
      expect(JSON.parse(out)).toEqual({ ok: true, hits: [] })
    })
  }
})
