/**
 * Prompt 123: owner-pays sub billings stay out of the admin check queue.
 * - lib/payment-route.js ownerPaysBilling: owner_pays_direct job AND not "NV cuts check",
 *   implemented on subBillingPaymentRoute (prompt 113) — no second rule.
 * - /api/billing-entry PATCH ready_to_pay false → true: no "Check ready to pay" email (and no
 *   readyToPayEmailError key) for an owner-pays billing; NV-pays / NV-cuts-check still email.
 *   Prompt 126: owner-pays now gets a short FYI email instead (readyToPayFyiError key).
 * - app/admin/page.js: check queue, Billing badge and Calendar "Unpaid approved" are NV-pays
 *   only; owner-pays unpaid billings are in a read-only Owner Pays section.
 * All data is in memory (tests/helpers/mock-db.js); Resend is mocked; nothing is really sent.
 */
const fs = require('fs')
const path = require('path')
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

const { ownerPaysBilling, subBillingPaymentRoute, CHECK_TO_VENDOR } = require('../lib/payment-route')
const billingRoute = require('../app/api/billing-entry/route')
const { supabaseModule } = require('./helpers/mock-db')

const root = path.join(__dirname, '..')
const read = f => fs.readFileSync(path.join(root, f), 'utf8')
const client = supabaseModule.createClient()
const origGetUserById = client.auth.admin.getUserById

const ADMIN_PROFILES = [
  { id: 'u-ad1', role: 'admin', full_name: 'Ann Admin', is_bot: false, invite_email: null },
  { id: 'u-ad2', role: 'admin', full_name: 'Bo Books', is_bot: false, invite_email: 'Bo@NV.test' },
  { id: 'u-bot', role: 'admin', full_name: 'Portal Bot', is_bot: true, invite_email: null },
  { id: 'u-pm', role: 'pm', full_name: 'Pat PM', is_bot: false, invite_email: null },
]
const authEmails = { 'u-ad1': 'ann@nv.test', 'u-ad2': null, 'u-bot': 'bot1@bots.nv.construction', 'u-pm': 'pm@nv.test' }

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

// ── A. ownerPaysBilling ──────────────────────────────────────────────────────
describe('ownerPaysBilling', () => {
  const OWNER = { payment_type: 'owner_pays_direct' }
  const NV = { payment_type: 'nv_pays' }

  test('owner_pays_direct + nv_cuts_check false / null / omitted → true', () => {
    expect(ownerPaysBilling(OWNER, { nv_cuts_check: false })).toBe(true)
    expect(ownerPaysBilling(OWNER, { nv_cuts_check: null })).toBe(true)
    expect(ownerPaysBilling(OWNER, {})).toBe(true)
  })
  test('owner_pays_direct + nv_cuts_check true (NV cuts check) → false', () => {
    expect(ownerPaysBilling(OWNER, { nv_cuts_check: true })).toBe(false)
  })
  test('nv_pays or missing / other payment_type → false, whatever nv_cuts_check is', () => {
    for (const job of [NV, {}, { payment_type: null }, { payment_type: 'something' }]) {
      for (const b of [{ nv_cuts_check: true }, { nv_cuts_check: false }, { nv_cuts_check: null }, {}]) {
        expect(ownerPaysBilling(job, b)).toBe(false)
      }
    }
  })
  test('job only (no billing): owner_pays_direct → true, else false', () => {
    expect(ownerPaysBilling(OWNER)).toBe(true)
    expect(ownerPaysBilling(NV)).toBe(false)
    expect(ownerPaysBilling({})).toBe(false)
  })
  test('null / undefined job → false', () => {
    expect(ownerPaysBilling(null)).toBe(false)
    expect(ownerPaysBilling(undefined)).toBe(false)
    expect(ownerPaysBilling(null, { nv_cuts_check: false })).toBe(false)
  })
  test('agrees with subBillingPaymentRoute and is implemented on it (no second rule)', () => {
    const jobs = [OWNER, NV, {}, null]
    const bills = [{ nv_cuts_check: true }, { nv_cuts_check: false }, {}, null]
    for (const j of jobs) for (const b of bills) {
      expect(ownerPaysBilling(j, b)).toBe(subBillingPaymentRoute(j, b) === CHECK_TO_VENDOR)
    }
    const src = read('lib/payment-route.js')
    expect(src).toMatch(/export function ownerPaysBilling\(job, billing = null\) \{\s*return subBillingPaymentRoute\(job, billing\) === CHECK_TO_VENDOR\s*\}/)
  })
})

// ── B. PATCH /api/billing-entry ready_to_pay ─────────────────────────────────
const req = (url, method, body) => new Request(`http://x${url}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
const json = async res => ({ status: res.status, body: await res.json() })

describe('PATCH /api/billing-entry ready_to_pay — owner-pays skips the check email', () => {
  const bpatch = body => billingRoute.PATCH(req('/api/billing-entry', 'PATCH', body)).then(json)
  const bill = (id, job_id, extra) => ({ id, job_id, status: 'approved', amount_billed: 1000, retainage_held: 100, retainage_pct: 10, paid_at: null, payment_amount: null, draw_request_id: null, company_name: `Co ${id}`, sub_id: null, ready_to_pay: false, ...extra })
  beforeEach(() => {
    resetMockState({
      jobs: [
        { id: 'JO', job_number: '7551', project_name: "Braum's Conway", payment_type: 'owner_pays_direct' },
        { id: 'JN', job_number: '120', project_name: 'Buildhaus', payment_type: 'nv_pays' },
      ],
      pm_job_assignments: [{ id: 'a1', job_id: 'JO', user_id: 'pm1' }, { id: 'a2', job_id: 'JN', user_id: 'pm1' }],
      billing_submissions: [
        bill('own', 'JO', { nv_cuts_check: false }),
        bill('ownNull', 'JO', { nv_cuts_check: null }),
        bill('nvcut', 'JO', { nv_cuts_check: true }),
        bill('nv', 'JN', { nv_cuts_check: false }),
      ],
      notifications: [],
      change_log: [],
      profiles: ADMIN_PROFILES.map(p => ({ ...p })),
    })
    mockState.auth = { userId: 'pm1', role: 'pm', email: 'pm1@x.com', error: null }
  })
  const row = id => mockState.db.billing_submissions.find(b => b.id === id)

  test('owner_pays_direct + nv_cuts_check false: 200, flag saved, FYI (not the check email), no readyToPayEmailError key', async () => {
    const r = await bpatch({ id: 'own', ready_to_pay: true })
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(true)
    expect(r.body.emailError).toBe(null)
    expect('readyToPayEmailError' in r.body).toBe(false)
    expect(r.body.readyToPayFyiError).toBe(null)
    expect(row('own').ready_to_pay).toBe(true)
    expect(mockSend).toHaveBeenCalledTimes(1)
    expect(mockSend.mock.calls[0][0].subject).toBe('FYI — owner pays, no check needed — Co own · #7551')
    // "Marked ready to pay" is still logged
    expect(mockState.db.change_log.some(c => c.entity_id === 'own' && c.field_name === 'ready_to_pay')).toBe(true)
  })

  test('owner_pays_direct + nv_cuts_check null also gets the FYI, not the check email', async () => {
    const r = await bpatch({ id: 'ownNull', ready_to_pay: true })
    expect(r.status).toBe(200)
    expect('readyToPayEmailError' in r.body).toBe(false)
    expect(r.body.readyToPayFyiError).toBe(null)
    expect(mockSend).toHaveBeenCalledTimes(1)
    expect(mockSend.mock.calls[0][0].subject).toBe('FYI — owner pays, no check needed — Co ownNull · #7551')
  })

  test('owner_pays_direct + NV cuts check: the check email IS sent', async () => {
    const r = await bpatch({ id: 'nvcut', ready_to_pay: true })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ ok: true, emailError: null, readyToPayEmailError: null })
    expect(mockSend).toHaveBeenCalledTimes(1)
    const msg = mockSend.mock.calls[0][0]
    expect(msg.subject).toBe('Check ready to pay — Co nvcut · #7551')
    expect(msg.to).toEqual(['ann@nv.test', 'bo@nv.test'])
  })

  test('nv_pays (nv_cuts_check false): the check email IS sent (regression)', async () => {
    const r = await bpatch({ id: 'nv', ready_to_pay: true })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ ok: true, emailError: null, readyToPayEmailError: null })
    expect(mockSend).toHaveBeenCalledTimes(1)
    expect(mockSend.mock.calls[0][0].subject).toBe('Check ready to pay — Co nv · #120')
    expect(mockSend.mock.calls[0][0].to).toEqual(['ann@nv.test', 'bo@nv.test'])
  })

  test('owner-pays FYI failure still writes the row and reports readyToPayFyiError', async () => {
    mockSend.mockResolvedValue({ data: null, error: { message: 'Rate limited' } })
    const r = await bpatch({ id: 'own', ready_to_pay: true })
    expect(r.status).toBe(200)
    expect('readyToPayEmailError' in r.body).toBe(false)
    expect(r.body.readyToPayFyiError).toBe('Rate limited')
    expect(row('own').ready_to_pay).toBe(true)
    expect(mockSend).toHaveBeenCalledTimes(1)
  })

  test('ready_to_pay + nv_cuts_check in one PATCH use the saved values', async () => {
    // owner-pays billing switched to NV cuts check in the same save → NV check → email
    const r = await bpatch({ id: 'own', ready_to_pay: true, nv_cuts_check: true })
    expect(r.status).toBe(200)
    expect(row('own').nv_cuts_check).toBe(true)
    expect(mockSend).toHaveBeenCalledTimes(1)
    mockSend.mockClear()
    // NV-cuts-check billing switched to owner pays in the same save → FYI, not the check email
    const r2 = await bpatch({ id: 'nvcut', ready_to_pay: true, nv_cuts_check: false })
    expect(r2.status).toBe(200)
    expect(row('nvcut').nv_cuts_check).toBe(false)
    expect('readyToPayEmailError' in r2.body).toBe(false)
    expect(r2.body.readyToPayFyiError).toBe(null)
    expect(mockSend).toHaveBeenCalledTimes(1)
    expect(mockSend.mock.calls[0][0].subject).toBe('FYI — owner pays, no check needed — Co nvcut · #7551')
  })

  test('route source: helper imported, payer read on the post-save re-fetch, trigger unchanged', () => {
    const src = read('app/api/billing-entry/route.js')
    const notice = read('lib/ready-to-pay-notice.js') // the emails moved here in prompt 156
    expect(notice).toMatch(/import \{ ownerPaysBilling \} from '\.\/payment-route'/)
    expect(notice).toMatch(/nv_cuts_check, jobs\(job_number, project_name, payment_type\)/)
    expect(notice).toMatch(/ownerPaysBilling\(sub\.jobs, /)
    expect(src).toMatch(/isPM\(auth\.role\) && fields\.ready_to_pay === true && current\.ready_to_pay !== true/)
    expect(src).toMatch(/readyToPayEmailAttempted && !readyToPayOwnerPays \? \{ readyToPayEmailError \}/)
  })
})

// ── C. Admin page wiring (source) ────────────────────────────────────────────
describe('admin page: check queue, badge, calendar, Owner Pays section', () => {
  const src = read('app/admin/page.js')

  test('imports and uses ownerPaysBilling', () => {
    expect(src).toMatch(/import \{ ownerPaysBilling \} from '\.\.\/\.\.\/lib\/payment-route'/)
    expect(src).toMatch(/const unpaidNvBilling = billing\.filter\(b => !b\.paid_at && !ownerPaysBilling\(b\.jobs, b\)\)/)
  })

  test('queue, badge and Calendar "Unpaid approved" are NV-pays only (helper, not job-level payment_type)', () => {
    expect(src).toMatch(/const filteredBilling = unpaidNvBilling\.filter\(/)
    expect(src).toMatch(/const pendingBillingCount = unpaidNvBilling\.length/)
    expect(src).toMatch(/label: 'Unpaid approved', value: `\$\{unpaidNvBilling\.length\}`/)
    expect(src).not.toMatch(/billing\.filter\(b => !b\.paid_at\)\.length/)
    expect(src).not.toMatch(/payment_type === 'owner_pays_direct'/)
    expect(src).toMatch(/const isOwnerPays = ownerPaysBilling\(sub\.jobs, sub\)/)
  })

  test('the "NV cuts check only" filter that hid the NV queue is gone', () => {
    expect(src).not.toMatch(/NV cuts check only/)
    expect(src).not.toMatch(/filterBillNvCheck \|\| b\.nv_cuts_check/)
  })

  test('Ready to Pay header and remaining total come from the NV queue', () => {
    expect(src).toMatch(/const readyBills = filteredBilling\.filter\(b => b\.ready_to_pay\)/)
    expect(src).toMatch(/const pendingBills = filteredBilling\.filter\(b => !b\.ready_to_pay\)/)
    expect(src).toMatch(/readyBills\.reduce\(\(s, b\) => s \+ billingPaymentSummary\(b\)\.remaining, 0\)/)
  })

  test('Owner Pays section exists, uses the helper, and is read-only', () => {
    expect(src).toMatch(/const ownerPaysUnpaidBilling = billing\.filter\(b =>\s*!b\.paid_at && ownerPaysBilling\(b\.jobs, b\)/)
    const start = src.indexOf('id="owner-pays-billings"')
    expect(start).toBeGreaterThan(src.indexOf('{pendingBills.map(renderCard)}'))
    expect(start).toBeLessThan(src.indexOf('PAYMENTS (paid history)'))
    const section = src.slice(start, src.indexOf('</details>', start))
    expect(section).toMatch(/Owner Pays — \{ownerPaysUnpaidBilling\.length\}/)
    expect(section).toMatch(/>Owner Pays<\/span>/)
    expect(section).toMatch(/View Invoice/)
    expect(section).toMatch(/jobHrefById\(sub\.job_id, jobs, 'billing'\)/)
    // no check-queue actions on owner-pays cards
    expect(section).not.toMatch(/markPaid|setPayingId|Record payment|ready_to_pay|Ready to Pay|authFetch|fetch\(/)
  })

  test('no new billing write and no bulk mark-paid', () => {
    expect(src.match(/'\/api\/billing-entry'/g)).toHaveLength(5)
    expect(src.match(/from\('billing_submissions'\)/g)).toHaveLength(2)
    expect(src).not.toMatch(/mark\s*all\s*paid|bulk.*paid/i)
  })
})
