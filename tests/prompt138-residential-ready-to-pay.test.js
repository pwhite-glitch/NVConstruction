/**
 * Prompt 138: residential "Ready to pay" matches commercial.
 * The residential job page gets the same Ready to pay pill + "Mark ready to pay" toggle on
 * approved sub billings (same PATCH /api/billing-entry, same alerts, same COI confirm) and
 * the same PO "Payment status:" filter / migration-082 note as commercial. The server is
 * shared and job-type-blind; these tests run it on a residential job.
 * All data is in memory (tests/helpers/mock-db.js); Resend is mocked; nothing is really sent.
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const { mockState, resetMockState } = require('./helpers/mock-db')

const mockSend = jest.fn()
jest.mock('@supabase/supabase-js', () => require('./helpers/mock-db').supabaseModule)
jest.mock('resend', () => ({ Resend: function () { this.emails = { send: (...a) => mockSend(...a) } } }))
jest.mock('../lib/server-auth', () => {
  const { mockState } = require('./helpers/mock-db')
  const PM = new Set(['principal', 'pm', 'apm', 'super', 'admin'])
  const SUB = new Set(['subcontractor', 'sub_estimator', 'sub_pm', 'sub_admin'])
  return {
    requireAuth: async () => mockState.auth,
    requirePM: async () => (PM.has(mockState.auth.role) ? mockState.auth : { error: Response.json({ error: 'Forbidden' }, { status: 403 }) }),
    isPM: r => PM.has(r),
    isSub: r => SUB.has(r),
    PM_ROLES: PM,
    SUB_ROLES: SUB,
  }
})

const billingRoute = require('../app/api/billing-entry/route')
const { supabaseModule } = require('./helpers/mock-db')

const ROOT = path.join(__dirname, '..')
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8')
const residential = read('app/residentialjobdetail/page.js')
const commercial = read('app/jobdetail/page.js')
const client = supabaseModule.createClient()
const origGetUserById = client.auth.admin.getUserById

const ADMIN_PROFILES = [
  { id: 'u-ad1', role: 'admin', full_name: 'Ann Admin', is_bot: false, invite_email: null },
  { id: 'u-pm', role: 'pm', full_name: 'Pat PM', is_bot: false, invite_email: null },
]
const authEmails = { 'u-ad1': 'ann@nv.test', 'u-pm': 'pm@nv.test' }

const savedEnv = { AP_EMAILS: process.env.AP_EMAILS }
beforeEach(() => {
  delete process.env.AP_EMAILS
  mockSend.mockReset()
  mockSend.mockResolvedValue({ data: { id: 'e1' }, error: null })
  client.auth.admin.getUserById = async id => ({ data: { user: { id, email: authEmails[id] ?? null } }, error: null })
})
afterAll(() => {
  client.auth.admin.getUserById = origGetUserById
  if (savedEnv.AP_EMAILS === undefined) delete process.env.AP_EMAILS
  else process.env.AP_EMAILS = savedEnv.AP_EMAILS
})
jest.spyOn(console, 'error').mockImplementation(() => {})

const req = (url, method, body) => new Request(`http://x${url}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
const json = async res => ({ status: res.status, body: await res.json() })
const bpatch = body => billingRoute.PATCH(req('/api/billing-entry', 'PATCH', body)).then(json)
const bill = (id, job_id, extra) => ({ id, job_id, status: 'approved', amount_billed: 1000, retainage_held: 100, retainage_pct: 10, paid_at: null, payment_amount: null, draw_request_id: null, company_name: `Co ${id}`, sub_id: 'sub-other', nv_cuts_check: false, ready_to_pay: false, ...extra })
const row = id => mockState.db.billing_submissions.find(b => b.id === id)

// Slice a top-level `async function NAME(` body out of a page (up to its closing `\n  }\n`).
const fnBody = (src, name) => {
  const start = src.indexOf(`async function ${name}(`)
  if (start < 0) return ''
  return src.slice(start, src.indexOf('\n  }\n', start))
}
const alertLines = fn => fn.split('\n').map(l => l.trim()).filter(l => l.includes('alert('))

// ── 1. source parity ─────────────────────────────────────────────────────────
describe('1. residential page matches commercial Ready to pay', () => {
  const resFn = fnBody(residential, 'toggleReadyToPay')
  const comFn = fnBody(commercial, 'toggleReadyToPay')

  test('toggleReadyToPay exists and PATCHes billing-entry through fetchJson(authFetch, ...)', () => {
    expect(residential).toContain('async function toggleReadyToPay(billingId, current)')
    expect(resFn).toContain("fetchJson(authFetch, '/api/billing-entry', jsonInit('PATCH', { id: billingId, ready_to_pay: !current }))")
    expect(resFn).toContain('setTogglingReadyToPay(billingId)')
    expect(resFn).toContain('setTogglingReadyToPay(null)')
    expect(resFn).toContain('await loadBillingSubmissions()')
    expect(residential).toContain('const [togglingReadyToPay, setTogglingReadyToPay] = useState(null)')
  })

  test('COI confirm (shared lib, ready action) runs before the PATCH when marking', () => {
    expect(residential).toContain("import { confirmCoiForCompany } from '../../lib/coi-warning'")
    expect(resFn).toMatch(/if \(!current && !confirmCoiForCompany\(subDirectory, [^)]*\), 'ready'\)\) return/)
    expect(resFn.indexOf('confirmCoiForCompany(')).toBeLessThan(resFn.indexOf("'/api/billing-entry'"))
    expect(residential).toContain("const billingCoiCompany = b => String(b?.company_name || '').trim() || (b?.sub_id && contracts.find(c => c.sub_id === b.sub_id)?.vendor_name) || ''")
  })

  test('the three alert lines are byte-identical to commercial', () => {
    const res = alertLines(resFn)
    const com = alertLines(comFn)
    expect(com).toHaveLength(3)
    expect(res).toEqual(com)
    expect(res).toContain("if (!r.ok) alert('Could not change ready to pay: ' + r.error)")
  })

  test('billing rows: Ready to pay pill and the approved-only toggle button', () => {
    expect(residential).toContain("{b.ready_to_pay && <span style={chipStyle('ready')} className={pillClassName('ready')}>Ready to pay</span>}")
    const at = residential.indexOf('onClick={() => toggleReadyToPay(b.id, b.ready_to_pay)}')
    expect(at).toBeGreaterThan(-1)
    const block = residential.slice(residential.lastIndexOf("{b.status === 'approved' && (", at), residential.indexOf('</button>', at))
    expect(block.startsWith("{b.status === 'approved' && (")).toBe(true)
    expect(block).toContain("title={b.ready_to_pay ? 'Mark as not ready' : 'Mark as ready to pay'}")
    expect(block).toContain('disabled={togglingReadyToPay === b.id}')
    expect(block).toContain("{b.ready_to_pay ? 'Ready to pay' : 'Mark ready to pay'}")
    // Placed after the pending Approve/Reject block, before the Invoice button.
    expect(at).toBeGreaterThan(residential.indexOf("updateBillingStatus(b.id, 'rejected')"))
    expect(at).toBeLessThan(residential.indexOf('title="Open the sub\'s invoice"'))
  })

  test('PO list: shared imports, Payment status filter with the same six keys, migration-082 note', () => {
    expect(residential).toContain("import { jobPOPayer, poPaymentStatus, effectivePOPayer, STATUS_LABELS as PO_PAY_STATUS_LABELS } from '../../lib/po-invoices'")
    expect(residential).toContain('Payment status:')
    const keys = "['no_invoice', 'needs_approval', 'ready_to_pay', 'paid', 'owner_to_pay', 'paid_by_owner']"
    expect(residential).toContain(keys)
    expect(commercial).toContain(keys)
    expect(residential).toContain('value={poPayFilter} onChange={e => setPOPayFilter(e.target.value)}')
    expect(residential).toContain("const [poPayFilter, setPOPayFilter] = useState('')")
    expect(residential).toContain('Payment tracking (vendor invoices / Ready to pay) needs database migration 082.')
    expect(residential).toContain('{purchaseOrders.filter(po => !poPayFilter || poPaymentStatus(poInv.byPO[po.id] || [], effectivePOPayer(po, job)) === poPayFilter).map(po => {')
    expect(residential).not.toMatch(/\{purchaseOrders\.map\(po =>/)
  })

  test('still the shared POInvoicesPanel / POPaymentBadge (no copy)', () => {
    expect(residential).toContain('<POInvoicesPanel')
    expect(residential).toContain('<POPaymentBadge')
    expect(residential).not.toMatch(/function POInvoicesPanel/)
    expect(residential).not.toMatch(/['"`]\/api\/po-invoices/)
  })
})

// ── 2. route behaviour on a residential job ──────────────────────────────────
describe('2. PATCH /api/billing-entry ready_to_pay on a residential job', () => {
  beforeEach(() => {
    resetMockState({
      jobs: [
        { id: 'JR', job_number: '9001', project_name: 'Smith Residence', job_type: 'residential', payment_type: 'nv_pays', po_payer: 'nv' },
        { id: 'JRO', job_number: '9002', project_name: 'Jones Residence', job_type: 'residential', payment_type: 'owner_pays_direct', po_payer: 'nv' },
        { id: 'JC', job_number: '120', project_name: 'Buildhaus', job_type: 'commercial', payment_type: 'nv_pays', po_payer: 'nv' },
      ],
      pm_job_assignments: [
        { id: 'a1', job_id: 'JR', user_id: 'pm1' },
        { id: 'a2', job_id: 'JRO', user_id: 'pm1' },
        { id: 'a3', job_id: 'JC', user_id: 'pm1' },
      ],
      billing_submissions: [
        bill('res', 'JR'),
        bill('resOwn', 'JRO'),
        bill('com', 'JC'),
        bill('resPending', 'JR', { status: 'pending' }),
        bill('resReady', 'JR', { ready_to_pay: true }),
      ],
      notifications: [],
      change_log: [],
      profiles: ADMIN_PROFILES.map(p => ({ ...p })),
    })
    mockState.auth = { userId: 'pm1', role: 'pm', email: 'pm1@x.com', error: null }
  })

  test.each(['pm', 'principal'])('%s marks a residential billing ready: 200, saved, one check email (same as commercial)', async role => {
    mockState.auth = { userId: role === 'pm' ? 'pm1' : 'pr1', role, email: 'x@x.com', error: null }
    const r = await bpatch({ id: 'res', ready_to_pay: true })
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(true)
    expect(row('res').ready_to_pay).toBe(true)
    expect(r.body.readyToPayEmailError).toBe(null)
    expect(mockSend).toHaveBeenCalledTimes(1)
    const resSubject = mockSend.mock.calls[0][0].subject
    expect(resSubject.startsWith('Check ready to pay — ')).toBe(true)
    expect(resSubject).toBe('Check ready to pay — Co res · #9001')

    mockSend.mockClear()
    const c = await bpatch({ id: 'com', ready_to_pay: true })
    expect(c.status).toBe(200)
    expect(mockSend).toHaveBeenCalledTimes(1)
    const comSubject = mockSend.mock.calls[0][0].subject
    expect(comSubject).toBe('Check ready to pay — Co com · #120')
    expect(Object.keys(r.body).sort()).toEqual(Object.keys(c.body).sort())
  })

  test('owner_pays_direct residential job sends the FYI, no readyToPayFyiError', async () => {
    const r = await bpatch({ id: 'resOwn', ready_to_pay: true })
    expect(r.status).toBe(200)
    expect(row('resOwn').ready_to_pay).toBe(true)
    expect(r.body.readyToPayFyiError).toBe(null)
    expect('readyToPayEmailError' in r.body).toBe(false)
    expect(mockSend).toHaveBeenCalledTimes(1)
    expect(mockSend.mock.calls[0][0].subject).toBe('FYI — owner pays, no check needed — Co resOwn · #9002')
  })

  test('pending billing cannot be marked ready: 422', async () => {
    const r = await bpatch({ id: 'resPending', ready_to_pay: true })
    expect(r.status).toBe(422)
    expect(r.body.error).toBe('Only an approved billing can be marked ready to pay.')
    expect(row('resPending').ready_to_pay).toBe(false)
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('unmarking sends no email', async () => {
    const r = await bpatch({ id: 'resReady', ready_to_pay: false })
    expect(r.status).toBe(200)
    expect(row('resReady').ready_to_pay).toBe(false)
    expect('readyToPayEmailError' in r.body).toBe(false)
    expect('readyToPayFyiError' in r.body).toBe(false)
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('a subcontractor is refused, no email', async () => {
    mockState.auth = { userId: 'sub1', role: 'subcontractor', email: 'sub@x.com', error: null }
    const r = await bpatch({ id: 'res', ready_to_pay: true })
    expect(r.status).toBe(403)
    expect(r.body.error).toMatch(/forbidden/i)
    expect(row('res').ready_to_pay).toBe(false)
    expect(mockSend).not.toHaveBeenCalled()
  })
})

// ── 3. handler counts ────────────────────────────────────────────────────────
describe('3. residential handler counts', () => {
  test('onClick 166, onChange 113, onSubmit 2, onKeyDown 1 (282)', () => {
    const KEYS = ['onClick', 'onChange', 'onSubmit', 'onKeyDown', 'onFocus', 'onBlur', 'onMouseEnter', 'onMouseLeave', 'onDrop', 'onDragOver', 'onDragStart', 'onDragEnd', 'onDragLeave', 'onError']
    const out = {}
    for (const k of KEYS) { const n = (residential.match(new RegExp(`\\b${k}\\s*=`, 'g')) || []).length; if (n) out[k] = n }
    expect(out).toEqual({ onClick: 166, onChange: 113, onSubmit: 2, onKeyDown: 1 })
  })
})

// ── 4. scope check ───────────────────────────────────────────────────────────
describe('4. scope check', () => {
  test('app/residentialjobdetail/page.js has no undefined identifiers', () => {
    const out = execFileSync(process.execPath, [path.join(__dirname, 'helpers', 'scope-check.js'), path.join(ROOT, 'app/residentialjobdetail/page.js')], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    })
    expect(JSON.parse(out)).toEqual({ ok: true, hits: [] })
  })
})
