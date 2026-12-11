/**
 * Prompt 143a: Bot API estimator endpoints (/api/bot/v1/estimates…).
 * - writes only for the partners' (Owner) bots, via lib/bot-owners.js (login email → partner);
 * - role pm|principal|apm for reads and writes, checked before any owner lookup;
 * - whitelists, locks (won / accepted / converted), compare-and-swap on estimates.updated_at,
 *   bump-before-write for line items, one change_log row per created item / changed field.
 * mock-db stands in for Supabase (the bot's RLS client and the service role); getUserById is a
 * jest.fn, so nothing live is touched.
 */
import fs from 'fs'
import path from 'path'
import { describe, test, expect, beforeAll, beforeEach, afterEach, jest } from '@jest/globals'

const { mockState, resetMockState, supabaseModule } = require('./helpers/mock-db')

jest.mock('@supabase/supabase-js', () => require('./helpers/mock-db').supabaseModule)
jest.mock('../lib/bot-auth', () => ({
  requireBotKey: async () => {
    const { mockState } = require('./helpers/mock-db')
    return { bot: { id: 'bot1', full_name: 'Portal Bot', keyId: 'k1' }, supabase: mockState.botClient, error: null }
  },
}))

const { PARTNER_IDS, partnerBot } = require('../lib/partners')
const { clearBotOwnerCache } = require('../lib/bot-owners')
const { BOT_API_ENDPOINTS } = require('../lib/bot-api')
const { estimateBreakdown } = require('../lib/calc-total')
const estimates = require('../app/api/bot/v1/estimates/route')
const estimate = require('../app/api/bot/v1/estimates/[id]/route')
const lineItems = require('../app/api/bot/v1/estimates/[id]/line-items/route')
const lineItem = require('../app/api/bot/v1/estimates/[id]/line-items/[lineId]/route')
const catchAll = require('../app/api/bot/v1/[...path]/route')

// The bot's client: mock-db wrapped so every builder call is recorded per from().
// mock-db has no .like(); it is served by mock-db's .ilike() (same LIKE wildcards).
let qlog = []
function recordingClient(base) {
  return {
    ...base,
    from(table) {
      const entry = { table, calls: [] }
      qlog.push(entry)
      const q = base.from(table)
      const proxy = new Proxy(q, {
        get(target, prop) {
          if (prop === 'then') return target.then
          const fn = prop === 'like' ? target.ilike : target[prop]
          if (typeof fn !== 'function') return fn
          return (...args) => {
            entry.calls.push([prop, ...args])
            const r = fn(...args)
            return r === target ? proxy : r
          }
        },
      })
      return proxy
    },
  }
}

const YEAR = new Date().getFullYear()
const T1 = '2026-12-01T10:00:00.123456+00:00'
const T2 = '2026-12-02T09:00:00+00:00'
const PEYTON_BOT = partnerBot([...PARTNER_IDS][0]).email

let lookups
let lookupImpl
const setEmail = (email) => { lookupImpl = async (id) => ({ data: { user: { id, email } }, error: null }) }
const setRole = (role) => { mockState.db.profiles.find(p => p.id === 'bot1').role = role }

function seed() {
  resetMockState({
    profiles: [{ id: 'bot1', full_name: 'Portal Bot', role: 'pm', is_bot: true }],
    estimates: [
      { id: 'E1', estimate_number: `EST-${YEAR}-041`, project_name: 'Main St TI', status: 'estimating', job_id: null, taxable: true, tax_rate: 8.25, markup_pct: 10, markup_flat: 500, notes: 'old', owner_name: 'Pat', updated_at: T1, created_by: 'p1', created_at: '2026-11-01T00:00:00Z' },
      { id: 'E2', estimate_number: `EST-${YEAR}-040`, project_name: 'Other Job', status: 'lead', job_id: null, updated_at: T2, created_by: 'p1', created_at: '2026-10-01T00:00:00Z' },
      { id: 'EJ', estimate_number: `EST-${YEAR}-039`, project_name: 'Converted', status: 'estimating', job_id: 'job-9', updated_at: T1 },
      { id: 'EW', estimate_number: `EST-${YEAR}-038`, project_name: 'Won one', status: 'won', job_id: null, updated_at: T1 },
      { id: 'EA', estimate_number: `EST-${YEAR}-037`, project_name: 'Accepted', status: 'accepted', job_id: null, updated_at: T1 },
    ],
    estimate_line_items: [
      { id: 'L1', estimate_id: 'E1', description: 'Framing', amount: 1000, sort_order: 4, apply_markup: true, markup_pct: null, markup_flat: null, scope: null },
      { id: 'L2', estimate_id: 'E1', description: 'Electrical', amount: 2000, sort_order: 1, apply_markup: true, markup_pct: 20, markup_flat: 50, scope: 'Div 26' },
      { id: 'LJ', estimate_id: 'EJ', description: 'Locked', amount: 10, sort_order: 0 },
      { id: 'LW', estimate_id: 'EW', description: 'Locked', amount: 10, sort_order: 0 },
      { id: 'LA', estimate_id: 'EA', description: 'Locked', amount: 10, sort_order: 0 },
    ],
    change_log: [],
  })
  qlog = []
  mockState.botClient = recordingClient(supabaseModule.createClient())
}

beforeAll(() => {
  // The service-role client bot-owners creates is mock-db's; its getUserById is ours.
  supabaseModule.createClient().auth.admin.getUserById = (id) => { lookups.push(id); return lookupImpl(id) }
})

beforeEach(() => {
  seed()
  clearBotOwnerCache()
  lookups = []
  setEmail(PEYTON_BOT)
  jest.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())

const req = (url, method, body) => new Request(`http://x/api/bot/v1${url}`, {
  method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer nvb_test' },
  ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
})
const ctx = (id, lineId) => ({ params: { id, lineId } })
const createEst = (body) => estimates.POST(req('/estimates', 'POST', body))
const patchEst = (id, body) => estimate.PATCH(req(`/estimates/${id}`, 'PATCH', body), ctx(id))
const postLines = (id, body) => lineItems.POST(req(`/estimates/${id}/line-items`, 'POST', body), ctx(id))
const patchLine = (id, lineId, body) => lineItem.PATCH(req(`/estimates/${id}/line-items/${lineId}`, 'PATCH', body), ctx(id, lineId))
const listEst = (qs = '') => estimates.GET(req(`/estimates${qs}`, 'GET'))
const getEst = (id) => estimate.GET(req(`/estimates/${id}`, 'GET'), ctx(id))
const listLines = (id, qs = '') => lineItems.GET(req(`/estimates/${id}/line-items${qs}`, 'GET'), ctx(id))

const dataWrites = () => mockState.calls.filter(c => ['estimates', 'estimate_line_items'].includes(c.table))
const logRows = () => mockState.db.change_log
const est = (id) => mockState.db.estimates.find(e => e.id === id)
const line = (id) => mockState.db.estimate_line_items.find(l => l.id === id)

// The four writes, each with a body that would succeed for a partner bot
const allWrites = () => [
  ['POST /estimates', () => createEst({ project_name: 'New' })],
  ['PATCH /estimates/E1', () => patchEst('E1', { expected_updated_at: T1, notes: 'n' })],
  ['POST line-items', () => postLines('E1', { expected_updated_at: T1, items: [{ description: 'A' }] })],
  ['PATCH line-item', () => patchLine('E1', 'L1', { expected_updated_at: T1, amount: 5 })],
]

describe('owner guard (test 2)', () => {
  test('each partner bot email (any case, spaces trimmed) may write', async () => {
    for (const id of PARTNER_IDS) {
      seed(); clearBotOwnerCache()
      setEmail(`  ${partnerBot(id).email.toUpperCase()}  `)
      const res = await createEst({ project_name: 'Ok' })
      expect([id, res.status]).toEqual([id, 201])
    }
    // and all four writes pass for a partner bot
    for (const [name, run] of allWrites()) {
      seed()
      const res = await run()
      expect([name, res.status]).toEqual([name, name.startsWith('POST') ? 201 : 200])
    }
  })

  test('non-partner bot, non-bot domain, null email → 403 owner_only on every write, nothing written', async () => {
    const local = PEYTON_BOT.split('@')[0]
    for (const email of ['bot-estimating@bots.nv.construction', `${local}@example.com`, null]) {
      for (const [name, run] of allWrites()) {
        seed(); clearBotOwnerCache(); setEmail(email)
        const res = await run()
        expect([email, name, res.status]).toEqual([email, name, 403])
        expect(await res.json()).toEqual({ error: 'Estimate changes through the Bot API are limited to the partners\' (Owner) bots.', code: 'owner_only' })
        expect(dataWrites()).toEqual([])
        expect(qlog.some(e => e.calls.some(c => ['insert', 'update', 'upsert', 'delete'].includes(c[0])))).toBe(false)
      }
    }
  })

  test('getUserById error or throw → 503 owner_lookup_failed, nothing written', async () => {
    for (const impl of [async () => ({ data: { user: null }, error: { message: 'auth down' } }), async () => { throw new Error('network') }]) {
      for (const [name, run] of allWrites()) {
        seed(); clearBotOwnerCache(); lookupImpl = impl
        const res = await run()
        expect([name, res.status]).toEqual([name, 503])
        expect(await res.json()).toEqual({ error: 'Could not confirm which partner this bot belongs to.', code: 'owner_lookup_failed' })
        expect(dataWrites()).toEqual([])
      }
    }
  })

  test('the same non-partner bot gets 200 on all three GETs (no owner lookup for reads)', async () => {
    setEmail('bot-estimating@bots.nv.construction')
    expect((await listEst()).status).toBe(200)
    expect((await getEst('E1')).status).toBe(200)
    expect((await listLines('E1')).status).toBe(200)
    expect(lookups).toEqual([])
  })

  test('cache: a second write within 10 minutes does not look the bot up again', async () => {
    expect((await createEst({ project_name: 'One' })).status).toBe(201)
    expect((await createEst({ project_name: 'Two' })).status).toBe(201)
    expect(lookups).toEqual(['bot1'])
  })

  test('a failed lookup is not cached', async () => {
    lookupImpl = async () => { throw new Error('flaky') }
    expect((await createEst({ project_name: 'One' })).status).toBe(503)
    setEmail(PEYTON_BOT)
    expect((await createEst({ project_name: 'Two' })).status).toBe(201)
    expect(lookups).toEqual(['bot1', 'bot1'])
  })
})

describe('role (test 4)', () => {
  test('super / admin / subcontractor → 403 on writes before any owner lookup', async () => {
    for (const role of ['super', 'admin', 'subcontractor']) {
      for (const [name, run] of allWrites()) {
        seed(); clearBotOwnerCache(); lookups = []; setRole(role)
        const res = await run()
        expect([role, name, res.status]).toEqual([role, name, 403])
        expect((await res.json()).error).toBe('This bot cannot change estimates.')
        expect(lookups).toEqual([])
        expect(dataWrites()).toEqual([])
      }
    }
  })

  test('reads need pm | principal | apm', async () => {
    for (const role of ['super', 'admin', 'subcontractor']) {
      setRole(role)
      for (const res of [await listEst(), await getEst('E1'), await listLines('E1')]) expect([role, res.status]).toEqual([role, 403])
    }
    for (const role of ['pm', 'principal', 'apm']) {
      setRole(role)
      for (const res of [await listEst(), await getEst('E1'), await listLines('E1')]) expect([role, res.status]).toEqual([role, 200])
    }
  })

  test('no code path writes profiles', async () => {
    for (const [, run] of allWrites()) await run()
    expect(mockState.calls.filter(c => c.table === 'profiles')).toEqual([])
    const files = newFiles()
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8')
      expect([f, /from\(['"]profiles['"]\)[\s\S]{0,120}?\.(insert|update|upsert|delete)\(/.test(src)]).toEqual([f, false])
    }
    expect(mockState.calls.some(c => c.payload && !Array.isArray(c.payload) && 'role' in c.payload)).toBe(false)
  })
})

describe('scoping (test 5)', () => {
  test('PATCH /estimates/E2/line-items/L1 (L1 is on E1) → 404, no update, no bump', async () => {
    const res = await patchLine('E2', 'L1', { expected_updated_at: T2, amount: 1 })
    expect(res.status).toBe(404)
    expect(dataWrites()).toEqual([])
    expect(est('E2').updated_at).toBe(T2)
    expect(line('L1').amount).toBe(1000)
  })

  test('unknown estimate → 404 on GET and writes', async () => {
    expect((await getEst('nope')).status).toBe(404)
    expect((await listLines('nope')).status).toBe(404)
    expect((await patchEst('nope', { expected_updated_at: T1, notes: 'x' })).status).toBe(404)
    expect((await postLines('nope', { expected_updated_at: T1, items: [{ description: 'x' }] })).status).toBe(404)
    expect(dataWrites()).toEqual([])
  })
})

describe('mass assignment (test 6)', () => {
  const banned = ['id', 'job_id', 'allowed_users', 'created_by', 'estimate_number', 'created_at', 'updated_at', 'revision', 'exclusions']

  test('POST and PATCH /estimates: each immutable / unknown field → 400 Fields not allowed, no write', async () => {
    for (const k of banned) {
      let res = await createEst({ project_name: 'X', [k]: 'v' })
      expect([k, res.status, (await res.json()).error]).toEqual([k, 400, `Fields not allowed: ${k}`])
      res = await patchEst('E1', { expected_updated_at: T1, notes: 'x', [k]: 'v' })
      expect([k, res.status, (await res.json()).error]).toEqual([k, 400, `Fields not allowed: ${k}`])
    }
    const res = await createEst({ project_name: 'X', id: 'a', job_id: 'b' })
    expect((await res.json()).error).toBe('Fields not allowed: id, job_id')
    expect(dataWrites()).toEqual([])
  })

  test('line items: estimate_id / id → 400, no write', async () => {
    for (const k of ['estimate_id', 'id']) {
      let res = await postLines('E1', { expected_updated_at: T1, items: [{ description: 'a', [k]: 'E2' }] })
      expect([k, res.status, (await res.json()).error]).toEqual([k, 400, `items[0]: Fields not allowed: ${k}`])
      res = await patchLine('E1', 'L1', { expected_updated_at: T1, [k]: 'E2' })
      expect([k, res.status, (await res.json()).error]).toEqual([k, 400, `Fields not allowed: ${k}`])
    }
    const res = await postLines('E1', { expected_updated_at: T1, items: [{ description: 'a' }], estimate_id: 'E2' })
    expect((await res.json()).error).toBe('Fields not allowed: estimate_id')
    expect(dataWrites()).toEqual([])
  })

  test('expected_updated_at / items never appear in a written row', async () => {
    await patchEst('E1', { expected_updated_at: T1, notes: 'n' })
    const r = await postLines('E1', { expected_updated_at: est('E1').updated_at, items: [{ description: 'a' }] })
    expect(r.status).toBe(201)
    await patchLine('E1', 'L1', { expected_updated_at: est('E1').updated_at, amount: 3 })
    const payloads = dataWrites().flatMap(c => (Array.isArray(c.payload) ? c.payload : [c.payload]))
    expect(payloads.length).toBeGreaterThan(0)
    for (const p of payloads) {
      expect(p).not.toHaveProperty('expected_updated_at')
      expect(p).not.toHaveProperty('items')
    }
  })
})

describe('locks and statuses (test 7)', () => {
  test('job_id set, won or accepted → 409 estimate_locked on PATCH and both line writes', async () => {
    const lineOf = { EJ: 'LJ', EW: 'LW', EA: 'LA' }
    for (const id of ['EJ', 'EW', 'EA']) {
      for (const res of [
        await patchEst(id, { expected_updated_at: T1, notes: 'x' }),
        await postLines(id, { expected_updated_at: T1, items: [{ description: 'x' }] }),
        await patchLine(id, lineOf[id], { expected_updated_at: T1, amount: 1 }),
      ]) {
        expect([id, res.status]).toEqual([id, 409])
        expect(await res.json()).toEqual({ error: 'This estimate is won or converted to a job and is read-only through the Bot API.', code: 'estimate_locked' })
      }
    }
    expect(dataWrites()).toEqual([])
  })

  test("status 'won' / 'accepted' / 'lost' in a body → 400; default on create is 'lead'", async () => {
    for (const s of ['won', 'accepted', 'lost']) {
      expect((await createEst({ project_name: 'X', status: s })).status).toBe(400)
      expect((await patchEst('E1', { expected_updated_at: T1, status: s })).status).toBe(400)
    }
    expect(dataWrites()).toEqual([])
    const res = await createEst({ project_name: 'X' })
    const { id } = await res.json()
    expect(est(id).status).toBe('lead')
    const ok = await patchEst('E1', { expected_updated_at: T1, status: 'bid_out' })
    expect(ok.status).toBe(200)
    expect(est('E1').status).toBe('bid_out')
  })
})

describe('stale writes (test 8)', () => {
  test('PATCH without expected_updated_at → 409 stale', async () => {
    const res = await patchEst('E1', { notes: 'x' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'stale', current_updated_at: T1 })
    expect(dataWrites()).toEqual([])
  })

  test('PATCH with an old value → 409', async () => {
    const res = await patchEst('E1', { expected_updated_at: '2026-11-30T00:00:00Z', notes: 'x' })
    expect(res.status).toBe(409)
    expect(dataWrites()).toEqual([])
  })

  test('PATCH with the current value (other formatting) → 200; the update carried .eq(updated_at, current)', async () => {
    const res = await patchEst('E1', { expected_updated_at: '2026-12-01T10:00:00.123456Z', notes: 'new' })
    expect(res.status).toBe(200)
    const out = await res.json()
    expect(out.ok).toBe(true)
    expect(out.updated_at).toBe(est('E1').updated_at)
    expect(est('E1').notes).toBe('new')
    const upd = qlog.find(e => e.table === 'estimates' && e.calls.some(c => c[0] === 'update'))
    expect(upd.calls).toContainEqual(['eq', 'updated_at', T1])
    expect(upd.calls).toContainEqual(['eq', 'id', 'E1'])
  })

  test('PATCH: a write landing between read and update → 409 (compare-and-swap)', async () => {
    mockState.beforeWrite = (table, op) => { if (table === 'estimates' && op === 'update') est('E1').updated_at = '2026-12-05T00:00:00Z' }
    const res = await patchEst('E1', { expected_updated_at: T1, notes: 'x' })
    expect(res.status).toBe(409)
    expect((await res.json()).current_updated_at).toBe('2026-12-05T00:00:00Z')
    expect(est('E1').notes).toBe('old')
  })

  test('line POST: the bump happens BEFORE the insert', async () => {
    const res = await postLines('E1', { expected_updated_at: T1, items: [{ description: 'A' }, { description: 'B', amount: 5 }] })
    expect(res.status).toBe(201)
    const order = dataWrites().map(c => `${c.table}:${c.op}`)
    expect(order).toEqual(['estimates:update', 'estimate_line_items:insert'])
    const bump = dataWrites()[0]
    expect(Object.keys(bump.payload)).toEqual(['updated_at'])
    expect((await res.json()).updated_at).toBe(est('E1').updated_at)
  })

  test('line POST stale (missing or old) → 409, nothing inserted', async () => {
    for (const body of [{ items: [{ description: 'A' }] }, { expected_updated_at: T2, items: [{ description: 'A' }] }]) {
      const res = await postLines('E1', body)
      expect(res.status).toBe(409)
      expect(dataWrites()).toEqual([])
    }
    // CAS loses a race → no insert either
    mockState.beforeWrite = (table, op) => { if (table === 'estimates' && op === 'update') est('E1').updated_at = '2026-12-06T00:00:00Z' }
    const res = await postLines('E1', { expected_updated_at: T1, items: [{ description: 'A' }] })
    expect(res.status).toBe(409)
    expect(mockState.calls.filter(c => c.table === 'estimate_line_items')).toEqual([])
  })

  test('line PATCH: bump then write; stale → nothing written', async () => {
    let res = await patchLine('E1', 'L1', { amount: 9 })
    expect(res.status).toBe(409)
    expect(dataWrites()).toEqual([])
    res = await patchLine('E1', 'L1', { expected_updated_at: T1, amount: 9, scope: 'Div 6' })
    expect(res.status).toBe(200)
    expect(dataWrites().map(c => `${c.table}:${c.op}`)).toEqual(['estimates:update', 'estimate_line_items:update'])
    expect(line('L1')).toMatchObject({ amount: 9, scope: 'Div 6', estimate_id: 'E1' })
  })
})

describe('create (test 9)', () => {
  test(`estimate_number continues EST-${YEAR}-NNN; created_by = bot; 201 shape`, async () => {
    const res = await createEst({ project_name: '  Elm St  ', owner_email: 'o@x.com', taxable: true, markup_pct: 12 })
    expect(res.status).toBe(201)
    const out = await res.json()
    expect(out).toMatchObject({ ok: true, estimate_number: `EST-${YEAR}-042` })
    expect(typeof out.id).toBe('string')
    expect(typeof out.updated_at).toBe('string')
    const row = est(out.id)
    expect(row).toMatchObject({ project_name: 'Elm St', created_by: 'bot1', status: 'lead', tax_rate: 8.25, taxable: true, markup_pct: 12, estimate_number: `EST-${YEAR}-042` })
    const num = qlog.find(e => e.table === 'estimates' && e.calls.some(c => c[0] === 'like'))
    expect(num.calls).toContainEqual(['like', 'estimate_number', `EST-${YEAR}-%`])
    expect(num.calls).toContainEqual(['order', 'estimate_number', { ascending: false }])
    expect(dataWrites().filter(c => c.op === 'insert')).toHaveLength(1)
  })

  test('none this year → 001', async () => {
    mockState.db.estimates = [{ id: 'old', estimate_number: `EST-${YEAR - 1}-077`, project_name: 'Old' }]
    const out = await (await createEst({ project_name: 'First' })).json()
    expect(out.estimate_number).toBe(`EST-${YEAR}-001`)
  })

  test('tax_rate 30 → 400; owner_email x → 400; missing project_name → 400; bad JSON → 400', async () => {
    expect((await createEst({ project_name: 'P', tax_rate: 30 })).status).toBe(400)
    expect((await createEst({ project_name: 'P', owner_email: 'x' })).status).toBe(400)
    expect((await createEst({ owner_name: 'P' })).status).toBe(400)
    expect((await createEst('{bad')).status).toBe(400)
    expect(dataWrites()).toEqual([])
  })
})

describe('totals (test 10)', () => {
  test('GET /estimates/{id} → estimate, line_items (sort_order, id) and estimateBreakdown totals', async () => {
    const res = await getEst('E1')
    expect(res.status).toBe(200)
    const { data } = await res.json()
    expect(data.id).toBe('E1')
    expect(data.line_items.map(l => l.id).sort()).toEqual(['L1', 'L2'])
    const expected = estimateBreakdown(est('E1'), mockState.db.estimate_line_items.filter(l => l.estimate_id === 'E1'))
    expect(data.totals).toEqual(expected)
    // fixture: raw 3000; L1 at global 10% = 1100; L2 at 20% + 50 = 2450; + global flat 500 = 4050; tax 8.25% of 3000
    expect(data.totals.raw).toBe(3000)
    expect(data.totals.subtotal).toBeCloseTo(4050)
    expect(data.totals.tax).toBeCloseTo(247.5)
    expect(data.totals.total).toBeCloseTo(4297.5)
    const li = qlog.find(e => e.table === 'estimate_line_items')
    const orders = li.calls.filter(c => c[0] === 'order').map(c => c[1])
    expect(orders).toEqual(['sort_order', 'id'])
  })
})

describe('pagination (test 11)', () => {
  test('GET /estimates: .range(offset, offset+limit), order ends in id, limit clamps to 200', async () => {
    await listEst('?limit=500&offset=10')
    const e = qlog.find(x => x.table === 'estimates')
    expect(e.calls).toContainEqual(['range', 10, 210])
    const orders = e.calls.filter(c => c[0] === 'order').map(c => c[1])
    expect(orders).toEqual(['created_at', 'id'])
  })

  test('next_offset only when limit+1 rows come back', async () => {
    let out = await (await listEst('?limit=2')).json()
    expect(out.data).toHaveLength(2)
    expect(out.next_offset).toBe(2)
    out = await (await listEst('?limit=5')).json()
    expect(out.data).toHaveLength(5)
    expect(out.next_offset).toBeNull()
  })

  test('GET line-items: range and order sort_order, id', async () => {
    const out = await (await listLines('E1', '?limit=1')).json()
    expect(out.data).toHaveLength(1)
    expect(out.next_offset).toBe(1)
    const e = qlog.find(x => x.table === 'estimate_line_items')
    expect(e.calls).toContainEqual(['range', 0, 1])
    expect(e.calls.filter(c => c[0] === 'order').map(c => c[1])).toEqual(['sort_order', 'id'])
  })

  test('?status= filters, unknown status → 400; ?q= is sanitised', async () => {
    expect((await listEst('?status=bogus')).status).toBe(400)
    await listEst('?status=won&q=' + encodeURIComponent('Main,(St)%;'))
    const e = qlog.filter(x => x.table === 'estimates').pop()
    expect(e.calls).toContainEqual(['eq', 'status', 'won'])
    const or = e.calls.find(c => c[0] === 'or')
    expect(or[1]).toBe('project_name.ilike.%Main  St%,estimate_number.ilike.%Main  St%')
  })

  test('GET /estimates/{id} with 2,350 lines → 3 pages of 1000, all lines in order', async () => {
    mockState.db.estimate_line_items = Array.from({ length: 2350 }, (_, i) => ({ id: `x${String(i).padStart(4, '0')}`, estimate_id: 'E1', description: `d${i}`, amount: 1, sort_order: i }))
    mockState.maxRows = { estimate_line_items: 1000 }
    const { data } = await (await getEst('E1')).json()
    expect(data.line_items).toHaveLength(2350)
    expect(data.line_items.map(l => l.sort_order)).toEqual(Array.from({ length: 2350 }, (_, i) => i))
    const ranges = qlog.filter(x => x.table === 'estimate_line_items').map(x => x.calls.find(c => c[0] === 'range'))
    expect(ranges).toEqual([['range', 0, 999], ['range', 1000, 1999], ['range', 2000, 2999]])
    expect(data.totals.raw).toBe(2350)
  })

  test('an error on page 2 → 500 (never a short list)', async () => {
    mockState.db.estimate_line_items = Array.from({ length: 2350 }, (_, i) => ({ id: `x${i}`, estimate_id: 'E1', amount: 1, sort_order: i }))
    mockState.maxRows = { estimate_line_items: 1000 }
    let n = 0
    mockState.beforeSelect = (table) => { if (table === 'estimate_line_items' && ++n === 2) mockState.failSelect.estimate_line_items = 'statement timeout' }
    const res = await getEst('E1')
    expect(res.status).toBe(500)
    expect((await res.json()).data).toBeUndefined()
  })
})

describe('audit (test 12)', () => {
  test('create writes 1 change_log row attributed to the bot', async () => {
    const { id } = await (await createEst({ project_name: 'Audit Me' })).json()
    expect(logRows()).toHaveLength(1)
    expect(logRows()[0]).toMatchObject({ changed_by: 'bot1', entity_type: 'estimate', entity_id: id, field_name: 'created', new_value: 'Audit Me', job_id: null })
    expect(logRows()[0].note).toMatch(/· via Bot API$/)
  })

  test('PATCH with 3 fields, 2 changed → exactly 2 rows with old/new', async () => {
    const res = await patchEst('E1', { expected_updated_at: T1, notes: 'new notes', owner_name: 'Pat', markup_pct: 15 })
    expect(res.status).toBe(200)
    expect(logRows().map(r => [r.entity_type, r.entity_id, r.field_name, r.old_value, r.new_value])).toEqual([
      ['estimate', 'E1', 'notes', 'old', 'new notes'],
      ['estimate', 'E1', 'markup_pct', '10', '15'],
    ])
    expect(logRows().every(r => r.changed_by === 'bot1' && r.note.endsWith('· via Bot API'))).toBe(true)
  })

  test('3 line items → 3 rows; default sort_order = max + 1 + index; one insert statement', async () => {
    const res = await postLines('E1', { expected_updated_at: T1, items: [{ description: 'A', amount: 1 }, { description: 'B', sort_order: 0 }, { description: 'C', amount: '2.5' }] })
    expect(res.status).toBe(201)
    const { ids } = await res.json()
    expect(ids).toHaveLength(3)
    expect(logRows().map(r => [r.entity_type, r.field_name])).toEqual(Array(3).fill(['estimate_line_item', 'created']))
    expect(logRows().map(r => r.entity_id)).toEqual(ids)
    const inserts = mockState.calls.filter(c => c.table === 'estimate_line_items' && c.op === 'insert')
    expect(inserts).toHaveLength(1)
    expect(inserts[0].payload.map(r => [r.description, r.sort_order, r.estimate_id, r.apply_markup, r.amount])).toEqual([
      ['A', 5, 'E1', true, 1], ['B', 0, 'E1', true, 0], ['C', 7, 'E1', true, 2.5],
    ])
  })

  test('line PATCH logs only the changed fields', async () => {
    await patchLine('E1', 'L2', { expected_updated_at: T1, amount: 2000, scope: 'Div 27' })
    expect(logRows().map(r => [r.entity_type, r.entity_id, r.field_name, r.old_value, r.new_value])).toEqual([
      ['estimate_line_item', 'L2', 'scope', 'Div 26', 'Div 27'],
    ])
  })
})

describe('database errors (test 13)', () => {
  test('insert returning 42501 → 403 rls_denied, no second attempt', async () => {
    let attempts = 0
    mockState.failWrite.estimates = (op) => { if (op === 'insert') { attempts++; return { code: '42501', message: 'new row violates row-level security policy' } } return null }
    const res = await createEst({ project_name: 'X' })
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('rls_denied')
    expect(attempts).toBe(1)
    expect(logRows()).toEqual([])
  })

  test('line insert error after the bump → mapped error', async () => {
    mockState.failWrite.estimate_line_items = (op) => (op === 'insert' ? { code: '23514', message: 'check violation' } : null)
    const res = await postLines('E1', { expected_updated_at: T1, items: [{ description: 'A' }] })
    expect(res.status).toBe(400)
    expect(logRows()).toEqual([])
  })

  test('23505 → 409; other errors → 500', async () => {
    mockState.failWrite.estimates = (op) => (op === 'insert' ? { code: '23505', message: 'dup' } : null)
    expect((await createEst({ project_name: 'X' })).status).toBe(409)
    mockState.failWrite.estimates = (op) => (op === 'insert' ? { code: 'XX000', message: 'boom' } : null)
    expect((await createEst({ project_name: 'X' })).status).toBe(500)
  })
})

describe('discovery (test 14)', () => {
  test('BOT_API_ENDPOINTS has the 7 estimate rows', () => {
    const rows = BOT_API_ENDPOINTS.filter(e => e.path.startsWith('/api/bot/v1/estimates')).map(e => `${e.method} ${e.path}`)
    expect(rows).toEqual([
      'GET /api/bot/v1/estimates',
      'POST /api/bot/v1/estimates',
      'GET /api/bot/v1/estimates/{id}',
      'PATCH /api/bot/v1/estimates/{id}',
      'GET /api/bot/v1/estimates/{id}/line-items',
      'POST /api/bot/v1/estimates/{id}/line-items',
      'PATCH /api/bot/v1/estimates/{id}/line-items/{lineId}',
    ])
    for (const e of BOT_API_ENDPOINTS.filter(x => x.path.startsWith('/api/bot/v1/estimates') && x.method !== 'GET')) {
      expect(e.description).toMatch(/\(partner bots only\)$/)
    }
  })

  test('[...path] still 404s unknown GETs', async () => {
    const res = await catchAll.GET(req('/estimates-nope', 'GET'))
    expect(res.status).toBe(404)
  })

  test('unlisted methods are refused with 403', async () => {
    const nk = { headers: { get: () => null } }
    for (const fn of [estimates.PUT, estimates.PATCH, estimates.DELETE, estimate.POST, estimate.PUT, estimate.DELETE,
      lineItems.PUT, lineItems.PATCH, lineItems.DELETE, lineItem.GET, lineItem.POST, lineItem.PUT, lineItem.DELETE]) {
      expect((await fn(nk)).status).toBe(403)
    }
  })
})

const ROOT = path.join(__dirname, '..')
function newFiles() {
  return [
    'app/api/bot/v1/estimates/route.js', 'app/api/bot/v1/estimates/[id]/route.js',
    'app/api/bot/v1/estimates/[id]/line-items/route.js', 'app/api/bot/v1/estimates/[id]/line-items/[lineId]/route.js',
    'lib/bot-v1-shared.js', 'lib/bot-owners.js', 'lib/bot-estimate-rules.js', 'lib/bot-estimate-api.js',
  ].map(f => path.join(ROOT, f))
}

describe('source checks (test 15)', () => {
  test('no server-auth, resend, lib/email imports; no /api/ calls', () => {
    for (const f of newFiles()) {
      const src = fs.readFileSync(f, 'utf8')
      const imports = [...src.matchAll(/^import .* from ['"]([^'"]+)['"]/gm)].map(m => m[1])
      expect([f, imports.filter(i => /server-auth|resend|\/email$|\bemail\b/.test(i))]).toEqual([f, []])
      expect([f, /\bfetch\(|['"`]\/api\//.test(src)]).toEqual([f, false])
    }
  })

  test('only lib/bot-owners.js creates a service-role client, and it only calls auth.admin.getUserById', () => {
    for (const f of newFiles()) {
      const src = fs.readFileSync(f, 'utf8')
      const creates = /createClient\(|SUPABASE_SERVICE_ROLE_KEY/.test(src)
      expect([path.relative(ROOT, f), creates]).toEqual([path.relative(ROOT, f), f.endsWith('lib/bot-owners.js')])
    }
    const src = fs.readFileSync(path.join(ROOT, 'lib', 'bot-owners.js'), 'utf8')
    expect(src).not.toMatch(/\.from\(/)
    expect(src).not.toMatch(/\.rpc\(|\.storage\b/)
    const adminCalls = [...src.matchAll(/adminAuth\(\)\.(\w+)/g)].map(m => m[1])
    expect(adminCalls).toEqual(['getUserById'])
    expect([...src.matchAll(/\.auth\.admin\b(\.\w+)?/g)].map(m => m[1] || '')).toEqual([''])
  })

  test('lib/bot-owners.js has no bot-domain literal and no partner UUID; it imports lib/partners.js', () => {
    const src = fs.readFileSync(path.join(ROOT, 'lib', 'bot-owners.js'), 'utf8')
    expect(src).not.toContain('@bots.nv.construction')
    expect(src).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)
    expect(src).toContain("from './partners'")
  })
})
