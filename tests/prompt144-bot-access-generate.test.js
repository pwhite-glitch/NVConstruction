/**
 * Prompt 144: Bot Access "Generate my key".
 *
 * Each partner (Peyton, Nishil, Vivek) generates a key for their OWN bot on the hidden /bot-access page
 * (prompt 145; the old /admin?tab=bots link redirects there).
 * The first Generate creates that partner's bot user (lib/bot-provision.js ensureBotUser), so
 * nobody has to run scripts/create-bot-users.js. All Supabase calls here are mocks: no network,
 * no DB, no real key, no email.
 */
import fs from 'fs'
import path from 'path'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-dummy'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-dummy'
const SENTINEL = 'SENTINEL-jwt-secret-value-do-not-echo-0123456789'

const PEYTON = 'aac9f9d3-2dad-4c82-adc2-c9785d6b52c9'
const NISHIL = 'd212ce95-68eb-496a-b50a-b95c526ff18f'
const VIVEK = 'f0cb21f1-2bbf-446e-b79b-550c9ba9c375'
const PARTNERS = [
  ['Peyton', PEYTON, 'bot-peyton@bots.nv.construction', 'Portal Bot (Peyton)'],
  ['Nishil', NISHIL, 'bot-nishil@bots.nv.construction', 'Portal Bot (Nishil)'],
  ['Vivek', VIVEK, 'bot-vivek@bots.nv.construction', 'Portal Bot (Vivek)'],
]
const OTHER_VIVEK = 'b0e83ea3-0000-4000-8000-000000000000' // a non-partner profile (subcontractor "Vivek Patel")

let db
let authUsers
let calls
let mockAuth
let createBehavior
let idSeq

function nextId(prefix) { idSeq += 1; return `${prefix}-${idSeq}` }

function mockQuery(table) {
  const filters = []
  let op = null // { kind: 'update'|'insert'|'upsert', payload }
  let wantRows = false
  const match = () => (db[table] || []).filter(r => filters.every(f => f(r)))
  const run = () => {
    if (op?.kind === 'update') {
      const hit = match()
      hit.forEach(r => Object.assign(r, op.payload))
      return { data: wantRows ? hit.map(r => ({ ...r })) : null, error: null }
    }
    if (op?.kind === 'insert') {
      const row = { id: nextId(table), ...op.payload }
      ;(db[table] ||= []).push(row)
      return { data: [{ ...row }], error: null }
    }
    if (op?.kind === 'upsert') {
      const list = (db[table] ||= [])
      const existing = list.find(r => r.id === op.payload.id)
      if (existing) Object.assign(existing, op.payload)
      else list.push({ ...op.payload })
      return { data: null, error: null }
    }
    return { data: match().map(r => ({ ...r })), error: null }
  }
  const q = {
    select: () => { if (op) wantRows = true; return q },
    eq: (c, v) => { filters.push(r => r[c] === v); return q },
    in: (c, vs) => { filters.push(r => vs.includes(r[c])); return q },
    is: (c, v) => { filters.push(r => (r[c] ?? null) === v); return q },
    order: (c) => { q._order = c; return q },
    update: (u) => { calls.update.push({ table, payload: u }); op = { kind: 'update', payload: u }; return q },
    insert: (u) => { calls.insert.push({ table, payload: u }); op = { kind: 'insert', payload: u }; return q },
    upsert: (u, opts) => { calls.upsert.push({ table, payload: u, opts }); op = { kind: 'upsert', payload: u }; return q },
    single: () => Promise.resolve({ data: run().data?.[0] ?? null, error: null }),
    maybeSingle: () => Promise.resolve({ data: run().data?.[0] ?? null, error: null }),
    then: (res, rej) => {
      const out = run()
      if (q._order && Array.isArray(out.data)) out.data.sort((a, b) => String(a[q._order]).localeCompare(String(b[q._order])))
      return Promise.resolve(out).then(res, rej)
    },
  }
  return q
}

const mockAdmin = {
  from: (table) => mockQuery(table),
  auth: {
    admin: {
      listUsers: async ({ page = 1, perPage = 50 } = {}) => {
        calls.listUsers.push({ page, perPage })
        return { data: { users: authUsers.slice((page - 1) * perPage, page * perPage) }, error: null }
      },
      getUserById: async (id) => ({ data: { user: authUsers.find(u => u.id === id) || null }, error: null }),
      createUser: async (attrs) => {
        calls.createUser.push(attrs)
        const make = () => {
          const user = { id: nextId('botuser'), email: attrs.email }
          authUsers.push(user)
          // signup trigger (handle_new_user) inserts the profile as 'subcontractor'
          db.profiles.push({ id: user.id, full_name: attrs.user_metadata?.full_name, role: 'subcontractor', is_bot: false })
          return user
        }
        if (createBehavior === 'fail') return { data: null, error: { message: 'Database error creating new user' } }
        if (createBehavior === 'race') { make(); return { data: null, error: { message: 'A user with this email address has already been registered', code: 'email_exists' } } }
        return { data: { user: make() }, error: null }
      },
      updateUserById: async (id, attrs) => { calls.updateUserById.push({ id, attrs }); return { data: { user: { id } }, error: null } },
    },
  },
}

jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockAdmin }))
jest.mock('../lib/server-auth', () => ({ requireAuth: async () => mockAuth }))
jest.mock('../lib/change-log', () => ({ logChange: jest.fn() }))

const route = require('../app/api/admin/bot-keys/route')
const { logChange } = require('../lib/change-log')
const { hashBotKey } = require('../lib/bot-auth')
const { ensureBotUser } = require('../lib/bot-provision')
const { PARTNER_BOTS, PARTNER_IDS, partnerBot } = require('../lib/partners')

let consoleOut
const CONSOLE = ['log', 'error', 'warn', 'info', 'debug']

beforeEach(() => {
  idSeq = 0
  db = { profiles: [], bot_api_keys: [] }
  authUsers = []
  calls = { createUser: [], updateUserById: [], upsert: [], insert: [], update: [], listUsers: [] }
  createBehavior = 'ok'
  mockAuth = { userId: PEYTON, role: 'principal', error: null }
  process.env.SUPABASE_JWT_SECRET = SENTINEL
  logChange.mockClear()
  consoleOut = []
  for (const m of CONSOLE) jest.spyOn(console, m).mockImplementation((...a) => { consoleOut.push(a.map(String).join(' ')) })
})
afterEach(() => { jest.restoreAllMocks() })

const req = (body) => ({ headers: { get: () => null }, json: async () => body })
const as = (userId, role = 'principal') => { mockAuth = { userId, role, error: null } }
async function call(fn, body) {
  const res = await route[fn](req(body))
  return { status: res.status, json: await res.json() }
}
const writeCount = () => calls.createUser.length + calls.updateUserById.length + calls.upsert.length + calls.insert.length + calls.update.length

function seedBot(email, full_name) {
  const user = { id: nextId('botuser'), email }
  authUsers.push(user)
  db.profiles.push({ id: user.id, full_name, role: 'pm', is_bot: true })
  return user.id
}
function seedAllBots() {
  return Object.fromEntries(PARTNERS.map(([n, , email, name]) => [n, seedBot(email, name)]))
}
const allWrites = () => JSON.stringify([calls.createUser, calls.updateUserById, calls.upsert, calls.insert, calls.update])

describe('1. non-partners are refused before any admin call', () => {
  test.each([['principal'], ['admin']])('role %s, not a partner id: GET and POST 404 (prompt 145), zero writes', async (role) => {
    for (const id of [OTHER_VIVEK, 'random-user']) {
      as(id, role)
      expect((await call('GET')).status).toBe(404)
      for (const body of [{ action: 'generate' }, { action: 'rotate' }, { action: 'set_enabled', key_id: 'k', enabled: false }, { action: 'revoke', key_id: 'k' }]) {
        expect((await call('POST', body)).status).toBe(404)
      }
    }
    expect(writeCount()).toBe(0)
    expect(calls.listUsers).toHaveLength(0)
    expect(logChange).not.toHaveBeenCalled()
  })

  test('requireAuth error (401) passes straight through', async () => {
    // a fresh Response per request (a body can only be read once)
    mockAuth = { error: Response.json({ error: 'Unauthorized' }, { status: 401 }) }
    expect((await call('GET')).status).toBe(401)
    mockAuth = { error: Response.json({ error: 'Unauthorized' }, { status: 401 }) }
    expect((await call('POST', { action: 'generate' })).status).toBe(401)
    expect(writeCount()).toBe(0)
  })
})

describe('2. generate creates the partner\'s own bot user on first use', () => {
  const passwords = []
  test.each(PARTNERS)('%s', async (_n, partnerId, email, full_name) => {
    as(partnerId)
    const { status, json } = await call('POST', { action: 'generate' })
    expect(status).toBe(200)
    expect(calls.createUser).toHaveLength(1)
    const c = calls.createUser[0]
    expect(c.email).toBe(email)
    expect(c.email_confirm).toBe(true)
    expect(c.ban_duration).toBe('876000h')
    expect(c.user_metadata).toEqual({ full_name })
    expect(typeof c.password).toBe('string')
    expect(c.password.length).toBeGreaterThanOrEqual(32)
    expect(JSON.stringify(json)).not.toContain(c.password)
    expect(consoleOut.join('\n')).not.toContain(c.password)
    expect(passwords).not.toContain(c.password)
    passwords.push(c.password)

    const botId = authUsers.find(u => u.email === email).id
    expect(calls.upsert).toEqual([{ table: 'profiles', payload: { id: botId, full_name, role: 'pm', is_bot: true }, opts: { onConflict: 'id' } }])
    expect(db.profiles.find(p => p.id === botId)).toMatchObject({ role: 'pm', is_bot: true })
    expect(calls.insert.filter(i => i.table === 'bot_api_keys')).toHaveLength(1)
    expect(json.key).toMatch(/^nvb_[A-Za-z0-9_-]{43}$/)
    expect(json).toMatchObject({ ok: true, created_bot_user: true, bot_user_id: botId, key_prefix: json.key.slice(0, 8) })
    expect(db.bot_api_keys[0].created_by).toBe(partnerId)
    expect(logChange.mock.calls[0][0].note).toContain(', bot user created')
  })
})

describe('3. key is shown once and stored only as a hash', () => {
  test('hash + prefix stored, raw key nowhere else; second call rotates', async () => {
    as(NISHIL)
    const first = (await call('POST', { action: 'generate' })).json
    const row1 = db.bot_api_keys[0]
    expect(row1.key_hash).toBe(hashBotKey(first.key))
    expect(row1.key_prefix).toBe(first.key.slice(0, 8))
    expect(row1.rotated_at).toBeNull()
    expect(JSON.stringify(db)).not.toContain(first.key)
    expect(allWrites()).not.toContain(first.key)
    expect(JSON.stringify(logChange.mock.calls)).not.toContain(first.key)
    expect(consoleOut.join('\n')).not.toContain(first.key)

    const second = (await call('POST', { action: 'generate' })).json
    expect(second.key).not.toBe(first.key)
    expect(second.created_bot_user).toBe(false)
    expect(calls.createUser).toHaveLength(1)
    const r1 = db.bot_api_keys.find(r => r.id === first.key_id)
    const r2 = db.bot_api_keys.find(r => r.id === second.key_id)
    expect(r1.revoked_at).toBeTruthy()
    expect(r1.enabled).toBe(false)
    expect(r2.rotated_at).toBeTruthy()
    expect(r2.key_hash).toBe(hashBotKey(second.key))
    for (const k of [first.key, second.key]) {
      expect(JSON.stringify(db)).not.toContain(k)
      expect(allWrites()).not.toContain(k)
      expect(JSON.stringify(logChange.mock.calls)).not.toContain(k)
      expect(consoleOut.join('\n')).not.toContain(k)
    }
    expect(logChange.mock.calls[1][0].note).toMatch(/rotated/)
  })
})

describe('4. own bot only', () => {
  test.each([['generate'], ['rotate']])('Nishil cannot %s for Peyton\'s bot; with no id he gets his own', async (action) => {
    const ids = seedAllBots()
    as(NISHIL)
    const denied = await call('POST', { action, bot_user_id: ids.Peyton })
    expect(denied.status).toBe(403)
    expect(denied.json.error).toBe('You can only generate a key for your own bot.')
    expect(writeCount()).toBe(0)
    expect(logChange).not.toHaveBeenCalled()

    const ok = await call('POST', { action })
    expect(ok.status).toBe(200)
    expect(ok.json.bot_user_id).toBe(ids.Nishil)
    expect(db.bot_api_keys).toHaveLength(1)
    expect(db.bot_api_keys[0].bot_user_id).toBe(ids.Nishil)

    const own = await call('POST', { action, bot_user_id: ids.Nishil })
    expect(own.status).toBe(200)
    expect(own.json.bot_user_id).toBe(ids.Nishil)
  })

  test('an id given before the caller\'s bot exists is refused, with no writes', async () => {
    const peytonBot = seedBot('bot-peyton@bots.nv.construction', 'Portal Bot (Peyton)')
    as(VIVEK)
    expect((await call('POST', { action: 'generate', bot_user_id: peytonBot })).status).toBe(403)
    expect(writeCount()).toBe(0)
  })
})

describe('5. existing bot user and createUser errors', () => {
  test('found on page 2 of the paged lookup: no createUser, updateUserById + upsert, created_bot_user false', async () => {
    for (let i = 0; i < 1000; i++) authUsers.push({ id: `filler-${i}`, email: `person${i}@example.com` })
    const botId = seedBot('bot-vivek@bots.nv.construction', 'Portal Bot (Vivek)')
    as(VIVEK)
    const { status, json } = await call('POST', { action: 'generate' })
    expect(status).toBe(200)
    expect(calls.listUsers.map(c => c.page)).toEqual([1, 2])
    expect(calls.createUser).toHaveLength(0)
    expect(calls.updateUserById).toEqual([{ id: botId, attrs: { email_confirm: true, ban_duration: '876000h' } }])
    expect(calls.upsert[0].payload).toEqual({ id: botId, full_name: 'Portal Bot (Vivek)', role: 'pm', is_bot: true })
    expect(json).toMatchObject({ created_bot_user: false, bot_user_id: botId })
    expect(logChange.mock.calls[0][0].note).not.toContain('bot user created')
  })

  test('"already registered" then found on re-lookup works', async () => {
    createBehavior = 'race'
    as(PEYTON)
    const { status, json } = await call('POST', { action: 'generate' })
    expect(status).toBe(200)
    expect(calls.createUser).toHaveLength(1)
    const botId = authUsers.find(u => u.email === 'bot-peyton@bots.nv.construction').id
    expect(json.bot_user_id).toBe(botId)
    expect(calls.upsert[0].payload).toEqual({ id: botId, full_name: 'Portal Bot (Peyton)', role: 'pm', is_bot: true })
    expect(db.bot_api_keys).toHaveLength(1)
  })

  test('any other createUser error: 500, generic message, no key row, no password logged', async () => {
    createBehavior = 'fail'
    as(PEYTON)
    const { status, json } = await call('POST', { action: 'generate' })
    expect(status).toBe(500)
    expect(json).toEqual({ error: 'Could not set up your bot user. Nothing was changed.' })
    expect(calls.insert).toHaveLength(0)
    expect(calls.update).toHaveLength(0)
    expect(calls.upsert).toHaveLength(0)
    expect(db.bot_api_keys).toHaveLength(0)
    expect(logChange).not.toHaveBeenCalled()
    expect(consoleOut.join('\n')).not.toContain(calls.createUser[0].password)
  })
})

describe('6. GET', () => {
  test.each(PARTNERS)('%s sees their own bot first, then the others by name', async (_n, partnerId, email, full_name) => {
    seedAllBots()
    as(partnerId)
    const { status, json } = await call('GET')
    expect(status).toBe(200)
    expect(json.bots).toHaveLength(3)
    expect(json.bots[0]).toMatchObject({ email, full_name, mine: true, provisioned: true })
    expect(json.bots.slice(1).every(b => b.mine === false)).toBe(true)
    const rest = json.bots.slice(1).map(b => b.full_name)
    expect(rest).toEqual([...rest].sort())
    expect(json.me).toEqual({ full_name, email, provisioned: true })
  })

  test('placeholder when the caller\'s bot user does not exist; no DB write', async () => {
    seedBot('bot-peyton@bots.nv.construction', 'Portal Bot (Peyton)')
    as(NISHIL)
    const { json } = await call('GET')
    expect(json.bots[0]).toEqual({ id: null, full_name: 'Portal Bot (Nishil)', email: 'bot-nishil@bots.nv.construction', key: null, keys: [], mine: true, provisioned: false })
    expect(json.bots[1]).toMatchObject({ full_name: 'Portal Bot (Peyton)', mine: false })
    expect(json.me).toEqual({ full_name: 'Portal Bot (Nishil)', email: 'bot-nishil@bots.nv.construction', provisioned: false })
    expect(writeCount()).toBe(0)
  })

  test('jwt_secret_configured follows the env; the secret value never appears', async () => {
    seedAllBots()
    as(PEYTON)
    let { json } = await call('GET')
    expect(json.jwt_secret_configured).toBe(true)
    expect(JSON.stringify(json)).not.toContain(SENTINEL)
    delete process.env.SUPABASE_JWT_SECRET
    ;({ json } = await call('GET'))
    expect(json.jwt_secret_configured).toBe(false)
    process.env.SUPABASE_JWT_SECRET = SENTINEL
    await call('POST', { action: 'generate' })
    expect(consoleOut.join('\n')).not.toContain(SENTINEL)
    expect(JSON.stringify(logChange.mock.calls)).not.toContain(SENTINEL)
  })
})

describe('7. set_enabled / revoke (kill switch for any bot) and unknown action', () => {
  test('any partner can turn off and revoke any bot\'s key; non-partner 404', async () => {
    as(PEYTON)
    const { json } = await call('POST', { action: 'generate' })
    as(VIVEK)
    expect((await call('POST', { action: 'set_enabled', key_id: json.key_id, enabled: false })).status).toBe(200)
    expect(db.bot_api_keys[0].enabled).toBe(false)
    as(OTHER_VIVEK, 'admin')
    expect((await call('POST', { action: 'revoke', key_id: json.key_id })).status).toBe(404)
    expect((await call('POST', { action: 'set_enabled', key_id: json.key_id, enabled: true })).status).toBe(404)
    expect(db.bot_api_keys[0].revoked_at ?? null).toBeNull()
    as(NISHIL)
    expect((await call('POST', { action: 'revoke', key_id: json.key_id })).status).toBe(200)
    expect(db.bot_api_keys[0].revoked_at).toBeTruthy()
  })

  test('unknown action 400', async () => {
    as(PEYTON)
    expect((await call('POST', { action: 'explode' })).status).toBe(400)
    expect(writeCount()).toBe(0)
  })
})

describe('8. ensureBotUser refuses a non-bot-domain email', () => {
  test.each([['peyton@nv.construction'], ['bot@bots.nv.construction.evil.com'], [''], [undefined]])('%s', async (email) => {
    await expect(ensureBotUser(mockAdmin, { email, full_name: 'X' })).rejects.toThrow()
    expect(writeCount()).toBe(0)
    expect(calls.listUsers).toHaveLength(0)
  })
})

describe('9. source checks', () => {
  const ROOT = path.join(__dirname, '..')
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

  test('PARTNER_BOTS ids are partner ids; emails / names match scripts/create-bot-users.js', () => {
    for (const id of Object.keys(PARTNER_BOTS)) expect(PARTNER_IDS.has(id)).toBe(true)
    expect(Object.keys(PARTNER_BOTS).sort()).toEqual([...PARTNER_IDS].sort())
    const script = read('scripts/create-bot-users.js')
    const scriptBots = [...script.matchAll(/\{\s*email:\s*'([^']+)',\s*full_name:\s*'([^']+)'\s*\}/g)].map(m => `${m[1]}|${m[2]}`)
    expect(scriptBots).toHaveLength(3)
    expect(Object.values(PARTNER_BOTS).map(b => `${b.email}|${b.full_name}`).sort()).toEqual(scriptBots.sort())
    expect(partnerBot(OTHER_VIVEK)).toBeNull()
    expect(partnerBot(undefined)).toBeNull()
    expect(partnerBot(PEYTON).key).toBe('peyton')
  })

  test('route and bot-provision import no email / notify / sign code and never console.log', () => {
    const banned = /email|notify|notification|resend|sign|invite|draw/i
    for (const rel of ['app/api/admin/bot-keys/route.js', 'lib/bot-provision.js']) {
      const src = read(rel)
      const imports = [...src.matchAll(/^import .* from ['"]([^'"]+)['"]/gm)].map(m => m[1])
      expect(imports.length).toBeGreaterThan(0)
      expect([rel, imports.filter(i => banned.test(i))]).toEqual([rel, []])
      expect(src).not.toMatch(/console\.log/)
    }
  })

  test('BotAccessPanel copy', () => {
    const src = read('app/admin/BotAccessPanel.js')
    for (const s of ['Generate my key', 'This key is shown once. Copy it now.', 'NVB_KEY', 'GET /api/bot/v1']) expect(src).toContain(s)
    expect(src).not.toContain('create-bot-users')
    expect(src).not.toContain('—')
  })
})
