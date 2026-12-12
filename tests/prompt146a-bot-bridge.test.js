/**
 * Prompt 146a: a partner bot key works on the normal portal /api routes (lib/bot-bridge.js
 * via lib/server-auth.js requireAuth), with one audit row per write (and per GET /api/rfi-notify);
 * prompt148: send routes need no X-Bot-Allow-Send header;
 * /api/admin/bot-keys never takes a bot key; live docs at GET /api/bot/v1/docs.
 * All Supabase, change-log and email calls are mocks: no network, no DB, no real key, no email.
 */
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-dummy'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-dummy'
process.env.SUPABASE_JWT_SECRET = 'jwt-secret-dummy-for-tests-only'

const ROOT = path.join(__dirname, '..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

const PEYTON = 'aac9f9d3-2dad-4c82-adc2-c9785d6b52c9'
const BOT_ID = 'b07b07b0-0000-4000-8000-000000000001'
const HUMAN_ID = 'c0ffee00-0000-4000-8000-000000000002'
const PEYTON_BOT_EMAIL = 'bot-peyton@bots.nv.construction'

const KEY = 'nvb_' + 'Q'.repeat(40)
const KEY_HASH = crypto.createHash('sha256').update(KEY, 'utf8').digest('hex')

// ── Supabase mock (one object for every client; state decides the answers) ──
let state
let calls
function resetState() {
  state = {
    keyRow: { id: 'key-1', bot_user_id: BOT_ID },
    keyErr: null,
    profiles: {
      [BOT_ID]: { id: BOT_ID, full_name: 'Portal Bot (Peyton)', role: 'pm', is_bot: true, company_id: null },
      [PEYTON]: { role: 'principal', company_id: null },
      [HUMAN_ID]: { role: 'pm', company_id: null },
    },
    botEmail: PEYTON_BOT_EMAIL,
    getUserByIdThrows: false,
    jwtUser: null,
  }
  calls = { tables: [], writes: [] }
}
function mockQuery(table) {
  const filters = {}
  const q = {
    select: () => q, in: () => q, is: () => q, order: () => q,
    eq: (col, val) => { filters[col] = val; return q },
    update: (u) => { calls.writes.push([table, 'update', u]); return q },
    insert: (u) => { calls.writes.push([table, 'insert', u]); return q },
    upsert: (u) => { calls.writes.push([table, 'upsert', u]); return q },
    delete: () => { calls.writes.push([table, 'delete']); return q },
    single: () => q.maybeSingle(),
    maybeSingle: async () => {
      if (table === 'bot_api_keys') {
        if (state.keyErr) return { data: null, error: { message: state.keyErr } }
        return { data: filters.key_hash === KEY_HASH ? state.keyRow : null, error: null }
      }
      if (table === 'profiles') return { data: state.profiles[filters.id] || null, error: null }
      return { data: null, error: null }
    },
    then: (res, rej) => Promise.resolve({ data: [], error: null }).then(res, rej),
  }
  return q
}
const mockClient = {
  from: (t) => { calls.tables.push(t); return mockQuery(t) },
  auth: {
    getUser: async (token) => (token === 'human-jwt' && state.jwtUser
      ? { data: { user: state.jwtUser }, error: null }
      : { data: { user: null }, error: { message: 'invalid' } }),
    admin: {
      getUserById: async (id) => {
        if (state.getUserByIdThrows) throw new Error('auth admin down')
        return id === BOT_ID ? { data: { user: { id, email: state.botEmail } }, error: null } : { data: { user: null }, error: null }
      },
    },
  },
}

const mockSend = jest.fn()
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockClient }))
jest.mock('../lib/change-log', () => ({ logChange: jest.fn(async () => ({ ok: true })) }))
jest.mock('resend', () => ({ Resend: function Resend() { this.emails = { send: (...a) => mockSend(...a) } } }))

const { logChange } = require('../lib/change-log')
const { authenticatePartnerBot, BOT_SEND_ROUTES, BOT_SEND_GET_ROUTES, AUDIT_FAILED_MESSAGE } = require('../lib/bot-bridge')
const { requireAuth, requirePM, requireRole } = require('../lib/server-auth')
const { BOT_API_DOCS_MD } = require('../lib/bot-api-docs')
const { BOT_API_ENDPOINTS, refuse } = require('../lib/bot-api')

// ── helpers ──
function makeReq({ auth, method = 'GET', url = 'https://portal.nv.construction/api/my-work', headers = {}, body } = {}) {
  const h = { ...headers }
  if (auth) h.authorization = auth
  return {
    method, url,
    headers: { get: (n) => h[n.toLowerCase()] ?? null },
    json: async () => body ?? {},
  }
}
const botReq = (opts = {}) => makeReq({ auth: `Bearer ${KEY}`, ...opts })

let consoleOut
let spies
beforeEach(() => {
  resetState()
  logChange.mockClear()
  logChange.mockImplementation(async () => ({ ok: true }))
  mockSend.mockClear()
  consoleOut = []
  spies = ['log', 'error', 'warn', 'info'].map(k => jest.spyOn(console, k).mockImplementation((...a) => { consoleOut.push(a.map(String).join(' ')) }))
})
afterEach(() => {
  spies.forEach(s => s.mockRestore())
  // No key, hash or secret ever printed
  for (const line of consoleOut) {
    expect(line).not.toContain(KEY)
    expect(line).not.toContain(KEY_HASH)
    expect(line).not.toContain(process.env.SUPABASE_JWT_SECRET)
  }
})

async function body(res) {
  const text = await res.clone().text()
  expect(text).not.toContain(KEY)
  expect(text).not.toContain(KEY_HASH)
  expect(text).not.toContain(process.env.SUPABASE_JWT_SECRET)
  try { return JSON.parse(text) } catch { return text }
}

describe('1. requireAuth without a bot key is unchanged', () => {
  test('no auth header → bridge returns null; requireAuth 401', async () => {
    expect(await authenticatePartnerBot(makeReq())).toBeNull()
    const r = await requireAuth(makeReq())
    expect(r.error.status).toBe(401)
    expect(calls.tables).toEqual([])
  })

  test('human JWT → bridge null; requireAuth returns the profile role, no viaBotKey, no audit', async () => {
    expect(await authenticatePartnerBot(makeReq({ auth: 'Bearer human-jwt' }))).toBeNull()
    state.jwtUser = { id: HUMAN_ID, email: 'pm@example.com' }
    const r = await requireAuth(makeReq({ auth: 'Bearer human-jwt', method: 'POST' }))
    expect(r.error).toBeNull()
    expect(r.userId).toBe(HUMAN_ID)
    expect(r.role).toBe('pm')
    expect(r.viaBotKey).toBeUndefined()
    expect(calls.tables).not.toContain('bot_api_keys')
    expect(logChange).not.toHaveBeenCalled()
  })

  test('a bot JWT session is still refused 403', async () => {
    state.jwtUser = { id: BOT_ID, email: PEYTON_BOT_EMAIL }
    const r = await requireAuth(makeReq({ auth: 'Bearer human-jwt' }))
    expect(r.error.status).toBe(403)
  })
})

describe('2. a valid partner bot key acts as Owner', () => {
  test('GET → principal, bot user id, viaBotKey; requirePM and requireRole(principal) pass; no audit row', async () => {
    const r = await requireAuth(botReq())
    expect(r).toEqual({
      userId: BOT_ID, email: PEYTON_BOT_EMAIL, role: 'principal', companyId: null, error: null, viaBotKey: true,
      bot: { id: BOT_ID, full_name: 'Portal Bot (Peyton)', keyId: 'key-1', ownerId: PEYTON },
    })
    expect((await requirePM(botReq())).role).toBe('principal')
    expect((await requireRole(botReq(), ['principal'])).error).toBeNull()
    expect(logChange).not.toHaveBeenCalled()
    // last_used_at stamped, nothing else written
    expect(calls.writes.map(w => w[0] + ':' + w[1])).toEqual(['bot_api_keys:update', 'bot_api_keys:update', 'bot_api_keys:update'])
    expect(Object.keys(calls.writes[0][2])).toEqual(['last_used_at'])
  })

  test('unknown or disabled key → 401', async () => {
    state.keyRow = null
    const r = await requireAuth(botReq())
    expect(r.error.status).toBe(401)
    expect((await body(r.error)).error).toBe('Invalid, disabled or revoked bot key')
  })

  test('key lookup error → 503', async () => {
    state.keyErr = 'db down'
    const r = await requireAuth(botReq())
    expect(r.error.status).toBe(503)
  })

  test('profile not a bot → 403', async () => {
    state.profiles[BOT_ID] = { id: BOT_ID, full_name: 'Someone', role: 'pm', is_bot: false }
    const r = await requireAuth(botReq())
    expect(r.error.status).toBe(403)
    expect((await body(r.error)).error).toBe('This key is not linked to a bot user')
  })

  test('a non-partner bot → 403 not_partner_bot', async () => {
    state.botEmail = 'bot-other@bots.nv.construction'
    const r = await requireAuth(botReq())
    expect(r.error.status).toBe(403)
    expect(await body(r.error)).toEqual({ error: 'Bot accounts can only use the Bot API', code: 'not_partner_bot' })
  })

  test('owner lookup error → 503', async () => {
    state.getUserByIdThrows = true
    const r = await requireAuth(botReq())
    expect(r.error.status).toBe(503)
    expect((await body(r.error)).error).toBe('Could not confirm which partner this bot belongs to.')
  })

  test('rate limit → 429 with Retry-After', async () => {
    state.keyRow = { id: 'key-rate-limited', bot_user_id: BOT_ID }
    let r
    for (let i = 0; i < 121; i++) r = await authenticatePartnerBot(botReq())
    expect(r.error.status).toBe(429)
    expect(r.error.headers.get('Retry-After')).toMatch(/^\d+$/)
    expect((await body(r.error)).error).toBe('Rate limit: 120 requests per minute')
  })
})

describe('3. audit: one row per bot write, before the handler', () => {
  test('POST → exactly one logChange (bot_api_request, POST, path, bot id)', async () => {
    const r = await requireAuth(botReq({ method: 'POST', url: 'https://portal.nv.construction/api/orders' }))
    expect(r.error).toBeNull()
    expect(logChange).toHaveBeenCalledTimes(1)
    expect(logChange).toHaveBeenCalledWith({
      entity_type: 'bot_api_request', field_name: 'POST', new_value: '/api/orders',
      changed_by: BOT_ID, note: 'via Bot API (portal route)',
    })
  })

  test('logChange { ok:false } → 503 and the handler never runs', async () => {
    logChange.mockImplementation(async () => ({ ok: false, error: 'x' }))
    const r = await requireAuth(botReq({ method: 'PATCH', url: 'https://portal.nv.construction/api/orders' }))
    expect(r.error.status).toBe(503)
    expect((await body(r.error)).error).toBe('Could not write the audit log; nothing was done.')
    // A real route: the 503 comes back before the handler touches anything
    const route = require('../app/api/send-email/route')
    calls.writes = []
    const res = await route.POST(botReq({ method: 'POST', url: 'https://portal.nv.construction/api/send-email', body: { to: 'a@example.com', subject: 's', html: 'h' } }))
    expect(res.status).toBe(503)
    expect(mockSend).not.toHaveBeenCalled()
    expect(calls.writes.filter(w => w[0] !== 'bot_api_keys')).toEqual([])
  })

  test('GET and HEAD → no audit row', async () => {
    await requireAuth(botReq({ method: 'GET', url: 'https://portal.nv.construction/api/orders' }))
    await requireAuth(botReq({ method: 'HEAD', url: 'https://portal.nv.construction/api/orders' }))
    expect(logChange).not.toHaveBeenCalled()
  })
})

describe('4. send routes (no header needed)', () => {
  test('BOT_SEND_ROUTES: 34 inventory routes, with the key ones', () => {
    expect(BOT_SEND_ROUTES).toHaveLength(34)
    expect(new Set(BOT_SEND_ROUTES).size).toBe(34)
    for (const p of ['/api/send-email', '/api/notify-sub', '/api/lien-waiver', '/api/subcontracts/signwell', '/api/sub-initiate-sign']) {
      expect(BOT_SEND_ROUTES).toContain(p)
    }
    // Every "Sends: yes" row of the route inventory, if that file is present
    const inv = '/workspace/portal-fixes/prompt146-route-inventory.md'
    if (fs.existsSync(inv)) {
      const yes = fs.readFileSync(inv, 'utf8').split('\n').map(l => /^\| (\/api\/\S+) \|.*\| yes \|$/.exec(l)).filter(Boolean).map(m => m[1])
      expect([...BOT_SEND_ROUTES].sort()).toEqual(yes.sort())
    }
    expect(BOT_SEND_GET_ROUTES).toEqual(['/api/rfi-notify'])
  })

  const SEND_NOTE = 'via Bot API (portal route), send route'

  test('POST /api/send-email with no header → passes as principal, one audit row with the send-route note', async () => {
    const r = await requireAuth(botReq({ method: 'POST', url: 'https://portal.nv.construction/api/send-email', body: { to: 'a@example.com', subject: 's', html: 'h' } }))
    expect(r.error).toBeNull()
    expect(r.role).toBe('principal')
    expect(logChange).toHaveBeenCalledTimes(1)
    expect(logChange).toHaveBeenCalledWith({
      entity_type: 'bot_api_request', field_name: 'POST', new_value: '/api/send-email',
      changed_by: BOT_ID, note: SEND_NOTE,
    })
    // Through the real route: auth passes, the body is then validated (missing fields → 400, nothing sent)
    const res = await require('../app/api/send-email/route').POST(botReq({ method: 'POST', url: 'https://portal.nv.construction/api/send-email', body: {} }))
    expect(res.status).toBe(400)
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('trailing slash and other methods pass with no header, each audited as a send route', async () => {
    for (const m of ['PUT', 'PATCH', 'DELETE']) {
      const r = await requireAuth(botReq({ method: m, url: 'https://portal.nv.construction/api/notify-sub/' }))
      expect([m, r.error]).toEqual([m, null])
    }
    expect(logChange).toHaveBeenCalledTimes(3)
    expect(logChange.mock.calls.map(c => [c[0].field_name, c[0].note])).toEqual([['PUT', SEND_NOTE], ['PATCH', SEND_NOTE], ['DELETE', SEND_NOTE]])
  })

  test('an X-Bot-Allow-Send header changes nothing', async () => {
    for (const v of ['1', 'TRUE']) {
      const r = await requireAuth(botReq({ method: 'POST', url: 'https://portal.nv.construction/api/send-email', headers: { 'x-bot-allow-send': v } }))
      expect([v, r.error]).toEqual([v, null])
    }
    expect(logChange).toHaveBeenCalledTimes(2)
    expect(logChange.mock.calls.map(c => c[0].note)).toEqual([SEND_NOTE, SEND_NOTE])
  })

  test('GET /api/rfi-notify (sends a test email) → passes with no header and writes one audit row', async () => {
    const g = await requireAuth(botReq({ url: 'https://portal.nv.construction/api/rfi-notify?job_id=1' }))
    expect(g.error).toBeNull()
    expect(logChange).toHaveBeenCalledTimes(1)
    expect(logChange).toHaveBeenCalledWith({
      entity_type: 'bot_api_request', field_name: 'GET', new_value: '/api/rfi-notify',
      changed_by: BOT_ID, note: SEND_NOTE,
    })
  })

  test('GET /api/rfi-notify with logChange { ok:false } → 503 audit failed', async () => {
    logChange.mockImplementation(async () => ({ ok: false, error: 'x' }))
    const g = await requireAuth(botReq({ url: 'https://portal.nv.construction/api/rfi-notify?job_id=1' }))
    expect(g.error.status).toBe(503)
    expect((await body(g.error)).error).toBe(AUDIT_FAILED_MESSAGE)
  })

  test('GET on other send routes passes with no audit row', async () => {
    expect((await requireAuth(botReq({ url: 'https://portal.nv.construction/api/lookaheads/send?id=1' }))).error).toBeNull()
    expect((await requireAuth(botReq({ url: 'https://portal.nv.construction/api/signing-requests' }))).error).toBeNull()
    expect(logChange).not.toHaveBeenCalled()
  })

  test('a non-send route write carries the plain note', async () => {
    const r = await requireAuth(botReq({ method: 'DELETE', url: 'https://portal.nv.construction/api/orders' }))
    expect(r.error).toBeNull()
    expect(logChange).toHaveBeenCalledTimes(1)
    expect(logChange.mock.calls[0][0].note).toBe('via Bot API (portal route)')
  })

  test('source: the send gate is gone', () => {
    const src = read('lib/bot-bridge.js')
    for (const s of ['x-bot-allow-send', 'send_confirm_required', 'SEND_HEADER', 'SEND_CONFIRM_MESSAGE']) expect(src).not.toContain(s)
  })
})

describe('5. /api/admin/bot-keys never takes a bot key', () => {
  const route = require('../app/api/admin/bot-keys/route')
  test('GET and POST with an nvb_ key → 404, no bot_api_keys query or write', async () => {
    for (const [fn, method] of [['GET', 'GET'], ['POST', 'POST']]) {
      const res = await route[fn](botReq({ method, url: 'https://portal.nv.construction/api/admin/bot-keys', body: { action: 'generate' } }))
      expect([fn, res.status]).toEqual([fn, 404])
      expect(await body(res)).toEqual({ error: 'Not found' })
    }
    expect(calls.tables).toEqual([])
    expect(calls.writes).toEqual([])
    expect(logChange).not.toHaveBeenCalled()
  })

  test('the bridge itself also refuses bot-keys paths with 404', async () => {
    const r = await authenticatePartnerBot(botReq({ url: 'https://portal.nv.construction/api/admin/bot-keys' }))
    expect(r.error.status).toBe(404)
  })

  test('GET/POST/PATCH/DELETE on bot-keys with a valid partner bot key → 404 and no audit row', async () => {
    for (const m of ['GET', 'POST', 'PATCH', 'DELETE']) {
      const r = await requireAuth(botReq({ method: m, url: 'https://portal.nv.construction/api/admin/bot-keys' }))
      expect([m, r.error?.status]).toEqual([m, 404])
    }
    expect(logChange).not.toHaveBeenCalled()
  })

  test('auth.viaBotKey after requireAuth → 404 too', async () => {
    await jest.isolateModulesAsync(async () => {
      jest.doMock('../lib/server-auth', () => ({ requireAuth: async () => ({ userId: PEYTON, role: 'principal', error: null, viaBotKey: true }) }))
      const r2 = require('../app/api/admin/bot-keys/route')
      expect((await r2.GET(makeReq())).status).toBe(404)
      expect((await r2.POST(makeReq({ method: 'POST', body: { action: 'generate' } }))).status).toBe(404)
    })
    jest.dontMock('../lib/server-auth')
    expect(calls.tables).toEqual([])
  })

  test('a human partner JWT still works', async () => {
    state.jwtUser = { id: PEYTON, email: 'peyton@example.com' }
    const res = await route.GET(makeReq({ auth: 'Bearer human-jwt' }))
    expect(res.status).toBe(200)
    expect(Array.isArray((await body(res)).bots)).toBe(true)
  })

  test('source: requirePartner checks parseBotKey before requireAuth and viaBotKey after', () => {
    const src = read('app/api/admin/bot-keys/route.js')
    const fn = src.slice(src.indexOf('async function requirePartner'), src.indexOf('const sameEmail'))
    expect(fn.indexOf('parseBotKey(')).toBeGreaterThan(-1)
    expect(fn.indexOf('parseBotKey(')).toBeLessThan(fn.indexOf('await requireAuth'))
    expect(fn.indexOf('auth.viaBotKey')).toBeGreaterThan(fn.indexOf('await requireAuth'))
  })
})

describe('6. live docs', () => {
  const docs = require('../app/api/bot/v1/docs/route')

  test('bot key → 200 text/markdown, no-store', async () => {
    const res = await docs.GET(botReq({ url: 'https://portal.nv.construction/api/bot/v1/docs' }))
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('text/markdown; charset=utf-8')
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(await body(res)).toBe(BOT_API_DOCS_MD)
  })

  test('no auth → 401; human non-partner → 404; human partner → 200', async () => {
    expect((await docs.GET(makeReq())).status).toBe(401)
    state.jwtUser = { id: HUMAN_ID, email: 'pm@example.com' }
    expect((await docs.GET(makeReq({ auth: 'Bearer human-jwt' }))).status).toBe(404)
    state.jwtUser = { id: PEYTON, email: 'peyton@example.com' }
    expect((await docs.GET(makeReq({ auth: 'Bearer human-jwt' }))).status).toBe(200)
  })

  test('other methods refused 403', async () => {
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) expect([m, (await docs[m](makeReq())).status]).toEqual([m, 403])
  })

  test('docs/bot-api.md === BOT_API_DOCS_MD', () => {
    expect(read('docs/bot-api.md')).toBe(BOT_API_DOCS_MD)
  })

  test('docs cover the portal routes', () => {
    for (const s of ['## Portal routes (/api/*)', 'Sending is immediate', 'no longer needed', 'not_partner_bot',
      '`/api/admin/bot-keys` returns `404`', '| `/api/send-email` | POST | requireAuth | yes |', '| `/api/repair-company-links` | GET/POST | requireRole |  |']) {
      expect(BOT_API_DOCS_MD).toContain(s)
    }
    expect(BOT_API_DOCS_MD).not.toContain('| `/api/admin/bot-keys` |')
    expect(BOT_API_DOCS_MD).not.toContain('| `/api/billing-reminders` |')
    expect(BOT_API_DOCS_MD).not.toContain('| `/api/signwell/webhook` |')
    expect(BOT_API_DOCS_MD).not.toContain('send_confirm_required')
    expect(BOT_API_DOCS_MD).not.toContain('X-Bot-Allow-Send: true')
    expect((BOT_API_DOCS_MD.match(/^\| `\/api\//gm) || []).length).toBe(141)
  })

  test('index and endpoint list point to the docs; refuse() points to portal routes', async () => {
    const rows = BOT_API_ENDPOINTS.map(e => `${e.method} ${e.path}`)
    expect(rows).toContain('GET /api/bot/v1/docs')
    expect(rows).toContain('ANY /api/*')
    const j = await refuse().json()
    expect(refuse().status).toBe(403)
    expect(j.error).toContain('portal routes')
    expect(j.error).toContain('/api/bot/v1/docs')
    expect(Array.isArray(j.refused)).toBe(true)
    const idx = read('app/api/bot/v1/route.js')
    expect(idx).toContain("docs_url: '/api/bot/v1/docs'")
    expect(idx).not.toContain('send_header')
  })

  test('BotAccessPanel shows the docs in a collapsed section; no new hex colors', () => {
    const src = read('app/admin/BotAccessPanel.js')
    expect(src).not.toContain('(docs/bot-api.md)')
    expect(src).toContain('href="#bot-api-docs"')
    expect(src).toContain('<details id="bot-api-docs"')
    expect(src).toContain('{BOT_API_DOCS_MD}')
    expect(src).toContain('Bots read the same docs at GET https://portal.nv.construction/api/bot/v1/docs with their key.')
    expect(src).not.toMatch(/<details[^>]*\bopen\b/)
  })
})
