/**
 * Prompt 152: read-only file download for any bot key (GET /api/bot/v1/attachments).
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

const BOT_ID = 'b07b07b0-0000-4000-8000-000000000152'
const JOB_ID = 'e0b0e0b0-0000-4000-8000-000000000152'
const HIDDEN_JOB = 'deadbeef-0000-4000-8000-000000000152'
const KEY = 'nvb_' + 'Q'.repeat(40)
const KEY_HASH = crypto.createHash('sha256').update(KEY, 'utf8').digest('hex')
const SIGNED = 'https://localhost/storage/v1/object/sign/receipts/x.pdf?token=SIGNED-SECRET-TOKEN'

// ── Supabase mock ──
let state
let calls
let storageCalls
let keySeq = 0
function resetState() {
  state = {
    // A fresh key id per test keeps the in-memory 120/min rate limit out of the way.
    keyRow: { id: `key-152-${++keySeq}`, bot_user_id: BOT_ID },
    profiles: { [BOT_ID]: { id: BOT_ID, full_name: 'Braum Billing Bot', role: 'pm', is_bot: true } },
    jobs: [{ id: JOB_ID }],
    jobError: null,
    objects: new Set(),
    infoError: null,
    signError: null,
    signNoUrl: false,
  }
  calls = []
  storageCalls = []
}

function builder(table) {
  const filters = []
  const q = {}
  for (const m of ['eq', 'neq', 'is']) q[m] = (c, v) => { calls.push({ table, name: m, args: [c, v] }); filters.push([m, c, v]); return q }
  q.select = (cols) => { calls.push({ table, name: 'select', args: [cols] }); return q }
  q.update = (p) => { calls.push({ table, name: 'update', args: [p] }); return q }
  q.insert = (p) => { calls.push({ table, name: 'insert', args: [p] }); return q }
  const eqVal = (col) => (filters.find(f => f[0] === 'eq' && f[1] === col) || [])[2]
  q.maybeSingle = async () => {
    if (table === 'bot_api_keys') return { data: eqVal('key_hash') === KEY_HASH ? state.keyRow : null, error: null }
    if (table === 'profiles') return { data: state.profiles[eqVal('id')] || null, error: null }
    if (table === 'jobs') {
      if (state.jobError) return { data: null, error: state.jobError }
      return { data: state.jobs.find(j => j.id === eqVal('id')) || null, error: null }
    }
    return { data: null, error: null }
  }
  q.single = q.maybeSingle
  q.then = (res, rej) => Promise.resolve({ data: null, error: null }).then(res, rej)
  return q
}

const mockClient = {
  from: (t) => builder(t),
  storage: {
    from: (bucket) => ({
      info: async (p) => {
        storageCalls.push(['info', bucket, p])
        if (state.infoError) return { data: null, error: state.infoError }
        return state.objects.has(`${bucket}/${p}`) ? { data: { name: p, size: 10 }, error: null } : { data: null, error: { message: 'Object not found' } }
      },
      createSignedUrl: async (p, secs) => {
        storageCalls.push(['sign', bucket, p, secs])
        if (state.signError) return { data: null, error: state.signError }
        if (state.signNoUrl) return { data: {}, error: null }
        return { data: { signedUrl: SIGNED }, error: null }
      },
      createSignedUploadUrl: async (p) => { storageCalls.push(['upload-sign', bucket, p]); return { data: null, error: { message: 'no' } } },
      upload: async (p) => { storageCalls.push(['upload', bucket, p]); return { data: null, error: null } },
      remove: async (p) => { storageCalls.push(['remove', bucket, p]); return { data: null, error: null } },
      list: async (p) => { storageCalls.push(['list', bucket, p]); return { data: [], error: null } },
    }),
  },
}

jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockClient }))
jest.mock('../lib/change-log', () => ({ logChange: jest.fn(async () => ({ ok: true })) }))

const { logChange } = require('../lib/change-log')
const route = require('../app/api/bot/v1/attachments/route')
const D = require('../lib/bot-attachment-download')
const { BOT_API_ENDPOINTS } = require('../lib/bot-api')
const { BOT_API_DOCS_MD } = require('../lib/bot-api-docs')
const { AUDIT_FAILED_MESSAGE } = require('../lib/bot-bridge')

// ── helpers ──
const BASE = 'https://portal.nv.construction/api/bot/v1/attachments'
function makeReq({ auth, method = 'GET', url = BASE, headers = {}, body } = {}) {
  const h = { ...headers }
  if (auth) h.authorization = auth
  return {
    method, url,
    headers: { get: (n) => h[n.toLowerCase()] ?? null },
    json: async () => body,
  }
}
const qs = (params) => BASE + '?' + params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')
const rawQs = (s) => `${BASE}?${s}`
const dl = (bucket, p, auth = `Bearer ${KEY}`) => route.GET(makeReq({ auth, url: qs([['bucket', bucket], ['path', p]]) }))
const signCalls = () => storageCalls.filter(c => c[0] === 'sign')
const downloadLogs = () => logChange.mock.calls.map(c => c[0]).filter(e => e.field_name === 'download')

let consoleOut
let spies
beforeEach(() => {
  resetState()
  logChange.mockReset()
  logChange.mockImplementation(async () => ({ ok: true }))
  consoleOut = []
  spies = ['log', 'error', 'warn', 'info'].map(k => jest.spyOn(console, k).mockImplementation((...a) => { consoleOut.push(a.map(String).join(' ')) }))
})
afterEach(() => {
  spies.forEach(s => s.mockRestore())
  for (const line of consoleOut) {
    expect(line).not.toContain(KEY)
    expect(line).not.toContain(KEY_HASH)
    expect(line).not.toContain('SIGNED-SECRET-TOKEN')
    expect(line).not.toContain('service-dummy')
  }
})

async function body(res) {
  const text = await res.clone().text()
  expect(text).not.toContain(KEY)
  expect(text).not.toContain(KEY_HASH)
  expect(text).not.toContain('service-dummy')
  try { return JSON.parse(text) } catch { return text }
}

const PO_PATH = `${JOB_ID}/7a1b2c3d-0000-4000-8000-000000000001_Invoice_1042.pdf`
const RC_PATH = `${JOB_ID}/7a1b2c3d-0000-4000-8000-000000000002_receipt.pdf`
const CO_PATH = `co-attachments/${JOB_ID}_123_a.pdf`

describe('auth and bot on/off', () => {
  test('(a) no key or a malformed key → 401, nothing signed or audited', async () => {
    for (const auth of [null, 'Bearer nope', 'Bearer human-jwt', `Basic ${KEY}`]) {
      const res = await dl('receipts', RC_PATH, auth)
      expect(res.status).toBe(401)
      expect((await body(res)).error).toMatch(/Missing or malformed bot key/)
    }
    expect(storageCalls).toEqual([])
    expect(logChange).not.toHaveBeenCalled()
  })

  test('(b) disabled or revoked key (findActiveKey → null) → 401 "bot off"', async () => {
    state.keyRow = null
    state.objects.add(`receipts/${RC_PATH}`)
    const res = await dl('receipts', RC_PATH)
    expect(res.status).toBe(401)
    expect((await body(res)).error).toBe('Invalid, disabled or revoked bot key')
    expect(storageCalls).toEqual([])
    expect(logChange).not.toHaveBeenCalled()
  })

  test('(c) a key linked to a non-bot profile → 403', async () => {
    state.profiles[BOT_ID].is_bot = false
    const res = await dl('receipts', RC_PATH)
    expect(res.status).toBe(403)
    expect((await body(res)).error).toBe('This key is not linked to a bot user')
    expect(storageCalls).toEqual([])
  })

  test('(d) a role outside pm/principal/apm → 403 role_denied; office roles pass', async () => {
    for (const role of ['field', 'sub', 'accounting', null]) {
      resetState()
      state.profiles[BOT_ID].role = role
      const res = await dl('receipts', RC_PATH)
      expect(res.status).toBe(403)
      expect((await body(res)).code).toBe('role_denied')
      expect(storageCalls).toEqual([])
    }
    for (const role of ['pm', 'principal', 'apm']) {
      resetState()
      state.profiles[BOT_ID].role = role
      state.objects.add(`receipts/${RC_PATH}`)
      expect((await dl('receipts', RC_PATH)).status).toBe(200)
    }
  })
})

describe('(e) bucket allowlist', () => {
  test('purchase-order-docs and receipts pass', async () => {
    state.objects.add(`purchase-order-docs/${PO_PATH}`)
    state.objects.add(`receipts/${PO_PATH}`)
    expect((await dl('purchase-order-docs', PO_PATH)).status).toBe(200)
    expect((await dl('receipts', PO_PATH)).status).toBe(200)
  })

  test('other, empty, missing, repeated or differently-cased buckets → 400, no storage call', async () => {
    const urls = [
      ...['job-documents', 'documents', 'billing-docs', '', 'receipts/', 'RECEIPTS', 'Receipts', ' receipts'].map(b => qs([['bucket', b], ['path', RC_PATH]])),
      qs([['path', RC_PATH]]),
      qs([['bucket', 'receipts'], ['bucket', 'receipts'], ['path', RC_PATH]]),
      qs([['bucket', 'receipts'], ['bucket', 'job-documents'], ['path', RC_PATH]]),
    ]
    for (const url of urls) {
      const res = await route.GET(makeReq({ auth: `Bearer ${KEY}`, url }))
      expect([url, res.status]).toEqual([url, 400])
      const b = await body(res)
      expect(b).toEqual({ error: 'bucket must be purchase-order-docs or receipts' })
      expect(JSON.stringify(b)).not.toContain('job-documents')
    }
    expect(storageCalls).toEqual([])
    expect(logChange).not.toHaveBeenCalled()
  })

  test('BUCKET_ALLOWLIST is frozen and exact', () => {
    expect(Object.isFrozen(D.BUCKET_ALLOWLIST)).toBe(true)
    expect([...D.BUCKET_ALLOWLIST]).toEqual(['purchase-order-docs', 'receipts'])
    expect(D.SIGNED_URL_SECONDS).toBe(300)
  })
})

const BAD_PATHS = [
  '', '   ', '..', '.', '../x', `${JOB_ID}/../x`, `${JOB_ID}/./x`, `/${JOB_ID}/x`, 'a\\b', `${JOB_ID}\\x`,
  '%2e%2e/x', '%2E%2E/x', '%252e%252e/x', '%25252e%25252e/x', `${JOB_ID}%2f..%2fx`, `${JOB_ID}/a%2fb`, `${JOB_ID}/a%5cb`,
  'x%00', `${JOB_ID}/x%00.pdf`, `${JOB_ID}/x\u0000.pdf`, `${JOB_ID}/x\n.pdf`, `${JOB_ID}/x\u007f.pdf`,
  `${JOB_ID}/` + 'a'.repeat(600), 'a//b', `${JOB_ID}//x`, `${JOB_ID}/x/`, `${JOB_ID}/%`, `${JOB_ID}/%zz`,
]

describe('(f) path rejections', () => {
  test.each(BAD_PATHS.map(p => [JSON.stringify(p).slice(0, 60), p]))('%s → 400, no storage call, no audit', async (_label, p) => {
    const res = await dl('receipts', p)
    expect(res.status).toBe(400)
    expect(await body(res)).toEqual({ error: 'Invalid path' })
    expect(storageCalls).toEqual([])
    expect(logChange).not.toHaveBeenCalled()
    expect(calls.filter(c => c.table === 'jobs')).toEqual([])
  })

  test('missing or repeated path → 400', async () => {
    for (const url of [rawQs('bucket=receipts'), qs([['bucket', 'receipts'], ['path', RC_PATH], ['path', RC_PATH]])]) {
      const res = await route.GET(makeReq({ auth: `Bearer ${KEY}`, url }))
      expect(res.status).toBe(400)
      expect(await body(res)).toEqual({ error: 'Invalid path' })
    }
    expect(storageCalls).toEqual([])
  })
})

describe('(g)(h) job scope and existence', () => {
  test('a path with no job uuid → 404 generic, no storage call', async () => {
    for (const p of ['invoices/x.pdf', 'co-attachments/x_1_a.pdf', 'not-a-uuid/x.pdf']) {
      const res = await dl('receipts', p)
      expect(res.status).toBe(404)
      expect(await body(res)).toEqual({ error: 'File not found' })
    }
    expect(storageCalls).toEqual([])
    expect(logChange).not.toHaveBeenCalled()
  })

  test('job not visible to the bot → 404 with the same body as a missing file; no storage, no audit', async () => {
    state.objects.add(`receipts/${HIDDEN_JOB}/x.pdf`)
    const hidden = await dl('receipts', `${HIDDEN_JOB}/x.pdf`)
    expect(hidden.status).toBe(404)
    const hiddenBody = await body(hidden)
    expect(storageCalls).toEqual([])

    const missing = await dl('receipts', `${JOB_ID}/missing.pdf`)
    expect(missing.status).toBe(404)
    expect(hiddenBody).toEqual(await body(missing))
    expect(hiddenBody).toEqual({ error: 'File not found' })
    expect(logChange).not.toHaveBeenCalled()
    expect(signCalls()).toEqual([])
  })

  test('the job is read with the bot client by the uuid in the path', async () => {
    state.objects.add(`receipts/${CO_PATH}`)
    await dl('receipts', CO_PATH)
    expect(calls).toContainEqual({ table: 'jobs', name: 'eq', args: ['id', JOB_ID] })
  })

  test('a job read error → 500 (dbError), no storage call', async () => {
    state.jobError = { message: 'boom' }
    const res = await dl('receipts', RC_PATH)
    expect(res.status).toBe(500)
    expect(storageCalls).toEqual([])
  })

  test('(h) info() error → 404 generic body, no Supabase text', async () => {
    state.infoError = { message: 'Supabase internal detail XYZ', statusCode: '500' }
    const res = await dl('receipts', RC_PATH)
    expect(res.status).toBe(404)
    const b = await body(res)
    expect(b).toEqual({ error: 'File not found' })
    expect(JSON.stringify(b)).not.toContain('XYZ')
    expect(logChange).not.toHaveBeenCalled()
    expect(signCalls()).toEqual([])
  })
})

describe('(i) audit fails closed', () => {
  test.each([[{ ok: false }], [undefined], [{ ok: 'yes' }]])('logChange → %p: 503, createSignedUrl not called', async (result) => {
    logChange.mockImplementation(async () => result)
    state.objects.add(`receipts/${RC_PATH}`)
    const res = await dl('receipts', RC_PATH)
    expect(res.status).toBe(503)
    expect(await body(res)).toEqual({ error: AUDIT_FAILED_MESSAGE })
    expect(signCalls()).toEqual([])
  })
})

describe('(j) success', () => {
  test.each([
    ['purchase-order-docs', PO_PATH],
    ['receipts', RC_PATH],
    ['receipts', CO_PATH],
  ])('%s %s → 200 signed URL', async (bucket, p) => {
    state.objects.add(`${bucket}/${p}`)
    const before = Date.now()
    const res = await dl(bucket, p)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toMatch(/private/)
    expect(res.headers.get('cache-control')).toMatch(/no-store/)
    const b = await body(res)
    expect(Object.keys(b).sort()).toEqual(['bucket', 'expires_at', 'expires_in', 'path', 'signed_url'])
    expect(b).toMatchObject({ bucket, path: p, signed_url: SIGNED, expires_in: 300 })
    const exp = Date.parse(b.expires_at)
    expect(new Date(exp).toISOString()).toBe(b.expires_at)
    expect(exp).toBeGreaterThanOrEqual(before + 300000)
    expect(exp).toBeLessThanOrEqual(Date.now() + 300000)

    expect(signCalls()).toEqual([['sign', bucket, p, 300]])
    expect(storageCalls.map(c => c[0])).toEqual(['info', 'sign'])
    expect(storageCalls.every(c => c[1] === bucket)).toBe(true)

    const logs = downloadLogs()
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({
      job_id: JOB_ID, entity_type: 'bot_api_request', entity_id: null, field_name: 'download',
      new_value: `${bucket}/${p}`, changed_by: BOT_ID,
    })
    expect(logs[0].note).toMatch(/^File download \(signed URL 300 s\)/)
    expect(JSON.stringify(logs[0])).not.toContain('SIGNED-SECRET-TOKEN')
    expect(consoleOut.some(l => l.startsWith('[bot-api] download') && l.includes(BOT_ID) && l.includes(bucket) && l.includes(p))).toBe(true)
  })

  test('the audit is written before the URL is signed', async () => {
    const order = []
    logChange.mockImplementation(async () => { order.push('audit'); return { ok: true } })
    const origFrom = mockClient.storage.from
    mockClient.storage.from = (b) => {
      const s = origFrom(b)
      return { ...s, createSignedUrl: async (...a) => { order.push('sign'); return s.createSignedUrl(...a) } }
    }
    try {
      state.objects.add(`receipts/${RC_PATH}`)
      expect((await dl('receipts', RC_PATH)).status).toBe(200)
    } finally {
      mockClient.storage.from = origFrom
    }
    expect(order).toEqual(['audit', 'sign'])
  })

  test('sign error: not found → 404, anything else → 500 generic; no Supabase text', async () => {
    state.objects.add(`receipts/${RC_PATH}`)
    state.signError = { message: 'Object not found' }
    let res = await dl('receipts', RC_PATH)
    expect(res.status).toBe(404)
    expect(await body(res)).toEqual({ error: 'File not found' })

    state.signError = { message: 'internal detail XYZ' }
    res = await dl('receipts', RC_PATH)
    expect(res.status).toBe(500)
    expect(await body(res)).toEqual({ error: 'Could not sign the file URL' })

    state.signError = null
    state.signNoUrl = true
    res = await dl('receipts', RC_PATH)
    expect(res.status).toBe(500)
    expect(await body(res)).toEqual({ error: 'Could not sign the file URL' })
  })
})

describe('(k) other methods unchanged', () => {
  test('PUT / PATCH / DELETE → 403 refuse', async () => {
    for (const m of ['PUT', 'PATCH', 'DELETE']) {
      const res = await route[m](makeReq({ auth: `Bearer ${KEY}`, method: m }))
      expect(res.status).toBe(403)
      expect((await body(res)).docs_url).toBe('/api/bot/v1/docs')
    }
    expect(storageCalls).toEqual([])
  })

  test('POST is still the upload: no key → 401; JSON with a bad action → 400; no download, no sign', async () => {
    expect((await route.POST(makeReq({ method: 'POST' }))).status).toBe(401)
    const res = await route.POST(makeReq({
      auth: `Bearer ${KEY}`, method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'download' },
    }))
    expect(res.status).toBe(400)
    expect((await body(res)).error).toBe('action must be "upload-url" or "record-upload"')
    expect(signCalls()).toEqual([])
    expect(downloadLogs()).toEqual([])
  })

  test('the route exports exactly GET, POST, PUT, PATCH, DELETE', () => {
    expect(Object.keys(route).filter(k => typeof route[k] === 'function').sort()).toEqual(['DELETE', 'GET', 'PATCH', 'POST', 'PUT'])
  })
})

describe('(l) helpers', () => {
  test('validateDownloadPath accepts normal paths', () => {
    for (const p of [PO_PATH, RC_PATH, CO_PATH, `${JOB_ID}/bol/1761840000000.jpg`, `${JOB_ID}/a b (1).pdf`, `${JOB_ID}/a..b.pdf`, `${JOB_ID}/.hidden`]) {
      expect(D.validateDownloadPath(p)).toEqual({ path: p })
    }
    expect(D.validateDownloadPath(`${JOB_ID}/` + 'a'.repeat(512 - 37))).toEqual({ path: `${JOB_ID}/` + 'a'.repeat(512 - 37) })
  })

  test('validateDownloadPath rejects every bad path with one generic message', () => {
    for (const p of [...BAD_PATHS, null, undefined, 42, {}, ['a'], `${JOB_ID}/` + 'a'.repeat(512 - 36)]) {
      expect([p, D.validateDownloadPath(p)]).toEqual([p, { error: 'Invalid path' }])
    }
  })

  test('jobIdFromPath', () => {
    expect(D.jobIdFromPath(PO_PATH)).toBe(JOB_ID)
    expect(D.jobIdFromPath(CO_PATH)).toBe(JOB_ID)
    expect(D.jobIdFromPath(`${JOB_ID.toUpperCase()}/x.pdf`)).toBe(JOB_ID)
    expect(D.jobIdFromPath(`co-attachments/${JOB_ID.toUpperCase()}_1_x.pdf`)).toBe(JOB_ID)
    for (const p of ['x.pdf', `x/${JOB_ID}/a.pdf`, `${JOB_ID}`, `${JOB_ID}x/a.pdf`, `co-attachments/${JOB_ID}/a.pdf`, `co-attachments/x_${JOB_ID}_a.pdf`, 'e0b0e0b0-0000-4000-8000-00000000015/x', null, 7]) {
      expect([p, D.jobIdFromPath(p)]).toEqual([p, null])
    }
  })

  test('the helper module imports no Supabase client', () => {
    expect(read('lib/bot-attachment-download.js')).not.toMatch(/(import|require)[^\n]*supabase/i)
  })
})

describe("addendum: '..' is refused only as a whole segment", () => {
  const BAD = ['job/../x.pdf', '../x.pdf', 'job/./x.pdf', '/job/x.pdf', 'job\\x.pdf', '%2e%2e/x.pdf', '%252e%252e/x.pdf', 'job/%2E%2E/x.pdf']

  test('validateDownloadPath: Inc..pdf accepted; dot segments, encoded or not, rejected', () => {
    expect(D.validateDownloadPath('job/abc/Zebcon_Ready_Mix_Inc..pdf')).toEqual({ path: 'job/abc/Zebcon_Ready_Mix_Inc..pdf' })
    expect(D.validateDownloadPath('job/PO-7545-051_Zebcon_Ready_Mix_Inc..pdf')).toEqual({ path: 'job/PO-7545-051_Zebcon_Ready_Mix_Inc..pdf' })
    for (const p of BAD) expect([p, D.validateDownloadPath(p)]).toEqual([p, { error: 'Invalid path' }])
  })

  test('route: a "..pdf" file name on a visible job is downloaded', async () => {
    for (const bucket of ['purchase-order-docs', 'receipts']) {
      const p = `${JOB_ID}/abc/Zebcon_Ready_Mix_Inc..pdf`
      state.objects.add(`${bucket}/${p}`)
      const res = await dl(bucket, p)
      expect(res.status).toBe(200)
      expect((await body(res)).path).toBe(p)
    }
    expect(signCalls().map(c => c[2])).toEqual([`${JOB_ID}/abc/Zebcon_Ready_Mix_Inc..pdf`, `${JOB_ID}/abc/Zebcon_Ready_Mix_Inc..pdf`])
  })

  test('route: dot segments (with "job" and with a real job id) → 400, no storage call, no audit', async () => {
    const paths = [...BAD, ...BAD.map(p => p.replace('job', JOB_ID))]
    for (const p of paths) {
      const res = await dl('receipts', p)
      expect([p, res.status]).toEqual([p, 400])
    }
    // un-encoded in the query string as well
    for (const s of ['bucket=receipts&path=%2e%2e/x.pdf', `bucket=receipts&path=${JOB_ID}/%2E%2E/x.pdf`]) {
      expect([s, (await route.GET(makeReq({ auth: `Bearer ${KEY}`, url: rawQs(s) }))).status]).toEqual([s, 400])
    }
    expect(storageCalls).toEqual([])
    expect(logChange).not.toHaveBeenCalled()
  })
})

describe('(m) docs and endpoint list', () => {
  test('docs/bot-api.md === BOT_API_DOCS_MD and documents the download', () => {
    const md = read('docs/bot-api.md')
    expect(md).toBe(BOT_API_DOCS_MD)
    expect(md).toContain('## GET /attachments (download a file)')
    expect(md).toContain('GET /attachments')
    expect(md).toContain('purchase-order-docs')
    expect(md).toContain('receipts')
    expect(md).toContain('300')
    expect(md).toContain('Other bots can download invoice and receipt files with GET /attachments.')
    expect(md.indexOf('## GET /attachments (download a file)')).toBeGreaterThan(md.indexOf('## POST /attachments'))
    expect(md.indexOf('## GET /attachments (download a file)')).toBeLessThan(md.indexOf('## Estimator and bids'))
  })

  test('BOT_API_ENDPOINTS lists the GET attachments entry right after POST /attachments', () => {
    const i = BOT_API_ENDPOINTS.findIndex(e => e.method === 'POST' && e.path === '/api/bot/v1/attachments')
    expect(BOT_API_ENDPOINTS[i + 1]).toEqual({
      method: 'GET', path: '/api/bot/v1/attachments?bucket=&path=',
      description: 'Download a stored file (purchase-order-docs or receipts only): returns a 300 s signed URL',
    })
  })
})
