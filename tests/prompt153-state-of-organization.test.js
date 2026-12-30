/**
 * Prompt 153: state of organization on the subcontract entity line
 * ("<sub>, a <entity type> of the State of <state>"), default Texas.
 * Precedence: per-send override (one-call only) → this subcontract's saved generator_fields →
 * the sub's Directory row (sub_directory.state_of_organization, migration 098) → latest saved on
 * the same sub → Texas. The code ships before 098: a Directory row without the key prints Texas.
 * DB, auth, SignWell (fetch) are mocked; nothing live, nothing applied.
 */
const fs = require('fs')
const path = require('path')
const { mockState, resetMockState } = require('./helpers/mock-db')
jest.mock('@supabase/supabase-js', () => require('./helpers/mock-db').supabaseModule)
jest.mock('resend', () => ({ Resend: class { constructor() { this.emails = { send: async () => ({ error: null }) } } } }))
jest.mock('../lib/server-auth', () => {
  const { mockState } = require('./helpers/mock-db')
  const PM = new Set(['principal', 'pm', 'apm', 'super', 'admin'])
  const SUB = new Set(['subcontractor', 'sub_pm', 'sub_admin', 'sub_estimator'])
  return {
    SUB_ROLES: SUB,
    requireAuth: async () => mockState.auth,
    requirePM: async () => (PM.has(mockState.auth.role) ? mockState.auth : { error: Response.json({ error: 'Forbidden' }, { status: 403 }) }),
    isPM: r => PM.has(r),
    isSub: r => SUB.has(r),
  }
})
jest.mock('../lib/sub-access', () => ({ getSubContracts: async () => [], ensureContractAssignment: async () => ({ ok: true }) }))
jest.mock('../lib/bot-bridge', () => ({ authenticatePartnerBot: async () => ({ userId: 'b07b07b0-0000-4000-8000-000000000001', role: 'pm', viaBotKey: true }) }))

const S = require('../lib/state-of-organization')
const G = require('../lib/subcontract-generator')
const { buildSubcontractHtml } = require('../lib/buildSubcontractHtml')
const SSC = require('../lib/server-subcontract-contract')
const SWSrv = require('../lib/signwell-server')
const T = require('../lib/bot-tables')
const { BOT_API_DOCS_MD } = require('../lib/bot-api-docs')
const signingRoute = require('../app/api/signing-requests/route')
const initiate = require('../app/api/sub-initiate-sign/route')
const rowRoute = require('../app/api/bot/v1/tables/[table]/[id]/route')

const ROOT = path.join(__dirname, '..')
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8')

const J1 = '11111111-1111-4111-8111-111111111111'
const SC1 = 'aaaaaaaa-0000-4000-8000-000000000001'
const SC_OTHER = 'aaaaaaaa-0000-4000-8000-000000000009'
const DIR1 = 'd1d1d1d1-0000-4000-8000-000000000001'
const DOC = 'a692e1ce-9929-4541-adc7-61932bab39d3'

// ── fetch mock (SignWell) ─────────────────────────────────────────────────────
let calls
const res = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body), arrayBuffer: async () => new ArrayBuffer(0) })
function installFetch() {
  calls = []
  global.fetch = jest.fn(async (url, init = {}) => {
    const call = { url, method: init.method, body: init.body ? JSON.parse(init.body) : undefined }
    calls.push(call)
    const u = new URL(url)
    if (u.pathname === '/api/v1/hooks' && init.method === 'GET') return res(200, [])
    if (u.pathname === '/api/v1/documents' && init.method === 'POST') return res(201, { id: DOC, status: 'Sent', test_mode: call.body.test_mode, metadata: call.body.metadata })
    return res(404, { message: 'nope' })
  })
}
const creates = () => calls.filter(c => c.method === 'POST' && new URL(c.url).pathname === '/api/v1/documents')
const sentHtml = () => Buffer.from(creates()[0].body.files[0].file_base64, 'base64').toString()

const JOB = { id: J1, pm_email: 'pm@nv.com', job_number: '7469', project_name: 'Braum Longview', location: '100 Main St, Longview TX', owner_company: 'Braum Holdings', owner_address: '9 Owner Ave, Tyler TX' }
const scRow = (extra = {}) => ({
  id: SC1, job_id: J1, vendor_name: 'Central Fire Systems LLC', description: 'Fire sprinklers', status: 'active', contract_value: 12500,
  sub_id: null, signed_at: null, signed_contract_url: null, bid_proposal_url: null, generator_fields: null,
  signwell_document_id: null, signwell_status: null, created_at: '2026-11-01T10:00:00Z', ...extra,
})
const dirRow = (extra = {}) => ({ id: DIR1, company_name: 'central fire systems llc', address: '1 Fire Way, Tulsa OK', status: 'approved', ...extra })

function seed({ sc = {}, dir = [], others = [] } = {}) {
  resetMockState({
    jobs: [{ ...JOB }], pm_job_assignments: [], subcontracts: [scRow(sc), ...others], job_contacts: [], sub_directory: dir,
    job_documents: [], signing_requests: [], profiles: [], change_log: [], companies: [], job_assignments: [],
  })
  mockState.auth = { userId: 'u-principal', email: 'principal@nv.com', role: 'principal', error: null }
}

const ENV_KEYS = ['SIGNWELL_API_KEY', 'SIGNWELL_WEBHOOK_ID', 'SIGNWELL_TEST_MODE']
let savedEnv
beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]))
  process.env.SIGNWELL_API_KEY = 'sw_test_DUMMY'
  process.env.SIGNWELL_WEBHOOK_ID = 'hook-dummy'
  delete process.env.SIGNWELL_TEST_MODE
  installFetch()
  SWSrv.resetSignwellHookCache()
  seed()
})
afterEach(() => {
  for (const k of ENV_KEYS) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k] }
  jest.restoreAllMocks()
})

const F = { sub_name: 'Central Fire Systems LLC', sub_address: '1 Fire Way', entity_type: 'LLC', contract_amount: '100', job_number: '7469', subcontract_number: '26-7469-001', pay_pct: '100', date: '12/14/2026' }
const entityLine = html => (/THIS AGREEMENT is made[^\n]*/.exec(html) || [''])[0]

// ── a. lib unit ───────────────────────────────────────────────────────────────
describe('a. lib/state-of-organization', () => {
  test('codes and names normalize', () => {
    expect(S.DEFAULT_STATE_OF_ORGANIZATION).toBe('Texas')
    expect(S.STATE_OF_ORGANIZATION_MAX).toBe(60)
    expect(Object.keys(S.US_STATES)).toHaveLength(51)
    expect(S.normalizeStateOfOrganization('OK')).toBe('Oklahoma')
    expect(S.normalizeStateOfOrganization('ok')).toBe('Oklahoma')
    expect(S.normalizeStateOfOrganization(' AR ')).toBe('Arkansas')
    expect(S.normalizeStateOfOrganization('arkansas')).toBe('Arkansas')
    expect(S.normalizeStateOfOrganization('Texas')).toBe('Texas')
    expect(S.normalizeStateOfOrganization('new   york')).toBe('New York')
    expect(S.normalizeStateOfOrganization('Delaware Series')).toBe('Delaware Series')
  })
  test('DC phrase', () => {
    expect(S.normalizeStateOfOrganization('district of columbia')).toBe('District of Columbia')
    expect(S.stateOfOrganizationPhrase('district of columbia')).toBe('of the District of Columbia')
    expect(S.stateOfOrganizationPhrase('dc')).toBe('of the District of Columbia')
  })
  test('markup and digits are removed', () => {
    const out = S.normalizeStateOfOrganization('<b>OK</b>')
    for (const ch of ['<', '>', '&', '"']) expect(out).not.toContain(ch)
    expect(S.normalizeStateOfOrganization('Okla&homa"1')).toBe('Oklahoma')
    expect(S.normalizeStateOfOrganization('<<>>')).toBe('')
  })
  test('blank / non-string → empty; phrase default Texas', () => {
    for (const v of ['', '   ', null, undefined, 123, {}, []]) expect(S.normalizeStateOfOrganization(v)).toBe('')
    expect(S.stateOfOrganizationPhrase(undefined)).toBe('of the State of Texas')
    expect(S.stateOfOrganizationPhrase('')).toBe('of the State of Texas')
    expect(S.stateOfOrganizationPhrase('Oklahoma')).toBe('of the State of Oklahoma')
  })
  test('capped at 60', () => {
    expect(S.normalizeStateOfOrganization('x'.repeat(70))).toHaveLength(60)
  })
})

// ── b. entity line ────────────────────────────────────────────────────────────
describe('b. entity line in buildSubcontractHtml', () => {
  test('no state → Texas, byte-identical to an explicit Texas', () => {
    const html = buildSubcontractHtml(F, 'https://p')
    expect(entityLine(html)).toContain('Central Fire Systems LLC, a LLC of the State of Texas whose principal address')
    expect(buildSubcontractHtml({ ...F, state_of_organization: 'Texas' }, 'https://p')).toBe(html)
  })
  test('Oklahoma / AR', () => {
    const line = entityLine(buildSubcontractHtml({ ...F, state_of_organization: 'Oklahoma' }))
    expect(line).toContain('Central Fire Systems LLC, a LLC of the State of Oklahoma')
    expect(line).not.toContain('State of Texas')
    expect(entityLine(buildSubcontractHtml({ ...F, state_of_organization: 'AR' }))).toContain('of the State of Arkansas')
  })
  test('blank entity type still prints sole proprietorship', () => {
    expect(entityLine(buildSubcontractHtml({ ...F, entity_type: '', state_of_organization: 'OK' }))).toContain('a sole proprietorship of the State of Oklahoma')
  })
})

// ── c. precedence ─────────────────────────────────────────────────────────────
describe('c. precedence', () => {
  const now = new Date('2026-12-14T12:00:00Z')
  const st = o => G.buildGeneratorDefaults({ job: JOB, subcontract: scRow(), subName: 'X', now, ...o }).state_of_organization
  test('buildGeneratorDefaults', () => {
    expect(G.EMPTY_GENERATOR_FORM.state_of_organization).toBe('Texas')
    expect(G.GENERATOR_FIELD_KEYS).toContain('state_of_organization')
    expect(G.SUB_LEVEL_KEYS).toContain('state_of_organization')
    expect(st({})).toBe('Texas')
    expect(st({ latestSubFields: { state_of_organization: 'Arkansas' } })).toBe('Arkansas')
    expect(st({ sub: { state_of_organization: 'Oklahoma' }, latestSubFields: { state_of_organization: 'Arkansas' } })).toBe('Oklahoma')
    expect(st({ saved: { state_of_organization: 'Kansas' }, sub: { state_of_organization: 'Oklahoma' } })).toBe('Kansas')
    expect(st({ saved: { state_of_organization: '  ' }, sub: { state_of_organization: 'ok' } })).toBe('Oklahoma')
    expect(st({ sub: {} })).toBe('Texas') // pre-098 Directory row
  })
  test('resolveStateOfOrganization order', () => {
    const all = { override: 'KS', saved: 'MO', sub: { state_of_organization: 'OK' }, latestSub: 'AR' }
    expect(S.resolveStateOfOrganization(all)).toBe('Kansas')
    expect(S.resolveStateOfOrganization({ ...all, override: '' })).toBe('Missouri')
    expect(S.resolveStateOfOrganization({ ...all, override: '', saved: ' ' })).toBe('Oklahoma')
    expect(S.resolveStateOfOrganization({ ...all, override: null, saved: undefined, sub: {} })).toBe('Arkansas')
    expect(S.resolveStateOfOrganization({ override: '<<>>' })).toBe('Texas')
    expect(S.resolveStateOfOrganization()).toBe('Texas')
  })
  test('sanitize keeps it; serialize strips it when equal to the default', () => {
    expect(G.sanitizeGeneratorFields({ state_of_organization: 'OK' })).toEqual({ state_of_organization: 'OK' })
    const t = new Date(0)
    expect(G.serializeGeneratorFields({ state_of_organization: 'ok' }, t, { defaultState: 'Oklahoma' })).not.toHaveProperty('state_of_organization')
    expect(G.serializeGeneratorFields({ state_of_organization: 'Texas' }, t, { defaultState: 'TX' })).not.toHaveProperty('state_of_organization')
    expect(G.serializeGeneratorFields({ state_of_organization: 'ok' }, t, { defaultState: 'Texas' }).state_of_organization).toBe('Oklahoma')
    expect(G.serializeGeneratorFields({ state_of_organization: 'ar' }, t).state_of_organization).toBe('Arkansas')
    expect(G.serializeGeneratorFields({ entity_type: 'LLC' }, t)).toEqual({ entity_type: 'LLC', saved_at: t.toISOString() })
  })
})

// ── d. drafts ─────────────────────────────────────────────────────────────────
describe('d. drafts persist', () => {
  test('form → serialize → sanitize (PUT) → defaults round-trips', () => {
    const form = { ...G.EMPTY_GENERATOR_FORM, contract_id: SC1, state_of_organization: 'Oklahoma', contract_value: 999, not_a_key: 'x' }
    const stored = G.sanitizeGeneratorFields(G.serializeGeneratorFields(form, new Date(), { defaultState: 'Texas' }))
    expect(stored.state_of_organization).toBe('Oklahoma')
    expect(stored).not.toHaveProperty('not_a_key')
    expect(stored).not.toHaveProperty('contract_value')
    expect(G.buildGeneratorDefaults({ job: JOB, subcontract: scRow(), saved: stored }).state_of_organization).toBe('Oklahoma')
  })
})

// ── e. server build ───────────────────────────────────────────────────────────
describe('e. buildServerSubcontractContract', () => {
  const build = (opts = {}) => SSC.buildServerSubcontractContract(require('@supabase/supabase-js').createClient(), { subcontract: { id: SC1 }, jobId: J1, baseUrl: 'https://p', ...opts })
  beforeEach(() => { jest.spyOn(console, 'warn').mockImplementation(() => {}) })
  test('Directory value', async () => {
    seed({ dir: [dirRow({ state_of_organization: 'Oklahoma' })] })
    const r = await build()
    expect(r.form.state_of_organization).toBe('Oklahoma')
    expect(r.html).toContain('of the State of Oklahoma')
  })
  test('pre-098 row (no key) → Texas', async () => {
    seed({ dir: [dirRow()] })
    const r = await build()
    expect(r.form.state_of_organization).toBe('Texas')
    expect(entityLine(r.html)).toContain('of the State of Texas')
  })
  test('saved generator_fields beat the Directory; override beats both; invalid override ignored', async () => {
    seed({ sc: { generator_fields: { state_of_organization: 'Arkansas' } }, dir: [dirRow({ state_of_organization: 'Oklahoma' })] })
    expect((await build()).form.state_of_organization).toBe('Arkansas')
    const ov = await build({ stateOverride: 'OK' })
    expect(ov.form.state_of_organization).toBe('Oklahoma')
    expect(ov.html).toContain('of the State of Oklahoma')
    expect((await build({ stateOverride: '<<>>' })).form.state_of_organization).toBe('Arkansas')
  })
  test('latest saved on the same sub (other subcontract) when nothing else', async () => {
    seed({ others: [scRow({ id: SC_OTHER, job_id: 'job-x', generator_fields: { state_of_organization: 'Kansas', saved_at: '2026-11-01T00:00:00Z' } })] })
    expect((await build()).form.state_of_organization).toBe('Kansas')
  })
})

// ── f. one-call send ──────────────────────────────────────────────────────────
describe('f. POST /api/signing-requests', () => {
  const req = b => new Request('http://x/api/signing-requests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })
  const oneCall = (extra = {}) => ({ job_id: J1, subcontract_id: SC1, signer_name: 'Jane Doe', signer_email: 'jane@acme.com', ...extra })
  const send = async b => { const r = await signingRoute.POST(req(b)); return { status: r.status, body: await r.json() } }
  const auditRows = () => mockState.db.change_log.filter(r => r.field_name === 'signwell_send_attempt')
  beforeEach(() => { jest.spyOn(console, 'warn').mockImplementation(() => {}) })

  test('body override OK → Oklahoma in the sent contract; audit note names it', async () => {
    seed({ dir: [dirRow({ state_of_organization: 'Arkansas' })] })
    const r = await send(oneCall({ state_of_organization: 'OK' }))
    expect(r.status).toBe(200)
    expect(entityLine(sentHtml())).toContain('Central Fire Systems LLC, a sole proprietorship of the State of Oklahoma')
    expect(auditRows()).toHaveLength(1)
    expect(auditRows()[0].note).toContain(' (state of organization: Oklahoma)')
    // not stored
    expect(mockState.db.sub_directory[0].state_of_organization).toBe('Arkansas')
    expect(mockState.db.subcontracts[0].generator_fields?.state_of_organization).toBeUndefined()
  })
  test('Directory value used when the body has none; neither → Texas', async () => {
    seed({ dir: [dirRow({ state_of_organization: 'Arkansas' })] })
    expect((await send(oneCall())).status).toBe(200)
    expect(entityLine(sentHtml())).toContain('of the State of Arkansas')
    expect(auditRows()[0].note).not.toContain('state of organization')

    seed()
    installFetch()
    expect((await send(oneCall({ state_of_organization: '' }))).status).toBe(200)
    expect(entityLine(sentHtml())).toContain('of the State of Texas')
  })
  test.each([[123], ['x'.repeat(61)], ['<<>>'], [{ s: 'OK' }]])('invalid %p → 400, nothing built or sent', async bad => {
    const spy = jest.spyOn(SSC, 'buildServerSubcontractContract')
    const r = await send(oneCall({ state_of_organization: bad }))
    expect(r.status).toBe(400)
    expect(r.body.error).toBe('state_of_organization must be a state name or 2-letter code (max 60 characters).')
    expect(spy).not.toHaveBeenCalled()
    expect(creates()).toHaveLength(0)
    expect(auditRows()).toHaveLength(0)
    expect(mockState.calls).toHaveLength(0)
  })
  test('a document_html send ignores the field', async () => {
    const html = buildSubcontractHtml({ ...F }, 'https://p')
    const r = await send(oneCall({ document_html: html, document_title: 'Subcontract', state_of_organization: '<<>>' }))
    expect(r.status).toBe(200)
    expect(entityLine(sentHtml())).toContain('of the State of Texas')
    expect(sentHtml()).not.toContain('Oklahoma')
  })
})

// ── g. Bot API generic table write ────────────────────────────────────────────
describe('g. Bot API PATCH /tables/sub_directory/{id}', () => {
  const patch = body => rowRoute.PATCH(
    new Request(`https://portal.nv.construction/api/bot/v1/tables/sub_directory/${DIR1}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    { params: { table: 'sub_directory', id: DIR1 } },
  )
  test('accepted, exact change, audited', async () => {
    seed({ dir: [dirRow()] })
    expect(T.tableAccess('sub_directory', 'PATCH')).toBeFalsy()
    expect(T.validatePatch({ state_of_organization: 'Oklahoma' }).error).toBeFalsy()
    const r = await patch({ state_of_organization: 'Oklahoma' })
    expect(r.status).toBe(200)
    expect((await r.json()).data.state_of_organization).toBe('Oklahoma')
    const upd = mockState.calls.filter(c => c.table === 'sub_directory' && c.op === 'update')
    expect(upd).toHaveLength(1)
    expect(upd[0].payload).toEqual({ state_of_organization: 'Oklahoma' })
    const log = mockState.db.change_log.filter(e => e.entity_type === 'sub_directory')
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ entity_id: DIR1, field_name: 'update' })
  })
  test('POST rows with the key pass validateRows', () => {
    expect(T.tableAccess('sub_directory', 'POST')).toBeFalsy()
    expect(T.validateRows({ company_name: 'J-C Concrete Works LLC', state_of_organization: 'Arkansas' }).error).toBeFalsy()
  })
})

// ── h. missing column (before 098) ────────────────────────────────────────────
describe('h. missing-column fallback', () => {
  test('(ii) PATCH before 098 returns the DB error loudly', async () => {
    seed({ dir: [dirRow()] })
    const msg = 'column "state_of_organization" of relation "sub_directory" does not exist'
    mockState.failWrite = { sub_directory: { update: { code: '42703', message: msg } } }
    const r = await rowRoute.PATCH(
      new Request(`https://portal.nv.construction/api/bot/v1/tables/sub_directory/${DIR1}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state_of_organization: 'Oklahoma' }) }),
      { params: { table: 'sub_directory', id: DIR1 } },
    )
    expect(r.status).toBe(400)
    expect((await r.json()).error).toBe(msg)
    expect(mockState.db.sub_directory[0]).not.toHaveProperty('state_of_organization')
  })
  test('(iii) no explicit .select( list names state_of_organization in app/ or lib/', () => {
    const files = []
    const walk = d => { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(js|jsx|ts|tsx)$/.test(e.name)) files.push(p) } }
    walk('app'); walk('lib')
    const hits = files.filter(f => /\.select\(\s*['"`][^'"`]*state_of_organization/.test(read(f)))
    expect(hits).toEqual([])
    // and no code writes the column: only reads of the key / generator_fields
    const writes = files.filter(f => f !== path.join('lib', 'bot-api-docs.js') && /from\(['"]sub_directory['"]\)[^;]*\.(update|insert|upsert)\([^)]*state_of_organization/.test(read(f)))
    expect(writes).toEqual([])
  })
})

// ── i. sub self-sign ──────────────────────────────────────────────────────────
describe('i. sub-initiate-sign', () => {
  const SC = 'aaaaaaaa-0000-4000-8000-000000000153'
  function seedSub({ generator_fields = null, dir = [] } = {}) {
    resetMockState({
      jobs: [{ id: 'job1', job_number: '264', project_name: 'Proj', location: 'Longview', owner_address: 'Owner Addr' }],
      subcontracts: [{ id: SC, job_id: 'job1', sub_id: 'subuser', company_id: 'co1', vendor_name: 'J-C Concrete Works LLC', description: 'Concrete', contract_value: 1000, status: 'active', generator_fields }],
      profiles: [{ id: 'subuser', full_name: 'Jane Doe' }],
      sub_directory: dir,
      signing_requests: [],
    })
    mockState.defaults = { signing_requests: () => ({ status: 'pending', token: 'tok-153' }) }
    mockState.auth = { userId: 'subuser', role: 'subcontractor', companyId: 'co1' }
  }
  const go = async () => (await initiate.POST(new Request('http://x/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subcontract_id: SC }) }))).status
  const html = () => mockState.db.signing_requests[0].document_html
  const dir = extra => [{ id: 'd1', email: 'subuser@x.com', company_name: 'J-C Concrete Works LLC', status: 'approved', address: 'Dir Addr', ...extra }]
  test('Directory value', async () => {
    seedSub({ dir: dir({ state_of_organization: 'Oklahoma' }) })
    expect(await go()).toBe(200)
    expect(entityLine(html())).toContain('of the State of Oklahoma')
  })
  test('none / pre-098 row → Texas', async () => {
    seedSub({ dir: dir() })
    expect(await go()).toBe(200)
    expect(entityLine(html())).toContain('a sole proprietorship of the State of Texas')
  })
  test('saved generator_fields beat the Directory', async () => {
    seedSub({ generator_fields: { state_of_organization: 'AR' }, dir: dir({ state_of_organization: 'Oklahoma' }) })
    expect(await go()).toBe(200)
    expect(entityLine(html())).toContain('of the State of Arkansas')
  })
})

// ── j. single template / source checks ────────────────────────────────────────
describe('j. single template', () => {
  const page = read('app/jobdetail/page.js')
  const lib = read('lib/buildSubcontractHtml.js')
  test('job page uses the lib template', () => {
    expect(page).not.toContain('of the State of Texas')
    expect(page).not.toContain('COMPETENT PERSON STATEMENT')
    expect(lib).toContain('COMPETENT PERSON STATEMENT')
    expect(page).toMatch(/import \{ buildSubcontractHtml as buildSubcontractHtmlLib \} from '\.\.\/\.\.\/lib\/buildSubcontractHtml'/)
    expect(page.match(/buildSubcontractHtml\(\{ \.\.\.contractGenForm/g) || []).toHaveLength(2)
  })
  test('form field and helper text', () => {
    expect(page).toContain('>State of organization</label>')
    expect(page).toContain('contractGenForm.state_of_organization || \'\'')
    const helper = (/Appears in agreement as:[^\n]*/.exec(page) || [''])[0]
    expect(helper).toContain('of the State of')
    expect(helper).toContain('state_of_organization')
  })
  test('lib entity line', () => {
    expect(lib.split('stateOfOrganizationPhrase(f.state_of_organization)').length - 1).toBe(1)
    expect(lib).not.toContain('of the State of Texas')
  })
})

// ── k. migration ──────────────────────────────────────────────────────────────
describe('k. migration 098', () => {
  test('file content', () => {
    const sql = read('supabase/migrations/098_sub_directory_state_of_organization.sql')
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS state_of_organization text')
    // Statements only: the header comment explains "no default" in words.
    const stmts = sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n')
    expect(stmts).toContain('ALTER TABLE public.sub_directory')
    for (const bad of [/\bDEFAULT\b/i, /\bUPDATE\b/i, /\bDROP\b/i, /NOT NULL/i]) expect(stmts).not.toMatch(bad)
  })
  test('no other new migration file', () => {
    const sup = fs.readdirSync(path.join(ROOT, 'supabase/migrations')).filter(f => /^\d{3}_/.test(f) && Number(f.slice(0, 3)) >= 98)
    expect(sup).toEqual(['098_sub_directory_state_of_organization.sql', '100_bot_api_keys_multiple_live.sql'])
    const old = fs.readdirSync(path.join(ROOT, 'migrations')).filter(f => /^\d{3}_/.test(f) && Number(f.slice(0, 3)) > 78)
    expect(old).toEqual([])
  })
})

// ── l. docs ───────────────────────────────────────────────────────────────────
describe('l. docs', () => {
  test('bot-api.md mentions it and matches lib/bot-api-docs.js', () => {
    const md = read('docs/bot-api.md')
    expect((md.match(/state_of_organization/g) || []).length).toBeGreaterThanOrEqual(2)
    expect(md).toContain('### Setting a company state of organization')
    expect(BOT_API_DOCS_MD).toBe(md)
  })
})
