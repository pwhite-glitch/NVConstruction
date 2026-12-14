// Prompt 124: show the budget line on billed / drawn direct costs (display only).
// Unit tests for dcBudgetLineDisplay, source checks on the DC rows that now show the chip,
// guards that prompt 110 / 111 / 112 UI is still in place, handler counts, and scope checks.
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
import { dcBudgetLineDisplay, NO_BUDGET_LINE, budgetTagText } from '../lib/budget-label'
import { buildDrawPackageHtml } from '../lib/residential-print'

const ROOT = path.join(__dirname, '..')
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const jd = read('app/jobdetail/page.js')
const rjd = read('app/residentialjobdetail/page.js')
const admin = read('app/admin/page.js')
const print = read('lib/residential-print.js')

const between = (text, startMarker, endMarker) => {
  const a = text.indexOf(startMarker)
  const b = text.indexOf(endMarker, a + startMarker.length)
  if (a < 0 || b < 0) throw new Error(`markers not found: ${startMarker} .. ${endMarker}`)
  return text.slice(a, b)
}

// ── helper ────────────────────────────────────────────────────────────────────
describe('dcBudgetLineDisplay', () => {
  test('null / undefined / empty item → No budget line', () => {
    expect(NO_BUDGET_LINE).toBe('No budget line')
    for (const item of [null, undefined, {}, { cost_code: '', description: '  ' }]) {
      expect(dcBudgetLineDisplay(item)).toEqual({ kind: 'none', text: 'No budget line', title: 'No budget line' })
    }
  })
  test('description only', () => {
    expect(dcBudgetLineDisplay({ description: 'Concrete' })).toEqual({ kind: 'line', text: 'Concrete', title: 'Concrete' })
  })
  test('cost code + description joined with " · "', () => {
    expect(dcBudgetLineDisplay({ cost_code: '03-300', description: 'Concrete' })).toEqual({ kind: 'line', text: '03-300 · Concrete', title: '03-300 · Concrete' })
  })
  test('long label truncates in text, full in title (budgetTagText)', () => {
    const item = { cost_code: '22/33', description: 'Site utilities: storm drain (inlets, JB, RCP) + water tap/service + sanitary sewer + gas service extension' }
    const d = dcBudgetLineDisplay(item)
    const full = `22/33 · ${item.description}`
    expect(d.kind).toBe('line')
    expect(d.title).toBe(full)
    expect(d.text.length).toBeLessThanOrEqual(80)
    expect(d.text.endsWith('…')).toBe(true)
    expect(d.text).toBe(budgetTagText(item).text)
  })
})

// ── commercial job page ──────────────────────────────────────────────────────
describe('commercial job page shows the DC budget line', () => {
  const helper = between(jd, 'const dcLineChip = (dc, extra) => {', 'const drawPickRow')
  test('shared chip uses the helper, neutral chip, title, truncating styles', () => {
    expect(jd).toMatch(/import \{[^}]*dcBudgetLineDisplay[^}]*\} from '\.\.\/\.\.\/lib\/budget-label'/)
    expect(helper).toContain('dcBudgetLineDisplay(')
    expect(helper).toContain("chipStyle('neutral')")
    expect(helper).toContain('title={d.title}')
    expect(helper).toContain('budgetTagStyle')
    expect(helper).toContain('budgetTagTextStyle')
    expect(helper).not.toMatch(/textTransform|⚠|var\(--nv-yellow\)/)
  })
  test('DC card header shows the chip; meta line no longer appends the description', () => {
    const card = between(jd, 'visibleCosts.map(c => {', 'View receipt')
    expect(card).toContain('{dcLineChip(c)}')
    expect(card).not.toContain('budgetLine.description')
  })
  test('Direct costs drawn (tagged) rows show the chip', () => {
    const tagged = between(jd, 'Direct costs drawn ({taggedCosts.length})', 'Add direct costs to this draw')
    expect(tagged).toContain('dcLineChip(dc')
    expect(tagged).toContain('payTag(directCostPaymentRoute(dc))')
    expect(tagged).toContain('remove_dc_ids: [dc.id]')
  })
  test('create-draw and add-to-draw DC lists show the lined chip or noLineTag', () => {
    const create = between(jd, 'Tag approved direct costs to this draw', 'will be tagged to this draw')
    const add = between(jd, 'Add direct costs to this draw', 'savingDrawCosts')
    for (const list of [create, add]) {
      expect(list).toContain('{hasLine(dc) ? dcLineChip(dc) : noLineTag()}')
      expect(list).toContain('disabled={!hasLine(dc)}')
      expect(list).toContain('title={hasLine(dc) ? undefined : NO_LINE_TIP}')
    }
  })
  test('G703 renderCostRow shows the chip; Draw / Undo and divider unchanged', () => {
    const row = between(jd, 'const renderCostRow = (c, i, list) => {', 'return <>')
    expect(row).toContain('dcLineChip(c')
    expect(row).toContain('undrawDirectCost(c.id)')
    expect(row).toContain('drawDirectCost(c.id, activeAia.id)')
    expect(row).toContain("'1px solid var(--nv-border-dim)'") // Prompt 127: the dark #2a1a3a divider became the warm border-dim token
    // PO rows above still use their own copy
    expect(jd).toContain('No budget line — pick one')
  })
  test('reimbursement invoice lines have a Budget line column from loaded directCosts', () => {
    const table = between(jd, '{/* Lines table */}', '</table>')
    expect(table).toContain('>Budget line</th>')
    expect(table).toContain('directCosts.find(x => x.id === l.direct_cost_id)')
    expect(table).toContain('dcLineChip(lineDc')
    expect(table).toContain('colSpan={5}')
    expect(table).not.toContain('colSpan={4}')
  })
})

// ── residential job page ─────────────────────────────────────────────────────
describe('residential job page shows the DC budget line', () => {
  test('helper imported and chip defined', () => {
    expect(rjd).toMatch(/import \{[^}]*dcBudgetLineDisplay[^}]*\} from '\.\.\/\.\.\/lib\/budget-label'/)
    const helper = between(rjd, 'const dcLineChip = (dc, extra) => {', 'function printDraw')
    expect(helper).toContain("chipStyle('neutral')")
    expect(helper).toContain('title={d.title}')
  })
  test('DC card header shows the chip; description append dropped; assign picker kept', () => {
    const card = between(rjd, 'visible.map(c => {', '{c.status === \'pending\' && (')
    expect(card).toContain('{dcLineChip(c)}')
    expect(card).not.toContain('budgetLine.description')
    expect(card).toContain('<option value="">Assign budget line</option>')
    expect(card).toContain('assignDCBudgetItem(c.id, e.target.value)')
  })
  test('draw package tagged Direct costs rows show the chip', () => {
    const tagged = between(rjd, 'No costs added to this draw.', 'Add direct costs</p>')
    expect(tagged).toContain('{dcLineChip(c)}')
    expect(tagged).toContain('removeCostFromDraw(c.id)')
  })
  test('Add direct costs list: lined chip, unlined chip and disable kept', () => {
    const add = between(rjd, 'Add direct costs</p>', 'saveDrawCosts(dr.id)')
    expect(add).toContain('{lined && dcLineChip(c)}')
    expect(add).toContain('>No budget line</span>}')
    expect(add).toContain('disabled={!lined}')
    expect(add).toContain("'Assign a budget line first'")
  })
  test('printDraw passes budgetItems to buildDrawPackageHtml', () => {
    const fn = between(rjd, 'function printDraw(dr) {', 'openHtml(')
    expect(fn).toContain('budgetItems,')
  })
})

// ── admin costs table ────────────────────────────────────────────────────────
describe('admin costs table Budget line cell', () => {
  test('unlined shows "No budget line" (muted) instead of an em dash', () => {
    const cell = admin.split('\n').find(l => l.includes('{c.budget_items ?'))
    expect(cell).toBeTruthy()
    // Prompt 127 B3: same neutral chip as the job pages (pillStyle('neutral'), 12px).
    expect(cell).toContain("<span style={{ ...pillStyle('neutral'), padding: '1px 7px', whiteSpace: 'nowrap' }}>No budget line</span>")
    expect(cell).not.toContain('>—</span>')
    expect(cell).toContain('{c.budget_items.cost_code} · ')
  })
})

// ── residential draw package print ───────────────────────────────────────────
describe('buildDrawPackageHtml Budget line column', () => {
  const html = buildDrawPackageHtml({
    job: { job_number: 'R-1' },
    draw: { draw_number: 2, title: 'Draw 2' },
    costs: [
      { description: 'Lumber', amount: 100, budget_item_id: 'b1' },
      { description: 'Coburns', amount: 50 },
      { description: 'Ghost', amount: 10, budget_item_id: 'missing' },
    ],
    budgetItems: [{ id: 'b1', cost_code: '06-100', description: 'Framing <&>' }],
  })
  test('header, label (escaped), No budget line, colspan', () => {
    expect(print).toContain('budgetItems = []')
    expect(html).toContain('<th>Description</th><th>Budget line</th><th>Date</th><th class="num">Amount</th>')
    expect(html).toContain('<td>06-100 · Framing &lt;&amp;&gt;</td>')
    expect((html.match(/<td>No budget line<\/td>/g) || []).length).toBe(2)
    expect(html).toContain('<td colspan="3">Direct Costs Total</td><td class="num">$160.00</td>')
  })
  test('works without budgetItems (older callers)', () => {
    const h = buildDrawPackageHtml({ job: {}, draw: { draw_number: 1 }, costs: [{ description: 'X', amount: 1, budget_item_id: 'b1' }] })
    expect(h).toContain('<td>No budget line</td>')
  })
})

// ── prompt 110 / 111 / 112 still present ─────────────────────────────────────
describe('prompts 110 / 111 / 112 UI untouched', () => {
  test('110: commercial assign + change selects, gated by canReview && !isReviewing', () => {
    expect(jd).toContain('{canReview && !c.budget_item_id && !isReviewing && (')
    expect(jd).toContain('{canReview && c.budget_item_id && !isReviewing && (')
    expect(jd).toContain('>Assign budget line</span>')
    expect(jd).toContain("title={c.drawn_application_id ? 'Drawn on pay app — Undo first' : undefined}")
    expect(jd).toContain('<option value="" disabled={!!dcBilledLockReason(c)}>— Unassigned —</option>')
  })
  test('111: NO_LINE_TIP, hasLine, noLineTag, pickedLined still in place', () => {
    expect(jd).toContain("const NO_LINE_TIP = 'Assign a budget line first'")
    expect(jd).toContain('const hasLine = x => !!x?.budget_item_id')
    expect(jd).toMatch(/const noLineTag = \(\) => \([\s\S]{0,200}>No budget line<\/span>/)
    expect(jd).toContain('const pickedLined = (ids, rows) =>')
    expect((jd.match(/noLineTag\(\)/g) || []).length).toBeGreaterThanOrEqual(6)
    expect(rjd).toContain('linedDrawCostIds()')
  })
  test('112: NoBudgetLinePill still used on billings in both pages', () => {
    expect((jd.match(/<NoBudgetLinePill warning=\{billingLineWarning\(b/g) || []).length).toBe(2)
    expect((rjd.match(/<NoBudgetLinePill warning=\{billingLineWarning\(b/g) || []).length).toBe(2)
    // DC chip never reuses the amber billing pill
    expect(between(jd, 'const dcLineChip', 'const drawPickRow')).not.toContain('NoBudgetLinePill')
  })
})

// ── handler counts (word-boundary `attr=` / `attr =`) ────────────────────────
describe('JSX event handlers unchanged', () => {
  const count = (text, keys) => {
    const out = {}
    for (const k of keys) out[k] = (text.match(new RegExp(`\\b${k}\\s*=`, 'g')) || []).length
    return out
  }
  const cases = [
    // Prompt 128: +2 onClick on each job page (closed PO Reopen + Delete).
    // Prompt153: +1 onChange (State of organization input).
    ['app/jobdetail/page.js', jd, 810, {
      onClick: 407, onChange: 370, onSubmit: 13, onKeyDown: 4, onFocus: 5, onBlur: 3,
      onMouseEnter: 1, onMouseLeave: 1, onDrop: 1, onDragOver: 1, onDragStart: 1, onDragEnd: 1, onDragLeave: 1, onError: 1,
    }],
    // Prompt 138: +1 onClick (Mark ready to pay), +1 onChange (PO payment filter)
    ['app/residentialjobdetail/page.js', rjd, 282, { onClick: 166, onChange: 113, onSubmit: 2, onKeyDown: 1 }],
    // Prompt 123 (stacked underneath) added 2 onClick handlers, so admin is 114, not the 112 of 1a57fa7.
    ['app/admin/page.js', admin, 114, { onClick: 55, onChange: 57, onSubmit: 2 }],
  ]
  test.each(cases)('%s', (rel, text, total, before) => {
    const after = count(text, Object.keys(before))
    expect(after).toEqual(before)
    expect(Object.values(after).reduce((a, n) => a + n, 0)).toBe(total)
  })
})

// ── scope check (116d) ───────────────────────────────────────────────────────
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
  for (const m of text.matchAll(/style=\{([A-Za-z_$][A-Za-z0-9_$]*)\}/g)) {
    const name = m[1]
    if (imported.has(name)) continue
    if (new RegExp(`(?:const|let|var|function)\\s+${name.replace(/\$/g, '\\$')}\\b`).test(text)) continue
    if (new RegExp(`[({,]\\s*${name.replace(/\$/g, '\\$')}\\s*[,})=]`).test(text)) continue // destructured param/binding
    hits.push(`${name} (line ${text.slice(0, m.index).split('\n').length})`)
  }
  return hits
}

describe('no unbound identifiers on touched pages', () => {
  test.each(['app/jobdetail/page.js', 'app/residentialjobdetail/page.js', 'app/admin/page.js'])('%s', rel => {
    expect(babelScopeCheck(rel)).toEqual({ ok: true, hits: [] })
    expect(undefinedStyleConsts(read(rel))).toEqual([])
  })
})
