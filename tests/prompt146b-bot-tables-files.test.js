/**
 * Prompt 146b: partner-bot direct table access (/api/bot/v1/tables), read-only storage
 * (/api/bot/v1/files), delete-photo with a bot key, the 404 catch-all and the docs.
 * Supabase and change-log are mocks: no network, no DB, no real key, no email.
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

const BOT_ID = 'b07b07b0-0000-4000-8000-000000000001'
const ROW_ID = 'a1a1a1a1-0000-4000-8000-000000000001'
const JOB_ID = 'e0b0e0b0-0000-4000-8000-000000000001'
const KEY = 'nvb_' + 'Z'.repeat(40)
const KEY_HASH = crypto.createHash('sha256').update(KEY, 'utf8').digest('hex')
const SIGNED = 'https://localhost/storage/v1/object/sign/job-documents/x.pdf?token=SIGNED-SECRET-TOKEN'

// ── Supabase mock ──
let state
let calls // [{ table, name, args }]
let seq   // ordered 'audit' / 'insert' / 'update' / 'delete' events on data tables
function resetState() {
  state = {
    keyRow: { id: 'key-146b', bot_user_id: BOT_ID },
    profiles: { [BOT_ID]: { id: BOT_ID, full_name: 'Portal Bot (Peyton)', role: 'pm', is_bot: true, company_id: null } },
    botEmail: 'bot-peyton@bots.nv.construction',
    rows: {},
    dbError: {},
    storage: { signError: null, list: [] },
  }
  calls = []
  seq = []
}

function builder(table) {
  const st = { op: 'select', filters: [], payload: null }
  const rec = (name, args) => calls.push({ table, name, args })
  const q = {}
  for (const m of ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'is', 'ilike']) {
    q[m] = (c, v) => { rec(m, [c, v]); st.filters.push([m, c, v]); return q }
  }
  q.select = (cols) => { rec('select', [cols]); return q }
  q.order = (c, o) => { rec('order', [c, o]); return q }
  q.range = (a, b) => { rec('range', [a, b]); return q }
  q.insert = (p) => { rec('insert', [p]); st.op = 'insert'; st.payload = p; if (table !== 'bot_api_keys') seq.push('insert'); return q }
  q.update = (p) => { rec('update', [p]); st.op = 'update'; st.payload = p; if (table !== 'bot_api_keys') seq.push('update'); return q }
  q.delete = () => { rec('delete', []); st.op = 'delete'; if (table !== 'bot_api_keys') seq.push('delete'); return q }
  const eqVal = (col) => (st.filters.find(f => f[0] === 'eq' && f[1] === col) || [])[2]
  q.maybeSingle = async () => {
    if (table === 'bot_api_keys') return { data: eqVal('key_hash') === KEY_HASH ? state.keyRow : null, error: null }
    if (table === 'profiles' && state.profiles[eqVal('id')]) return { data: state.profiles[eqVal('id')], error: null }
    if (state.dbError[table]) return { data: null, error: state.dbError[table] }
    return { data: (state.rows[table] || []).find(r => r.id === eqVal('id')) || null, error: null }
  }
  q.single = q.maybeSingle
  q.then = (res, rej) => Promise.resolve((() => {
    if (st.op === 'select' && state.dbError[table]) return { data: null, error: state.dbError[table] }
    if (st.op === 'insert') {
      const arr = Array.isArray(st.payload) ? st.payload : [st.payload]
      return { data: arr.map((r, i) => ({ id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, ...r })), error: null }
    }
    if (st.op === 'update') {
      const old = (state.rows[table] || []).find(r => r.id === eqVal('id')) || {}
      return { data: [{ ...old, ...st.payload }], error: null }
    }
    if (st.op === 'delete') return { data: null, error: null }
    return { data: state.rows[table] || [], error: null }
  })()).then(res, rej)
  return q
}

const storageCalls = []
const mockClient = {
  from: (t) => builder(t),
  storage: {
    from: (bucket) => ({
      createSignedUrl: async (p, secs) => {
        storageCalls.push(['sign', bucket, p, secs])
        return state.storage.signError ? { data: null, error: state.storage.signError } : { data: { signedUrl: SIGNED }, error: null }
      },
      list: async (prefix, opts) => { storageCalls.push(['list', bucket, prefix, opts]); return { data: state.storage.list, error: null } },
      remove: async (paths) => { storageCalls.push(['remove', bucket, paths]); return { data: null, error: null } },
    }),
  },
  auth: {
    getUser: jest.fn(async () => ({ data: { user: null }, error: { message: 'invalid' } })),
    admin: {
      getUserById: async (id) => (id === BOT_ID ? { data: { user: { id, email: state.botEmail } }, error: null } : { data: { user: null }, error: null }),
    },
  },
}

jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockClient }))
jest.mock('../lib/change-log', () => ({ logChange: jest.fn(async () => ({ ok: true })) }))

const { logChange } = require('../lib/change-log')
const T = require('../lib/bot-tables')
const tablesRoute = require('../app/api/bot/v1/tables/[table]/route')
const rowRoute = require('../app/api/bot/v1/tables/[table]/[id]/route')
const filesRoute = require('../app/api/bot/v1/files/route')
const catchAll = require('../app/api/bot/v1/[...path]/route')
const deletePhoto = require('../app/api/delete-photo/route')
const { BOT_API_ENDPOINTS, REFUSED_ACTIONS } = require('../lib/bot-api')
const { BOT_API_DOCS_MD } = require('../lib/bot-api-docs')

// ── helpers ──
const BASE = 'https://portal.nv.construction'
function makeReq({ auth, method = 'GET', url = `${BASE}/api/bot/v1/tables/jobs`, headers = {}, body } = {}) {
  const h = { ...headers }
  if (auth) h.authorization = auth
  return {
    method, url,
    headers: { get: (n) => h[n.toLowerCase()] ?? null },
    json: async () => { if (body === '__bad__') throw new Error('bad json'); return body },
  }
}
const botReq = (opts = {}) => makeReq({ auth: `Bearer ${KEY}`, ...opts })
const ctx = (table, id) => ({ params: id === undefined ? { table } : { table, id } })
const tableLogs = () => logChange.mock.calls.map(c => c[0]).filter(e => e.note === 'via Bot API (tables)')
const okUnlessTables = (fail) => async (e) => (e.note === 'via Bot API (tables)' ? fail : { ok: true })

let consoleOut
let spies
beforeEach(() => {
  resetState()
  storageCalls.length = 0
  logChange.mockReset()
  logChange.mockImplementation(async () => ({ ok: true }))
  mockClient.auth.getUser.mockClear()
  consoleOut = []
  spies = ['log', 'error', 'warn', 'info'].map(k => jest.spyOn(console, k).mockImplementation((...a) => { consoleOut.push(a.map(String).join(' ')) }))
})
afterEach(() => {
  spies.forEach(s => s.mockRestore())
  for (const line of consoleOut) {
    expect(line).not.toContain(KEY)
    expect(line).not.toContain(KEY_HASH)
    expect(line).not.toContain('SIGNED-SECRET-TOKEN')
    expect(line).not.toContain(process.env.SUPABASE_SERVICE_ROLE_KEY)
  }
})

async function body(res) {
  const text = await res.clone().text()
  expect(text).not.toContain(KEY)
  expect(text).not.toContain(KEY_HASH)
  try { return JSON.parse(text) } catch { return text }
}

describe('auth (partner bots only)', () => {
  test('no key → 401 on every new handler; nothing queried', async () => {
    const handlers = [
      [tablesRoute.GET, ctx('jobs')], [tablesRoute.POST, ctx('jobs')],
      [rowRoute.GET, ctx('jobs', ROW_ID)], [rowRoute.PATCH, ctx('jobs', ROW_ID)], [rowRoute.DELETE, ctx('jobs', ROW_ID)],
      [filesRoute.GET, undefined],
    ]
    for (const [fn, c] of handlers) {
      const res = await fn(makeReq({ method: 'POST', body: {} }), c)
      expect(res.status).toBe(401)
      expect(await body(res)).toEqual({ error: 'A partner Bot API key is required' })
    }
    expect(calls).toEqual([])
  })

  test('a human JWT is not accepted → 401, no getUser call', async () => {
    const res = await tablesRoute.GET(makeReq({ auth: 'Bearer human-jwt' }), ctx('jobs'))
    expect(res.status).toBe(401)
    expect(mockClient.auth.getUser).not.toHaveBeenCalled()
    expect((await filesRoute.GET(makeReq({ auth: 'Bearer human-jwt', url: `${BASE}/api/bot/v1/files?bucket=receipts&prefix=` }))).status).toBe(401)
  })

  test('a non-partner bot → 403 not_partner_bot', async () => {
    state.botEmail = 'bot-other@bots.nv.construction'
    const res = await tablesRoute.GET(botReq(), ctx('jobs'))
    expect(res.status).toBe(403)
    expect((await body(res)).code).toBe('not_partner_bot')
    expect((await filesRoute.GET(botReq({ url: `${BASE}/api/bot/v1/files?bucket=receipts&prefix=` }))).status).toBe(403)
  })
})

describe('allow / deny lists', () => {
  test('ALLOWED_TABLES: frozen, unique, valid names, includes the 6 browser-only tables, no buckets, no READ_DENY', () => {
    expect(Object.isFrozen(T.ALLOWED_TABLES)).toBe(true)
    expect(new Set(T.ALLOWED_TABLES).size).toBe(T.ALLOWED_TABLES.length)
    expect(T.ALLOWED_TABLES).toHaveLength(103)
    for (const t of T.ALLOWED_TABLES) expect([t, T.isValidColumn(t)]).toEqual([t, true])
    for (const t of ['aia_application_lines', 'bid_rfis', 'estimate_docs', 'job_contacts', 'nv_subcontracts', 'res_lien_waivers']) {
      expect(T.ALLOWED_TABLES).toContain(t)
    }
    for (const t of T.READ_DENY) expect(T.ALLOWED_TABLES).not.toContain(t)
    for (const b of ['documents', 'receipts']) expect(T.ALLOWED_TABLES).not.toContain(b)
  })

  test('READ_DENY / WRITE_DENY contents', () => {
    expect([...T.READ_DENY]).toEqual(['bot_api_keys', 'preview_sessions', 'signing_requests', 'sales_signature_requests', 'customer_portal_access', 'company_payment_settings'])
    expect([...T.WRITE_DENY]).toEqual([...T.READ_DENY, 'profiles', 'role_permissions', 'change_log'])
  })

  test('no READ_DENY / WRITE_DENY table is writable; READ_DENY not readable; others readable', () => {
    for (const t of T.WRITE_DENY) for (const m of ['POST', 'PATCH', 'DELETE']) expect([t, m, T.tableAccess(t, m)?.status]).toEqual([t, m, 403])
    for (const t of T.READ_DENY) expect([t, T.tableAccess(t, 'GET')?.status]).toEqual([t, 403])
    for (const t of ['profiles', 'role_permissions', 'change_log', 'jobs']) expect(T.tableAccess(t, 'GET')).toBeNull()
    expect(T.tableAccess('jobs', 'POST')).toBeNull()
    expect(T.tableAccess('auth.users', 'GET').status).toBe(404)
  })

  test('the app really queries every allowed table (source scan of app/ and lib/)', () => {
    const names = new Set()
    const walk = (dir) => {
      if (!fs.existsSync(dir)) return
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name)
        if (e.isDirectory()) walk(p)
        else if (/\.(js|jsx|ts|tsx|mjs)$/.test(e.name)) for (const m of fs.readFileSync(p, 'utf8').matchAll(/\.from\(\s*['"`]([a-z0-9_]+)['"`]\s*\)/g)) names.add(m[1])
      }
    }
    for (const d of ['app', 'lib', 'components']) walk(path.join(ROOT, d))
    for (const t of T.ALLOWED_TABLES) expect([t, names.has(t)]).toEqual([t, true])
  })
})

describe('GET /tables/{table}', () => {
  test('unknown table → 404, never reaches .from()', async () => {
    const res = await tablesRoute.GET(botReq({ url: `${BASE}/api/bot/v1/tables/pg_shadow` }), ctx('pg_shadow'))
    expect(res.status).toBe(404)
    expect(await body(res)).toEqual({ error: 'Unknown table' })
    expect(calls.filter(c => c.table === 'pg_shadow')).toEqual([])
  })

  test('READ_DENY table GET → 403 table_denied', async () => {
    for (const t of T.READ_DENY) {
      const res = await tablesRoute.GET(botReq({ url: `${BASE}/api/bot/v1/tables/${t}` }), ctx(t))
      expect([t, res.status, (await body(res)).code]).toEqual([t, 403, 'table_denied'])
    }
    expect(calls.filter(c => T.READ_DENY.includes(c.table) && c.table !== 'bot_api_keys')).toEqual([])
  })

  test('profiles / change_log / role_permissions GET ok', async () => {
    for (const t of ['profiles', 'change_log', 'role_permissions']) {
      state.rows[t] = [{ id: ROW_ID }]
      const res = await tablesRoute.GET(botReq({ url: `${BASE}/api/bot/v1/tables/${t}` }), ctx(t))
      expect([t, res.status]).toEqual([t, 200])
    }
  })

  test('filters eq/neq/in/is/ilike/gte/lte map to builder calls; order and range applied', async () => {
    state.rows.jobs = [{ id: ROW_ID, status: 'active' }]
    const qs = 'select=id,status&status=eq.active&job_number=neq.0&id=in.(a,b,c)&archived_at=is.null&is_internal=is.false'
      + '&project_name=ilike.%25retail%25&contract_value=gte.100&created_at=lte.2026-12-01&order=created_at.desc,job_number.asc&limit=20&offset=40'
    const res = await tablesRoute.GET(botReq({ url: `${BASE}/api/bot/v1/tables/jobs?${qs}` }), ctx('jobs'))
    expect(res.status).toBe(200)
    expect(await body(res)).toEqual({ data: [{ id: ROW_ID, status: 'active' }], count: 1, limit: 20, offset: 40 })
    const jc = calls.filter(c => c.table === 'jobs').map(c => [c.name, ...c.args])
    expect(jc).toEqual([
      ['select', 'id,status'],
      ['eq', 'status', 'active'],
      ['neq', 'job_number', '0'],
      ['in', 'id', ['a', 'b', 'c']],
      ['is', 'archived_at', null],
      ['is', 'is_internal', false],
      ['ilike', 'project_name', '%retail%'],
      ['gte', 'contract_value', '100'],
      ['lte', 'created_at', '2026-12-01'],
      ['order', 'created_at', { ascending: false }],
      ['order', 'job_number', { ascending: true }],
      ['range', 40, 59],
    ])
  })

  test('defaults: select *, limit 100, offset 0; limit capped at 1000', async () => {
    await tablesRoute.GET(botReq({ url: `${BASE}/api/bot/v1/tables/jobs` }), ctx('jobs'))
    expect(calls.filter(c => c.table === 'jobs').map(c => [c.name, ...c.args])).toEqual([['select', '*'], ['range', 0, 99]])
    calls = []
    const res = await tablesRoute.GET(botReq({ url: `${BASE}/api/bot/v1/tables/jobs?limit=50000` }), ctx('jobs'))
    expect((await body(res)).limit).toBe(1000)
    expect(calls.find(c => c.name === 'range').args).toEqual([0, 999])
  })

  test('bad input → 400 and no query', async () => {
    const bad = [
      'Status=eq.x', 'status;drop=eq.x', 'status=like.x', 'status=x', 'select=id,na-me', 'order=status', 'order=a.asc,b.asc,c.asc,d.asc',
      'order=bad-col.asc', 'id=in.a,b', 'flag=is.maybe', `name=ilike.${'a'.repeat(201)}`, 'limit=-1', 'limit=abc', 'offset=x', 'limit=0',
    ]
    for (const qs of bad) {
      calls = []
      const res = await tablesRoute.GET(botReq({ url: `${BASE}/api/bot/v1/tables/jobs?${qs}` }), ctx('jobs'))
      expect([qs, res.status]).toEqual([qs, 400])
      expect(typeof (await body(res)).error).toBe('string')
      expect(calls.filter(c => c.table === 'jobs')).toEqual([])
    }
  })

  test('DB error → its message with 400 / 500, no stack', async () => {
    state.dbError.jobs = { message: 'column jobs.nope does not exist', code: '42703' }
    let res = await tablesRoute.GET(botReq({ url: `${BASE}/api/bot/v1/tables/jobs?nope=eq.1` }), ctx('jobs'))
    expect(res.status).toBe(400)
    expect(await body(res)).toEqual({ error: 'column jobs.nope does not exist' })
    state.dbError.jobs = { message: 'timeout', code: '57014' }
    res = await tablesRoute.GET(botReq({ url: `${BASE}/api/bot/v1/tables/jobs` }), ctx('jobs'))
    expect(res.status).toBe(500)
  })
})

describe('pure helpers', () => {
  test('parseListQuery parses order and is values', () => {
    const p = T.parseListQuery(new URLSearchParams('order=a.asc,b.desc&x=is.true'))
    expect(p.order).toEqual([{ column: 'a', ascending: true }, { column: 'b', ascending: false }])
    expect(p.filters).toEqual([{ column: 'x', op: 'is', value: true }])
  })

  test('validateRows', () => {
    expect(T.validateRows({ a: 1 })).toEqual({ rows: [{ a: 1 }] })
    expect(T.validateRows([{ a: 1 }, { b: 2 }]).rows).toHaveLength(2)
    expect(T.validateRows([]).error).toBeTruthy()
    expect(T.validateRows(Array.from({ length: 201 }, () => ({ a: 1 }))).error).toBeTruthy()
    expect(T.validateRows(Array.from({ length: 200 }, () => ({ a: 1 }))).rows).toHaveLength(200)
    expect(T.validateRows([{ a: 1 }, 'x']).error).toMatch(/Row 2/)
    expect(T.validateRows(null).error).toBeTruthy()
    expect(T.validateRows([[1]]).error).toBeTruthy()
    expect(T.validateRows({ 'Bad Col': 1 }).error).toBeTruthy()
  })

  test('trimForLog caps at 8000 characters', () => {
    expect(T.trimForLog({ a: 1 })).toBe('{"a":1}')
    const big = T.trimForLog({ s: 'x'.repeat(9000) })
    expect(big).toHaveLength(8000 + '...[truncated]'.length)
    expect(big.endsWith('...[truncated]')).toBe(true)
  })

  test('isValidId and isSafeStoragePath', () => {
    expect(T.isValidId(ROW_ID)).toBe(true)
    expect(T.isValidId('42')).toBe(true)
    for (const bad of ['0', '-1', '1.5', 'abc', "1' or 1=1", '']) expect([bad, T.isValidId(bad)]).toEqual([bad, false])
    expect(T.isSafeStoragePath('a/b/c.pdf')).toBe(true)
    for (const bad of ['../x', 'a/../b', 'a\\b', '/a', 'a\u0000b', 'a\nb']) expect([bad, T.isSafeStoragePath(bad)]).toEqual([bad, false])
    // prompt152 addendum: whole-segment check, encoded forms refused, '..' inside a name allowed
    for (const good of ['job/abc/Zebcon_Ready_Mix_Inc..pdf', 'a/b..c/d', '50% off.pdf', 'a/.hidden']) expect([good, T.isSafeStoragePath(good)]).toEqual([good, true])
    for (const bad of ['job/../x.pdf', '../x.pdf', 'job/./x.pdf', '/job/x.pdf', 'job\\x.pdf', '%2e%2e/x.pdf', '%252e%252e/x.pdf', 'job%2f..%2fx', 'a/%2e/b', '..', '.', '', 'a//b', 'a/']) {
      expect([bad, T.isSafeStoragePath(bad)]).toEqual([bad, false])
    }
  })
})

describe('POST /tables/{table}', () => {
  const post = (table, b) => tablesRoute.POST(botReq({ method: 'POST', url: `${BASE}/api/bot/v1/tables/${table}`, body: b }), ctx(table))

  test('one row → 201, one audit row', async () => {
    const res = await post('job_contacts', { job_id: JOB_ID, name: 'Pat Lee' })
    expect(res.status).toBe(201)
    const out = await body(res)
    expect(out.data).toEqual([{ id: '00000000-0000-4000-8000-000000000001', job_id: JOB_ID, name: 'Pat Lee' }])
    expect(tableLogs()).toEqual([{
      job_id: JOB_ID, entity_type: 'job_contacts', entity_id: '00000000-0000-4000-8000-000000000001', field_name: 'insert',
      new_value: JSON.stringify(out.data[0]), changed_by: BOT_ID, note: 'via Bot API (tables)',
    }])
    const ins = calls.find(c => c.table === 'job_contacts' && c.name === 'insert')
    expect(ins.args[0]).toEqual([{ job_id: JOB_ID, name: 'Pat Lee' }])
    expect(calls.some(c => c.table === 'job_contacts' && c.name === 'select')).toBe(true)
  })

  test('many rows → one logChange per row, changed_by = bot, entity_type = table', async () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ name: `C${i}` }))
    const res = await post('company_contacts', rows)
    expect(res.status).toBe(201)
    expect((await body(res)).data).toHaveLength(5)
    const logs = tableLogs()
    expect(logs).toHaveLength(5)
    for (const l of logs) {
      expect(l.changed_by).toBe(BOT_ID)
      expect(l.entity_type).toBe('company_contacts')
      expect(l.field_name).toBe('insert')
      expect(l.job_id).toBeUndefined()
    }
  })

  test('logChange { ok:false } → inserted rows deleted again + 503', async () => {
    logChange.mockImplementation(okUnlessTables({ ok: false, error: 'x' }))
    const res = await post('job_contacts', [{ name: 'A' }, { name: 'B' }])
    expect(res.status).toBe(503)
    expect(await body(res)).toEqual({ error: 'Could not write the audit log; the insert was rolled back.' })
    const del = calls.filter(c => c.table === 'job_contacts' && (c.name === 'delete' || c.name === 'in'))
    expect(del.map(c => c.name)).toEqual(['delete', 'in'])
    expect(del[1].args).toEqual(['id', ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002']])
  })

  test('logChange throwing is treated as failure too', async () => {
    logChange.mockImplementation(async (e) => { if (e.note === 'via Bot API (tables)') throw new Error('boom'); return { ok: true } })
    expect((await post('job_contacts', { name: 'A' })).status).toBe(503)
    expect(seq).toEqual(['insert', 'delete'])
  })

  test('WRITE_DENY tables → 403, nothing inserted', async () => {
    for (const t of T.WRITE_DENY) {
      const res = await post(t, { a: 1 })
      expect([t, res.status, (await body(res)).code]).toEqual([t, 403, 'table_denied'])
    }
    expect(seq).toEqual([])
  })

  test('unknown table 404; bad body 400; invalid JSON 400', async () => {
    expect((await post('nope_table', { a: 1 })).status).toBe(404)
    expect((await post('jobs', 'str')).status).toBe(400)
    expect((await post('jobs', [])).status).toBe(400)
    expect((await post('jobs', '__bad__')).status).toBe(400)
    expect(seq).toEqual([])
  })

  test('the bridge audit (bot_api_request) runs first and fails closed', async () => {
    logChange.mockImplementation(async () => ({ ok: false }))
    const res = await post('job_contacts', { name: 'A' })
    expect(res.status).toBe(503)
    expect(seq).toEqual([])
  })
})

describe('GET / PATCH / DELETE /tables/{table}/{id}', () => {
  const OLD = { id: ROW_ID, job_id: JOB_ID, name: 'Pat Lee', role: 'Architect', phone: '555' }
  beforeEach(() => { state.rows.job_contacts = [{ ...OLD }] })
  const patch = (b, id = ROW_ID, table = 'job_contacts') => rowRoute.PATCH(botReq({ method: 'PATCH', url: `${BASE}/api/bot/v1/tables/${table}/${id}`, body: b }), ctx(table, id))
  const del = (id = ROW_ID, table = 'job_contacts') => rowRoute.DELETE(botReq({ method: 'DELETE', url: `${BASE}/api/bot/v1/tables/${table}/${id}` }), ctx(table, id))

  test('GET one; 404 when missing; READ_DENY 403', async () => {
    let res = await rowRoute.GET(botReq(), ctx('job_contacts', ROW_ID))
    expect(res.status).toBe(200)
    expect(await body(res)).toEqual({ data: OLD })
    res = await rowRoute.GET(botReq(), ctx('job_contacts', '00000000-0000-4000-8000-0000000000ff'))
    expect(res.status).toBe(404)
    expect((await rowRoute.GET(botReq(), ctx('signing_requests', ROW_ID))).status).toBe(403)
    expect((await rowRoute.GET(botReq(), ctx('profiles', BOT_ID))).status).toBe(200)
  })

  test('PATCH: audit BEFORE the update, old values of changed columns only', async () => {
    logChange.mockImplementation(async (e) => { if (e.note === 'via Bot API (tables)') seq.push('audit'); return { ok: true } })
    const res = await patch({ role: 'Lead architect' })
    expect(res.status).toBe(200)
    expect((await body(res)).data).toEqual({ ...OLD, role: 'Lead architect' })
    expect(seq).toEqual(['audit', 'update'])
    expect(tableLogs()).toEqual([{
      job_id: JOB_ID, entity_type: 'job_contacts', entity_id: ROW_ID, field_name: 'update',
      old_value: '{"role":"Architect"}', new_value: '{"role":"Lead architect"}', changed_by: BOT_ID, note: 'via Bot API (tables)',
    }])
    const up = calls.filter(c => c.table === 'job_contacts' && ['update', 'eq'].includes(c.name)).slice(-2)
    expect(up.map(c => [c.name, ...c.args])).toEqual([['update', { role: 'Lead architect' }], ['eq', 'id', ROW_ID]])
  })

  test('PATCH: audit { ok:false } → 503 and no update call at all', async () => {
    logChange.mockImplementation(okUnlessTables({ ok: false }))
    const res = await patch({ role: 'X' })
    expect(res.status).toBe(503)
    expect(await body(res)).toEqual({ error: 'Could not write the audit log; nothing was changed.' })
    expect(calls.some(c => c.name === 'update' && c.table === 'job_contacts')).toBe(false)
  })

  test('PATCH: 404 on missing row; id cannot change; empty / non-object body 400; WRITE_DENY 403', async () => {
    expect((await patch({ role: 'X' }, '00000000-0000-4000-8000-0000000000ff')).status).toBe(404)
    expect((await patch({ id: 'other' })).status).toBe(400)
    expect((await patch({})).status).toBe(400)
    expect((await patch([{ a: 1 }])).status).toBe(400)
    expect((await patch({ 'bad col': 1 })).status).toBe(400)
    for (const t of T.WRITE_DENY) expect([t, (await patch({ a: 1 }, ROW_ID, t)).status]).toEqual([t, 403])
    expect(seq).toEqual([])
    expect(tableLogs()).toEqual([])
  })

  test('DELETE: audit BEFORE the delete, with the whole old row', async () => {
    logChange.mockImplementation(async (e) => { if (e.note === 'via Bot API (tables)') seq.push('audit'); return { ok: true } })
    const res = await del()
    expect(res.status).toBe(200)
    expect(await body(res)).toEqual({ ok: true })
    expect(seq).toEqual(['audit', 'delete'])
    const [l] = tableLogs()
    expect(l.field_name).toBe('delete')
    expect(JSON.parse(l.old_value)).toEqual(OLD)
    expect(l.changed_by).toBe(BOT_ID)
    expect(l.job_id).toBe(JOB_ID)
  })

  test('DELETE: audit { ok:false } → 503 and no delete call; 404 on missing row; WRITE_DENY 403', async () => {
    logChange.mockImplementation(okUnlessTables({ ok: false }))
    expect((await del()).status).toBe(503)
    expect(calls.some(c => c.name === 'delete' && c.table === 'job_contacts')).toBe(false)
    logChange.mockImplementation(async () => ({ ok: true }))
    expect((await del('00000000-0000-4000-8000-0000000000ff')).status).toBe(404)
    for (const t of T.WRITE_DENY) expect([t, (await del(ROW_ID, t)).status]).toEqual([t, 403])
    expect(seq).toEqual([])
  })

  test('id validation → 400 for every method; integer ids accepted', async () => {
    for (const bad of ['abc', '0', '1;drop', '../x']) {
      expect((await rowRoute.GET(botReq(), ctx('jobs', bad))).status).toBe(400)
      expect((await patch({ a: 1 }, bad)).status).toBe(400)
      expect((await del(bad)).status).toBe(400)
    }
    expect((await rowRoute.GET(botReq(), ctx('jobs', '42'))).status).toBe(404)
  })

  test('unsupported methods → 405 with Allow', async () => {
    let res = await rowRoute.POST(botReq({ method: 'POST' }))
    expect(res.status).toBe(405)
    expect(res.headers.get('Allow')).toBe('GET, PATCH, DELETE')
    res = await tablesRoute.DELETE(botReq({ method: 'DELETE' }))
    expect(res.status).toBe(405)
    expect(res.headers.get('Allow')).toBe('GET, POST')
    expect(await body(res)).toEqual({ error: 'Method not allowed' })
  })
})

describe('GET /files', () => {
  const files = (qs) => filesRoute.GET(botReq({ url: `${BASE}/api/bot/v1/files?${qs}` }))

  test('allowed bucket + path → 300 s signed URL (only in the body)', async () => {
    const res = await files('bucket=job-documents&path=8c2f/plans/x.pdf')
    expect(res.status).toBe(200)
    expect(await res.clone().json()).toEqual({ signed_url: SIGNED, expires_in: 300 })
    expect(storageCalls).toEqual([['sign', 'job-documents', '8c2f/plans/x.pdf', 300]])
    expect(logChange).not.toHaveBeenCalled()
  })

  test('purchase-order-docs and receipts work', async () => {
    expect((await files('bucket=purchase-order-docs&path=po/1.pdf')).status).toBe(200)
    expect((await files('bucket=receipts&path=r/1.jpg')).status).toBe(200)
  })

  test('list with prefix (empty allowed), limit / offset', async () => {
    state.storage.list = [{ name: 'a.pdf', id: 'f1', updated_at: 'u', created_at: 'c', metadata: { size: 1 }, bucket_id: 'x', owner: 'y' }]
    let res = await files('bucket=drawings&prefix=job1&limit=500&offset=10')
    expect(res.status).toBe(200)
    expect(await body(res)).toEqual({ data: [{ name: 'a.pdf', id: 'f1', updated_at: 'u', created_at: 'c', metadata: { size: 1 } }], limit: 200, offset: 10 })
    expect(storageCalls[0]).toEqual(['list', 'drawings', 'job1', { limit: 200, offset: 10, sortBy: { column: 'name', order: 'asc' } }])
    res = await files('bucket=receipts&prefix=')
    expect(res.status).toBe(200)
    expect(storageCalls[1][2]).toBe('')
  })

  test('unknown bucket → 400 with the bucket list', async () => {
    const res = await files('bucket=avatars&path=a.png')
    expect(res.status).toBe(400)
    const b = await body(res)
    expect(b.error).toBe('Unknown bucket')
    expect(b.buckets).toEqual([...T.BUCKETS])
    expect(T.BUCKETS).toHaveLength(12)
  })

  test("'..', backslash, control char, leading '/' → 400; no storage call", async () => {
    for (const qs of ['bucket=receipts&path=../x', 'bucket=receipts&path=a%5Cb', 'bucket=receipts&path=%2Fa',
      'bucket=receipts&path=a%00b', 'bucket=receipts&prefix=..', 'bucket=receipts&prefix=%2F', 'bucket=receipts&path=',
      'bucket=receipts']) {
      expect([qs, (await files(qs)).status]).toEqual([qs, 400])
    }
    expect(storageCalls).toEqual([])
  })

  test("prompt152 addendum: '..' is refused only as a whole segment", async () => {
    state.keyRow.id = 'key-152-addendum' // own rate-limit window: keeps this suite under 120 req/min per key
    const enc = (p) => `bucket=purchase-order-docs&path=${encodeURIComponent(p)}`
    const ok = 'job/abc/Zebcon_Ready_Mix_Inc..pdf'
    expect((await files(enc(ok))).status).toBe(200)
    expect((await files(enc('job/PO-7545-051_Zebcon_Ready_Mix_Inc..pdf'))).status).toBe(200)
    expect(storageCalls).toEqual([
      ['sign', 'purchase-order-docs', ok, 300],
      ['sign', 'purchase-order-docs', 'job/PO-7545-051_Zebcon_Ready_Mix_Inc..pdf', 300],
    ])
    storageCalls.length = 0
    const bad = ['job/../x.pdf', '../x.pdf', 'job/./x.pdf', '/job/x.pdf', 'job\\x.pdf', '%2e%2e/x.pdf', '%252e%252e/x.pdf', 'job//x.pdf', 'job/x.pdf/']
    for (const p of bad) expect([p, (await files(enc(p))).status]).toEqual([p, 400])
    // the same, sent un-encoded in the query string
    for (const qs of ['bucket=receipts&path=%2e%2e/x.pdf', 'bucket=receipts&path=job/%2E%2E/x.pdf', 'bucket=receipts&prefix=job/../x']) {
      expect([qs, (await files(qs)).status]).toEqual([qs, 400])
    }
    expect(storageCalls).toEqual([])
    // a folder prefix may still end in '/'
    expect((await files('bucket=receipts&prefix=job/abc/')).status).toBe(200)
    expect((await files('bucket=receipts&prefix=job/Inc..d')).status).toBe(200)
  })

  test('sign error → JSON error, no URL', async () => {
    state.storage.signError = { message: 'Object not found' }
    const res = await files('bucket=receipts&path=missing.jpg')
    expect(res.status).toBe(404)
    expect(await body(res)).toEqual({ error: 'Object not found' })
  })

  test('non-GET → 405 with Allow: GET', async () => {
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const res = await filesRoute[m](botReq({ method: m }))
      expect([m, res.status, res.headers.get('Allow')]).toEqual([m, 405, 'GET'])
    }
    expect(storageCalls).toEqual([])
  })
})

describe('delete-photo with a bot key', () => {
  const dp = (opts) => deletePhoto.POST(makeReq({ method: 'POST', url: `${BASE}/api/delete-photo`, body: { path: `${JOB_ID}/p.jpg`, jobId: JOB_ID }, ...opts }))

  test('partner bot key reaches the existing logic as principal (no getUser, no profiles role lookup)', async () => {
    const res = await dp({ auth: `Bearer ${KEY}` })
    expect(res.status).toBe(200)
    expect(await body(res)).toEqual({ ok: true, file_removed: true })
    expect(mockClient.auth.getUser).not.toHaveBeenCalled()
    expect(calls.some(c => c.table === 'profiles' && c.name === 'select' && c.args[0] === 'role')).toBe(false)
    expect(calls.filter(c => c.table === 'job_photos' && c.name === 'delete')).toHaveLength(1)
    // the bridge's one audit row
    expect(logChange.mock.calls.map(c => c[0].entity_type)).toEqual(['bot_api_request'])
  })

  test('non-partner bot → 403; bridge audit failure → 503; nothing deleted', async () => {
    state.botEmail = 'bot-other@bots.nv.construction'
    expect((await dp({ auth: `Bearer ${KEY}` })).status).toBe(403)
    state.botEmail = 'bot-peyton@bots.nv.construction'
    logChange.mockImplementation(async () => ({ ok: false }))
    expect((await dp({ auth: `Bearer ${KEY}` })).status).toBe(503)
    expect(seq).toEqual([])
  })

  test('no key → existing 401; human token → existing getUser path', async () => {
    expect((await dp({})).status).toBe(401)
    expect(mockClient.auth.getUser).not.toHaveBeenCalled()
    expect((await dp({ headers: { Authorization: 'Bearer human-jwt' }, auth: 'Bearer human-jwt' })).status).toBe(401)
    expect(mockClient.auth.getUser).toHaveBeenCalledWith('human-jwt')
  })
})

describe('catch-all, endpoint list and docs', () => {
  test('catch-all returns 404 Unknown Bot API endpoint for every method', async () => {
    for (const m of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
      const res = await catchAll[m](botReq({ method: m }))
      expect([m, res.status]).toEqual([m, 404])
      const b = await body(res)
      expect(b.error).toBe('Unknown Bot API endpoint')
      expect(b.endpoints).toEqual(BOT_API_ENDPOINTS)
    }
  })

  test('BOT_API_ENDPOINTS has the new rows and keeps ANY /api/*; REFUSED_ACTIONS unchanged', () => {
    const rows = BOT_API_ENDPOINTS.map(e => `${e.method} ${e.path}`)
    for (const r of ['GET /api/bot/v1/tables/{table}', 'POST /api/bot/v1/tables/{table}', 'GET /api/bot/v1/tables/{table}/{id}',
      'PATCH /api/bot/v1/tables/{table}/{id}', 'DELETE /api/bot/v1/tables/{table}/{id}', 'GET /api/bot/v1/files', 'ANY /api/*']) {
      expect(rows).toContain(r)
    }
    expect(rows[rows.length - 1]).toBe('ANY /api/*')
    expect(REFUSED_ACTIONS).toHaveLength(4)
  })

  test('docs/bot-api.md === BOT_API_DOCS_MD; both cover tables, files, delete-photo and X-Bot-Allow-Send', () => {
    const md = read('docs/bot-api.md')
    expect(md).toBe(BOT_API_DOCS_MD)
    for (const s of ['## Direct table access (/api/bot/v1/tables)', '## Files (/api/bot/v1/files)', 'X-Bot-Allow-Send',
      '8000 characters', '**300 seconds**', '`/api/delete-photo`', 'Partner bots only', '$NVB_KEY', 'table_denied',
      'Could not write the audit log; the insert was rolled back.',
      'They never send notifications or e-signature requests. The only email is the admin "Check ready to pay" notice (or the owner-pays FYI), sent when a billing_submissions row becomes approved and ready to pay']) {
      expect([s, md.includes(s)]).toEqual([s, true])
    }
    for (const t of T.ALLOWED_TABLES) expect([t, md.includes('`' + t + '`')]).toEqual([t, true])
    for (const t of T.WRITE_DENY) expect([t, md.includes('`' + t + '`')]).toEqual([t, true])
    for (const b of T.BUCKETS) expect([b, md.includes('`' + b + '`')]).toEqual([b, true])
  })
})

describe('source checks', () => {
  const NEW = ['lib/bot-tables.js', 'app/api/bot/v1/tables/[table]/route.js', 'app/api/bot/v1/tables/[table]/[id]/route.js', 'app/api/bot/v1/files/route.js']

  test('no email / notification / e-sign imports or calls; no raw .or() / .filter() strings; no console of URLs', () => {
    for (const f of NEW) {
      const src = read(f)
      const imports = [...src.matchAll(/^import .* from ['"]([^'"]+)['"]/gm)].map(m => m[1])
      expect([f, imports.filter(i => /email|notify|notification|resend|sign|server-auth/i.test(i))]).toEqual([f, []])
      expect([f, /\.or\(|\.filter\(['"`]|\bfetch\(|sendEmail|console\./.test(src)]).toEqual([f, false])
    }
  })

  test('routes use authenticatePartnerBot and a lazy service-role client; no upload / remove / move in files', () => {
    for (const f of NEW.slice(1)) {
      const src = read(f)
      expect(src).toContain('await authenticatePartnerBot(request)')
      expect(src).toMatch(/function getAdmin\(\) \{\n  if \(!adminSupabase\) adminSupabase = createClient/)
      expect(src).not.toMatch(/^const adminSupabase = createClient/m)
    }
    expect(read('app/api/bot/v1/files/route.js')).not.toMatch(/\.(upload|remove|move|copy|createSignedUploadUrl)\(/)
  })

  test('delete-photo: bot check comes before the Bearer / getUser code', () => {
    const src = read('app/api/delete-photo/route.js')
    expect(src.indexOf('await authenticatePartnerBot(request)')).toBeGreaterThan(-1)
    expect(src.indexOf('await authenticatePartnerBot(request)')).toBeLessThan(src.indexOf("request.headers.get('Authorization')"))
    expect(src.indexOf('await authenticatePartnerBot(request)')).toBeLessThan(src.indexOf('adminSupabase.auth.getUser(token)'))
  })
})
