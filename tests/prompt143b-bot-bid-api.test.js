/**
 * Prompt 143b: Bot API bid endpoints (/api/bot/v1/bid-packages, bid-scope-items,
 * bid-invitations, bid-submissions).
 * mock-db stands in for Supabase (the bot's RLS client and the service-role change_log);
 * requireBotKey is mocked; lib/bot-bid-invite-email is a jest.fn (resend is mocked where the
 * real email lib is tested). Nothing live is touched and no email is sent.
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
jest.mock('../lib/bot-bid-invite-email', () => ({ sendBotBidInvitation: jest.fn() }))
const mockResendSend = jest.fn()
jest.mock('resend', () => ({ Resend: function () { this.emails = { send: (...a) => mockResendSend(...a) } } }))

const { sendBotBidInvitation } = require('../lib/bot-bid-invite-email')
const { BOT_API_ENDPOINTS, REFUSED_ACTIONS } = require('../lib/bot-api')
const packages = require('../app/api/bot/v1/bid-packages/route')
const pkgOne = require('../app/api/bot/v1/bid-packages/[id]/route')
const scopes = require('../app/api/bot/v1/bid-scope-items/route')
const scopeOne = require('../app/api/bot/v1/bid-scope-items/[id]/route')
const invites = require('../app/api/bot/v1/bid-invitations/route')
const inviteOne = require('../app/api/bot/v1/bid-invitations/[id]/route')
const quotes = require('../app/api/bot/v1/bid-submissions/route')
const quoteOne = require('../app/api/bot/v1/bid-submissions/[id]/route')

// The bot's client: mock-db wrapped so every builder call is recorded per from().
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
          const fn = target[prop]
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

const SUBP = '11111111-2222-4333-8444-555555555555'
const TAX_OLD = 'Subtotal $8,000.00 + tax $1,000.00 = $9,000.00'

function seed() {
  resetMockState({
    profiles: [
      { id: 'bot1', full_name: 'Portal Bot', role: 'pm', is_bot: true },
      { id: SUBP, full_name: 'Sub Person', role: 'subcontractor' },
    ],
    jobs: [{ id: 'J1', project_name: 'Harbor' }],
    bid_packages: [
      { id: 'P1', title: 'Roofing', status: 'open', job_id: 'J1', allowed_users: [], created_at: '2026-12-01T00:00:00Z', scope_of_work: 'Roof it', due_date: '2027-01-15' },
      { id: 'PA', title: 'Awarded', status: 'awarded', job_id: 'J1', allowed_users: [], created_at: '2026-11-01T00:00:00Z' },
      { id: 'PM', title: 'APM pkg', status: 'open', job_id: null, allowed_users: ['bot1'], created_at: '2026-10-01T00:00:00Z' },
    ],
    bid_scope_items: [
      { id: 'S1', bid_package_id: 'P1', description: 'Tear off', trade: 'Roofing', budget_amount: 1000, sort_order: 4, scope_review: { status: 'accepted' } },
      { id: 'S2', bid_package_id: 'P1', description: 'Flashing', trade: null, budget_amount: 500, sort_order: 1, scope_review: {} },
      { id: 'SA', bid_package_id: 'PA', description: 'Locked', trade: null, budget_amount: 0, sort_order: 0, scope_review: {} },
    ],
    bid_invitations: [
      { id: 'I1', bid_package_id: 'P1', sub_email: 'old@x.com', status: 'invited', sub_id: null, sent_at: '2026-12-01T00:00:00Z' },
      { id: 'IA', bid_package_id: 'PA', sub_email: 'a@x.com', status: 'invited', sub_id: null, sent_at: '2026-12-01T00:00:00Z' },
    ],
    bid_submissions: [
      { id: 'Q1', bid_package_id: 'P1', company_name: 'Acme Roofing', sub_email: 'acme@x.com', amount: 9000, notes: `${TAX_OLD}\nold`, status: 'pending', submitted_at: '2026-12-02T00:00:00Z' },
      { id: 'QR', bid_package_id: 'P1', company_name: 'Old Co', sub_email: 'oldco@x.com', amount: 7000, notes: null, status: 'rejected', submitted_at: '2026-12-02T00:00:00Z' },
      { id: 'QA', bid_package_id: 'PA', company_name: 'Locked Co', sub_email: null, amount: 1, notes: null, status: 'awarded', submitted_at: '2026-12-02T00:00:00Z' },
    ],
    bid_leveling_entries: [{ id: 'LE1', bid_submission_id: 'Q1', bid_scope_item_id: 'S2', amount: 100, included: true }],
    change_log: [],
  })
  mockState.unique = { bid_invitations: [r => `${r.bid_package_id}|${r.sub_email}`] }
  qlog = []
  mockState.botClient = recordingClient(supabaseModule.createClient())
}

let ownerLookups
beforeAll(() => {
  // No owner lookup is ever made for bid routes: the service-role getUserById is a spy.
  supabaseModule.createClient().auth.admin.getUserById = async (id) => { ownerLookups.push(id); return { data: { user: { id, email: 'x@y.z' } } } }
})
beforeEach(() => {
  seed()
  ownerLookups = []
  sendBotBidInvitation.mockReset()
  sendBotBidInvitation.mockResolvedValue({ ok: true })
  mockResendSend.mockReset()
  jest.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())

const req = (url, method, body) => new Request(`http://x/api/bot/v1${url}`, {
  method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer nvb_test' },
  ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
})
const ctx = (id) => ({ params: { id } })
const setRole = (role) => { mockState.db.profiles.find(p => p.id === 'bot1').role = role }
const setAllowed = (pid, list) => { mockState.db.bid_packages.find(p => p.id === pid).allowed_users = list }

const createPkg = (b) => packages.POST(req('/bid-packages', 'POST', b))
const listPkgs = (qs = '') => packages.GET(req(`/bid-packages${qs}`, 'GET'))
const getPkg = (id) => pkgOne.GET(req(`/bid-packages/${id}`, 'GET'), ctx(id))
const patchPkg = (id, b) => pkgOne.PATCH(req(`/bid-packages/${id}`, 'PATCH', b), ctx(id))
const addScope = (b) => scopes.POST(req('/bid-scope-items', 'POST', b))
const listScope = (qs) => scopes.GET(req(`/bid-scope-items${qs}`, 'GET'))
const patchScope = (id, b) => scopeOne.PATCH(req(`/bid-scope-items/${id}`, 'PATCH', b), ctx(id))
const delScope = (id) => scopeOne.DELETE(req(`/bid-scope-items/${id}`, 'DELETE'), ctx(id))
const addInvite = (b) => invites.POST(req('/bid-invitations', 'POST', b))
const listInvites = (qs) => invites.GET(req(`/bid-invitations${qs}`, 'GET'))
const patchInvite = (id, b) => inviteOne.PATCH(req(`/bid-invitations/${id}`, 'PATCH', b), ctx(id))
const addQuote = (b) => quotes.POST(req('/bid-submissions', 'POST', b))
const listQuotes = (qs) => quotes.GET(req(`/bid-submissions${qs}`, 'GET'))
const patchQuote = (id, b) => quoteOne.PATCH(req(`/bid-submissions/${id}`, 'PATCH', b), ctx(id))

const BID_TABLES = ['bid_packages', 'bid_scope_items', 'bid_invitations', 'bid_submissions', 'bid_leveling_entries']
const dataWrites = () => mockState.calls.filter(c => BID_TABLES.includes(c.table))
const logRows = () => mockState.db.change_log
const row = (table, id) => mockState.db[table].find(r => r.id === id)

// Every bid write, each with a body that succeeds for a pm bot on package P1 (or `pid`)
const writesOn = (pid = 'P1', ids = { scope: 'S1', inv: 'I1', quote: 'Q1' }) => [
  ['PATCH package', () => patchPkg(pid, { title: 'New title' })],
  ['POST scope', () => addScope({ bid_package_id: pid, description: 'New item' })],
  ['PATCH scope', () => patchScope(ids.scope, { description: 'Edited' })],
  ['DELETE scope', () => delScope(ids.scope)],
  ['POST invitation', () => addInvite({ bid_package_id: pid, sub_email: 'new@x.com' })],
  ['PATCH invitation', () => patchInvite(ids.inv, { status: 'viewed' })],
  ['POST quote', () => addQuote({ bid_package_id: pid, company_name: 'Brand New Co', amount: 100 })],
  ['PATCH quote', () => patchQuote(ids.quote, { notes: 'n' })],
]
const reads = (pid = 'P1') => [
  ['GET package', () => getPkg(pid)],
  ['GET scope', () => listScope(`?bid_package_id=${pid}`)],
  ['GET invitations', () => listInvites(`?bid_package_id=${pid}`)],
  ['GET quotes', () => listQuotes(`?bid_package_id=${pid}`)],
]
const okStatus = (name) => (name.startsWith('POST') ? 201 : 200)

describe('role gate (test 5)', () => {
  test("'super' → 403 on every bid write (incl. POST /bid-packages); reads OK", async () => {
    const all = [['POST package', () => createPkg({ title: 'X' })], ...writesOn()]
    for (const [name, run] of all) {
      seed(); setRole('super')
      const res = await run()
      expect([name, res.status]).toEqual([name, 403])
      expect(dataWrites()).toEqual([])
    }
    seed(); setRole('super')
    for (const [name, run] of [...reads(), ['GET list', () => listPkgs()]]) expect([name, (await run()).status]).toEqual([name, 200])
  })

  test("'subcontractor' → 403 on reads and writes", async () => {
    for (const [name, run] of [['POST package', () => createPkg({ title: 'X' })], ...writesOn(), ...reads(), ['GET list', () => listPkgs()]]) {
      seed(); setRole('subcontractor')
      const res = await run()
      expect([name, res.status]).toEqual([name, 403])
      expect(dataWrites()).toEqual([])
    }
  })

  test("'admin', 'pm' and 'principal' may write", async () => {
    for (const role of ['admin', 'pm', 'principal']) {
      for (const [name, run] of [['POST package', () => createPkg({ title: 'X' })], ...writesOn()]) {
        seed(); setRole(role)
        if (name === 'DELETE scope') mockState.db.bid_leveling_entries = []
        const res = await run()
        expect([role, name, res.status]).toEqual([role, name, okStatus(name)])
      }
    }
  })

  test("'apm' not in allowed_users → 403 on read + write of that package; in allowed_users → allowed", async () => {
    for (const [name, run] of [...reads(), ...writesOn().filter(([n]) => n.startsWith('POST') || n === 'PATCH package')]) {
      seed(); setRole('apm')
      const res = await run()
      expect([name, res.status]).toEqual([name, 403])
      expect(dataWrites()).toEqual([])
    }
    for (const [name, run] of [...reads(), ...writesOn()]) {
      seed(); setRole('apm'); setAllowed('P1', ['bot1'])
      if (name === 'DELETE scope') mockState.db.bid_leveling_entries = []
      const res = await run()
      expect([name, res.status]).toEqual([name, name.startsWith('GET') ? 200 : okStatus(name)])
    }
  })

  test('apm bot creating a package is put on it; pm bot is not', async () => {
    setRole('apm')
    const { id } = await (await createPkg({ title: 'Mine' })).json()
    expect(row('bid_packages', id)).toMatchObject({ allowed_users: ['bot1'], created_by: 'bot1', status: 'open' })
    setRole('pm')
    const { id: id2 } = await (await createPkg({ title: 'Theirs' })).json()
    expect(row('bid_packages', id2)).not.toHaveProperty('allowed_users')
  })

  test('no owner lookup is made for bid routes', async () => {
    for (const [, run] of [['POST package', () => createPkg({ title: 'X' })], ...writesOn(), ...reads()]) await run()
    expect(ownerLookups).toEqual([])
    for (const f of newSourceFiles()) expect([f, /bot-owners|requireEstimateWriter/.test(fs.readFileSync(f, 'utf8'))]).toEqual([f, false])
  })
})

describe('scoping (test 6)', () => {
  test('child rows on an unreadable package → 404 (scope PATCH/DELETE, invitation PATCH, quote PATCH)', async () => {
    setRole('apm') // not on P1
    for (const [name, run] of [
      ['PATCH scope', () => patchScope('S1', { description: 'x' })],
      ['DELETE scope', () => delScope('S1')],
      ['PATCH invitation', () => patchInvite('I1', { status: 'viewed' })],
      ['PATCH quote', () => patchQuote('Q1', { notes: 'x' })],
    ]) {
      const res = await run()
      expect([name, res.status]).toEqual([name, 404])
    }
    expect(dataWrites()).toEqual([])
  })

  test('missing child or orphan row → 404; unknown package → 404', async () => {
    mockState.db.bid_scope_items.push({ id: 'SO', bid_package_id: 'GONE', description: 'orphan' })
    expect((await patchScope('nope', { description: 'x' })).status).toBe(404)
    expect((await patchScope('SO', { description: 'x' })).status).toBe(404)
    expect((await getPkg('nope')).status).toBe(404)
    expect((await addScope({ bid_package_id: 'nope', description: 'x' })).status).toBe(404)
    expect(dataWrites()).toEqual([])
  })

  test('update / delete are filtered by id AND bid_package_id', async () => {
    await patchScope('S1', { description: 'x' })
    const upd = qlog.find(e => e.table === 'bid_scope_items' && e.calls.some(c => c[0] === 'update'))
    expect(upd.calls).toContainEqual(['eq', 'id', 'S1'])
    expect(upd.calls).toContainEqual(['eq', 'bid_package_id', 'P1'])
  })
})

describe('mass assignment (test 7)', () => {
  test('POST /bid-packages with an invisible job_id → 404, nothing written', async () => {
    const res = await createPkg({ title: 'X', job_id: 'J-hidden' })
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe('Job not found')
    expect(dataWrites()).toEqual([])
    expect((await createPkg({ title: 'X', job_id: 'J1' })).status).toBe(201)
  })

  test('PATCH package with job_id / allowed_users / created_by → 400; scope PATCH with bid_package_id → 400', async () => {
    for (const k of ['job_id', 'allowed_users', 'created_by']) {
      const res = await patchPkg('P1', { title: 'x', [k]: 'v' })
      expect([k, res.status, (await res.json()).error]).toEqual([k, 400, `Fields not allowed: ${k}`])
    }
    const res = await patchScope('S1', { bid_package_id: 'PM' })
    expect([res.status, (await res.json()).error]).toEqual([400, 'Fields not allowed: bid_package_id'])
    expect(dataWrites()).toEqual([])
  })

  test('unknown fields → 400 with no write', async () => {
    const cases = [
      ['package id', () => createPkg({ title: 'x', id: 'mine' }), 'id'],
      ['package created_at', () => patchPkg('P1', { created_at: 'x' }), 'created_at'],
      ['scope scope_review', () => addScope({ bid_package_id: 'P1', description: 'x', scope_review: { status: 'accepted' } }), 'scope_review'],
      ['scope PATCH scope_review', () => patchScope('S1', { scope_review: {} }), 'scope_review'],
      ['invitation trade', () => addInvite({ bid_package_id: 'P1', sub_email: 'n@x.com', trade: 'Roofing' }), 'trade'],
      ['invitation PATCH sub_email', () => patchInvite('I1', { sub_email: 'n@x.com' }), 'sub_email'],
      ['invitation PATCH send_email', () => patchInvite('I1', { send_email: true }), 'send_email'],
      ['quote tax_amount', () => addQuote({ bid_package_id: 'P1', company_name: 'N', amount: 1, tax_amount: 2 }), 'tax_amount'],
      ['quote PATCH bid_package_id', () => patchQuote('Q1', { bid_package_id: 'PM' }), 'bid_package_id'],
    ]
    for (const [name, run, field] of cases) {
      const res = await run()
      expect([name, res.status, (await res.json()).error]).toEqual([name, 400, `Fields not allowed: ${field}`])
    }
    expect(dataWrites()).toEqual([])
    expect(sendBotBidInvitation).not.toHaveBeenCalled()
  })

  test('flags never appear in a written row; scope rows never carry scope_review', async () => {
    await addScope({ bid_package_id: 'P1', items: [{ description: 'a' }] })
    await addInvite({ bid_package_id: 'P1', sub_email: 'f1@x.com', send_email: false })
    await addInvite({ bid_package_id: 'P1', sub_email: 'f2@x.com', send_email: true })
    await addQuote({ bid_package_id: 'P1', company_name: 'Acme Roofing', amount: 1, confirm_duplicate: true })
    const payloads = dataWrites().flatMap(c => (Array.isArray(c.payload) ? c.payload : [c.payload]))
    expect(payloads.length).toBeGreaterThanOrEqual(4)
    for (const p of payloads) {
      for (const k of ['send_email', 'confirm_duplicate', 'items', 'scope_review']) expect(p).not.toHaveProperty(k)
    }
    const sel = qlog.filter(e => e.table === 'bid_scope_items').flatMap(e => e.calls.filter(c => c[0] === 'select').map(c => c[1]))
    for (const cols of sel) expect(cols).not.toMatch(/scope_review|\*/)
  })
})

describe('locks and approvals (test 8)', () => {
  test("package 'awarded' → 409 package_locked on scope / invitation / quote writes", async () => {
    for (const [name, run] of writesOn('PA', { scope: 'SA', inv: 'IA', quote: 'QA' }).filter(([n]) => n !== 'PATCH package')) {
      const res = await run()
      expect([name, res.status]).toEqual([name, 409])
      expect(await res.json()).toEqual({ error: 'This bid package is awarded, won or lost and is read-only through the Bot API.', code: 'package_locked' })
    }
    expect(dataWrites()).toEqual([])
    expect(sendBotBidInvitation).not.toHaveBeenCalled()
  })

  test("status 'won' in a package body → 400; 'closed' ok", async () => {
    expect((await patchPkg('P1', { status: 'won' })).status).toBe(400)
    expect(dataWrites()).toEqual([])
    expect((await patchPkg('P1', { status: 'closed' })).status).toBe(200)
    expect(row('bid_packages', 'P1').status).toBe('closed')
  })

  test("quote status 'awarded' → 403; 'rejected' allowed", async () => {
    const res = await patchQuote('Q1', { status: 'awarded' })
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe('Awarding a quote is not available through the Bot API.')
    expect(dataWrites()).toEqual([])
    expect((await patchQuote('Q1', { status: 'rejected' })).status).toBe(200)
    expect(row('bid_submissions', 'Q1').status).toBe('rejected')
  })
})

describe('invitation email (tests 9-11)', () => {
  test('no send_email → 201 email_sent:false, sender not called; send_email:false → not called', async () => {
    let res = await addInvite({ bid_package_id: 'P1', sub_email: 'Sub@X.com' })
    expect(res.status).toBe(201)
    expect(await res.json()).toMatchObject({ ok: true, email_sent: false })
    res = await addInvite({ bid_package_id: 'P1', sub_email: 'two@x.com', send_email: false })
    expect(res.status).toBe(201)
    expect((await res.json()).email_sent).toBe(false)
    expect(sendBotBidInvitation).not.toHaveBeenCalled()
    expect(logRows().map(r => r.field_name)).toEqual(['created', 'created'])
  })

  test('"true" / 1 → 400, nothing inserted, not called', async () => {
    for (const v of ['true', 1, null]) {
      const res = await addInvite({ bid_package_id: 'P1', sub_email: 'sub@x.com', send_email: v })
      expect([v, res.status]).toEqual([v, 400])
    }
    expect(dataWrites()).toEqual([])
    expect(sendBotBidInvitation).not.toHaveBeenCalled()
  })

  test('send_email:true → called once AFTER the insert with { to, pkg, scopeItems }', async () => {
    let rowAtCall = null
    sendBotBidInvitation.mockImplementation(async () => {
      rowAtCall = mockState.db.bid_invitations.find(r => r.sub_email === 'sub@x.com') || null
      return { ok: true }
    })
    const res = await addInvite({ bid_package_id: 'P1', sub_email: 'SUB@x.com', send_email: true })
    expect(res.status).toBe(201)
    const out = await res.json()
    expect(out).toMatchObject({ ok: true, email_sent: true })
    expect(sendBotBidInvitation).toHaveBeenCalledTimes(1)
    const arg = sendBotBidInvitation.mock.calls[0][0]
    expect(arg.to).toBe('sub@x.com')
    expect(arg.pkg).toMatchObject({ id: 'P1', title: 'Roofing', scope_of_work: 'Roof it' })
    expect(arg.scopeItems.map(s => s.id).sort()).toEqual(['S1', 'S2'])
    // mock-db returns whole rows; the real query names its columns (scope_review left out)
    const scopeSel = qlog.filter(e => e.table === 'bid_scope_items').pop().calls.find(c => c[0] === 'select')
    expect(scopeSel[1]).toBe('id, description, trade, sort_order')
    expect(rowAtCall).toMatchObject({ id: out.id, status: 'invited' })
    expect(logRows().map(r => [r.field_name, r.note])).toEqual([
      ['created', 'Invitation recorded on bid package Roofing · via Bot API'],
      ['email', 'Invitation email sent to sub@x.com · via Bot API'],
    ])
    const scopeQ = qlog.filter(e => e.table === 'bid_scope_items').pop()
    expect(scopeQ.calls.filter(c => c[0] === 'order').map(c => c[1])).toEqual(['sort_order', 'id'])
  })

  test('sender { ok:false, error } → 201 email_sent:false + email_error, row kept, email change_log entry', async () => {
    sendBotBidInvitation.mockResolvedValue({ ok: false, error: 'Resend down' })
    const res = await addInvite({ bid_package_id: 'P1', sub_email: 'sub@x.com', send_email: true })
    expect(res.status).toBe(201)
    const out = await res.json()
    expect(out).toEqual({ ok: true, id: out.id, email_sent: false, email_error: 'Resend down' })
    expect(row('bid_invitations', out.id)).toMatchObject({ sub_email: 'sub@x.com' })
    expect(logRows().filter(r => r.field_name === 'email').map(r => r.note)).toEqual(['Invitation email to sub@x.com failed: Resend down · via Bot API'])
  })

  test('duplicate (23505) with send_email:true → 409 and NOT called; PATCH never calls it', async () => {
    const res = await addInvite({ bid_package_id: 'P1', sub_email: 'OLD@x.com', send_email: true })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('old@x.com is already invited to this bid package.')
    expect(sendBotBidInvitation).not.toHaveBeenCalled()
    expect(logRows()).toEqual([])
    expect((await patchInvite('I1', { status: 'declined', sub_id: SUBP })).status).toBe(200)
    expect(row('bid_invitations', 'I1')).toMatchObject({ status: 'declined', sub_id: SUBP })
    expect(sendBotBidInvitation).not.toHaveBeenCalled()
  })

  test('sub_id must be a readable profile', async () => {
    const res = await addInvite({ bid_package_id: 'P1', sub_email: 'n@x.com', sub_id: '99999999-2222-4333-8444-555555555555' })
    expect(res.status).toBe(400)
    expect(dataWrites()).toEqual([])
    expect((await addInvite({ bid_package_id: 'P1', sub_email: 'n@x.com', sub_id: SUBP })).status).toBe(201)
  })
})

describe('lib/bot-bid-invite-email.js with mocked resend (test 12)', () => {
  const real = jest.requireActual('../lib/bot-bid-invite-email')
  const pkg = { id: 'P1', title: '<script>x</script>', project_address: '1 <b>Main</b>', scope_of_work: 'A & B', due_date: '2027-01-15', insurance_req: '"GL"' }

  test('escapes every value; exactly one recipient; subject', async () => {
    mockResendSend.mockResolvedValue({ data: { id: 'e1' }, error: null })
    const out = await real.sendBotBidInvitation({ to: 'Sub@X.com', pkg, scopeItems: [{ description: '<img src=x>', trade: '<i>T</i>' }] })
    expect(out).toEqual({ ok: true })
    expect(mockResendSend).toHaveBeenCalledTimes(1)
    const msg = mockResendSend.mock.calls[0][0]
    expect(msg.to).toEqual(['sub@x.com'])
    expect(msg.subject).toBe('Invitation to Bid — <script>x</script>')
    expect(msg.from).toBe(process.env.EMAIL_FROM || 'NV Construction <onboarding@resend.dev>')
    expect(msg.html).toContain('&lt;script&gt;x&lt;/script&gt;')
    expect(msg.html).not.toContain('<script>')
    expect(msg.html).toContain('1 &lt;b&gt;Main&lt;/b&gt;')
    expect(msg.html).toContain('A &amp; B')
    expect(msg.html).toContain('&lt;img src=x&gt;')
    expect(msg.html).toContain('&lt;i&gt;T&lt;/i&gt;')
    expect(msg.html).toContain('&quot;GL&quot;')
    expect(msg.html).toContain('Friday, January 15, 2027')
    expect(msg.html).toMatch(/href="https?:\/\/[^"]+\/submit"/)
  })

  test('a resend throw or { error } → { ok:false, error } (never throws); bad recipient → not sent', async () => {
    mockResendSend.mockRejectedValue(new Error('network down'))
    await expect(real.sendBotBidInvitation({ to: 'a@b.co', pkg })).resolves.toEqual({ ok: false, error: 'network down' })
    mockResendSend.mockResolvedValue({ data: null, error: { message: 'domain not verified' } })
    await expect(real.sendBotBidInvitation({ to: 'a@b.co', pkg })).resolves.toEqual({ ok: false, error: 'domain not verified' })
    mockResendSend.mockReset()
    expect((await real.sendBotBidInvitation({ to: 'a@b.co, c@d.co', pkg })).ok).toBe(false)
    expect((await real.sendBotBidInvitation({ to: ['a@b.co'], pkg })).ok).toBe(false)
    expect(mockResendSend).not.toHaveBeenCalled()
  })

  test('an injected client is used instead of a new Resend', async () => {
    const send = jest.fn(async () => ({ data: {}, error: null }))
    expect(await real.sendBotBidInvitation({ to: 'a@b.co', pkg, resend: { emails: { send } } })).toEqual({ ok: true })
    expect(send).toHaveBeenCalledTimes(1)
    expect(mockResendSend).not.toHaveBeenCalled()
  })
})

describe('quotes and tax (tests 13, 15)', () => {
  test('subtotal 10000 + tax 825 → stored 10825, notes first line, response echoes', async () => {
    const res = await addQuote({ bid_package_id: 'P1', company_name: 'Tax Co', subtotal: 10000, tax: 825, notes: 'Excludes permits' })
    expect(res.status).toBe(201)
    const out = await res.json()
    expect(out).toEqual({ ok: true, id: out.id, amount: 10825, subtotal: 10000, tax: 825 })
    const q = row('bid_submissions', out.id)
    expect(q).toMatchObject({ amount: 10825, status: 'pending', company_name: 'Tax Co' })
    expect(q.notes.split('\n')[0]).toBe('Subtotal $10,000.00 + tax $825.00 = $10,825.00')
    expect(q.notes).toBe('Subtotal $10,000.00 + tax $825.00 = $10,825.00\nExcludes permits')
  })

  test('amount 5000 alone → 5000, notes untouched; amount + tax → 400; negative tax → 400', async () => {
    const out = await (await addQuote({ bid_package_id: 'P1', company_name: 'Plain Co', amount: 5000, notes: 'as is' })).json()
    expect(out).toEqual({ ok: true, id: out.id, amount: 5000 })
    expect(row('bid_submissions', out.id)).toMatchObject({ amount: 5000, notes: 'as is' })
    const n = dataWrites().length
    expect((await addQuote({ bid_package_id: 'P1', company_name: 'X1', amount: 5000, tax: 10 })).status).toBe(400)
    expect((await addQuote({ bid_package_id: 'P1', company_name: 'X2', subtotal: 100, tax: -1 })).status).toBe(400)
    expect(dataWrites()).toHaveLength(n)
  })

  test('PATCH subtotal/tax replaces the old line (never two lines); returns the amount', async () => {
    const res = await patchQuote('Q1', { subtotal: 10000, tax: 825 })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, amount: 10825 })
    const q = row('bid_submissions', 'Q1')
    expect(q.amount).toBe(10825)
    expect(q.notes).toBe('Subtotal $10,000.00 + tax $825.00 = $10,825.00\nold')
    expect(q.notes.split('\n').filter(l => l.startsWith('Subtotal'))).toHaveLength(1)
    // with new notes sent: the line is prepended to them
    await patchQuote('Q1', { subtotal: 100, tax: 0, notes: 'fresh' })
    expect(row('bid_submissions', 'Q1').notes).toBe('Subtotal $100.00 + tax $0.00 = $100.00\nfresh')
    // amount alone: notes untouched
    expect(await (await patchQuote('Q1', { amount: 50 })).json()).toEqual({ ok: true, amount: 50 })
    expect(row('bid_submissions', 'Q1').notes).toBe('Subtotal $100.00 + tax $0.00 = $100.00\nfresh')
  })

  test('duplicate quote (case / spaces) → 409 needs_confirm; confirm → 201 + note; rejected → no 409', async () => {
    let res = await addQuote({ bid_package_id: 'P1', company_name: '  acme   ROOFING ', amount: 9100 })
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body).toMatchObject({ needs_confirm: true, duplicate: { id: 'Q1', amount: 9000, status: 'pending' } })
    expect(dataWrites()).toEqual([])

    res = await addQuote({ bid_package_id: 'P1', company_name: 'acme roofing', amount: 9100, confirm_duplicate: true })
    expect(res.status).toBe(201)
    const { id } = await res.json()
    expect(logRows().map(r => [r.entity_id, r.field_name])).toEqual([[id, 'created'], [id, 'duplicate']])
    expect(logRows()[1].note).toMatch(/^Saved despite possible duplicate of quote Q1/)

    res = await addQuote({ bid_package_id: 'P1', company_name: 'old co', amount: 1 })
    expect(res.status).toBe(201)
    res = await addQuote({ bid_package_id: 'P1', company_name: 'Someone', sub_email: 'ACME@x.com', amount: 1 })
    expect(res.status).toBe(409)
    expect((await addQuote({ bid_package_id: 'P1', company_name: 'Z', amount: 1, confirm_duplicate: 'yes' })).status).toBe(400)
  })

  test('a quote does not touch bid_invitations', async () => {
    await addQuote({ bid_package_id: 'P1', company_name: 'old@x.com', sub_email: 'old@x.com', amount: 1 })
    expect(mockState.calls.filter(c => c.table === 'bid_invitations')).toEqual([])
    expect(row('bid_invitations', 'I1').status).toBe('invited')
  })
})

describe('scope items (tests 16, 17)', () => {
  test('bulk POST of 3 → one insert with sort_orders max+1..max+3; 3 change_log rows', async () => {
    const res = await addScope({ bid_package_id: 'P1', items: [{ description: 'A' }, { description: 'B', trade: '' }, { description: 'C', budget_amount: 25 }] })
    expect(res.status).toBe(201)
    const { ids } = await res.json()
    expect(ids).toHaveLength(3)
    const inserts = dataWrites().filter(c => c.table === 'bid_scope_items' && c.op === 'insert')
    expect(inserts).toHaveLength(1)
    expect(inserts[0].payload.map(r => [r.description, r.sort_order, r.bid_package_id, r.trade ?? null, r.budget_amount])).toEqual([
      ['A', 5, 'P1', null, 0], ['B', 6, 'P1', null, 0], ['C', 7, 'P1', null, 25],
    ])
    expect(logRows().map(r => [r.entity_type, r.entity_id, r.field_name, r.job_id])).toEqual(ids.map(id => ['bid_scope_item', id, 'created', 'J1']))
  })

  test('201 items → 400, nothing written', async () => {
    const res = await addScope({ bid_package_id: 'P1', items: Array.from({ length: 201 }, (_, i) => ({ description: `d${i}` })) })
    expect(res.status).toBe(400)
    expect(dataWrites()).toEqual([])
  })

  test('DELETE with 1 leveling entry → 409 has_leveling, no delete', async () => {
    const res = await delScope('S2')
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'This scope item has Bid Leveling entries. Remove it in the portal.', code: 'has_leveling' })
    expect(dataWrites()).toEqual([])
    expect(row('bid_scope_items', 'S2')).toBeTruthy()
    const cnt = qlog.find(e => e.table === 'bid_leveling_entries')
    expect(cnt.calls).toContainEqual(['select', 'id', { count: 'exact', head: true }])
    expect(cnt.calls).toContainEqual(['eq', 'bid_scope_item_id', 'S2'])
  })

  test("DELETE with 0 entries → delete filtered by id AND bid_package_id, 'deleted' change_log with the snapshot", async () => {
    const res = await delScope('S1')
    expect(res.status).toBe(200)
    expect(row('bid_scope_items', 'S1')).toBeUndefined()
    const del = qlog.find(e => e.table === 'bid_scope_items' && e.calls.some(c => c[0] === 'delete'))
    expect(del.calls).toContainEqual(['eq', 'id', 'S1'])
    expect(del.calls).toContainEqual(['eq', 'bid_package_id', 'P1'])
    expect(logRows()).toHaveLength(1)
    expect(logRows()[0]).toMatchObject({ entity_type: 'bid_scope_item', entity_id: 'S1', field_name: 'deleted', job_id: 'J1', changed_by: 'bot1', new_value: null })
    expect(JSON.parse(logRows()[0].old_value)).toEqual({ description: 'Tear off', trade: 'Roofing', budget_amount: 1000, sort_order: 4 })
  })

  test('an RLS-refused delete / update (0 rows) → 403 rls_denied, no log', async () => {
    mockState.beforeWrite = (table, op) => { if (table === 'bid_scope_items') mockState.db.bid_scope_items = mockState.db.bid_scope_items.filter(r => r.id !== 'S1') }
    const res = await delScope('S1')
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('rls_denied')
    expect(logRows()).toEqual([])
  })
})

describe('lists (test 18)', () => {
  test('packages: range, order created_at desc then id, limit clamp 200, filters', async () => {
    await listPkgs('?limit=500&offset=10&job_id=J1&status=open')
    const e = qlog.find(x => x.table === 'bid_packages')
    expect(e.calls).toContainEqual(['range', 10, 210])
    expect(e.calls.filter(c => c[0] === 'order').map(c => c[1])).toEqual(['created_at', 'id'])
    expect(e.calls).toContainEqual(['eq', 'job_id', 'J1'])
    expect(e.calls).toContainEqual(['eq', 'status', 'open'])
    expect((await listPkgs('?status=bogus')).status).toBe(400)
  })

  test('next_offset only when limit+1 rows come back', async () => {
    let out = await (await listPkgs('?limit=2')).json()
    expect(out.data).toHaveLength(2)
    expect(out.next_offset).toBe(2)
    out = await (await listPkgs('?limit=3')).json()
    expect(out.data).toHaveLength(3)
    expect(out.next_offset).toBeNull()
  })

  test('the package list hides packages an apm bot cannot read', async () => {
    setRole('apm')
    const out = await (await listPkgs()).json()
    expect(out.data.map(p => p.id)).toEqual(['PM'])
    setRole('super')
    expect((await (await listPkgs()).json()).data.map(p => p.id).sort()).toEqual(['P1', 'PA', 'PM'])
  })

  test('scope / invitations / quotes: bid_package_id required, range + order ending in id', async () => {
    mockState.db.bid_invitations.push({ id: 'I2', bid_package_id: 'P1', sub_email: 'two@x.com', status: 'viewed', sent_at: '2026-12-03T00:00:00Z' })
    for (const [run, table, first] of [[listScope, 'bid_scope_items', 'sort_order'], [listInvites, 'bid_invitations', 'sent_at'], [listQuotes, 'bid_submissions', 'submitted_at']]) {
      expect((await run('')).status).toBe(400)
      qlog = []
      const out = await (await run('?bid_package_id=P1&limit=1')).json()
      expect(out.data).toHaveLength(1)
      expect(out.next_offset).toBe(1)
      const e = qlog.find(x => x.table === table)
      expect(e.calls).toContainEqual(['range', 0, 1])
      expect(e.calls).toContainEqual(['eq', 'bid_package_id', 'P1'])
      expect(e.calls.filter(c => c[0] === 'order').map(c => c[1])).toEqual([first, 'id'])
    }
  })

  test('GET /bid-packages/{id} → data + counts via head count queries', async () => {
    const out = await (await getPkg('P1')).json()
    expect(out.data.id).toBe('P1')
    expect(out.counts).toEqual({ scope_items: 2, invitations: 1, submissions: 2 })
    const heads = qlog.filter(e => ['bid_scope_items', 'bid_invitations', 'bid_submissions'].includes(e.table))
    for (const h of heads) expect(h.calls).toContainEqual(['select', 'id', { count: 'exact', head: true }])
  })
})

describe('audit (test 19)', () => {
  test('each create → 1 change_log row (bot1, entity_type, package job_id, note ends via Bot API)', async () => {
    const cases = [
      ['bid_package', () => createPkg({ title: 'Audit', job_id: 'J1' }), 'J1'],
      ['bid_scope_item', () => addScope({ bid_package_id: 'P1', description: 'A' }), 'J1'],
      ['bid_invitation', () => addInvite({ bid_package_id: 'P1', sub_email: 'a@x.com' }), 'J1'],
      ['bid_submission', () => addQuote({ bid_package_id: 'P1', company_name: 'Audit Co', amount: 1 }), 'J1'],
      ['bid_scope_item', () => addScope({ bid_package_id: 'PM', description: 'B' }), null],
    ]
    for (const [type, run, job] of cases) {
      seed()
      const res = await run()
      expect([type, res.status]).toEqual([type, 201])
      expect(logRows()).toHaveLength(1)
      expect(logRows()[0]).toMatchObject({ changed_by: 'bot1', entity_type: type, field_name: 'created', job_id: job })
      expect(logRows()[0].note).toMatch(/· via Bot API$/)
    }
  })

  test('an update changing 2 of 3 sent fields → exactly 2 rows', async () => {
    const res = await patchPkg('P1', { title: 'Roofing', due_date: '2027-02-01', scope_of_work: 'New scope' })
    expect(res.status).toBe(200)
    expect(logRows().map(r => [r.entity_type, r.entity_id, r.field_name, r.old_value, r.new_value, r.job_id])).toEqual([
      ['bid_package', 'P1', 'scope_of_work', 'Roof it', 'New scope', 'J1'],
      ['bid_package', 'P1', 'due_date', '2027-01-15', '2027-02-01', 'J1'],
    ])
    seed()
    await patchScope('S1', { description: 'Tear off', trade: 'Siding', budget_amount: 1200 })
    expect(logRows().map(r => r.field_name)).toEqual(['trade', 'budget_amount'])
  })
})

describe('database errors (test 20)', () => {
  test('insert returning 42501 → 403 rls_denied, no retry', async () => {
    for (const [table, run] of [
      ['bid_packages', () => createPkg({ title: 'X' })],
      ['bid_invitations', () => addInvite({ bid_package_id: 'P1', sub_email: 'r@x.com', send_email: true })],
      ['bid_submissions', () => addQuote({ bid_package_id: 'P1', company_name: 'R', amount: 1 })],
      ['bid_scope_items', () => addScope({ bid_package_id: 'P1', description: 'R' })],
    ]) {
      seed()
      let attempts = 0
      mockState.failWrite[table] = (op) => { if (op === 'insert') { attempts++; return { code: '42501', message: 'new row violates row-level security policy' } } return null }
      const res = await run()
      expect([table, res.status]).toEqual([table, 403])
      expect((await res.json()).code).toBe('rls_denied')
      expect(attempts).toBe(1)
      expect(logRows()).toEqual([])
    }
    expect(sendBotBidInvitation).not.toHaveBeenCalled()
  })

  test('an update matching 0 rows (RLS before 096) → 403 rls_denied', async () => {
    mockState.beforeWrite = (table, op) => { if (table === 'bid_packages' && op === 'update') mockState.db.bid_packages.find(p => p.id === 'P1').id = 'moved' }
    const res = await patchPkg('P1', { title: 'x' })
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('rls_denied')
    expect(logRows()).toEqual([])
  })

  test('bad JSON → 400', async () => {
    expect((await createPkg('{bad')).status).toBe(400)
    expect((await addInvite('{bad')).status).toBe(400)
  })
})

describe('discovery (test 21)', () => {
  test('BOT_API_ENDPOINTS lists every 143a + 143b row', () => {
    const rows = BOT_API_ENDPOINTS.map(e => `${e.method} ${e.path}`)
    expect(rows).toEqual(expect.arrayContaining([
      'GET /api/bot/v1/estimates', 'POST /api/bot/v1/estimates', 'GET /api/bot/v1/estimates/{id}', 'PATCH /api/bot/v1/estimates/{id}',
      'GET /api/bot/v1/estimates/{id}/line-items', 'POST /api/bot/v1/estimates/{id}/line-items', 'PATCH /api/bot/v1/estimates/{id}/line-items/{lineId}',
    ]))
    expect(rows.filter(r => r.includes('/bid-'))).toEqual([
      'GET /api/bot/v1/bid-packages', 'POST /api/bot/v1/bid-packages', 'GET /api/bot/v1/bid-packages/{id}', 'PATCH /api/bot/v1/bid-packages/{id}',
      'GET /api/bot/v1/bid-scope-items?bid_package_id=', 'POST /api/bot/v1/bid-scope-items', 'PATCH /api/bot/v1/bid-scope-items/{id}', 'DELETE /api/bot/v1/bid-scope-items/{id}',
      'GET /api/bot/v1/bid-invitations?bid_package_id=', 'POST /api/bot/v1/bid-invitations', 'PATCH /api/bot/v1/bid-invitations/{id}',
      'GET /api/bot/v1/bid-submissions?bid_package_id=', 'POST /api/bot/v1/bid-submissions', 'PATCH /api/bot/v1/bid-submissions/{id}',
    ])
  })

  test('REFUSED_ACTIONS has the 4 reworded entries', () => {
    expect(REFUSED_ACTIONS).toEqual([
      'Any DELETE except DELETE /bid-scope-items/{id}',
      'Approvals, and status changes to approved / executed / awarded / won',
      'Adding billings to draws',
      'Anything that sends email, notifications, e-signature, notify-sub or Send to subs (except POST /bid-invitations with send_email: true)',
    ])
  })

  test('unlisted methods are refused with 403', async () => {
    const nk = { headers: { get: () => null } }
    for (const fn of [packages.PUT, packages.PATCH, packages.DELETE, pkgOne.POST, pkgOne.PUT, pkgOne.DELETE,
      scopes.PUT, scopes.PATCH, scopes.DELETE, scopeOne.GET, scopeOne.POST, scopeOne.PUT,
      invites.PUT, invites.PATCH, invites.DELETE, inviteOne.GET, inviteOne.POST, inviteOne.PUT, inviteOne.DELETE,
      quotes.PUT, quotes.PATCH, quotes.DELETE, quoteOne.GET, quoteOne.POST, quoteOne.PUT, quoteOne.DELETE]) {
      expect((await fn(nk)).status).toBe(403)
    }
  })
})

const ROOT = path.join(__dirname, '..')
function newSourceFiles() {
  return [
    'app/api/bot/v1/bid-packages/route.js', 'app/api/bot/v1/bid-packages/[id]/route.js',
    'app/api/bot/v1/bid-scope-items/route.js', 'app/api/bot/v1/bid-scope-items/[id]/route.js',
    'app/api/bot/v1/bid-invitations/route.js', 'app/api/bot/v1/bid-invitations/[id]/route.js',
    'app/api/bot/v1/bid-submissions/route.js', 'app/api/bot/v1/bid-submissions/[id]/route.js',
    'lib/bot-bid-api.js', 'lib/bot-bid-rules.js',
  ].map(f => path.join(ROOT, f))
}

describe('source checks (ground rules 1, 10)', () => {
  test('no service-role client, server-auth, lib/email, resend or /api/ calls in the routes and libs', () => {
    for (const f of newSourceFiles()) {
      const src = fs.readFileSync(f, 'utf8')
      const imports = [...src.matchAll(/^import .* from ['"]([^'"]+)['"]/gm)].map(m => m[1])
      expect([f, imports.filter(i => /server-auth|resend|(^|\/)email$|supabase-js/.test(i))]).toEqual([f, []])
      expect([f, /createClient\(|SUPABASE_SERVICE_ROLE_KEY|\bfetch\(|['"`]\/api\/|sendEmail/.test(src)]).toEqual([f, false])
    }
  })

  test('only bid-invitations/route.js imports the invite email lib; that lib is the only new file importing resend / lib/email', () => {
    const importers = newSourceFiles().filter(f => /bot-bid-invite-email/.test(fs.readFileSync(f, 'utf8').split('\n').filter(l => l.startsWith('import')).join('\n')))
    expect(importers.map(f => path.relative(ROOT, f))).toEqual(['app/api/bot/v1/bid-invitations/route.js'])
    const lib = fs.readFileSync(path.join(ROOT, 'lib', 'bot-bid-invite-email.js'), 'utf8')
    expect(lib).toMatch(/^import \{ Resend \} from 'resend'$/m)
    expect(lib).toMatch(/^import \{ emailWrap, escapeHtml \} from '\.\/email'$/m)
    expect(lib).not.toMatch(/createClient|\.from\(/)
  })

  test('lib/bot-bid-api.js imports only bot-v1-shared, bot-api and bid-access', () => {
    const src = fs.readFileSync(path.join(ROOT, 'lib', 'bot-bid-api.js'), 'utf8')
    expect([...src.matchAll(/^import .* from ['"]([^'"]+)['"]/gm)].map(m => m[1]).sort()).toEqual(['./bid-access', './bot-api', './bot-v1-shared'])
  })
})
