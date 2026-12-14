/**
 * prompt151: 30-day portal-issued password links (reset + invite).
 * lib/password-link-tokens.js, POST /api/password-link/verify + /consume, the reset-password and
 * invite routes, and source pins on /set-password. Supabase (mock-db + auth.admin stubs) and
 * Resend are mocked; nothing live, no real email, no database.
 */
const fs = require('fs')
const path = require('path')
const { mockState, resetMockState } = require('./helpers/mock-db')

const mockGenerateLink = jest.fn()
const mockUpdateUser = jest.fn()
const mockSend = jest.fn()
let mockAuth

// mock-db has no upsert(); the invite routes upsert profiles. Minimal in-memory stand-in.
function mockUpsert(table, payload) {
  const rows = Array.isArray(payload) ? payload : [payload]
  for (const r of rows) {
    const list = mockState.db[table] || (mockState.db[table] = [])
    const existing = list.find(x => x.id === r.id)
    if (existing) Object.assign(existing, r)
    else list.push({ ...r })
  }
  mockState.calls.push({ table, op: 'upsert', payload })
  const result = { data: null, error: null }
  return { then: (res, rej) => Promise.resolve(result).then(res, rej) }
}

jest.mock('@supabase/supabase-js', () => {
  const real = require('./helpers/mock-db').supabaseModule.createClient()
  return {
    createClient: () => ({
      ...real,
      from: t => { const q = real.from(t); q.upsert = p => mockUpsert(t, p); return q },
      auth: { admin: {
        ...real.auth.admin,
        getUserById: async id => {
          const user = (require('./helpers/mock-db').mockState.authUsers || []).find(u => u.id === id)
          return user ? { data: { user }, error: null } : { data: { user: null }, error: { message: 'User not found', status: 404 } }
        },
        generateLink: (...a) => mockGenerateLink(...a),
        updateUserById: (...a) => mockUpdateUser(...a),
      } },
    }),
  }
})
jest.mock('resend', () => ({
  Resend: function Resend() { this.emails = { send: (...a) => mockSend(...a) } },
}))
jest.mock('../lib/server-auth', () => {
  const actual = jest.requireActual('../lib/server-auth')
  return {
    ...actual,
    requireAuth: async () => mockAuth,
    requirePM: async () => (actual.isPM(mockAuth.role) ? mockAuth : { error: Response.json({ error: 'Forbidden' }, { status: 403 }) }),
  }
})

const tokens = require('../lib/password-link-tokens')
const { _resetMemoryLimiter, PASSWORD_LINK_IP_LIMITS, RESET_EMAIL_LIMITS, RESET_IP_LIMITS } = require('../lib/reset-rate-limit')
const verifyRoute = require('../app/api/password-link/verify/route')
const consumeRoute = require('../app/api/password-link/consume/route')
const resetRoute = require('../app/api/reset-password/route')
const inviteSub = require('../app/api/invite-sub/route')
const inviteTeam = require('../app/api/invite-team/route')
const inviteTeamMember = require('../app/api/invite-team-member/route')

const { hashToken, generateRawToken, isPlausibleToken, passwordLinkUrl, issuePasswordLink, isMissingTokenTable } = tokens

const GENERIC = 'This link has expired or was already used. Go to the login page and choose Forgot password to get a new one.'
const DAY = 24 * 60 * 60 * 1000
const TOKEN_URL_RE = /\/set-password\?token=([A-Za-z0-9_-]{43})/

let ipSeq = 0
let ip
const post = (route, url, body, fromIp = ip) => route.POST(new Request(`http://x${url}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-forwarded-for': fromIp },
  body: typeof body === 'string' ? body : JSON.stringify(body),
}))
const verify = (token, fromIp) => post(verifyRoute, '/api/password-link/verify', { token }, fromIp)
const consume = (token, password, fromIp) => post(consumeRoute, '/api/password-link/consume', { token, password }, fromIp)
const rows = () => mockState.db.password_link_tokens || []
const rowFor = raw => rows().find(r => r.token_hash === hashToken(raw))
const inserts = () => mockState.calls.filter(c => c.table === 'password_link_tokens' && c.op === 'insert')
const tokenOf = html => (TOKEN_URL_RE.exec(html) || [])[1]
const as = (role, extra = {}) => { mockAuth = { userId: 'me', email: 'me@nv.co', role, error: null, ...extra } }

beforeEach(() => {
  resetMockState({
    profiles: [
      { id: 'me', role: 'principal', full_name: 'Olive Owner', company_id: null },
      { id: 'subadmin', role: 'sub_admin', company_id: 'co1', company_name: 'Acme Concrete', full_name: 'Ann Admin' },
      { id: 'u-sub', role: 'subcontractor', full_name: 'Sam Sub', company_id: 'co1', company_name: 'Acme Concrete', invite_email: 'sam@acme.co' },
      { id: 'u-other', role: 'subcontractor', full_name: 'Bo Other', company_id: 'co2', company_name: 'B Co', invite_email: 'bo@bco.co' },
      { id: 'u-pm', role: 'pm', full_name: 'Pat PM' },
      { id: 'u-bot', role: 'principal', is_bot: true, full_name: 'Portal Bot' },
    ],
    companies: [{ id: 'co1', name: 'Acme Concrete' }, { id: 'co2', name: 'B Co' }],
    sub_directory: [],
  })
  mockState.authUsers = [
    { id: 'me', email: 'me@nv.co' },
    { id: 'u-sub', email: 'sam@acme.co' },
    { id: 'u-other', email: 'bo@bco.co' },
    { id: 'u-pm', email: 'pm@nv.co' },
    { id: 'u-bot', email: 'bot@nv.co' },
    { id: 'u-banned', email: 'banned@acme.co', banned_until: new Date(Date.now() + 365 * DAY).toISOString() },
  ]
  // Stand-in for the partial unique index (user_id, purpose) WHERE used_at IS NULL.
  mockState.unique.password_link_tokens = [r => (r.used_at == null ? `${r.user_id}|${r.purpose}` : null)]
  _resetMemoryLimiter()
  ip = `198.51.100.${++ipSeq}`
  as('principal')
  mockGenerateLink.mockReset()
  mockGenerateLink.mockImplementation(async ({ type, email }) => {
    const existing = mockState.authUsers.find(u => u.email === email)
    if (type === 'invite') {
      if (existing) return { data: null, error: { message: 'A user with this email address has already been registered', status: 422 } }
      const user = { id: `new-${mockState.authUsers.length}`, email }
      mockState.authUsers.push(user)
      return { data: { user, properties: { action_link: `https://supabase.example/invite/${email}` } }, error: null }
    }
    return { data: { properties: { action_link: `https://supabase.example/recover/${email}` } }, error: null }
  })
  mockUpdateUser.mockReset()
  mockUpdateUser.mockResolvedValue({ data: { user: {} }, error: null })
  mockSend.mockReset()
  mockSend.mockResolvedValue({ data: { id: 'e1' }, error: null })
  jest.spyOn(console, 'error').mockImplementation(() => {})
  jest.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => { jest.restoreAllMocks() })

const logged = () => [...console.error.mock.calls, ...console.warn.mock.calls].flat().map(String).join('\n')

// ── 1. helpers ────────────────────────────────────────────────────────────────
describe('1. token helpers', () => {
  test('hashToken is SHA-256 hex', () => {
    expect(hashToken('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(hashToken(generateRawToken())).toMatch(/^[0-9a-f]{64}$/)
  })
  test('generateRawToken: 43 chars base64url, random', () => {
    const a = generateRawToken()
    const b = generateRawToken()
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(a).not.toBe(b)
  })
  test('isPlausibleToken', () => {
    expect(isPlausibleToken(generateRawToken())).toBe(true)
    for (const bad of [null, undefined, 5, '', 'a'.repeat(42), 'a'.repeat(44), 'a'.repeat(42) + '=', 'a'.repeat(42) + '/', ['a'.repeat(43)]]) {
      expect(isPlausibleToken(bad)).toBe(false)
    }
  })
  test('passwordLinkUrl uses the canonical site URL', () => {
    const orig = process.env.NEXT_PUBLIC_SITE_URL
    try {
      process.env.NEXT_PUBLIC_SITE_URL = 'https://portal.nv.construction///'
      expect(passwordLinkUrl('T')).toBe('https://portal.nv.construction/set-password?token=T')
      delete process.env.NEXT_PUBLIC_SITE_URL
      expect(passwordLinkUrl('T')).toBe('https://portal.nv.construction/set-password?token=T')
    } finally {
      if (orig === undefined) delete process.env.NEXT_PUBLIC_SITE_URL
      else process.env.NEXT_PUBLIC_SITE_URL = orig
    }
  })
  test('constants and isMissingTokenTable', () => {
    expect(tokens.PASSWORD_LINK_TTL_DAYS).toBe(30)
    expect(tokens.PASSWORD_LINK_PURPOSES).toEqual(['reset', 'invite'])
    expect(isMissingTokenTable({ code: '42P01' })).toBe(true)
    expect(isMissingTokenTable({ code: 'PGRST205' })).toBe(true)
    expect(isMissingTokenTable({ message: "Could not find the table 'public.password_link_tokens' in the schema cache" })).toBe(true)
    expect(isMissingTokenTable({ message: 'relation "public.password_link_tokens" does not exist' })).toBe(true)
    expect(isMissingTokenTable({ code: '23505', message: 'duplicate key' })).toBe(false)
    expect(isMissingTokenTable(null)).toBe(false)
  })
})

// ── 2–4. issuing ──────────────────────────────────────────────────────────────
describe('2–4. issuePasswordLink', () => {
  test('stores only the hash, 30-day expiry, purpose and created_by', async () => {
    const before = Date.now()
    const r = await issuePasswordLink(require('@supabase/supabase-js').createClient(), { userId: 'u-sub', purpose: 'reset', createdBy: 'me' })
    expect(r.ok).toBe(true)
    expect(r.url).toBe(`https://portal.nv.construction/set-password?token=${r.raw}`)
    expect(JSON.stringify(mockState.db)).not.toContain(r.raw)
    expect(JSON.stringify(mockState.calls)).not.toContain(r.raw)
    expect(rows()).toHaveLength(1)
    const row = rows()[0]
    expect(row).toMatchObject({ user_id: 'u-sub', token_hash: hashToken(r.raw), purpose: 'reset', created_by: 'me' })
    expect(row.used_at ?? null).toBeNull()
    const exp = Date.parse(row.expires_at)
    expect(Math.abs(exp - (before + 30 * DAY))).toBeLessThan(5000)
    expect(r.expiresAt).toBe(row.expires_at)
    // created_by defaults to null
    await issuePasswordLink(require('@supabase/supabase-js').createClient(), { userId: 'u-other', purpose: 'reset' })
    expect(rows()[1].created_by).toBeNull()
  })

  test('bad input → ok:false, never throws', async () => {
    const db = require('@supabase/supabase-js').createClient()
    expect((await issuePasswordLink(db, { userId: null, purpose: 'reset' })).ok).toBe(false)
    expect((await issuePasswordLink(db, { userId: 'u-sub', purpose: 'admin' })).ok).toBe(false)
    expect((await issuePasswordLink({ from: () => { throw new Error('boom') } }, { userId: 'u-sub', purpose: 'reset' })).ok).toBe(false)
  })

  test('a second link for the same user + purpose replaces the first; others untouched', async () => {
    const db = require('@supabase/supabase-js').createClient()
    const first = await issuePasswordLink(db, { userId: 'u-sub', purpose: 'reset' })
    const invite = await issuePasswordLink(db, { userId: 'u-sub', purpose: 'invite' })
    const other = await issuePasswordLink(db, { userId: 'u-other', purpose: 'reset' })
    const second = await issuePasswordLink(db, { userId: 'u-sub', purpose: 'reset' })
    expect(rowFor(first.raw).used_at).toBeTruthy()
    expect(rowFor(second.raw).used_at ?? null).toBeNull()
    expect(rowFor(invite.raw).used_at ?? null).toBeNull()
    expect(rowFor(other.raw).used_at ?? null).toBeNull()

    const v = await verify(first.raw)
    expect(v.status).toBe(400)
    expect(await v.json()).toEqual({ error: GENERIC })
    const c = await consume(first.raw, 'a-good-password')
    expect(c.status).toBe(400)
    expect(await c.json()).toEqual({ error: GENERIC })
    expect(mockUpdateUser).not.toHaveBeenCalled()
    expect((await verify(second.raw)).status).toBe(200)
    expect((await verify(invite.raw)).status).toBe(200)
  })

  test('race on the partial unique index (23505) → retries once and succeeds', async () => {
    const db = require('@supabase/supabase-js').createClient()
    let raced = false
    mockState.beforeWrite = (table, op) => {
      if (table === 'password_link_tokens' && op === 'insert' && !raced) {
        raced = true // a concurrent request inserted a live link for the same user + purpose
        mockState.db.password_link_tokens = [...rows(), { id: 'racer', user_id: 'u-sub', purpose: 'reset', token_hash: 'f'.repeat(64), expires_at: new Date(Date.now() + DAY).toISOString(), used_at: null }]
      }
    }
    const r = await issuePasswordLink(db, { userId: 'u-sub', purpose: 'reset' })
    expect(raced).toBe(true)
    expect(r.ok).toBe(true)
    expect(rows().find(x => x.id === 'racer').used_at).toBeTruthy()
    expect(rows().filter(x => x.used_at == null)).toHaveLength(1)
    expect(rowFor(r.raw).used_at ?? null).toBeNull()
  })

  test('two 23505s in a row → ok:false (one retry only)', async () => {
    const db = require('@supabase/supabase-js').createClient()
    mockState.failWrite.password_link_tokens = { insert: { code: '23505', message: 'duplicate key value violates unique constraint' } }
    const r = await issuePasswordLink(db, { userId: 'u-sub', purpose: 'reset' })
    expect(r).toMatchObject({ ok: false, missingTable: false })
  })

  test('missing table → ok:false, missingTable:true', async () => {
    const db = require('@supabase/supabase-js').createClient()
    mockState.failWrite.password_link_tokens = { update: { code: '42P01', message: 'relation "public.password_link_tokens" does not exist' } }
    expect(await issuePasswordLink(db, { userId: 'u-sub', purpose: 'reset' })).toMatchObject({ ok: false, missingTable: true })
  })
})

async function issue(userId = 'u-sub', purpose = 'reset') {
  const r = await issuePasswordLink(require('@supabase/supabase-js').createClient(), { userId, purpose, createdBy: 'me' })
  expect(r.ok).toBe(true)
  return r.raw
}

// ── 5. verify ─────────────────────────────────────────────────────────────────
describe('5. POST /api/password-link/verify', () => {
  test('valid → { ok, purpose } only; the token is not used', async () => {
    const raw = await issue('u-sub', 'invite')
    const callsBefore = mockState.calls.length
    const res = await verify(raw)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, purpose: 'invite' })
    expect(rowFor(raw).used_at ?? null).toBeNull()
    expect(mockState.calls.slice(callsBefore).filter(c => c.table === 'password_link_tokens')).toHaveLength(0)
    // reload: still valid
    expect((await verify(raw)).status).toBe(200)
  })

  test('unknown / malformed / expired / used / bad JSON → identical 400', async () => {
    const expired = await issue('u-sub', 'reset')
    rowFor(expired).expires_at = new Date(Date.now() - 1000).toISOString()
    const used = await issue('u-other', 'reset')
    rowFor(used).used_at = new Date().toISOString()
    const bodies = []
    for (const t of [generateRawToken(), 'short', '', null, 'a'.repeat(42) + '!', expired, used]) {
      const res = await verify(t)
      expect(res.status).toBe(400)
      bodies.push(await res.json())
    }
    const bad = await post(verifyRoute, '/api/password-link/verify', '{not json')
    expect(bad.status).toBe(400)
    bodies.push(await bad.json())
    for (const b of bodies) expect(b).toEqual({ error: GENERIC })
  })
})

// ── 6–7. consume ──────────────────────────────────────────────────────────────
describe('6–7. POST /api/password-link/consume', () => {
  test('happy path: sets password (email_confirm), marks used, revokes the user\'s other links', async () => {
    const reset = await issue('u-sub', 'reset')
    const invite = await issue('u-sub', 'invite')
    const other = await issue('u-other', 'reset')
    const res = await consume(reset, 'correct horse battery')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, email: 'sam@acme.co' })
    expect(mockUpdateUser).toHaveBeenCalledTimes(1)
    expect(mockUpdateUser).toHaveBeenCalledWith('u-sub', { password: 'correct horse battery', email_confirm: true })
    expect(rowFor(reset).used_at).toBeTruthy()
    expect(rowFor(invite).used_at).toBeTruthy()
    expect(rowFor(other).used_at ?? null).toBeNull()
    // nothing else written (no profiles writes)
    expect(mockState.calls.filter(c => c.table !== 'password_link_tokens' && c.op !== 'rpc')).toEqual([])
    // the password and raw token never reach logs
    expect(logged()).not.toContain('correct horse battery')
    expect(logged()).not.toContain(reset)

    const again = await consume(reset, 'correct horse battery')
    expect(again.status).toBe(400)
    expect(await again.json()).toEqual({ error: GENERIC })
    expect(mockUpdateUser).toHaveBeenCalledTimes(1)
  })

  test('two concurrent consumes of one token → exactly one succeeds', async () => {
    const raw = await issue('u-sub', 'reset')
    let release
    const gate = new Promise(r => { release = r })
    let paused = false
    mockState.pauseWrite = async (table, op, payload) => {
      if (table === 'password_link_tokens' && op === 'update' && payload?.used_at && !paused) {
        paused = true
        await gate
      }
    }
    const first = consume(raw, 'password-one')
    await new Promise(r => setTimeout(r, 0))
    expect(paused).toBe(true)
    const second = await consume(raw, 'password-two')
    release()
    const results = [await first, second]
    const statuses = results.map(r => r.status).sort()
    expect(statuses).toEqual([200, 400])
    expect(mockUpdateUser).toHaveBeenCalledTimes(1)
  })

  test('expired token → generic 400, password not set', async () => {
    const raw = await issue('u-sub', 'reset')
    rowFor(raw).expires_at = new Date(Date.now() - 1).toISOString()
    const res = await consume(raw, 'long enough pw')
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: GENERIC })
    expect(mockUpdateUser).not.toHaveBeenCalled()
  })

  test('password < 8 or > 72 chars → 400 and the link is NOT used', async () => {
    const raw = await issue('u-sub', 'reset')
    for (const pw of ['short', 'x'.repeat(7), 'x'.repeat(73), 12345678, null]) {
      const res = await consume(raw, pw)
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'Password must be 8 to 72 characters.' })
      expect(rowFor(raw).used_at ?? null).toBeNull()
    }
    expect(mockUpdateUser).not.toHaveBeenCalled()
    expect((await consume(raw, 'x'.repeat(72))).status).toBe(200)
  })

  test('malformed token → generic 400 (checked before the password)', async () => {
    const res = await consume('nope', 'x')
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: GENERIC })
  })

  test('updateUserById 4xx error → link released, 400; it works again afterwards', async () => {
    const raw = await issue('u-sub', 'reset')
    mockUpdateUser.mockResolvedValueOnce({ data: null, error: { message: 'Password is too weak', status: 422 } })
    const res = await consume(raw, 'weakweak')
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Could not set that password. Try a different one.' })
    expect(rowFor(raw).used_at ?? null).toBeNull()
    expect(logged()).not.toContain('weakweak')
    expect((await verify(raw)).status).toBe(200)
    expect((await consume(raw, 'a-much-better-one')).status).toBe(200)
  })

  test('updateUserById 5xx error / throw → link released, 500', async () => {
    const raw = await issue('u-sub', 'reset')
    mockUpdateUser.mockResolvedValueOnce({ data: null, error: { message: 'upstream', status: 500 } })
    let res = await consume(raw, 'good password')
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Something went wrong. Try the link again.' })
    expect(rowFor(raw).used_at ?? null).toBeNull()
    mockUpdateUser.mockRejectedValueOnce(new Error('network'))
    res = await consume(raw, 'good password')
    expect(res.status).toBe(500)
    expect(rowFor(raw).used_at ?? null).toBeNull()
  })

  test('banned user / bot profile / missing user → generic 400, password not set', async () => {
    for (const userId of ['u-banned', 'u-bot', 'ghost-user']) {
      const raw = await issue(userId, 'reset')
      const res = await consume(raw, 'good password')
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: GENERIC })
    }
    expect(mockUpdateUser).not.toHaveBeenCalled()
  })
})

// ── 8. rate limit ─────────────────────────────────────────────────────────────
describe('8. password-link rate limit', () => {
  test('limits are 30 / 15 min and 200 / day per IP; reset limits unchanged', () => {
    expect(PASSWORD_LINK_IP_LIMITS).toEqual([
      { bucket: 'pwlink_ip_15m', windowSeconds: 900, limit: 30 },
      { bucket: 'pwlink_ip_1d', windowSeconds: 86400, limit: 200 },
    ])
    expect(RESET_EMAIL_LIMITS.map(l => [l.windowSeconds, l.limit])).toEqual([[60, 1], [3600, 5]])
    expect(RESET_IP_LIMITS.map(l => [l.windowSeconds, l.limit])).toEqual([[900, 10], [86400, 30]])
  })

  test.each([['verify'], ['consume']])('31st %s call from one IP inside 15 min → 429 (in-memory fallback, RPC missing)', async which => {
    jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 13, 15, 0, 1))
    const call = which === 'verify' ? () => verify(generateRawToken()) : () => consume(generateRawToken(), 'good password')
    for (let i = 0; i < 30; i++) expect((await call()).status).toBe(400)
    const res = await call()
    expect(res.status).toBe(429)
    expect(await res.json()).toEqual({ error: 'Too many attempts. Please try again in a few minutes.' })
    // another IP is unaffected
    expect((await (which === 'verify' ? verify(generateRawToken(), '203.0.113.250') : consume(generateRawToken(), 'good password', '203.0.113.250'))).status).toBe(400)
    expect(console.error).not.toHaveBeenCalled() // missing RPC is expected, not an error
  })

  test('uses the auth_rate_limit_hit RPC (hashes only) when it exists', async () => {
    const hits = new Map()
    mockState.rpc.auth_rate_limit_hit = ({ p_bucket, p_key_hash, p_limit }) => {
      const k = `${p_bucket}|${p_key_hash}`
      hits.set(k, (hits.get(k) || 0) + 1)
      return { data: { allowed: hits.get(k) <= p_limit, hits: hits.get(k) }, error: null }
    }
    for (let i = 0; i < 30; i++) await verify(generateRawToken())
    expect((await verify(generateRawToken())).status).toBe(429)
    const calls = mockState.calls.filter(c => c.table === 'rpc:auth_rate_limit_hit')
    expect(calls.length).toBeGreaterThan(0)
    for (const c of calls) {
      expect(['pwlink_ip_15m', 'pwlink_ip_1d']).toContain(c.payload.p_bucket)
      expect(c.payload.p_key_hash).toMatch(/^[0-9a-f]{64}$/)
      expect(JSON.stringify(c.payload)).not.toContain(ip)
    }
  })
})

// ── 9. reset-password ─────────────────────────────────────────────────────────
describe('9. POST /api/reset-password', () => {
  const reset = (email, fromIp = ip) => post(resetRoute, '/api/reset-password', { email }, fromIp)

  test('known user → one email with a portal link (no generateLink), 30-day copy, link works', async () => {
    const res = await reset(' Sam@Acme.co ')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(mockGenerateLink).not.toHaveBeenCalled()
    expect(mockSend).toHaveBeenCalledTimes(1)
    const msg = mockSend.mock.calls[0][0]
    expect(msg.to).toBe('sam@acme.co')
    expect(msg.html).toMatch(/href="https:\/\/portal\.nv\.construction\/set-password\?token=[A-Za-z0-9_-]{43}"/)
    expect(msg.html).toContain('This link is good for 30 days and works once.')
    expect(msg.html).not.toContain('1 hour')
    const raw = tokenOf(msg.html)
    expect(rowFor(raw)).toMatchObject({ user_id: 'u-sub', purpose: 'reset', created_by: null })
    expect(await (await verify(raw)).json()).toEqual({ ok: true, purpose: 'reset' })
    expect(logged()).not.toContain(raw)
  })

  test('unknown, throttled, bot, banned and send-failure all answer the identical { ok:true }', async () => {
    const answers = []
    answers.push(await (await reset('ghost@nowhere.co')).json())
    expect(inserts()).toHaveLength(0)
    expect(mockSend).not.toHaveBeenCalled()

    answers.push(await (await reset('bot@nv.co')).json())
    answers.push(await (await reset('banned@acme.co')).json())
    expect(inserts()).toHaveLength(0)
    expect(mockSend).not.toHaveBeenCalled()

    answers.push(await (await reset('sam@acme.co')).json())
    answers.push(await (await reset('sam@acme.co')).json()) // throttled: 1/min per email
    expect(inserts()).toHaveLength(1)
    expect(mockSend).toHaveBeenCalledTimes(1)

    mockSend.mockResolvedValueOnce({ data: null, error: { message: 'resend down' } })
    answers.push(await (await reset('bo@bco.co')).json())
    expect(mockSend).toHaveBeenCalledTimes(2)
    for (const a of answers) expect(a).toEqual({ ok: true })
    expect(mockGenerateLink).not.toHaveBeenCalled()
  })

  test('token table missing (42P01) → falls back to generateLink recovery + 1-hour copy, still ok', async () => {
    mockState.failWrite.password_link_tokens = { insert: { code: '42P01', message: 'relation "public.password_link_tokens" does not exist' } }
    const res = await reset('sam@acme.co')
    expect(await res.json()).toEqual({ ok: true })
    expect(mockGenerateLink).toHaveBeenCalledTimes(1)
    expect(mockGenerateLink.mock.calls[0][0]).toMatchObject({ type: 'recovery', email: 'sam@acme.co', options: { redirectTo: 'https://portal.nv.construction/set-password' } })
    const html = mockSend.mock.calls[0][0].html
    expect(html).toContain('https://supabase.example/recover/sam@acme.co')
    expect(html).toContain('This link expires in 1 hour.')
    expect(html).not.toMatch(TOKEN_URL_RE)
  })

  test('account lookup throws → ok, nothing sent', async () => {
    // listUsers hands back a list whose lookup blows up
    mockState.authUsers = { find: () => { throw new Error('boom') } }
    const res = await reset('sam@acme.co')
    expect(await res.json()).toEqual({ ok: true })
    expect(mockSend).not.toHaveBeenCalled()
  })
})

// ── 10. invite flows ──────────────────────────────────────────────────────────
describe('10. invite routes', () => {
  const body = () => JSON.parse(JSON.stringify(mockSend.mock.calls.at(-1)[0]))
  const linkTypes = () => mockGenerateLink.mock.calls.map(c => c[0].type)

  test('invite-sub new invite → portal link purpose invite, 30-day note', async () => {
    as('pm')
    const res = await post(inviteSub, '/api/invite-sub', { email: 'fresh@new.co', company_name: 'Acme Concrete', full_name: 'Fresh P' })
    expect(res.status).toBe(200)
    expect((await res.json()).action).toBe('invited')
    expect(linkTypes()).toEqual(['invite'])
    const html = body().html
    const raw = tokenOf(html)
    expect(raw).toBeTruthy()
    expect(html).not.toContain('https://supabase.example/invite/')
    expect(html).toContain('This link stays good for 30 days.')
    expect(rowFor(raw)).toMatchObject({ purpose: 'invite', created_by: 'me' })
    expect(rowFor(raw).user_id).toMatch(/^new-/)
  })

  test('invite-sub existing sub → portal link purpose reset, no recovery call', async () => {
    as('pm')
    const res = await post(inviteSub, '/api/invite-sub', { email: 'sam@acme.co' })
    expect(res.status).toBe(200)
    expect((await res.json()).action).toBe('reset')
    expect(linkTypes()).toEqual(['invite'])
    const raw = tokenOf(body().html)
    expect(rowFor(raw)).toMatchObject({ user_id: 'u-sub', purpose: 'reset', created_by: 'me' })
  })

  test('invite-sub existing office account → 403 before any token', async () => {
    as('pm')
    const res = await post(inviteSub, '/api/invite-sub', { email: 'pm@nv.co' })
    expect(res.status).toBe(403)
    expect(inserts()).toHaveLength(0)
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('invite-sub falls back to the old links when the table is missing', async () => {
    as('pm')
    mockState.failWrite.password_link_tokens = { insert: { code: '42P01', message: 'relation "public.password_link_tokens" does not exist' } }
    await post(inviteSub, '/api/invite-sub', { email: 'fresh@new.co', company_name: 'Acme Concrete' })
    expect(body().html).toContain('https://supabase.example/invite/fresh@new.co')
    expect(body().html).not.toContain('30 days')
    await post(inviteSub, '/api/invite-sub', { email: 'sam@acme.co' })
    expect(linkTypes()).toEqual(['invite', 'invite', 'recovery'])
    expect(body().html).toContain('https://supabase.example/recover/sam@acme.co')
  })

  test('invite-team POST new → portal link to the email and inviteUrl for the Owner', async () => {
    as('principal')
    const res = await post(inviteTeam, '/api/invite-team', { email: 'newpm@nv.co', role: 'pm', full_name: 'New PM' })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.inviteUrl).toMatch(TOKEN_URL_RE)
    expect(body().html).toContain(json.inviteUrl)
    expect(rowFor(tokenOf(json.inviteUrl))).toMatchObject({ purpose: 'invite', created_by: 'me' })
    expect(linkTypes()).toEqual(['invite'])
  })

  test('invite-team POST existing → purpose reset, no recovery call', async () => {
    as('principal')
    const res = await post(inviteTeam, '/api/invite-team', { email: 'pm@nv.co', role: 'apm' })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(rowFor(tokenOf(json.inviteUrl))).toMatchObject({ user_id: 'u-pm', purpose: 'reset' })
    expect(linkTypes()).toEqual(['invite'])
  })

  test('invite-team POST: re-inviting the last Owner as non-Owner refuses before any token', async () => {
    as('principal')
    mockState.db.profiles = mockState.db.profiles.filter(p => p.id !== 'u-bot')
    const res = await post(inviteTeam, '/api/invite-team', { email: 'me@nv.co', role: 'pm' })
    expect(res.status).toBe(409)
    expect(inserts()).toHaveLength(0)
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('invite-team POST non-Owner → 403, no token', async () => {
    as('pm')
    const res = await post(inviteTeam, '/api/invite-team', { email: 'x@nv.co', role: 'pm' })
    expect(res.status).toBe(403)
    expect(inserts()).toHaveLength(0)
  })

  test('invite-team PATCH (email change) → portal reset link; resetUrl only to Owners; fallback when missing', async () => {
    as('principal')
    const res = await inviteTeam.PATCH(new Request('http://x/api/invite-team', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user_id: 'u-pm', email: 'pm2@nv.co', role: 'pm' }) }))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.resetUrl).toMatch(TOKEN_URL_RE)
    expect(rowFor(tokenOf(json.resetUrl))).toMatchObject({ user_id: 'u-pm', purpose: 'reset', created_by: 'me' })
    expect(body().html).toContain(json.resetUrl)
    expect(mockGenerateLink).not.toHaveBeenCalled()

    mockState.failWrite.password_link_tokens = { insert: { code: '42P01', message: 'relation "public.password_link_tokens" does not exist' } }
    const res2 = await inviteTeam.PATCH(new Request('http://x/api/invite-team', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user_id: 'u-pm', email: 'pm3@nv.co', role: 'pm' }) }))
    expect((await res2.json()).resetUrl).toBe('https://supabase.example/recover/pm3@nv.co')
    expect(linkTypes()).toEqual(['recovery'])
  })

  test('invite-team-member new → purpose invite; existing same-company → purpose reset, no recovery', async () => {
    as('sub_admin', { userId: 'subadmin' })
    let res = await post(inviteTeamMember, '/api/invite-team-member', { company_id: 'co1', email: 'newbie@acme.co', full_name: 'New Bie' })
    expect(res.status).toBe(200)
    let raw = tokenOf(body().html)
    expect(rowFor(raw)).toMatchObject({ purpose: 'invite', created_by: 'subadmin' })
    expect(body().html).toContain('This link stays good for 30 days.')

    res = await post(inviteTeamMember, '/api/invite-team-member', { company_id: 'co1', email: 'sam@acme.co' })
    expect(res.status).toBe(200)
    raw = tokenOf(body().html)
    expect(rowFor(raw)).toMatchObject({ user_id: 'u-sub', purpose: 'reset' })
    expect(linkTypes()).toEqual(['invite', 'invite'])
  })

  test('invite-team-member: other-company sub and office accounts refuse before any token', async () => {
    as('sub_admin', { userId: 'subadmin' })
    expect((await post(inviteTeamMember, '/api/invite-team-member', { company_id: 'co1', email: 'bo@bco.co' })).status).toBe(403)
    expect((await post(inviteTeamMember, '/api/invite-team-member', { company_id: 'co1', email: 'pm@nv.co' })).status).toBe(403)
    expect((await post(inviteTeamMember, '/api/invite-team-member', { company_id: 'co2', email: 'x@bco.co' })).status).toBe(403)
    expect(inserts()).toHaveLength(0)
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('invite-team-member falls back to recovery when the table is missing', async () => {
    as('sub_admin', { userId: 'subadmin' })
    mockState.failWrite.password_link_tokens = { insert: { code: '42P01', message: 'relation "public.password_link_tokens" does not exist' } }
    await post(inviteTeamMember, '/api/invite-team-member', { company_id: 'co1', email: 'sam@acme.co' })
    expect(linkTypes()).toEqual(['invite', 'recovery'])
    expect(body().html).toContain('https://supabase.example/recover/sam@acme.co')
  })
})

// ── 11. source pins ───────────────────────────────────────────────────────────
describe('11. source pins', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
  test('/set-password calls the new routes and keeps the old Supabase path', () => {
    const src = read('app/set-password/page.js')
    expect(src).toContain('/api/password-link/verify')
    expect(src).toContain('/api/password-link/consume')
    expect(src).toContain('supabase.auth.updateUser')
    expect(src).toContain('onAuthStateChange')
    expect(src).toContain('signInWithPassword')
    expect(src).not.toMatch(/useSearchParams/)
    expect(src).not.toMatch(/window\.location\.origin/)
  })
  test('new routes send no email and never log the token or password', () => {
    for (const f of ['app/api/password-link/verify/route.js', 'app/api/password-link/consume/route.js']) {
      const src = read(f)
      expect(src).not.toMatch(/from 'resend'|lib\/email/)
      const logs = src.match(/console\.(log|warn|error)\([^\n]*/g) || []
      for (const l of logs) {
        expect(l).not.toMatch(/\$\{\s*(token|password|raw|body|hash)/)
        expect(l).not.toMatch(/,\s*(token|password|body)\s*[,)]/)
      }
      expect(src).not.toMatch(/requireAuth|requirePM/)
    }
  })
  test('the lib stores hashToken only (no hex dump of the raw token)', () => {
    const src = read('lib/password-link-tokens.js')
    expect(src).toMatch(/token_hash: hashToken\(raw\)/)
    expect(src).not.toMatch(/toString\('hex'\)/)
    expect(src).toMatch(/\.gte\('expires_at', nowIso\)/)
    expect(src).not.toMatch(/\.gt\('expires_at'/)
    expect(src).not.toMatch(/console\./)
  })
})
