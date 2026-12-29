/**
 * Prompt 157 — a $0 budget line is a real budget line: it can be added, imported, edited,
 * resaved and displayed. Page functions and JSX expressions are extracted from source and
 * executed; the API runs on the in-memory DB. No network calls.
 */
const fs = require('fs')
const path = require('path')
const { mockState, resetMockState } = require('./helpers/mock-db')
jest.mock('@supabase/supabase-js', () => require('./helpers/mock-db').supabaseModule)
jest.mock('../lib/server-auth', () => {
  const { mockState } = require('./helpers/mock-db')
  return { requireAuth: async () => mockState.auth, requirePM: async () => mockState.auth, isPM: () => true }
})

const budgetApiRoute = require('../app/api/budget-items/route')
const { parseBudgetCsv, toInsertRows } = require('../lib/budget-csv')
const { mapEstimateLinesToBudget } = require('../lib/estimate-to-job')
const { jobEacSummary } = require('../lib/eac-forecast')
const { billingLineWarning } = require('../lib/contract-billing')

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
const COM = read('app/jobdetail/page.js')
const RES = read('app/residentialjobdetail/page.js')
const DASH = read('app/dashboard/page.js')
const PARSE = read('app/api/parse-estimate/route.js')

const realFetch = global.fetch
beforeAll(() => { global.fetch = () => { throw new Error('network call in test') } })
afterAll(() => { global.fetch = realFetch })

// ── source extraction ────────────────────────────────────────────────────────
// Text after `start` up to `end`; `from` anchors the search. Throws when not found.
function between(src, start, end, from = null) {
  const base = from ? src.indexOf(from) : 0
  if (base < 0) throw new Error(`not found: ${from}`)
  const i = src.indexOf(start, base)
  if (i < 0) throw new Error(`not found: ${start}`)
  const j = src.indexOf(end, i + start.length)
  if (j < 0) throw new Error(`not found: ${end}`)
  return src.slice(i + start.length, j)
}
// The {…} group opening at src[open], without its outer braces.
function group(src, open) {
  let depth = 0
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}' && --depth === 0) return src.slice(open + 1, i)
  }
  throw new Error('unbalanced braces')
}
const evaluate = (expr, ctx) => new Function(...Object.keys(ctx), `return (${expr})`)(...Object.values(ctx))
// JSX children made only of text and {expressions} → the text React would show.
function jsxText(body, ctx) {
  let out = ''
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== '{') { out += body[i]; continue }
    const expr = group(body, i)
    const v = evaluate(expr, ctx)
    if (v !== null && v !== undefined && typeof v !== 'boolean') out += v
    i += expr.length + 1
  }
  return out.trim()
}
// A page-level async function, bound to ctx. Any setX(...) it calls that ctx lacks is a no-op.
function pageFn(src, name, ctx) {
  const start = src.indexOf(`  async function ${name}(`)
  if (start < 0) throw new Error(`not found: ${name}`)
  const body = src.slice(start, src.indexOf('\n  }\n', start) + 4)
  const budgetNum = src.split('\n').find(l => l.includes('const budgetNum ='))
  const all = { ...ctx }
  for (const m of body.matchAll(/\b(set[A-Z]\w*)\(/g)) if (!(m[1] in all)) all[m[1]] = () => {}
  return new Function(...Object.keys(all), `${budgetNum}\n${body}\nreturn ${name}`)(...Object.values(all))
}

const supabaseStub = { from: () => { const q = { select: () => q, eq: () => q, is: () => q, in: () => q, limit: async () => ({ data: [] }) }; return q } }

// Runs one of the four manual save functions; returns what it sent and the errors it showed.
const FORMS = {
  'commercial add': { src: COM, fn: 'saveBudgetItem', form: 'budgetItemForm', arg: { preventDefault() {} }, method: 'POST', error: 'Enter a valid internal budget amount.' },
  'commercial edit': { src: COM, fn: 'updateBudgetItem', form: 'editBudgetForm', arg: { preventDefault() {} }, method: 'PUT', error: 'Enter a valid internal budget amount.' },
  'residential add': { src: RES, fn: 'addBudgetItem', form: 'newBudget', arg: undefined, method: 'POST', error: 'Enter a valid Cost amount.' },
  'residential edit': { src: RES, fn: 'saveBudgetEdit', form: 'editBudgetForm', arg: 'b1', method: 'PUT', error: 'Enter a valid Cost amount.' },
}
async function save(which, form) {
  const f = FORMS[which]
  const sent = [], errors = []
  await pageFn(f.src, f.fn, {
    id: 'job-1', editingBudgetItem: 'b1', emptyBudgetItem: {}, budgetItems: [{ id: 'b1', owner_amount: null }], supabase: supabaseStub,
    [f.form]: { description: 'Allowance', cost_code: '', budget_amount: '', owner_amount: '', ...form },
    budgetApi: async (method, payload) => { sent.push({ method, row: payload.fields || payload }); return { ok: true, data: {} } },
    setBudgetError: e => errors.push(e), loadBudgetItems: async () => {}, loadBudget: async () => {},
  })(f.arg)
  return { sent, errors }
}
const names = Object.keys(FORMS)

// ── 1–2. manual add / edit ───────────────────────────────────────────────────
describe.each(names)('%s', which => {
  test.each(['0', '0.00', 0])('budget %p sends numeric 0', async v => {
    const { sent, errors } = await save(which, { budget_amount: v })
    expect(errors).toEqual([])
    expect(sent).toHaveLength(1)
    expect(sent[0].method).toBe(FORMS[which].method)
    expect(sent[0].row.budget_amount).toBe(0)
    expect(sent[0].row.owner_amount).toBeNull()
  })

  test('owner "0" sends 0, blank owner sends null', async () => {
    expect((await save(which, { budget_amount: '100', owner_amount: '0' })).sent[0].row).toMatchObject({ budget_amount: 100, owner_amount: 0 })
    expect((await save(which, { budget_amount: '0', owner_amount: '' })).sent[0].row).toMatchObject({ budget_amount: 0, owner_amount: null })
  })

  test('positive and negative amounts still save', async () => {
    expect((await save(which, { budget_amount: '1250.50', owner_amount: '1500' })).sent[0].row).toMatchObject({ budget_amount: 1250.5, owner_amount: 1500 })
    expect((await save(which, { budget_amount: '-500' })).sent[0].row.budget_amount).toBe(-500)
  })

  test('blank and invalid budget amounts send nothing', async () => {
    const blank = await save(which, { budget_amount: '' })
    expect(blank.sent).toEqual([])
    expect(blank.errors).toEqual(which === 'residential add' ? [] : [FORMS[which].error])
    const bad = await save(which, { budget_amount: 'abc' })
    expect(bad.sent).toEqual([])
    expect(bad.errors).toEqual([FORMS[which].error])
  })
})

// ── 3. commercial Edit: click → inputs → save ────────────────────────────────
describe('commercial Edit form', () => {
  function clickEdit(item) {
    const marker = 'onClick={() => { setEditingBudgetItem(item.id);'
    const handler = group(COM, COM.indexOf(marker) + 'onClick='.length)
    let form = null
    evaluate(handler, { item, setEditingBudgetItem: () => {}, setShowAddBudgetItem: () => {}, setEditBudgetForm: f => { form = f } })()
    return form
  }
  const inputValue = (label, editBudgetForm) => {
    const at = COM.indexOf(`<label style={s.label}>${label}</label>`, COM.indexOf('<form onSubmit={updateBudgetItem}'))
    return evaluate(group(COM, COM.indexOf('value={', at) + 'value='.length), { editBudgetForm })
  }
  const item = over => ({ id: 'b1', cost_code: '01', description: 'Allowance', budget_amount: 100, owner_amount: null, ...over })

  test('a $0 line shows 0 in the required Internal budget input and saves', async () => {
    const form = clickEdit(item({ budget_amount: 0 }))
    expect(form.budget_amount).toBe(0)
    expect(inputValue('Internal budget', form)).toBe(0)
    const { sent, errors } = await save('commercial edit', { ...form, description: 'Renamed' })
    expect(errors).toEqual([])
    expect(sent[0].row).toEqual({ cost_code: '01', description: 'Renamed', budget_amount: 0, owner_amount: null })
  })

  test('an Owner SOV of 0 shows 0 and survives saving another field', async () => {
    const form = clickEdit(item({ owner_amount: 0 }))
    expect(form.owner_amount).toBe(0)
    expect(inputValue('Owner SOV amount', form)).toBe(0)
    const { sent } = await save('commercial edit', { ...form, description: 'Renamed' })
    expect(sent[0].row).toMatchObject({ description: 'Renamed', budget_amount: 100, owner_amount: 0 })
  })

  test('a null Owner SOV stays blank and saves null', async () => {
    const form = clickEdit(item())
    expect(inputValue('Owner SOV amount', form)).toBe('')
    expect(inputValue('Internal budget', form)).toBe(100)
    expect((await save('commercial edit', form)).sent[0].row.owner_amount).toBeNull()
  })

  test('a cleared or missing budget renders blank, not 0', () => {
    expect(inputValue('Internal budget', { budget_amount: '' })).toBe('')
    expect(inputValue('Internal budget', {})).toBe('')
  })
})

// ── 4. commercial row display ────────────────────────────────────────────────
describe('commercial budget row', () => {
  function row(item) {
    const anchor = "const cosByBudgetItem = {}"
    const ownerAmt = evaluate(between(COM, 'const ownerAmt = ', '\n', anchor), { item })
    const markup = evaluate(between(COM, 'const markup = ', '\n', anchor), { item, ownerAmt })
    const ctx = { item, ownerAmt, markup }
    const cell = "<div style={{ ...s.moneyCell(), fontSize: '14px' }}>"
    const markupLine = COM.slice(COM.indexOf(anchor)).split('\n').find(l => l.includes('{markup !== 0 '))
    const [, cond, text] = /^\s*\{(.+?) && <div style=\{\{.*?\}\}>(.*)<\/div>\}$/.exec(markupLine)
    return {
      internal: jsxText('$' + between(COM, `${cell}$`, '</div>', anchor), ctx),
      owner: jsxText('${ownerAmt' + between(COM, `${cell}$\{ownerAmt`, '</div>', anchor), ctx),
      pct: evaluate(cond, ctx) ? jsxText(text, ctx) : '',
    }
  }

  test('$0 internal with no owner amount shows $0 twice and no percentage', () => {
    expect(row({ budget_amount: 0, owner_amount: null })).toEqual({ internal: '$0', owner: '$0', pct: '' })
  })
  test.each([[0, 100, '$100'], ['0.00', 100, '$100'], [0, -100, '$-100']])('internal %p with Owner SOV %p never shows Infinity', (budget_amount, owner_amount, owner) => {
    expect(row({ budget_amount, owner_amount })).toEqual({ internal: '$0', owner, pct: '' })
  })
  test('nonzero budgets keep their percentage', () => {
    expect(row({ budget_amount: 1000, owner_amount: 1200 })).toEqual({ internal: '$1,000', owner: '$1,200', pct: '+20.0%' })
    expect(row({ budget_amount: 1000, owner_amount: 900 }).pct).toBe('-10.0%')
    expect(row({ budget_amount: 100, owner_amount: 0 })).toEqual({ internal: '$100', owner: '$0', pct: '-100.0%' })
    expect(row({ budget_amount: 1000, owner_amount: 1000 }).pct).toBe('')
  })
})

// ── 5. /api/budget-items ─────────────────────────────────────────────────────
describe('/api/budget-items', () => {
  const call = async (method, body) => {
    const r = await budgetApiRoute[method](new Request('http://x/api/budget-items', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))
    return { status: r.status, body: await r.json() }
  }
  const line = id => mockState.db.budget_items.find(b => b.id === id)
  beforeEach(() => {
    resetMockState({
      jobs: [{ id: 'job-1' }],
      budget_items: [
        { id: 'b1', job_id: 'job-1', description: 'Site', budget_amount: 1000, owner_amount: 1200 },
        { id: 'b0', job_id: 'job-1', description: 'Zero', budget_amount: 0, owner_amount: null },
      ],
    })
    mockState.auth = { userId: 'u1', role: 'principal', error: null }
  })

  test('POST inserts one zero line', async () => {
    expect(await call('POST', { job_id: 'job-1', description: 'Allowance', budget_amount: 0, owner_amount: 0 })).toEqual({ status: 200, body: { ok: true, inserted: 1 } })
    expect(mockState.db.budget_items.find(b => b.description === 'Allowance')).toMatchObject({ budget_amount: 0, owner_amount: 0 })
  })
  test('POST keeps zero lines in a batch', async () => {
    const r = await call('POST', [
      { job_id: 'job-1', description: 'A', budget_amount: 0 },
      { job_id: 'job-1', description: 'B', budget_amount: 50 },
    ])
    expect(r.body).toEqual({ ok: true, inserted: 2 })
    expect(mockState.db.budget_items.filter(b => ['A', 'B'].includes(b.description)).map(b => b.budget_amount)).toEqual([0, 50])
  })
  test('PUT changes a line to 0 and a zero line to a positive amount', async () => {
    expect((await call('PUT', { id: 'b1', fields: { budget_amount: 0, owner_amount: 0 } })).status).toBe(200)
    expect(line('b1')).toMatchObject({ budget_amount: 0, owner_amount: 0 })
    expect((await call('PUT', { id: 'b0', fields: { budget_amount: 75 } })).status).toBe(200)
    expect(line('b0').budget_amount).toBe(75)
  })
  // NaN has no JSON form: it reaches the server as null.
  test.each([['missing', undefined], ['null', null], ['NaN', NaN], ['blank text', '']])('%s budget amount is rejected', async (_, budget_amount) => {
    expect((await call('POST', { job_id: 'job-1', description: 'X', budget_amount })).status).toBe(400)
    expect((await call('PUT', { id: 'b1', fields: { budget_amount } })).status).toBe(400)
    expect(mockState.calls).toEqual([])
    expect(line('b1').budget_amount).toBe(1000)
  })
})

// ── 6. AI estimate import ────────────────────────────────────────────────────
describe('AI estimate import', () => {
  const validate = items => evaluate(between(PARSE, 'const validated = ', '\n\n    return Response.json({ items: validated })'), { items })

  test('zero and positive amounts are kept', () => {
    expect(validate([
      { description: 'Permits', amount: 0, section: 'Pre-Construction Costs' },
      { description: 'Plans', amount: 2000.005, section: 'Pre-Construction Costs' },
    ])).toEqual([
      { description: 'Permits', amount: 0, section: 'Pre-Construction Costs' },
      { description: 'Plans', amount: 2000.01, section: 'Pre-Construction Costs' },
    ])
  })
  test.each([['negative', -1], ['missing', undefined], ['null', null], ['text', '0'], ['NaN', NaN], ['Infinity', Infinity], ['-Infinity', -Infinity]])('%s amount is dropped', (_, amount) => {
    expect(validate([{ description: 'X', amount }])).toEqual([])
  })
  test('items without a text description are dropped', () => {
    expect(validate([null, { amount: 0 }, { description: 5, amount: 0 }])).toEqual([])
  })
  test('the prompt asks for explicit $0 items and skips headings and totals', () => {
    const prompt = between(PARSE, 'text: `', '`,')
    expect(prompt).toContain('This is a construction estimate sheet. Extract every budget line item that has a dollar amount greater than zero or an explicit dollar amount of zero. Include line items explicitly listed as $0. Skip section headings, subtotals, totals, and line items that have no dollar amount.')
    expect(prompt).toContain('(use Estimated Cost column; if blank/zero and the Allowance column has a value, use Allowance column; if the item is listed as zero and has no Allowance, use 0)')
  })

  test('residential import saves a selected zero item as 0', async () => {
    const posts = []
    await pageFn(RES, 'importSelectedItems', {
      id: 'job-1', selectedImportIds: new Set([0, 2]), loadBudget: async () => {},
      parsedItems: [{ description: 'Permits', amount: 0, section: 'Pre' }, { description: 'Skipped', amount: 9 }, { description: 'Plans', amount: 2000, section: '' }],
      fetch: async (url, opts) => { posts.push({ url, method: opts.method, body: JSON.parse(opts.body) }); return { ok: true, json: async () => ({ ok: true }) } },
    })()
    expect(posts).toEqual([{ url: '/api/budget-items', method: 'POST', body: [
      { job_id: 'job-1', description: 'Permits', budget_amount: 0, cost_code: 'Pre' },
      { job_id: 'job-1', description: 'Plans', budget_amount: 2000, cost_code: null },
    ] }])
  })
})

// ── 7. CSV and estimate conversion ───────────────────────────────────────────
describe('CSV import and estimate conversion', () => {
  test('CSV keeps zero amounts and an explicit zero owner amount', () => {
    const p = parseBudgetCsv('cost_code,description,budget_amount,owner_amount\n01,Permits,0,\n02,Fees,$0.00,0\n03,Site,100,0')
    expect(p.invalid).toEqual([])
    expect(toInsertRows(p.valid, 'job-1').map(r => [r.description, r.budget_amount, r.owner_amount])).toEqual([['Permits', 0, null], ['Fees', 0, 0], ['Site', 100, 0]])
  })
  test('CSV blank amount is still an error', () => {
    const p = parseBudgetCsv('01,Permits,')
    expect(p.valid).toEqual([])
    expect(p.invalid[0].errors).toEqual(['Budget amount is missing'])
  })
  test('estimate conversion keeps zero lines', () => {
    const rows = mapEstimateLinesToBudget({ markup_pct: 10 }, [
      { description: 'Permits', amount: 0, sort_order: 0 },
      { description: 'Site', amount: 100, sort_order: 1 },
    ])
    expect(rows.map(r => [r.description, r.budget_amount, r.owner_amount])).toEqual([['Permits', 0, 0], ['Site', 100, 110]])
  })
})

// ── 8. a zero line is an existing line ───────────────────────────────────────
describe('a zero line counts as an existing budget line', () => {
  test('jobEacSummary returns its row', () => {
    const { rows, totals } = jobEacSummary({ items: [{ id: 'b0', description: 'Permits', budget_amount: 0, owner_amount: null }] })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ budget: 0, revenue: 0, eac: 0, variance: 0 })
    expect(rows[0].item.id).toBe('b0')
    expect(totals.budget).toBe(0)
  })
  test('billingLineWarning is silent for a subcontract on it, and still warns with no line', () => {
    const submission = { id: 's1', status: 'approved', amount_billed: 50 }
    const alloc = { bySubmission: { s1: { contractAmounts: { c1: 50 } } } }
    const contract = { id: 'c1', vendor_name: 'Acme', budget_item_id: 'b0', budget_allocations: null }
    for (const mode of ['commercial', 'residential']) {
      expect(billingLineWarning(submission, { contracts: [contract], alloc, mode })).toBe('')
      expect(billingLineWarning(submission, { contracts: [{ ...contract, budget_item_id: null }], alloc, mode })).toMatch(/has no budget line/)
    }
  })
})

// ── 9. dashboard picker ──────────────────────────────────────────────────────
describe('dashboard budget line picker', () => {
  const label = b => jsxText(between(DASH, '<option key={b.id} value={b.id}>', '</option>', '{allocBudgetItems.map(b => ('), { b })
  test.each([
    [0, '01 — Permits ($0)'],
    ['0.00', '01 — Permits ($0)'],
    [12500, '01 — Permits ($12,500)'],
    [-500, '01 — Permits ($-500)'],
    [null, '01 — Permits'],
    [undefined, '01 — Permits'],
    ['', '01 — Permits'],
  ])('budget_amount %p', (budget_amount, text) => {
    expect(label({ id: 'b1', cost_code: '01', description: 'Permits', budget_amount })).toBe(text)
  })
})
