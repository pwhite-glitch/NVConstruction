/**
 * Prompt 159: "Add another key" on Bot Access.
 *
 * A partner can add more named keys to their OWN bot without touching any existing key.
 * All Supabase, auth and change-log calls are in-memory mocks: no network, no DB, no real key, no email.
 */
import fs from 'fs'
import path from 'path'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-dummy'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-dummy'

const PEYTON = 'aac9f9d3-2dad-4c82-adc2-c9785d6b52c9'
const NISHIL = 'd212ce95-68eb-496a-b50a-b95c526ff18f'
const VIVEK = 'f0cb21f1-2bbf-446e-b79b-550c9ba9c375'
const PARTNERS = [
  ['Peyton', PEYTON, 'bot-peyton@bots.nv.construction', 'Portal Bot (Peyton)'],
  ['Nishil', NISHIL, 'bot-nishil@bots.nv.construction', 'Portal Bot (Nishil)'],
  ['Vivek', VIVEK, 'bot-vivek@bots.nv.construction', 'Portal Bot (Vivek)'],
]
const LABEL = 'Paperclip Peyton key'
const FAKE_KEY = 'nvb_' + 'A'.repeat(43)

let db
let authUsers
let calls
let mockAuth
let insertError
let profileError
let idSeq

const nextId = (prefix) => { idSeq += 1; return `${prefix}-${String(idSeq).padStart(4, '0')}` }

function mockQuery(table) {
  const filters = []
  let op = null
  let cols = null
  let orderBy = null
  const pick = (r) => (cols ? Object.fromEntries(cols.map(c => [c, r[c] ?? null])) : { ...r })
  const run = () => {
    if (op?.kind === 'insert') {
      if (insertError) return { data: null, error: insertError }
      const row = { id: nextId(table), created_at: `2026-12-29T21:00:${String(idSeq).padStart(2, '0')}+00:00`, revoked_at: null, last_used_at: null, ...op.payload }
      db[table].push(row)
      return { data: [pick(row)], error: null }
    }
    if (op?.kind === 'upsert') {
      const existing = db[table].find(r => r.id === op.payload.id)
      if (existing) Object.assign(existing, op.payload)
      else db[table].push({ ...op.payload })
      return { data: null, error: null }
    }
    if (table === 'profiles' && profileError && !op) return { data: null, error: profileError }
    const hit = db[table].filter(r => filters.every(f => f(r)))
    if (op?.kind === 'update') hit.forEach(r => Object.assign(r, op.payload))
    if (op?.kind === 'delete') db[table] = db[table].filter(r => !hit.includes(r))
    const data = hit.map(pick)
    if (orderBy) data.sort((a, b) => String(a[orderBy]).localeCompare(String(b[orderBy])))
    return { data, error: null }
  }
  const one = async () => {
    const { data, error } = run()
    if (error) return { data: null, error }
    if (data.length > 1) return { data: null, error: { message: 'more than one row' } }
    return { data: data[0] ?? null, error: null }
  }
  const write = (kind) => (payload) => { calls[kind].push({ table, payload }); op = { kind, payload }; return q }
  const q = {
    select: (c) => { cols = c.split(',').map(x => x.trim()); return q },
    eq: (c, v) => { filters.push(r => r[c] === v); return q },
    in: (c, vs) => { filters.push(r => vs.includes(r[c])); return q },
    is: (c, v) => { filters.push(r => (r[c] ?? null) === v); return q },
    order: (c) => { orderBy = c; return q },
    insert: write('insert'),
    update: write('update'),
    upsert: write('upsert'),
    delete: write('delete'),
    single: one,
    maybeSingle: one,
    then: (res, rej) => Promise.resolve(run()).then(res, rej),
  }
  return q
}

const mockAdmin = {
  from: (table) => mockQuery(table),
  auth: {
    admin: {
      listUsers: async ({ page = 1, perPage = 50 } = {}) => ({ data: { users: authUsers.slice((page - 1) * perPage, page * perPage) }, error: null }),
      getUserById: async (id) => ({ data: { user: authUsers.find(u => u.id === id) || null }, error: null }),
      createUser: async (attrs) => { calls.authWrite.push(attrs); return { data: null, error: { message: 'not expected' } } },
      updateUserById: async (id, attrs) => { calls.authWrite.push({ id, attrs }); return { data: { user: { id } }, error: null } },
    },
  },
}

jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockAdmin }))
jest.mock('../lib/server-auth', () => ({ requireAuth: async () => mockAuth }))
jest.mock('../lib/change-log', () => ({ logChange: jest.fn() }))

const route = require('../app/api/admin/bot-keys/route')
const { logChange } = require('../lib/change-log')
const { findActiveKey, generateBotKey, hashBotKey } = require('../lib/bot-auth')

let consoleOut
beforeEach(() => {
  idSeq = 0
  db = { profiles: [], bot_api_keys: [] }
  authUsers = []
  calls = { insert: [], update: [], upsert: [], delete: [], authWrite: [] }
  insertError = null
  profileError = null
  as(PEYTON)
  logChange.mockClear()
  consoleOut = []
  for (const m of ['log', 'error', 'warn', 'info', 'debug']) jest.spyOn(console, m).mockImplementation((...a) => { consoleOut.push(a.map(String).join(' ')) })
})
afterEach(() => { jest.restoreAllMocks() })

const as = (userId, role = 'principal') => { mockAuth = { userId, role, error: null } }
async function call(fn, body, authorization = null) {
  const res = await route[fn]({ headers: { get: (h) => (h === 'authorization' ? authorization : null) }, json: async () => body })
  return { status: res.status, json: await res.json(), headers: res.headers }
}
const add = (label, extra) => call('POST', { action: 'add_key', label, ...extra })
const writeCount = () => Object.values(calls).reduce((n, list) => n + list.length, 0)
const clone = (v) => JSON.parse(JSON.stringify(v))
const keyRow = (id) => db.bot_api_keys.find(r => r.id === id)

function seedBots() {
  return Object.fromEntries(PARTNERS.map(([n, , email, full_name]) => {
    const id = nextId('botuser')
    authUsers.push({ id, email })
    db.profiles.push({ id, full_name, role: 'pm', is_bot: true })
    return [n, id]
  }))
}
function seedKey(bot_user_id, over = {}) {
  const raw = generateBotKey()
  const row = {
    id: nextId('key'), bot_user_id, label: 'seeded', key_prefix: raw.slice(0, 8), key_hash: hashBotKey(raw), enabled: true,
    created_by: PEYTON, created_at: '2026-10-01T10:00:00+00:00', rotated_at: null, last_used_at: null, revoked_at: null, ...over,
  }
  db.bot_api_keys.push(row)
  return { raw, id: row.id }
}

describe('1-3. adding a key', () => {
  test.each(PARTNERS)('%s adds a named key to their own bot', async (name, partnerId) => {
    const ids = seedBots()
    seedKey(ids[name])
    as(partnerId)
    const { status, json, headers } = await add(LABEL)
    expect(status).toBe(200)
    expect(headers.get('cache-control')).toBe('no-store')
    expect(json.key).toMatch(/^nvb_[A-Za-z0-9_-]{43}$/)
    expect(json).toEqual({ ok: true, key: json.key, key_prefix: json.key.slice(0, 8), key_id: json.key_id, bot_user_id: ids[name], label: LABEL })
    expect(calls.insert).toEqual([{ table: 'bot_api_keys', payload: {
      bot_user_id: ids[name], label: LABEL, key_prefix: json.key.slice(0, 8), key_hash: hashBotKey(json.key), enabled: true, created_by: partnerId, rotated_at: null,
    } }])
    expect(JSON.stringify(db)).not.toContain(json.key)
  })

  test('existing enabled, disabled and other bots\' keys, users and profiles are untouched; a third key works', async () => {
    const ids = seedBots()
    seedKey(ids.Peyton)
    seedKey(ids.Peyton, { enabled: false })
    seedKey(ids.Nishil)
    const before = clone({ db, authUsers })
    const a = await add('Second')
    const b = await add('Third')
    expect([a.status, b.status]).toEqual([200, 200])
    expect(db.bot_api_keys.slice(0, 3)).toEqual(before.db.bot_api_keys)
    expect(db.bot_api_keys).toHaveLength(5)
    expect(db.profiles).toEqual(before.db.profiles)
    expect(authUsers).toEqual(before.authUsers)
    expect(calls).toMatchObject({ update: [], upsert: [], delete: [], authWrite: [] })
  })

  test('findActiveKey finds both the original and the new key for the same bot', async () => {
    const ids = seedBots()
    const first = seedKey(ids.Peyton)
    const { json } = await add(LABEL)
    expect(await findActiveKey(mockAdmin, first.raw)).toEqual({ id: first.id, bot_user_id: ids.Peyton })
    expect(await findActiveKey(mockAdmin, json.key)).toEqual({ id: json.key_id, bot_user_id: ids.Peyton })
  })
})

describe('4. label', () => {
  beforeEach(() => { seedBots() })

  test.each([['omitted', undefined], ['null', null], ['empty', ''], ['whitespace', ' \t\n '], ['invisible only', '\u200b\u202e<>']])('%s uses the default', async (_n, label) => {
    const { status, json } = await add(label)
    expect(status).toBe(200)
    expect(json.label).toBe('Portal Bot (Peyton) key')
    expect(db.bot_api_keys[0].label).toBe('Portal Bot (Peyton) key')
  })

  test.each([
    ['  Paperclip \t\n Peyton   key ', LABEL],
    ['Paper\u0000clip\u200b\u202e Peyton\u0007 key', LABEL],
    ['<b>Paperclip</b>', 'bPaperclip/b'],
    ['\uff1cPaperclip\uff1e', 'Paperclip'], // full-width brackets become < > under NFKC
    ['a\tb\nc', 'a b c'],
    ['x'.repeat(80), 'x'.repeat(80)],
    [` ${'x'.repeat(80)} `, 'x'.repeat(80)],
  ])('sanitized: %j', async (label, want) => {
    const { status, json } = await add(label)
    expect(status).toBe(200)
    expect(json.label).toBe(want)
    expect(db.bot_api_keys[0].label).toBe(want)
  })

  test.each([
    ['81 characters', 'x'.repeat(81), 'Label must be 80 characters or fewer.'],
    ['over 1000 raw characters', ' '.repeat(1001), 'Label must be 80 characters or fewer.'],
    ['number', 42, 'Label must be text.'],
    ['false', false, 'Label must be text.'],
    ['object', { a: 1 }, 'Label must be text.'],
    ['array', ['x'], 'Label must be text.'],
    ['an API key', `my ${FAKE_KEY}`, 'Label cannot contain an API key.'],
    ['an upper-case API key', FAKE_KEY.toUpperCase(), 'Label cannot contain an API key.'],
    ['an API key split by a zero-width space', `nvb_\u200b${'A'.repeat(43)}`, 'Label cannot contain an API key.'],
  ])('%s: 400, no writes, value not echoed', async (_n, label, error) => {
    const { status, json } = await add(label)
    expect(status).toBe(400)
    expect(json).toEqual({ error })
    expect(writeCount()).toBe(0)
    expect(logChange).not.toHaveBeenCalled()
    expect(consoleOut).toEqual([])
  })
})

describe('5-7. who and which bot', () => {
  test('non-partners, signed-out users and bot keys are refused with no writes', async () => {
    seedBots()
    for (const role of ['principal', 'admin', 'pm']) {
      as('b0e83ea3-0000-4000-8000-000000000000', role)
      expect((await add(LABEL)).status).toBe(404)
    }
    mockAuth = { error: Response.json({ error: 'Unauthorized' }, { status: 401 }) }
    expect((await add(LABEL)).status).toBe(401)
    as(PEYTON)
    expect((await call('POST', { action: 'add_key', label: LABEL }, `Bearer ${FAKE_KEY}`)).status).toBe(404)
    mockAuth = { userId: PEYTON, role: 'principal', viaBotKey: true, error: null }
    expect((await add(LABEL)).status).toBe(404)
    expect(writeCount()).toBe(0)
    expect(logChange).not.toHaveBeenCalled()
  })

  test('another bot\'s id is 403 with no writes; the caller\'s own id works', async () => {
    const ids = seedBots()
    const denied = await add(LABEL, { bot_user_id: ids.Nishil })
    expect(denied.status).toBe(403)
    expect(denied.json).toEqual({ error: 'You can only generate a key for your own bot.' })
    expect(writeCount()).toBe(0)
    const ok = await add(LABEL, { bot_user_id: ids.Peyton })
    expect(ok.status).toBe(200)
    expect(ok.json.bot_user_id).toBe(ids.Peyton)
  })

  test('extra body fields are ignored', async () => {
    const ids = seedBots()
    const { json } = await add(LABEL, {
      role: 'admin', scopes: ['*'], permissions: ['all'], created_by: NISHIL, enabled: false, key_hash: 'f'.repeat(64), key_prefix: 'x', key_id: 'k', id: 'mine', rotated_at: 'x', revoked_at: 'x',
    })
    expect(calls.insert[0].payload).toEqual({
      bot_user_id: ids.Peyton, label: LABEL, key_prefix: json.key.slice(0, 8), key_hash: hashBotKey(json.key), enabled: true, created_by: PEYTON, rotated_at: null,
    })
  })

  test('no bot user: 409, nothing created', async () => {
    const { status, json } = await add(LABEL)
    expect(status).toBe(409)
    expect(json).toEqual({ error: 'Generate your first key before adding another key.' })
    expect(writeCount()).toBe(0)
  })

  test.each([['missing profile', null], ['is_bot false', false], ['is_bot null', null]])('%s: 409, nothing changed', async (name, isBot) => {
    const ids = seedBots()
    if (name === 'missing profile') db.profiles = db.profiles.filter(p => p.id !== ids.Peyton)
    else db.profiles.find(p => p.id === ids.Peyton).is_bot = isBot
    const { status, json } = await add(LABEL)
    expect(status).toBe(409)
    expect(json).toEqual({ error: 'Your bot user is not set up. Nothing was changed.' })
    expect(writeCount()).toBe(0)
  })

  test('profile query error: 500, nothing changed', async () => {
    seedBots()
    profileError = { message: 'db down' }
    expect((await add(LABEL)).status).toBe(500)
    expect(writeCount()).toBe(0)
  })
})

describe('8. audit log', () => {
  test('exact entry; the raw key and hash are not in audit or console, the raw key is not in the DB', async () => {
    seedBots()
    const { json } = await add(LABEL)
    expect(logChange.mock.calls).toEqual([[{
      entity_type: 'bot_api_key', entity_id: json.key_id, field_name: 'key', new_value: json.key_prefix, changed_by: PEYTON,
      note: `Bot API key added: Portal Bot (Peyton), label "${LABEL}" (${json.key_prefix})`,
    }]])
    const logged = JSON.stringify(logChange.mock.calls) + consoleOut.join('\n')
    expect(logged).not.toContain(json.key)
    expect(logged).not.toContain(hashBotKey(json.key))
    expect(JSON.stringify([db, calls])).not.toContain(json.key)
  })
})

describe('9. GET', () => {
  test('all non-revoked keys in order, legacy key, no hashes', async () => {
    const ids = seedBots()
    const late = seedKey(ids.Peyton, { id: 'k-late', created_at: '2026-12-01T00:00:00+00:00' })
    const tieB = seedKey(ids.Peyton, { id: 'k-b', enabled: false })
    const tieA = seedKey(ids.Peyton, { id: 'k-a', label: null })
    const revoked = seedKey(ids.Peyton, { id: 'k-revoked', enabled: false, revoked_at: '2026-11-01T00:00:00+00:00' })
    const other = seedKey(ids.Nishil, { id: 'k-n' })
    const { status, json, headers } = await call('GET')
    expect(status).toBe(200)
    expect(headers.get('cache-control')).toBe('no-store')
    const [peyton, nishil, vivek] = json.bots
    expect(peyton.keys.map(k => k.id)).toEqual(['k-a', 'k-b', 'k-late'])
    expect(peyton.key).toEqual(peyton.keys[0])
    expect(peyton.keys[1].enabled).toBe(false)
    expect(Object.keys(peyton.keys[0]).sort()).toEqual(['bot_user_id', 'created_at', 'enabled', 'id', 'key_prefix', 'label', 'last_used_at', 'rotated_at'])
    expect(nishil.keys.map(k => k.id)).toEqual(['k-n'])
    expect(vivek).toMatchObject({ key: null, keys: [] })
    const text = JSON.stringify(json)
    expect(text).not.toContain('key_hash')
    for (const k of [late, tieA, tieB, revoked, other]) {
      expect(text).not.toContain(k.raw)
      expect(text).not.toContain(hashBotKey(k.raw))
    }
  })

  test('placeholder has keys: []', async () => {
    const { json } = await call('GET')
    expect(json.bots).toEqual([{ id: null, full_name: 'Portal Bot (Peyton)', email: 'bot-peyton@bots.nv.construction', key: null, keys: [], mine: true, provisioned: false }])
  })
})

describe('10-11. existing actions', () => {
  test('disable, enable and revoke act on one key; its sibling still authenticates', async () => {
    const ids = seedBots()
    const first = seedKey(ids.Peyton)
    const second = (await add(LABEL)).json
    const sibling = clone(keyRow(first.id))
    as(VIVEK) // any partner: kill switch
    for (const [body, active] of [
      [{ action: 'set_enabled', key_id: second.key_id, enabled: false }, false],
      [{ action: 'set_enabled', key_id: second.key_id, enabled: true }, true],
      [{ action: 'revoke', key_id: second.key_id }, false],
    ]) {
      expect((await call('POST', body)).status).toBe(200)
      expect(Boolean(await findActiveKey(mockAdmin, second.key))).toBe(active)
      expect(await findActiveKey(mockAdmin, first.raw)).toEqual({ id: first.id, bot_user_id: ids.Peyton })
      expect(keyRow(first.id)).toEqual(sibling)
    }
    expect(keyRow(second.key_id).revoked_at).toBeTruthy()
  })

  test.each([['generate'], ['rotate']])('%s revokes all of the caller\'s live keys and creates one with the default label', async (action) => {
    const ids = seedBots()
    const mine = [seedKey(ids.Peyton), seedKey(ids.Peyton, { enabled: false }), seedKey(ids.Peyton)]
    const other = seedKey(ids.Nishil)
    const otherBefore = clone(keyRow(other.id))
    const { status, json } = await call('POST', { action, label: 'ignored' })
    expect(status).toBe(200)
    for (const k of mine) expect(keyRow(k.id)).toMatchObject({ enabled: false, revoked_at: expect.any(String) })
    const live = db.bot_api_keys.filter(r => r.bot_user_id === ids.Peyton && !r.revoked_at)
    expect(live).toHaveLength(1)
    expect(live[0]).toMatchObject({ id: json.key_id, label: 'Portal Bot (Peyton) key', enabled: true })
    expect(keyRow(other.id)).toEqual(otherBefore)
  })

  test('unknown action is still 400', async () => {
    expect((await call('POST', { action: 'add_keys' })).status).toBe(400)
  })
})

describe('12. insert errors', () => {
  const run = async (error) => {
    const ids = seedBots()
    seedKey(ids.Peyton)
    const before = clone(db)
    insertError = error
    const res = await add(LABEL)
    expect(db).toEqual(before)
    expect(calls).toMatchObject({ update: [], upsert: [], delete: [], authWrite: [] })
    expect(calls.insert).toHaveLength(1)
    expect(logChange).not.toHaveBeenCalled()
    expect(Object.keys(res.json)).toEqual(['error'])
    expect(JSON.stringify(res.json) + consoleOut.join('\n')).not.toMatch(/nvb_|[0-9a-f]{64}/)
    return res
  }
  const OLD_INDEX = 'duplicate key value violates unique constraint "bot_api_keys_one_live_per_bot_idx"'
  const NOT_APPLIED = 'Additional keys are not available until database migration 100_bot_api_keys_multiple_live is applied. Your existing keys were not changed.'
  const GENERIC = 'Could not add the key. Your existing keys were not changed.'

  test.each([
    ['old unique index in message', { code: '23505', message: OLD_INDEX }, 409, NOT_APPLIED],
    ['old unique index in details', { code: '23505', message: 'duplicate', details: OLD_INDEX }, 409, NOT_APPLIED],
    ['key hash collision', { code: '23505', message: 'duplicate key value violates unique constraint "bot_api_keys_key_hash_idx"', details: `Key (key_hash)=(${'a'.repeat(64)}) already exists.` }, 500, GENERIC],
    ['other error', { code: '57014', message: 'secret internals' }, 500, GENERIC],
  ])('%s', async (_n, error, status, message) => {
    const res = await run(error)
    expect(res.status).toBe(status)
    expect(res.json.error).toBe(message)
  })
})

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8')

describe('13. migration 100', () => {
  test('only swaps the live-key index', () => {
    const sql = read('supabase/migrations/100_bot_api_keys_multiple_live.sql').split('\n').filter(l => !l.trim().startsWith('--')).join('\n')
    const stmts = sql.split(';').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean)
    expect(stmts).toEqual([
      'BEGIN',
      'DROP INDEX IF EXISTS public.bot_api_keys_one_live_per_bot_idx',
      'CREATE INDEX IF NOT EXISTS bot_api_keys_bot_user_id_live_idx ON public.bot_api_keys (bot_user_id) WHERE revoked_at IS NULL',
      'COMMIT',
    ])
    expect(sql).not.toMatch(/\b(UPDATE|DELETE|INSERT|TRUNCATE|GRANT|REVOKE|POLICY|ALTER|UNIQUE)\b|ROW LEVEL SECURITY|key_hash/i)
  })
})

describe('14. BotAccessPanel', () => {
  const src = read('app/admin/BotAccessPanel.js')

  test('copy and storage', () => {
    for (const s of ['Add another key', 'add_key', 'Rotate all keys', "'Disable'", "'Enable'", 'Revoke', 'Created', 'Last used', 'Key name', 'maxLength={80}', 'placeholder="Paperclip Peyton key"',
      'This key has the same permissions as your current key. Your existing keys keep working. Leave the name blank to use "${bot.full_name} key".',
      'Rotate all keys revokes every key for this bot and creates one new key.']) expect(src).toContain(s)
    expect(src).not.toMatch(/localStorage|sessionStorage|document\.cookie|dangerouslySetInnerHTML|—/)
    expect(src).toContain('const canAdd = bot.mine && bot.provisioned')
  })

  // Run the panel's own handlers with mocked state setters and requests.
  const K1 = { id: 'k1', label: 'Main', key_prefix: 'nvb_aaaa', enabled: true }
  const K2 = { id: 'k2', label: null, key_prefix: 'nvb_bbbb', enabled: false }
  const BOT = { id: 'b1', full_name: 'Portal Bot (Peyton)', mine: true, provisioned: true, key: K1, keys: [K1, K2] }
  function panel({ confirm = true, busy = null, addLabel = '', respond = async () => ({ ok: true }), load = async () => {} } = {}) {
    const helpers = src.slice(src.indexOf('const busyKey ='), src.indexOf('export default function'))
    const post = src.slice(src.indexOf('  async function post(body)'), src.indexOf('  // Own bot only: the server picks'))
    const handlers = src.slice(src.indexOf('  async function generate(bot)'), src.indexOf('  async function copyKey()'))
    const state = {}
    const sent = []
    const confirms = []
    const set = (name) => (v) => { state[name] = v }
    const deps = {
      window: { confirm: (m) => { confirms.push(m); return confirm } },
      authFetch: async (url, opts) => {
        const body = JSON.parse(opts.body)
        sent.push({ url, method: opts.method, body })
        try { const json = await respond(body); return { ok: true, json: async () => json } } catch (e) { return { ok: false, json: async () => ({ error: e.message }) } }
      },
      load: jest.fn(load), busy, addLabel,
      ...Object.fromEntries(['Busy', 'Error', 'Copied', 'NewKey', 'AddOpen', 'AddLabel', 'Loading'].map(n => [`set${n}`, set(n)])),
    }
    const fns = new Function(...Object.keys(deps), `${helpers}\n${post}\n${handlers}\nreturn { generate, addKey, setEnabled, revoke, keysOf }`)(...Object.values(deps))
    return { ...fns, state, sent, confirms, load: deps.load, bodies: () => sent.map(s => s.body) }
  }

  test('keysOf falls back to the legacy key', () => {
    const { keysOf } = panel()
    expect(keysOf(BOT)).toEqual([K1, K2])
    expect(keysOf({ key: K1 })).toEqual([K1])
    expect(keysOf({ key: null })).toEqual([])
  })

  test('disable / enable and revoke send only that key\'s id', async () => {
    const p = panel()
    await p.setEnabled(BOT, K1)
    await p.setEnabled(BOT, K2)
    await p.revoke(BOT, K2)
    expect(p.bodies()).toEqual([
      { action: 'set_enabled', key_id: 'k1', enabled: false },
      { action: 'set_enabled', key_id: 'k2', enabled: true },
      { action: 'revoke', key_id: 'k2' },
    ])
    expect(p.confirms).toHaveLength(1)
    for (const s of ['Portal Bot (Peyton) key', 'nvb_bbbb', 'Only this key stops working immediately', 'other keys keep working']) expect(p.confirms[0]).toContain(s)
  })

  test('cancelled confirmations send nothing', async () => {
    const p = panel({ confirm: false })
    await p.revoke(BOT, K1)
    await p.generate(BOT)
    expect(p.confirms).toHaveLength(2)
    expect(p.sent).toEqual([])
  })

  test('add key: exact body, one-time modal, form closed, list reloaded', async () => {
    const p = panel({ addLabel: LABEL, respond: async () => ({ ok: true, key: FAKE_KEY, label: LABEL }) })
    await p.addKey(BOT)
    expect(p.sent).toEqual([{ url: '/api/admin/bot-keys', method: 'POST', body: { action: 'add_key', label: LABEL } }])
    expect(p.confirms).toEqual([])
    expect(p.state).toMatchObject({ NewKey: { botName: `Portal Bot (Peyton): ${LABEL}`, key: FAKE_KEY }, Copied: false, AddOpen: false, AddLabel: '', Busy: null, Error: '' })
    expect(p.load).toHaveBeenCalledTimes(1)
  })

  test('add key failure: error shown, no modal, form keeps the typed name', async () => {
    const p = panel({ addLabel: LABEL, respond: async () => { throw new Error('nope') } })
    await p.addKey(BOT)
    expect(p.state).toEqual({ Busy: null, Error: 'Add key failed: nope' })
    expect(p.load).not.toHaveBeenCalled()
  })

  test('a failed refresh after a successful add still shows the key', async () => {
    const p = panel({ respond: async () => ({ key: FAKE_KEY }), load: async () => { throw new Error('offline') } })
    await p.addKey(BOT)
    expect(p.state.NewKey).toEqual({ botName: 'Portal Bot (Peyton)', key: FAKE_KEY })
    expect(p.state.Error).toContain('The key was created')
    expect(p.state).toMatchObject({ Busy: null, Loading: false })
  })

  test('add key does nothing while a request is in flight', async () => {
    const p = panel({ busy: 'b1' })
    await p.addKey(BOT)
    expect(p.sent).toEqual([])
  })

  test('rotate names every key; the first generate has no confirmation', async () => {
    const p = panel()
    await p.generate(BOT)
    expect(p.confirms).toEqual(['Rotate all keys for Portal Bot (Peyton)?\n\nAll 2 key(s) for this bot stop working immediately: Main (nvb_aaaa…), Portal Bot (Peyton) key (nvb_bbbb…). A single new key will be created. To keep your existing keys, cancel and use Add another key.'])
    await p.generate({ ...BOT, key: null, keys: [] })
    expect(p.confirms).toHaveLength(1)
    expect(p.bodies()).toEqual([{ action: 'generate' }, { action: 'generate' }])
  })
})
