/**
 * Prompt 149: one-call server-side subcontract SignWell send.
 * POST /api/signing-requests with { job_id, subcontract_id, signer_name, signer_email } and no
 * document → the server builds the standard subcontract (lib/server-subcontract-contract.js, same
 * template + prefill rules as the job page), attaches the exhibits on file, saves the copy,
 * writes a fail-closed audit row and sends it through SignWell. Browser sends are unchanged.
 * fetch, DB, auth and storage are mocked; nothing live.
 */
const fs = require('fs')
const path = require('path')
const { PDFDocument } = require('pdf-lib')
const { mockState, resetMockState } = require('./helpers/mock-db')
jest.mock('@supabase/supabase-js', () => require('./helpers/mock-db').supabaseModule)
jest.mock('resend', () => ({ Resend: class { constructor() { this.emails = { send: async () => (global.__resendSent = (global.__resendSent || 0) + 1, { error: null }) } } } }))
jest.mock('../lib/server-auth', () => {
  const { mockState } = require('./helpers/mock-db')
  const PM = new Set(['principal', 'pm', 'apm', 'super', 'admin'])
  return {
    requireAuth: async () => mockState.auth,
    requirePM: async () => (PM.has(mockState.auth.role) ? mockState.auth : { error: Response.json({ error: 'Forbidden' }, { status: 403 }) }),
    isPM: r => PM.has(r),
    isSub: r => ['subcontractor', 'sub_pm', 'sub_admin', 'sub_estimator'].includes(r),
  }
})

const SWSrv = require('../lib/signwell-server')
const { withSignwellTextTags } = require('../lib/signwell-packet')
const { sanitizeContractHtml } = require('../lib/edited-contract')
const { buildSubcontractHtml } = require('../lib/buildSubcontractHtml')
const { buildGeneratorDefaults } = require('../lib/subcontract-generator')
const { getSiteUrl } = require('../lib/site-url')
const { BOT_API_DOCS_MD } = require('../lib/bot-api-docs')
const signingRoute = require('../app/api/signing-requests/route')

const ROOT = path.join(__dirname, '..')
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8')

const KEY = 'sw_live_SECRETKEY_1234567890'
const J1 = '11111111-1111-4111-8111-111111111111'
const J2 = '22222222-2222-4222-8222-222222222222'
const SC1 = 'aaaaaaaa-0000-4000-8000-000000000001'
const SC2 = 'aaaaaaaa-0000-4000-8000-000000000002'
const SC3 = 'aaaaaaaa-0000-4000-8000-000000000003'
const D_BILLING = 'dddddddd-0000-4000-8000-000000000001'
const D_PLANS = 'dddddddd-0000-4000-8000-000000000002'
const DOC = 'a692e1ce-9929-4541-adc7-61932bab39d3'
const YY = new Date().getFullYear().toString().slice(2)

const as = role => { mockState.auth = { userId: `u-${role}`, email: `${role}@nv.com`, role, error: null } }
const req = (url, method, body, { raw, headers } = {}) => new Request(`http://x${url}`, { method, headers: { 'Content-Type': 'application/json', ...(headers || {}) }, ...(raw != null ? { body: raw } : body ? { body: JSON.stringify(body) } : {}) })
const json = async r => ({ status: r.status, body: await r.json() })

let PDF
beforeAll(async () => { const d = await PDFDocument.create(); d.addPage([200, 200]); PDF = Buffer.from(await d.save()) })

// ── fetch mock (SignWell) ─────────────────────────────────────────────────────
let calls, docs, fetchOverride
const res = (status, body) => ({
  ok: status >= 200 && status < 300, status,
  text: async () => (body == null ? '' : typeof body === 'string' ? body : JSON.stringify(body)),
  arrayBuffer: async () => new ArrayBuffer(0),
})
function installFetch() {
  calls = []
  docs = {}
  fetchOverride = null
  global.fetch = jest.fn(async (url, init = {}) => {
    const call = { url, method: init.method, headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : undefined }
    calls.push(call)
    if (fetchOverride) { const o = fetchOverride(call); if (o) return o }
    const u = new URL(url)
    if (u.pathname === '/api/v1/hooks' && init.method === 'GET') return res(200, [])
    if (u.pathname === '/api/v1/documents' && init.method === 'POST') {
      const d = { id: DOC, status: 'Sent', test_mode: call.body.test_mode, metadata: call.body.metadata }
      docs[DOC] = d
      return res(201, d)
    }
    return res(404, { message: 'nope' })
  })
}
const creates = () => calls.filter(c => c.method === 'POST' && new URL(c.url).pathname === '/api/v1/documents')
const sentHtml = () => Buffer.from(creates()[0].body.files[0].file_base64, 'base64').toString()

const JOB = { id: J1, pm_email: 'pm@nv.com', job_number: '7469', project_name: 'Braum Longview', location: '100 Main St, Longview TX', owner_company: 'Braum Holdings', owner_address: '9 Owner Ave, Tyler TX' }
const scRow = (extra = {}) => ({
  id: SC1, job_id: J1, vendor_name: 'Acme Plumbing', description: 'Rough-in plumbing', status: 'active', contract_value: 12500,
  sub_id: null, signed_at: null, signed_contract_url: null, bid_proposal_url: null, generator_fields: null,
  signwell_document_id: null, signwell_status: null, signwell_sent_at: null, signwell_completed_at: null,
  created_at: '2026-11-01T10:00:00Z', ...extra,
})

function seed({ sc = {}, extra = {} } = {}) {
  resetMockState({
    jobs: [{ ...JOB }, { id: J2, pm_email: 'other@nv.com', job_number: '8000' }],
    pm_job_assignments: [],
    subcontracts: [
      scRow(sc),
      { id: SC2, job_id: J2, vendor_name: 'Other Co', description: 'Other', status: 'active', contract_value: 9000, signed_at: null, signed_contract_url: null, signwell_document_id: null, signwell_status: null, created_at: '2026-11-01T10:00:00Z' },
    ],
    job_contacts: [],
    sub_directory: [],
    job_documents: [],
    signing_requests: [],
    profiles: [],
    change_log: [],
    companies: [],
    job_assignments: [],
    ...extra,
  })
}

const ENV_KEYS = ['SIGNWELL_API_KEY', 'SIGNWELL_WEBHOOK_ID', 'SIGNWELL_TEST_MODE']
let savedEnv
beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]))
  process.env.SIGNWELL_API_KEY = KEY
  process.env.SIGNWELL_WEBHOOK_ID = 'hook-3ca1189b-ae29-4a9e-878d-5c53dee86987'
  delete process.env.SIGNWELL_TEST_MODE
  global.__resendSent = 0
  installFetch()
  SWSrv.resetSignwellHookCache()
  seed()
  as('principal')
})
afterEach(() => { for (const k of ENV_KEYS) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k] } })

const oneCall = (extra = {}) => ({ job_id: J1, subcontract_id: SC1, signer_name: 'Jane Doe', signer_email: 'Jane@Acme.com', ...extra })
const send = (b, opts) => signingRoute.POST(req('/api/signing-requests', 'POST', b, opts))
const sc1 = () => mockState.db.subcontracts.find(r => r.id === SC1)
const auditRows = () => mockState.db.change_log.filter(r => r.field_name === 'signwell_send_attempt')

const proposalOnFile = () => {
  sc1().bid_proposal_url = `bid-proposals/${J1}/p.pdf`
  mockState.files[`prime-contracts/bid-proposals/${J1}/p.pdf`] = PDF
}
const billingOnFile = () => {
  mockState.db.job_documents.push({ id: D_BILLING, job_id: J1, category: 'billing_schedule', file_name: 'sched.pdf', storage_path: `${J1}/billing_schedule/1-sched.pdf`, uploaded_at: '2026-11-20T10:00:00Z' })
  mockState.files[`job-documents/${J1}/billing_schedule/1-sched.pdf`] = PDF
}
const extraOnFile = () => {
  mockState.db.job_documents.push({ id: D_PLANS, job_id: J1, category: 'plans', file_name: 'plans.pdf', storage_path: `${J1}/plans/1-plans.pdf`, uploaded_at: '2026-11-20T10:00:00Z' })
  mockState.files[`job-documents/${J1}/plans/1-plans.pdf`] = PDF
  sc1().generator_fields = { ...(sc1().generator_fields || {}), exhibits: [{ job_document_id: D_PLANS, title: 'Plans', source: 'job_document' }] }
}

// ── Generation ────────────────────────────────────────────────────────────────
describe('generation', () => {
  test('1. minimal one-call body → 200 SignWell send of the standard contract', async () => {
    const r = await json(await send(oneCall()))
    expect(r.status).toBe(200)
    expect(r.body.provider).toBe('signwell')
    expect(r.body.generated).toBe(true)
    expect(creates()).toHaveLength(1)
    const c = creates()[0]
    const html = sentHtml()
    for (const s of ['Acme Plumbing', '$12,500.00', 'Rough-in plumbing', 'SUBCONTRACT AGREEMENT', '7469', 'Braum Longview']) expect(html).toContain(s)
    expect(html).toContain('data-esign="sub-signature"')
    expect(c.body.text_tags).toBe(true)
    expect(c.body.recipients[0]).toMatchObject({ name: 'Jane Doe', email: 'jane@acme.com' })
    expect(c.body.metadata).toEqual({ subcontract_id: SC1, job_id: J1 })
  })

  test('2. same output as the shared generator; saved fields win, contacts / Directory / description fill in', async () => {
    mockState.db.job_contacts = [
      { id: 'c1', job_id: J1, role: 'pm', name: 'Contact PM', created_at: '2026-11-01T00:00:00Z' },
      { id: 'c2', job_id: J1, role: 'superintendent', name: 'Sam Super', created_at: '2026-11-01T00:00:01Z' },
    ]
    mockState.db.sub_directory = [{ id: 'dir1', company_name: 'acme plumbing', address: '1 Pipe St, Dallas TX', status: 'approved' }]
    // No saved fields: contacts PM, Directory address, description as scope.
    let r = await json(await send(oneCall()))
    expect(r.status).toBe(200)
    const sub = mockState.db.sub_directory[0]
    const expectedFor = saved => {
      const form = buildGeneratorDefaults({
        job: JOB, subcontract: scRow(), subName: 'Acme Plumbing', sub, contacts: mockState.db.job_contacts,
        latestJobFields: {}, latestSubFields: {}, saved, position: 1, now: new Date(),
      })
      // The generator leaves scope blank when none is saved; the server uses the description.
      if (!form.scope_of_work.trim()) form.scope_of_work = 'Rough-in plumbing'
      form.exhibit_list = []
      return withSignwellTextTags(sanitizeContractHtml(buildSubcontractHtml(form, getSiteUrl()))).html
    }
    let html = sentHtml()
    expect(html).toBe(expectedFor(null))
    expect(html).toContain('Contact PM')
    expect(html).toContain('1 Pipe St, Dallas TX')
    expect(html).toContain('9 Owner Ave, Tyler TX')
    expect(html).toContain('Braum Holdings')
    expect(html).toContain('Rough-in plumbing')
    expect(html).toContain('Please carefully review paragraphs # 5 and #23')

    // Saved generator fields win over job values; then the HTML equals the shared generator's.
    seed({ sc: { generator_fields: { owner_name: 'Saved Owner', pm_name: 'Saved PM', scope_of_work: 'Saved scope', pay_pct: '100' } } })
    mockState.db.job_contacts = [{ id: 'c1', job_id: J1, role: 'pm', name: 'Contact PM', created_at: '2026-11-01T00:00:00Z' }]
    mockState.db.sub_directory = [sub]
    installFetch()
    r = await json(await send(oneCall()))
    expect(r.status).toBe(200)
    html = sentHtml()
    expect(html).toContain('Saved Owner')
    expect(html).toContain('Saved PM')
    expect(html).toContain('Saved scope')
    expect(html).not.toContain('Contact PM')
    expect(html).not.toContain('Braum Holdings')
    expect(html).toBe(expectedFor(sc1().generator_fields))
  })

  test('3. subcontract_number is <yy>-<job>-001 for the first subcontract, -002 for the second', async () => {
    mockState.db.subcontracts.push(scRow({ id: SC3, vendor_name: 'Beta Electric', created_at: '2026-11-05T10:00:00Z' }))
    let r = await json(await send(oneCall()))
    expect(r.status).toBe(200)
    expect(r.body.subcontract_number).toBe(`${YY}-7469-001`)
    SWSrv.resetSignwellHookCache()
    r = await json(await send(oneCall({ subcontract_id: SC3 })))
    expect(r.status).toBe(200)
    expect(r.body.subcontract_number).toBe(`${YY}-7469-002`)
    const second = Buffer.from(creates()[1].body.files[0].file_base64, 'base64').toString()
    expect(second).toContain(`${YY}-7469-002`)
  })

  test('4. default title from the job page; a supplied document_title wins', async () => {
    let r = await json(await send(oneCall()))
    expect(r.body.document_title).toBe('Subcontract — Acme Plumbing — Job #7469')
    expect(creates()[0].body.name).toBe('Subcontract — Acme Plumbing — Job #7469')
    seed(); installFetch()
    r = await json(await send(oneCall({ document_title: 'Custom Title' })))
    expect(r.status).toBe(200)
    expect(r.body.document_title).toBe('Custom Title')
    expect(creates()[0].body.name).toBe('Custom Title')
  })
})

// ── Exhibits ──────────────────────────────────────────────────────────────────
describe('exhibits', () => {
  test('5. Exhibit A and B on file → two files, listed in the contract, appendix pointer', async () => {
    proposalOnFile(); billingOnFile()
    const r = await json(await send(oneCall()))
    expect(r.status).toBe(200)
    const files = creates()[0].body.files
    expect(files.map(f => f.name)).toEqual(['Subcontract - Acme Plumbing.html', 'Exhibits A-B - Acme Plumbing.pdf'])
    expect(Buffer.from(files[1].file_base64, 'base64').subarray(0, 4).toString()).toBe('%PDF')
    const html = sentHtml()
    expect(html).toContain('EXHIBITS:')
    expect(html).toMatch(/EXHIBITS:<\/strong><br>[^<]*A[\s\S]*<br>[^<]*B/)
    expect(html).toContain('class="nv-exhibits"')
    expect(html).toContain(`data-nv-exhibits="subcontracts/${SC1}/`)
    expect(r.body.exhibits_included_letters).toEqual(['A', 'B'])
  })

  test('6. no exhibits on file → still sent, one file, no EXHIBITS list', async () => {
    const r = await json(await send(oneCall()))
    expect(r.status).toBe(200)
    expect(creates()[0].body.files).toHaveLength(1)
    expect(r.body.exhibits_included).toEqual([])
    expect(sentHtml()).not.toContain('EXHIBITS:')
    expect(sentHtml()).not.toContain('class="nv-exhibits"')
  })

  test('7. exhibits.proposal false leaves A out; a saved extra is lettered C and attached', async () => {
    proposalOnFile(); billingOnFile(); extraOnFile()
    const r = await json(await send(oneCall({ exhibits: { proposal: false } })))
    expect(r.status).toBe(200)
    expect(r.body.exhibits_included_letters).toEqual(['B', 'C'])
    expect(creates()[0].body.files).toHaveLength(2)
    const html = sentHtml()
    expect(html).toContain('EXHIBITS:')
    expect(html).toContain('Plans')
    expect(mockState.storageCalls.some(c => c.bucket === 'prime-contracts')).toBe(false)
  })

  test('8. an exhibit file that cannot be read → 502, nothing sent, no audit, subcontract untouched', async () => {
    sc1().bid_proposal_url = `bid-proposals/${J1}/missing.pdf`
    const r = await json(await send(oneCall()))
    expect(r.status).toBe(502)
    expect(r.body.error).toMatch(/Nothing was sent/)
    expect(r.body.error).toContain('Exhibit A')
    expect(creates()).toHaveLength(0)
    expect(auditRows()).toHaveLength(0)
    expect(mockState.calls.filter(c => c.table === 'subcontracts')).toHaveLength(0)
    expect(sc1().signwell_document_id).toBeNull()
  })
})

// ── Recording ─────────────────────────────────────────────────────────────────
describe('recording', () => {
  test('9. the generated copy is stored and recorded; it equals what was sent', async () => {
    const r = await json(await send(oneCall()))
    expect(r.status).toBe(200)
    const p = r.body.saved_contract.path
    expect(p).toMatch(new RegExp(`^subcontracts/${SC1}/generated-`))
    expect(sc1().generated_contract_path).toBe(p)
    expect(sc1().generated_at).toBeTruthy()
    expect(sc1().generated_by).toBe('u-principal')
    expect(mockState.files[`documents/${p}`].toString()).toBe(sentHtml())
  })

  test('10. SignWell fields set; older pending links voided; no signing_requests row; no email', async () => {
    mockState.db.signing_requests.push({ id: 'old', subcontract_id: SC1, status: 'pending' })
    const r = await json(await send(oneCall()))
    expect(r.status).toBe(200)
    expect(sc1()).toMatchObject({ signwell_document_id: DOC, signwell_status: 'sent', status: 'active' })
    expect(sc1().signwell_sent_at).toBeTruthy()
    expect(r.body.voided).toBe(1)
    expect(mockState.db.signing_requests.find(x => x.id === 'old').status).toBe('voided')
    expect(mockState.db.signing_requests).toHaveLength(1)
    expect(mockState.calls.some(c => c.table === 'signing_requests' && c.op === 'insert')).toBe(false)
    expect(global.__resendSent).toBe(0)
    expect(sc1().contract_value).toBe(12500)
  })
})

// ── Guards ────────────────────────────────────────────────────────────────────
describe('guards (nothing sent)', () => {
  test('11. SignWell off → 409 signwell_not_enabled, no built-in link or email', async () => {
    delete process.env.SIGNWELL_API_KEY
    const r = await json(await send(oneCall()))
    expect(r.status).toBe(409)
    expect(r.body.code).toBe('signwell_not_enabled')
    expect(calls).toHaveLength(0)
    expect(global.__resendSent).toBe(0)
    expect(mockState.db.signing_requests).toHaveLength(0)
  })

  test('12. signed, already out, other job, unknown, non-office roles', async () => {
    let r
    seed({ sc: { status: 'signed', signed_at: '2026-11-02T00:00:00Z', signed_contract_url: 'contracts/x.pdf' } })
    expect((await send(oneCall())).status).toBe(409)

    seed({ sc: { signwell_document_id: 'x', signwell_status: 'viewed' } })
    r = await json(await send(oneCall()))
    expect(r.status).toBe(409); expect(r.body.code).toBe('signwell_open')

    seed()
    r = await json(await send(oneCall({ subcontract_id: SC2 })))
    expect(r.status).toBe(400); expect(r.body.error).toMatch(/different job/)

    r = await json(await send(oneCall({ subcontract_id: 'aaaaaaaa-0000-4000-8000-0000000000ff' })))
    expect(r.status).toBe(404)

    as('subcontractor')
    expect((await send(oneCall())).status).toBe(403)
    as('super')
    r = await json(await send(oneCall()))
    expect(r.status).toBe(403); expect(r.body.error).toMatch(/Only office staff/)

    expect(creates()).toHaveLength(0)
    expect(auditRows()).toHaveLength(0)
  })

  test('13. blank scope and description → 422 scope_required; zero value → 422 contract_value_required', async () => {
    sc1().description = '  '
    let r = await json(await send(oneCall()))
    expect(r.status).toBe(422); expect(r.body.code).toBe('scope_required')
    expect(r.body.error).toMatch(/Nothing was sent/)
    seed({ sc: { contract_value: 0 } })
    r = await json(await send(oneCall()))
    expect(r.status).toBe(422); expect(r.body.code).toBe('contract_value_required')
    expect(creates()).toHaveLength(0)
  })

  test('14. bad email, bad ids, missing signer_name, no subcontract and no document → 400', async () => {
    let r = await json(await send(oneCall({ signer_email: 'not-an-email' })))
    expect(r.status).toBe(400); expect(r.body.error).toBe('signer_email is not a valid email address.')
    r = await json(await send(oneCall({ subcontract_id: 'nope' })))
    expect(r.status).toBe(400); expect(r.body.error).toBe('job_id and subcontract_id must be valid ids.')
    r = await json(await send(oneCall({ job_id: 'nope' })))
    expect(r.status).toBe(400); expect(r.body.error).toBe('job_id and subcontract_id must be valid ids.')
    r = await json(await send(oneCall({ signer_name: '  ' })))
    expect(r.status).toBe(400); expect(r.body.error).toBe('job_id, signer_email, signer_name, and document_html are required')
    r = await json(await send({ job_id: J1, signer_name: 'Jane Doe', signer_email: 'jane@acme.com' }))
    expect(r.status).toBe(400); expect(r.body.error).toBe('job_id, signer_email, signer_name, and document_html are required')
    expect(creates()).toHaveLength(0)
  })

  test('15. multipart and invalid JSON still rejected as before', async () => {
    const m = await send(null, { raw: '--x\r\n', headers: { 'Content-Type': 'multipart/form-data; boundary=x' } })
    expect(m.status).toBe(413)
    const j = await json(await send(null, { raw: '{not json' }))
    expect(j.status).toBe(400); expect(j.body.error).toBe('Invalid JSON body')
    expect(calls).toHaveLength(0)
  })
})

// ── Audit and bot ─────────────────────────────────────────────────────────────
describe('audit and bot', () => {
  test('16. bot key caller → 200 with one audit row under the bot; human principal row has no (Bot API)', async () => {
    mockState.auth = { userId: 'bot-1', email: 'bot@nv.com', role: 'principal', viaBotKey: true, error: null }
    const r = await json(await send(oneCall()))
    expect(r.status).toBe(200)
    const rows = auditRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ entity_type: 'subcontract', entity_id: SC1, field_name: 'signwell_send_attempt', changed_by: 'bot-1', new_value: 'jane@acme.com', job_id: J1 })
    expect(rows[0].note).toContain('(Bot API)')

    seed(); installFetch(); as('principal')
    expect((await send(oneCall())).status).toBe(200)
    expect(auditRows()).toHaveLength(1)
    expect(auditRows()[0].changed_by).toBe('u-principal')
    expect(auditRows()[0].note).not.toContain('(Bot API)')
  })

  test('17. audit write fails → 503, nothing sent', async () => {
    mockState.failWrite = { change_log: { insert: 'boom' } }
    const r = await json(await send(oneCall()))
    expect(r.status).toBe(503)
    expect(r.body.error).toBe('Could not write the audit log; nothing was sent.')
    expect(creates()).toHaveLength(0)
    expect(sc1().signwell_document_id).toBeNull()
  })

  test('18. SignWell API error → error status as today, nothing recorded', async () => {
    fetchOverride = c => (c.method === 'POST' && c.url.endsWith('/documents') ? res(500, { message: 'down' }) : null)
    let r = await json(await send(oneCall()))
    expect(r.status).toBeGreaterThanOrEqual(500)
    expect(r.body.error).toMatch(/Nothing was sent/)
    expect(sc1().signwell_document_id).toBeNull()
    SWSrv.resetSignwellHookCache()
    fetchOverride = c => (c.method === 'POST' && c.url.endsWith('/documents') ? res(429, { error: 'too many' }) : null)
    r = await json(await send(oneCall()))
    expect(r.status).toBe(429)
    expect(r.body.error).not.toContain(KEY)
    expect(sc1().signwell_document_id).toBeNull()
  })
})

// ── Browser behavior intact ───────────────────────────────────────────────────
describe('browser behavior intact', () => {
  test('19. document_html path unchanged: no generated key, no generator reads, no route audit row', async () => {
    const reads = []
    mockState.beforeSelect = table => reads.push(table)
    const F = { sub_name: 'Acme', contract_amount: '100', job_number: '7469', subcontract_number: '2026-7469-001', pay_pct: '100' }
    const r = await json(await send(oneCall({ document_html: buildSubcontractHtml(F, 'https://p'), document_title: 'Subcontract — Acme' })))
    expect(r.status).toBe(200)
    expect(r.body.provider).toBe('signwell')
    expect(Object.keys(r.body).sort()).toEqual(['data', 'exhibits_included', 'exhibits_included_letters', 'provider', 'saved_contract', 'voided'])
    expect(reads).not.toContain('job_contacts')
    expect(reads).not.toContain('sub_directory')
    expect(auditRows()).toHaveLength(0)
    expect(creates()[0].body.name).toBe('Subcontract — Acme')
    // document_attachment path: the staged-read block and sanitize line are unchanged.
    const src = read('app/api/signing-requests/route.js')
    expect(src).toContain("const v = await verifyAttachment(adminSupabase, document_attachment, { target: 'signing-html', subject: auth.userId, ctx: { job: job_id, rec: subcontract_id || null, user: auth.userId } })")
    expect(src).toContain('document_html = new TextDecoder().decode(await file.arrayBuffer())')
    expect(src).toContain('document_html = sanitizeContractHtml(document_html) // prompt 107: no scripts / handlers from an edited contract')
  })

  test('20. both document_html and document_attachment → 400; oversized inline → 413', async () => {
    let r = await json(await send(oneCall({ document_html: '<p>x</p>', document_attachment: { path: 'a', uploadReceipt: 'b' } })))
    expect(r.status).toBe(400); expect(r.body.error).toBe('Send document_html or document_attachment, not both.')
    r = await json(await send(oneCall({ document_html: 'x'.repeat(600 * 1024) })))
    expect(r.status).toBe(413); expect(r.body.code).toBe('direct_upload_required')
    expect(creates()).toHaveLength(0)
  })
})

// ── Draft auto-activation (prompt150) ─────────────────────────────────────────
describe('draft auto-activation (prompt150)', () => {
  const statusRows = () => mockState.db.change_log.filter(r => r.field_name === 'status')
  const asBot = () => { mockState.auth = { userId: 'bot-1', email: 'bot@nv.com', role: 'principal', viaBotKey: true, error: null } }

  test('a. draft + human principal → sent, activated by the caller, one audit and one status row', async () => {
    seed({ sc: { status: 'draft' } })
    const r = await json(await send(oneCall()))
    expect(r.status).toBe(200)
    expect(r.body.auto_activated).toBe(true)
    expect(r.body).not.toHaveProperty('activation_error')
    expect(r.body).not.toHaveProperty('assignment_error')
    expect(sc1().status).toBe('active')
    expect(sc1().activated_by).toBe('u-principal')
    expect(sc1().activated_at).toBeTruthy()
    expect(sc1().signwell_document_id).toBe(DOC)
    expect(auditRows()).toHaveLength(1)
    expect(auditRows()[0].note).toContain('will be activated on send')
    expect(auditRows()[0].note).not.toContain('(Bot API)')
    expect(statusRows()).toHaveLength(1)
    expect(statusRows()[0]).toMatchObject({ entity_type: 'subcontract', entity_id: SC1, job_id: J1, old_value: 'draft', new_value: 'active', changed_by: 'u-principal' })
    expect(statusRows()[0].note).toContain('auto-activated on SignWell send')
    expect(statusRows()[0].note).not.toContain('(Bot API)')
  })

  test('b. draft + bot key → activated_by the bot; both history rows under the bot with (Bot API)', async () => {
    seed({ sc: { status: 'draft' } })
    asBot()
    const r = await json(await send(oneCall()))
    expect(r.status).toBe(200)
    expect(r.body.auto_activated).toBe(true)
    expect(sc1().status).toBe('active')
    expect(sc1().activated_by).toBe('bot-1')
    const rows = mockState.db.change_log.filter(x => x.entity_id === SC1)
    expect(rows.map(x => x.field_name).sort()).toEqual(['signwell_send_attempt', 'status'])
    for (const row of rows) {
      expect(row.changed_by).toBe('bot-1')
      expect(row.note).toContain('(Bot API)')
    }
    // The (Bot API) suffix stays at the end of the audit note.
    expect(auditRows()[0].note).toMatch(/\(draft subcontract will be activated on send\) \(Bot API\)$/)
  })

  test('c. already active → auto_activated false, no status row, activation columns untouched', async () => {
    const r = await json(await send(oneCall()))
    expect(r.status).toBe(200)
    expect(r.body.auto_activated).toBe(false)
    expect(r.body).not.toHaveProperty('activation_error')
    expect(r.body).not.toHaveProperty('assignment_error')
    expect(statusRows()).toHaveLength(0)
    expect(sc1().activated_at == null).toBe(true)
    expect(sc1().activated_by == null).toBe(true)
    expect(auditRows()[0].note).not.toContain('will be activated')
    expect(mockState.calls.some(c => c.table === 'subcontracts' && c.op === 'update' && c.payload && c.payload.status === 'active')).toBe(false)
  })

  test('d. draft + SignWell fails → error, still a draft, no status row', async () => {
    seed({ sc: { status: 'draft' } })
    fetchOverride = c => (c.method === 'POST' && c.url.endsWith('/documents') ? res(500, { message: 'down' }) : null)
    const r = await json(await send(oneCall()))
    expect(r.status).toBeGreaterThanOrEqual(500)
    expect(sc1().status).toBe('draft')
    expect(sc1().activated_at).toBeFalsy()
    expect(statusRows()).toHaveLength(0)
  })

  test('e. draft + audit write fails → 503, still a draft, nothing sent', async () => {
    seed({ sc: { status: 'draft' } })
    mockState.failWrite = { change_log: { insert: 'boom' } }
    const r = await json(await send(oneCall()))
    expect(r.status).toBe(503)
    expect(sc1().status).toBe('draft')
    expect(sc1().activated_at).toBeFalsy()
    expect(creates()).toHaveLength(0)
  })

  test('f. draft + scope_required → 422, still a draft', async () => {
    seed({ sc: { status: 'draft', description: '  ' } })
    const r = await json(await send(oneCall()))
    expect(r.status).toBe(422)
    expect(r.body.code).toBe('scope_required')
    expect(sc1().status).toBe('draft')
    expect(sc1().activated_at).toBeFalsy()
    expect(creates()).toHaveLength(0)
  })

  test('g. activation update fails after the send → 200, activation_error, still a draft, send kept', async () => {
    seed({ sc: { status: 'draft' } })
    mockState.failWrite = { subcontracts: (op, p) => (op === 'update' && p && p.status === 'active' ? 'boom' : null) }
    const err = jest.spyOn(console, 'error').mockImplementation(() => {})
    let r
    try {
      r = await json(await send(oneCall()))
    } finally {
      err.mockRestore()
    }
    expect(r.status).toBe(200)
    expect(r.body.auto_activated).toBe(false)
    expect(r.body.activation_error).toMatch(/could not be activated/)
    expect(r.body.activation_error).toContain('boom')
    expect(sc1().status).toBe('draft')
    expect(sc1().signwell_document_id).toBe(DOC)
    expect(statusRows()).toHaveLength(0)
  })

  test('h. draft with a company → the company is put on the job (billing off); nobody to add → no error, no row', async () => {
    seed({
      sc: { status: 'draft', company_id: 'co-1' },
      extra: { companies: [{ id: 'co-1', name: 'Acme Plumbing', email: null, phone: null }], billing_submissions: [] },
    })
    let r = await json(await send(oneCall()))
    expect(r.status).toBe(200)
    expect(r.body.auto_activated).toBe(true)
    expect(r.body).not.toHaveProperty('assignment_error')
    const ins = mockState.calls.filter(c => c.table === 'job_assignments' && c.op === 'insert')
    expect(ins).toHaveLength(1)
    expect(ins[0].payload).toMatchObject({ job_id: J1, company_id: 'co-1', billing_enabled: false })

    // No company and no sub on the contract: ok, nothing written.
    seed({ sc: { status: 'draft' } }); installFetch(); SWSrv.resetSignwellHookCache()
    r = await json(await send(oneCall()))
    expect(r.status).toBe(200)
    expect(r.body.auto_activated).toBe(true)
    expect(r.body).not.toHaveProperty('assignment_error')
    expect(mockState.calls.some(c => c.table === 'job_assignments' && c.op === 'insert')).toBe(false)
  })

  test('i. browser document_html on a draft → same key set as #19, no auto_activated, stays a draft', async () => {
    seed({ sc: { status: 'draft' } })
    const F = { sub_name: 'Acme', contract_amount: '100', job_number: '7469', subcontract_number: '2026-7469-001', pay_pct: '100' }
    const r = await json(await send(oneCall({ document_html: buildSubcontractHtml(F, 'https://p'), document_title: 'Subcontract — Acme' })))
    expect(r.status).toBe(200)
    expect(Object.keys(r.body).sort()).toEqual(['data', 'exhibits_included', 'exhibits_included_letters', 'provider', 'saved_contract', 'voided'])
    expect(r.body).not.toHaveProperty('auto_activated')
    expect(sc1().status).toBe('draft')
    expect(sc1().activated_at).toBeFalsy()
    expect(statusRows()).toHaveLength(0)
  })

  test('j. source and docs pins: the draft refusal code is gone, auto-activation documented', () => {
    // Built at runtime so a repo-wide grep for the retired code finds nothing.
    const RETIRED = ['subcontract', 'draft'].join('_')
    expect(read('app/api/signing-requests/route.js')).not.toContain(RETIRED)
    const md = read('docs/bot-api.md')
    for (const doc of [md, BOT_API_DOCS_MD]) {
      expect(doc).not.toContain(RETIRED)
      expect(doc).toContain('auto_activated')
      expect(doc).toContain('activated automatically')
    }
  })
})

// ── Source / docs pins ────────────────────────────────────────────────────────
describe('source and docs pins', () => {
  test('21. route source pins', () => {
    const src = read('app/api/signing-requests/route.js')
    expect(src).not.toMatch(/x-bot-allow-send/i)
    expect(src).toMatch(/bid_proposal_url, vendor_name, generator_fields'/)
    expect(src).toMatch(/document_html = sanitizeContractHtml\(document_html\)/)
    expect(src.indexOf('sanitizeContractHtml(document_html)')).toBeGreaterThan(src.indexOf('document_html = new TextDecoder()'))
    expect(src.indexOf('sanitizeContractHtml(document_html)')).toBeLessThan(src.indexOf('buildAndStoreExhibits(adminSupabase'))
    expect(src).toMatch(/export const maxDuration = 60/)
  })

  test('22. the server builder reads only and does not import the job page', () => {
    const src = read('lib/server-subcontract-contract.js')
    expect(src).not.toMatch(/app\/jobdetail/)
    expect(src).not.toMatch(/\.(insert|update|delete|upsert)\(/)
    expect(src).not.toMatch(/^['"]use client['"]/m)
  })

  test('23. docs section, identical JS copy, 141 route rows', () => {
    const md = read('docs/bot-api.md')
    expect(md).toBe(BOT_API_DOCS_MD)
    expect(md).toContain('### One-call subcontract e-signature (SignWell)')
    expect(md).toContain('"subcontract_id"')
    expect(md).toContain('signer_email')
    expect(md).toContain('/api/signing-requests')
    expect(md).not.toContain('X-Bot-Allow-Send: true')
    expect(md.split('\n').filter(l => l.startsWith('| `/api/'))).toHaveLength(141)
  })

  test('24. the job page does not use the server builder', () => {
    expect(read('app/jobdetail/page.js')).not.toContain('server-subcontract-contract')
  })
})
