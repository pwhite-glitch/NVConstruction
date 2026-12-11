/**
 * Prompt 143a: unit tests for lib/bot-owners.js (partner-bot owner guard), lib/bot-estimate-rules.js
 * (estimate / line validators) and lib/bot-v1-shared.js (generic Bot API helpers).
 * Mocked: no network, no database, no real auth call.
 */
import fs from 'fs'
import path from 'path'
import { describe, test, expect, beforeEach, jest } from '@jest/globals'

const { mockState, resetMockState } = require('./helpers/mock-db')

jest.mock('@supabase/supabase-js', () => require('./helpers/mock-db').supabaseModule)

const { PARTNER_IDS, PARTNER_BOTS, partnerBot } = require('../lib/partners')
const { isBotEmail } = require('../lib/bot-rules')
const owners = require('../lib/bot-owners')
const rules = require('../lib/bot-estimate-rules')
const shared = require('../lib/bot-v1-shared')
const { estimateBreakdown } = require('../lib/calc-total')

const client = () => require('./helpers/mock-db').supabaseModule.createClient()
const userRes = (email) => async (id) => ({ data: { user: { id, email } }, error: null })

beforeEach(() => {
  resetMockState({ profiles: [{ id: 'bot1', full_name: 'Bot', role: 'pm', is_bot: true }], change_log: [] })
  owners.clearBotOwnerCache()
})

describe('PARTNER_BOT_OWNERS mapping integrity', () => {
  test('exactly 3 entries, every value a partner id, every key a bot email', () => {
    const entries = Object.entries(owners.PARTNER_BOT_OWNERS)
    expect(entries).toHaveLength(3)
    for (const [email, id] of entries) {
      expect(PARTNER_IDS.has(id)).toBe(true)
      expect(isBotEmail(email)).toBe(true)
      expect(email).toBe(email.trim().toLowerCase())
    }
    expect(Object.isFrozen(owners.PARTNER_BOT_OWNERS)).toBe(true)
  })

  test('for every partner id, partnerBot(id).email maps back to that id', () => {
    for (const id of PARTNER_IDS) {
      expect(owners.partnerOwnerForEmail(partnerBot(id).email)).toBe(id)
    }
    expect(Object.keys(PARTNER_BOTS)).toHaveLength(3)
  })

  test('partnerOwnerForEmail: any case and surrounding spaces; others null', () => {
    for (const id of PARTNER_IDS) {
      const e = partnerBot(id).email
      expect(owners.partnerOwnerForEmail(`  ${e.toUpperCase()}  `)).toBe(id)
    }
    expect(owners.partnerOwnerForEmail('bot-estimating@bots.nv.construction')).toBeNull()
    const local = partnerBot([...PARTNER_IDS][0]).email.split('@')[0]
    expect(owners.partnerOwnerForEmail(`${local}@example.com`)).toBeNull()
    expect(owners.partnerOwnerForEmail(null)).toBeNull()
    expect(owners.partnerOwnerForEmail(undefined)).toBeNull()
    expect(owners.partnerOwnerForEmail('')).toBeNull()
  })

  test('lib/bot-owners.js derives the map from lib/partners.js: no bot-domain literal, no partner UUID', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'bot-owners.js'), 'utf8')
    expect(src).not.toContain('@bots.nv.construction')
    expect(src).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)
    for (const id of PARTNER_IDS) expect(src).not.toContain(id)
    expect(src).toMatch(/from '\.\/partners'/)
    expect(src).not.toMatch(/bot-provision|create-bot-users/)
  })
})

describe('botOwner (cache, failures)', () => {
  const peyton = () => partnerBot([...PARTNER_IDS][0])

  test('partner bot → its owner id; second call within 10 minutes does not look up again', async () => {
    const getUserById = jest.fn(userRes(peyton().email))
    const t0 = 1_000_000
    expect(await owners.botOwner('bot1', { getUserById, now: t0 })).toEqual({ ownerId: [...PARTNER_IDS][0] })
    expect(await owners.botOwner('bot1', { getUserById, now: t0 + 9 * 60 * 1000 })).toEqual({ ownerId: [...PARTNER_IDS][0] })
    expect(getUserById).toHaveBeenCalledTimes(1)
    // after 10 minutes the cache expires
    await owners.botOwner('bot1', { getUserById, now: t0 + 10 * 60 * 1000 + 1 })
    expect(getUserById).toHaveBeenCalledTimes(2)
  })

  test('a failed lookup is not cached', async () => {
    const failing = jest.fn(async () => ({ data: { user: null }, error: { message: 'boom' } }))
    expect(await owners.botOwner('bot1', { getUserById: failing })).toEqual({ error: 'boom' })
    const thrower = jest.fn(async () => { throw new Error('network down') })
    expect(await owners.botOwner('bot1', { getUserById: thrower })).toEqual({ error: 'network down' })
    const missing = jest.fn(async () => ({ data: { user: null }, error: null }))
    expect((await owners.botOwner('bot1', { getUserById: missing })).error).toBeTruthy()
    const ok = jest.fn(userRes(peyton().email))
    expect(await owners.botOwner('bot1', { getUserById: ok })).toEqual({ ownerId: [...PARTNER_IDS][0] })
    expect(ok).toHaveBeenCalledTimes(1)
  })

  test('non-partner bot → ownerId null (a successful lookup)', async () => {
    expect(await owners.botOwner('bot2', { getUserById: userRes('bot-estimating@bots.nv.construction') })).toEqual({ ownerId: null })
    expect(await owners.botOwner('bot3', { getUserById: userRes(null) })).toEqual({ ownerId: null })
  })

  test('default lookup goes through the service-role auth admin getUserById only', async () => {
    const admin = client().auth.admin
    const orig = admin.getUserById
    admin.getUserById = jest.fn(userRes(peyton().email))
    try {
      expect(await owners.botOwner('bot9')).toEqual({ ownerId: [...PARTNER_IDS][0] })
      expect(admin.getUserById).toHaveBeenCalledWith('bot9')
    } finally { admin.getUserById = orig }
  })
})

describe('requireEstimateWriter', () => {
  const run = (opts, role = 'pm') => {
    mockState.db.profiles[0].role = role
    return owners.requireEstimateWriter({ bot: { id: 'bot1' }, supabase: client() }, opts)
  }

  test('partner bot (any case, spaces trimmed) → allowed', async () => {
    for (const id of PARTNER_IDS) {
      owners.clearBotOwnerCache()
      expect(await run({ getUserById: userRes(`  ${partnerBot(id).email.toUpperCase()} `) })).toBeNull()
    }
  })

  test('non-partner bot / non-bot email / null email → 403 owner_only', async () => {
    for (const email of ['bot-estimating@bots.nv.construction', 'bot-peyton@example.com', null]) {
      owners.clearBotOwnerCache()
      const res = await run({ getUserById: userRes(email) })
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ error: 'Estimate changes through the Bot API are limited to the partners\' (Owner) bots.', code: 'owner_only' })
    }
  })

  test('lookup error or throw → 503 owner_lookup_failed', async () => {
    for (const getUserById of [async () => ({ data: null, error: { message: 'x' } }), async () => { throw new Error('y') }]) {
      const res = await run({ getUserById })
      expect(res.status).toBe(503)
      expect(await res.json()).toEqual({ error: 'Could not confirm which partner this bot belongs to.', code: 'owner_lookup_failed' })
    }
  })

  test('role super / admin / subcontractor / none → 403 before any owner lookup', async () => {
    for (const role of ['super', 'admin', 'subcontractor', null]) {
      const getUserById = jest.fn(userRes(partnerBot([...PARTNER_IDS][0]).email))
      const res = await run({ getUserById }, role)
      expect(res.status).toBe(403)
      expect((await res.json()).error).toBe('This bot cannot change estimates.')
      expect(getUserById).not.toHaveBeenCalled()
    }
    for (const role of ['pm', 'principal', 'apm']) {
      owners.clearBotOwnerCache()
      expect(await run({ getUserById: userRes(partnerBot([...PARTNER_IDS][1]).email) }, role)).toBeNull()
    }
    expect(mockState.calls.filter(c => c.table === 'profiles')).toEqual([])
  })
})

describe('lib/bot-estimate-rules.js', () => {
  test('statuses and whitelists', () => {
    expect(rules.BOT_ESTIMATE_STATUSES).toEqual(['lead', 'estimating', 'bid_out', 'negotiating'])
    for (const k of ['id', 'job_id', 'allowed_users', 'created_by', 'estimate_number', 'created_at', 'updated_at', 'revision', 'exclusions']) {
      expect(rules.BOT_ESTIMATE_FIELDS.has(k)).toBe(false)
    }
    for (const k of ['id', 'estimate_id', 'created_at']) expect(rules.BOT_LINE_FIELDS.has(k)).toBe(false)
  })

  test('create: defaults (status lead, tax 8.25), trimming', () => {
    const { row } = rules.validateEstimate({ project_name: '  Main St TI ', owner_email: ' a@b.co ' })
    expect(row).toEqual({ project_name: 'Main St TI', owner_email: 'a@b.co', tax_rate: 8.25, status: 'lead' })
  })

  test('create: errors', () => {
    expect(rules.validateEstimate({}).error).toBe('project_name required')
    expect(rules.validateEstimate({ project_name: 'x'.repeat(201) }).error).toMatch(/200/)
    expect(rules.validateEstimate({ project_name: 'P', tax_rate: 30 }).error).toMatch(/tax_rate/)
    expect(rules.validateEstimate({ project_name: 'P', owner_email: 'x' }).error).toMatch(/owner_email/)
    expect(rules.validateEstimate({ project_name: 'P', notes: 'n'.repeat(5001) }).error).toMatch(/5000/)
    expect(rules.validateEstimate({ project_name: 'P', markup_pct: 101 }).error).toMatch(/markup_pct/)
    expect(rules.validateEstimate({ project_name: 'P', markup_flat: -1 }).error).toMatch(/markup_flat/)
    expect(rules.validateEstimate({ project_name: 'P', taxable: 'true' }).error).toMatch(/taxable/)
    expect(rules.validateEstimate({ project_name: 'P', square_footage: -5 }).error).toMatch(/square_footage/)
    expect(rules.validateEstimate({ project_name: 'P', project_type: 't'.repeat(101) }).error).toMatch(/100/)
    for (const s of ['won', 'accepted', 'lost', 'declined', 'draft']) {
      expect(rules.validateEstimate({ project_name: 'P', status: s }).error).toMatch(/status must be one of/)
    }
    expect(rules.validateEstimate({ project_name: 'P', estimate_number: 'EST-1', job_id: 'j', revision: 2 }).error)
      .toBe('Fields not allowed: estimate_number, job_id, revision')
  })

  test('partial: only fields sent; none → error', () => {
    expect(rules.validateEstimate({ notes: '' }, { partial: true })).toEqual({ row: { notes: null } })
    expect(rules.validateEstimate({ square_footage: null, taxable: false }, { partial: true })).toEqual({ row: { square_footage: null, taxable: false } })
    expect(rules.validateEstimate({}, { partial: true }).error).toBe('No fields to update')
    expect(rules.validateEstimate({ project_name: ' ' }, { partial: true }).error).toBe('project_name required')
  })

  test('line items', () => {
    expect(rules.validateLineItem({ description: ' Framing ' })).toEqual({ row: { description: 'Framing', amount: 0, apply_markup: true } })
    expect(rules.validateLineItem({ description: 'x', amount: '12.5', markup_pct: null, markup_flat: -3, sort_order: 4, scope: 'Div 6' }).row)
      .toEqual({ description: 'x', amount: 12.5, markup_pct: null, markup_flat: -3, sort_order: 4, scope: 'Div 6', apply_markup: true })
    expect(rules.validateLineItem({ amount: 1 }).error).toBe('description required')
    expect(rules.validateLineItem({ description: 'd'.repeat(1001) }).error).toMatch(/1000/)
    expect(rules.validateLineItem({ description: 'x', amount: 'abc' }).error).toMatch(/amount/)
    expect(rules.validateLineItem({ description: 'x', sort_order: -1 }).error).toMatch(/sort_order/)
    expect(rules.validateLineItem({ description: 'x', sort_order: 1.5 }).error).toMatch(/sort_order/)
    expect(rules.validateLineItem({ description: 'x', apply_markup: 'yes' }).error).toMatch(/apply_markup/)
    expect(rules.validateLineItem({ description: 'x', markup_pct: 150 }).error).toMatch(/markup_pct/)
    expect(rules.validateLineItem({ description: 'x', scope: 's'.repeat(201) }).error).toMatch(/200/)
    expect(rules.validateLineItem({ description: 'x', estimate_id: 'e', id: 'l' }).error).toBe('Fields not allowed: estimate_id, id')
    expect(rules.validateLineItem({ amount: 5 }, { partial: true })).toEqual({ row: { amount: 5 } })
    expect(rules.validateLineItem({}, { partial: true }).error).toBe('No fields to update')
    expect(rules.validateLineItems([]).error).toMatch(/non-empty/)
    expect(rules.validateLineItems('x').error).toMatch(/non-empty/)
    expect(rules.validateLineItems(Array.from({ length: 201 }, () => ({ description: 'a' }))).error).toMatch(/200/)
    expect(rules.validateLineItems(Array.from({ length: 200 }, () => ({ description: 'a' }))).rows).toHaveLength(200)
    expect(rules.validateLineItems([{ description: 'a' }, { amount: 1 }]).error).toBe('items[1]: description required')
  })

  test('isEstimateLocked', () => {
    expect(rules.isEstimateLocked({ status: 'lead' })).toBe(false)
    expect(rules.isEstimateLocked({ status: 'lost' })).toBe(false)
    expect(rules.isEstimateLocked({ status: 'won' })).toBe(true)
    expect(rules.isEstimateLocked({ status: 'accepted' })).toBe(true)
    expect(rules.isEstimateLocked({ status: 'lead', job_id: 'j1' })).toBe(true)
  })

  test('nextEstimateNumber', () => {
    expect(rules.nextEstimateNumber('EST-2026-041', 2026)).toBe('EST-2026-042')
    expect(rules.nextEstimateNumber(null, 2026)).toBe('EST-2026-001')
    expect(rules.nextEstimateNumber('EST-2026-999', 2026)).toBe('EST-2026-1000')
    expect(rules.nextEstimateNumber('EST-2025-041', 2026)).toBe('EST-2026-001')
    expect(rules.nextEstimateNumber('EST-2026-abc', 2026)).toBe('EST-2026-001')
  })

  test('rules file imports only calc-total and daily-report-export', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'bot-estimate-rules.js'), 'utf8')
    const imports = [...src.matchAll(/^import .* from ['"]([^'"]+)['"]/gm)].map(m => m[1]).sort()
    expect(imports).toEqual(['./calc-total', './daily-report-export'])
  })
})

describe('lib/bot-v1-shared.js', () => {
  test('fetchAllRows: 2,350 rows → 3 pages, all rows in order', async () => {
    const all = Array.from({ length: 2350 }, (_, i) => ({ id: i }))
    const calls = []
    const { data, error } = await shared.fetchAllRows(async (from, to) => { calls.push([from, to]); return { data: all.slice(from, to + 1), error: null } })
    expect(error).toBeNull()
    expect(calls).toEqual([[0, 999], [1000, 1999], [2000, 2999]])
    expect(data).toHaveLength(2350)
    expect(data.map(r => r.id)).toEqual(all.map(r => r.id))
  })

  test('fetchAllRows: an error on page 2 fails the whole read (never a short list)', async () => {
    const all = Array.from({ length: 2350 }, (_, i) => ({ id: i }))
    const res = await shared.fetchAllRows(async (from, to) => (from === 1000 ? { data: null, error: { message: 'timeout' } } : { data: all.slice(from, to + 1), error: null }))
    expect(res).toEqual({ data: null, error: { message: 'timeout' } })
  })

  test('fetchAllRows: exactly one full page reads one more (empty) page', async () => {
    const calls = []
    const { data } = await shared.fetchAllRows(async (from, to) => { calls.push(from); return { data: from === 0 ? Array.from({ length: 1000 }, (_, i) => i) : [], error: null } })
    expect(data).toHaveLength(1000)
    expect(calls).toEqual([0, 1000])
  })

  test('pgErrorResponse status mapping', async () => {
    expect(shared.pgErrorResponse({ code: '23505', message: 'dup' }).status).toBe(409)
    for (const code of ['23502', '23514', '22P02', 'PGRST204']) expect(shared.pgErrorResponse({ code, message: 'm' }).status).toBe(400)
    const rls = shared.pgErrorResponse({ code: '42501', message: 'new row violates row-level security policy' })
    expect(rls.status).toBe(403)
    expect((await rls.json()).code).toBe('rls_denied')
    expect(shared.pgErrorResponse({ code: 'XX000', message: 'boom' }).status).toBe(500)
  })

  test('stripFlags', () => {
    expect(shared.stripFlags({ a: 1, expected_updated_at: 'x', items: [] }, ['expected_updated_at', 'items']))
      .toEqual({ body: { a: 1 }, flags: { expected_updated_at: 'x', items: [] } })
    expect(shared.stripFlags({ a: 1 }, ['expected_updated_at'])).toEqual({ body: { a: 1 }, flags: {} })
    expect(shared.stripFlags({ expected_updated_at: null }, ['expected_updated_at']).flags).toEqual({ expected_updated_at: null })
    expect(shared.stripFlags([1], ['x'])).toEqual({ body: [1], flags: {} })
  })

  test('strictBoolean', () => {
    expect(shared.strictBoolean(true, 'f')).toEqual({ value: true })
    expect(shared.strictBoolean(false, 'f')).toEqual({ value: false })
    for (const v of ['true', 1, 0, null, undefined]) expect(shared.strictBoolean(v, 'f')).toEqual({ error: 'f must be true or false' })
  })

  test('sanitizeSearch strips , ( ) % ;', () => {
    expect(shared.sanitizeSearch(' a,b(c)d%e;f ')).toBe('a b c d e f')
    expect(shared.sanitizeSearch(null)).toBe('')
  })

  test('botRole / requireBotRole read the bot profile through the given client', async () => {
    expect(await shared.botRole(client(), 'bot1')).toEqual({ role: 'pm' })
    expect(await shared.botRole(client(), 'nobody')).toEqual({ role: null })
    expect(await shared.requireBotRole(client(), 'bot1', ['pm'], 'no')).toBeNull()
    const denied = await shared.requireBotRole(client(), 'bot1', ['principal'], 'no')
    expect(denied.status).toBe(403)
    mockState.failSelect.profiles = 'down'
    expect((await shared.requireBotRole(client(), 'bot1', ['pm'], 'no')).status).toBe(500)
  })

  test('logFieldChanges writes one entry per changed field only', async () => {
    const n = await shared.logFieldChanges({ id: 'bot1' }, client(), {
      job_id: null, entity_type: 'estimate', entity_id: 'e1',
      before: { notes: 'a', markup_pct: 10, taxable: false }, after: { notes: 'b', markup_pct: 10, taxable: true },
      fields: ['notes', 'markup_pct', 'taxable'], note: 'Estimate updated',
    })
    expect(n).toBe(2)
    const log = mockState.db.change_log
    expect(log.map(r => [r.field_name, r.old_value, r.new_value])).toEqual([['notes', 'a', 'b'], ['taxable', 'false', 'true']])
    expect(log.every(r => r.changed_by === 'bot1' && r.note === 'Estimate updated · via Bot API')).toBe(true)
  })

  test('sameValue: numbers vs numeric strings, blanks, objects', () => {
    expect(shared.sameValue(10, '10')).toBe(true)
    expect(shared.sameValue(null, '')).toBe(true)
    expect(shared.sameValue(null, 0)).toBe(false)
    expect(shared.sameValue(['a'], ['a'])).toBe(true)
    expect(shared.sameValue('a', 'b')).toBe(false)
  })

  test('lib/bot-v1-shared.js imports lib/bot-api.js only and has no estimate-only logic', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'bot-v1-shared.js'), 'utf8')
    const imports = [...src.matchAll(/^import .* from ['"]([^'"]+)['"]/gm)].map(m => m[1])
    expect(imports).toEqual(['./bot-api'])
    expect(src).not.toMatch(/from\(['"]estimate/)
  })

  test('estimateBreakdown is the totals helper (sanity for the route test fixture)', () => {
    const b = estimateBreakdown({ taxable: true, tax_rate: 8.25, markup_pct: 10, markup_flat: 0 }, [{ amount: 100 }])
    expect(b.total).toBeCloseTo(110 + 8.25)
  })
})
