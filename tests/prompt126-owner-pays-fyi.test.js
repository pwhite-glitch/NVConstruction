/**
 * Prompt 126: an owner-pays billing marked ready to pay (PM, false → true) sends the admin
 * list a short FYI email — owner pays, no check needed — instead of nothing. A send failure
 * is returned as readyToPayFyiError (the saved flag stands). NV-pays / NV-cuts-check still
 * send the unchanged "Check ready to pay" email and return readyToPayEmailError.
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

const SENTENCE = "Braum's/owner pays this vendor directly; marked ready to pay for tracking only, do not cut a check"
const FYI = (co, job) => `FYI — owner pays, no check needed — ${co} · #${job}`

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
const bill = (id, job_id, extra) => ({ id, job_id, status: 'approved', amount_billed: 1000, retainage_held: 100, retainage_pct: 10, paid_at: null, payment_amount: null, draw_request_id: null, company_name: `Co ${id}`, sub_id: null, ready_to_pay: false, ...extra })
const row = id => mockState.db.billing_submissions.find(b => b.id === id)

describe('PATCH /api/billing-entry ready_to_pay — owner-pays FYI', () => {
  beforeEach(() => {
    resetMockState({
      jobs: [
        { id: 'JO', job_number: '7551', project_name: "Braum's Conway", payment_type: 'owner_pays_direct' },
        { id: 'JH', job_number: '7600', project_name: 'Main <b>', payment_type: 'owner_pays_direct' },
        { id: 'JN', job_number: '120', project_name: 'Buildhaus', payment_type: 'nv_pays' },
      ],
      pm_job_assignments: [
        { id: 'a1', job_id: 'JO', user_id: 'pm1' },
        { id: 'a2', job_id: 'JN', user_id: 'pm1' },
        { id: 'a3', job_id: 'JH', user_id: 'pm1' },
      ],
      billing_submissions: [
        bill('own', 'JO', { nv_cuts_check: false }),
        bill('ownNull', 'JO', { nv_cuts_check: null }),
        bill('html', 'JH', { nv_cuts_check: false, company_name: 'Acme <i>' }),
        bill('nvcut', 'JO', { nv_cuts_check: true }),
        bill('nv', 'JN', { nv_cuts_check: false }),
        bill('already', 'JO', { nv_cuts_check: false, ready_to_pay: true }),
      ],
      notifications: [],
      change_log: [],
      profiles: ADMIN_PROFILES.map(p => ({ ...p })),
    })
    mockState.auth = { userId: 'pm1', role: 'pm', email: 'pm1@x.com', error: null }
  })

  test('1. owner_pays_direct + nv_cuts_check false: 200, flag saved, logged, one FYI to the admin list', async () => {
    const r = await bpatch({ id: 'own', ready_to_pay: true })
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(true)
    expect(r.body.emailError).toBe(null)
    expect(r.body.readyToPayFyiError).toBe(null)
    expect('readyToPayFyiError' in r.body).toBe(true)
    expect('readyToPayEmailError' in r.body).toBe(false)
    expect(row('own').ready_to_pay).toBe(true)
    expect(mockState.db.change_log.some(c => c.entity_id === 'own' && c.field_name === 'ready_to_pay')).toBe(true)
    expect(mockSend).toHaveBeenCalledTimes(1)
    const msg = mockSend.mock.calls[0][0]
    expect(msg.to).toEqual(['ann@nv.test', 'bo@nv.test'])
    expect(msg.subject).toBe(FYI('Co own', '7551'))
  })

  test('2. subject unescaped, body escaped, net amount, verbatim sentence, no check-email pieces', async () => {
    const r = await bpatch({ id: 'html', ready_to_pay: true })
    expect(r.status).toBe(200)
    expect(mockSend).toHaveBeenCalledTimes(1)
    const msg = mockSend.mock.calls[0][0]
    expect(msg.subject).toBe('FYI — owner pays, no check needed — Acme <i> · #7600')
    expect(msg.subject).toContain('<i>')
    expect(msg.html).toContain('Acme &lt;i&gt;')
    expect(msg.html).toContain('Main &lt;b&gt;')
    expect(msg.html).not.toContain('<i>')
    expect(msg.html).toContain('$900.00')
    expect(msg.html).toContain('Net amount')
    expect(msg.html).toContain(SENTENCE)
    expect(msg.html).not.toContain('✓ Check ready to pay')
    expect(msg.html).not.toContain('Net check amount')
    expect(msg.html).not.toContain('/admin?tab=orders&view=ready_to_pay')
    expect(msg.html).not.toContain('Open Portal')
    expect(msg.html).not.toContain('management@nvim.co')
    expect(msg.html).toMatch(/font-family:sans-serif;background:#0a0a0a;color:#f1f1f1;padding:32px;max-width:520px;/)
  })

  test('3. owner_pays_direct + nv_cuts_check null also sends the FYI', async () => {
    const r = await bpatch({ id: 'ownNull', ready_to_pay: true })
    expect(r.status).toBe(200)
    expect(r.body.readyToPayFyiError).toBe(null)
    expect('readyToPayEmailError' in r.body).toBe(false)
    expect(mockSend).toHaveBeenCalledTimes(1)
    expect(mockSend.mock.calls[0][0].subject).toBe(FYI('Co ownNull', '7551'))
  })

  test('4. send failure: 200 ok, flag still saved, readyToPayFyiError is the message', async () => {
    mockSend.mockResolvedValue({ data: null, error: { message: 'Rate limited' } })
    const r = await bpatch({ id: 'own', ready_to_pay: true })
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(true)
    expect(row('own').ready_to_pay).toBe(true)
    expect(r.body.readyToPayFyiError).toBe('Rate limited')
    expect('readyToPayEmailError' in r.body).toBe(false)
  })

  test('5. AP_EMAILS override is honored for the FYI', async () => {
    process.env.AP_EMAILS = 'ap@nv.test, books@nv.test'
    const r = await bpatch({ id: 'own', ready_to_pay: true })
    expect(r.status).toBe(200)
    expect(mockSend).toHaveBeenCalledTimes(1)
    expect(mockSend.mock.calls[0][0].to).toEqual(['ap@nv.test', 'books@nv.test'])
    expect(mockSend.mock.calls[0][0].subject).toBe(FYI('Co own', '7551'))
  })

  test('6. already ready, or unmarking: no email and neither key', async () => {
    const r = await bpatch({ id: 'already', ready_to_pay: true })
    expect(r.status).toBe(200)
    expect('readyToPayFyiError' in r.body).toBe(false)
    expect('readyToPayEmailError' in r.body).toBe(false)
    const r2 = await bpatch({ id: 'already', ready_to_pay: false })
    expect(r2.status).toBe(200)
    expect(row('already').ready_to_pay).toBe(false)
    expect('readyToPayFyiError' in r2.body).toBe(false)
    expect('readyToPayEmailError' in r2.body).toBe(false)
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('7. same-PATCH ready_to_pay + nv_cuts_check uses the saved values', async () => {
    const r = await bpatch({ id: 'own', ready_to_pay: true, nv_cuts_check: true })
    expect(r.status).toBe(200)
    expect(mockSend).toHaveBeenCalledTimes(1)
    expect(mockSend.mock.calls[0][0].subject.startsWith('Check ready to pay')).toBe(true)
    expect(r.body.readyToPayEmailError).toBe(null)
    expect('readyToPayFyiError' in r.body).toBe(false)
    mockSend.mockClear()
    const r2 = await bpatch({ id: 'nvcut', ready_to_pay: true, nv_cuts_check: false })
    expect(r2.status).toBe(200)
    expect(mockSend).toHaveBeenCalledTimes(1)
    expect(mockSend.mock.calls[0][0].subject).toBe(FYI('Co nvcut', '7551'))
    expect(r2.body.readyToPayFyiError).toBe(null)
    expect('readyToPayEmailError' in r2.body).toBe(false)
  })

  test.each([
    ['nv', 'Check ready to pay — Co nv · #120'],
    ['nvcut', 'Check ready to pay — Co nvcut · #7551'],
  ])('8. regression: %s still sends exactly one check email, no FYI key', async (id, subject) => {
    const r = await bpatch({ id, ready_to_pay: true })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ ok: true, emailError: null, readyToPayEmailError: null })
    expect('readyToPayFyiError' in r.body).toBe(false)
    expect(mockSend).toHaveBeenCalledTimes(1)
    const msg = mockSend.mock.calls[0][0]
    expect(msg.subject).toBe(subject)
    expect(msg.to).toEqual(['ann@nv.test', 'bo@nv.test'])
    expect(msg.html).toContain('✓ Check ready to pay')
    expect(msg.html).toContain('Net check amount')
    expect(msg.html).not.toContain(SENTENCE)
  })
})

describe('9. source checks', () => {
  test('jobdetail toggleReadyToPay keeps the check-email alert and adds the FYI alert', () => {
    const src = read('app/jobdetail/page.js')
    const start = src.indexOf('async function toggleReadyToPay(')
    expect(start).toBeGreaterThan(-1)
    const fn = src.slice(start, src.indexOf('\n  }\n', start))
    expect(fn).toContain("else if (r.data?.readyToPayEmailError) alert(`Marked ready to pay. The office email did not send: ${r.data.readyToPayEmailError}`)")
    expect(fn).toContain("else if (r.data?.readyToPayFyiError) alert(`Marked ready to pay. The office FYI email did not send: ${r.data.readyToPayFyiError}`)")
    expect(fn.indexOf('readyToPayFyiError')).toBeGreaterThan(fn.indexOf('readyToPayEmailError'))
    expect(fn.indexOf('readyToPayFyiError')).toBeLessThan(fn.indexOf('setTogglingReadyToPay(null)'))
  })

  // Prompt 138: residential now intentionally carries both alerts (tests/prompt138-residential-ready-to-pay.test.js)
  test('admin page has no FYI (or check-email) alert', () => {
    for (const f of ['app/admin/page.js']) {
      const src = read(f)
      expect(src).not.toMatch(/readyToPayFyiError/)
      expect(src).not.toMatch(/readyToPayEmailError/)
    }
  })

  test('billing-entry keeps the NV-pays subject and spread, adds the FYI subject and spread', () => {
    const src = read('app/api/billing-entry/route.js')
    const notice = read('lib/ready-to-pay-notice.js') // the emails moved here in prompt 156
    expect(notice).toContain("subject: `Check ready to pay — ${sub.company_name || ''} · #${sub.jobs?.job_number || ''}`")
    expect(src).toMatch(/readyToPayEmailAttempted && !readyToPayOwnerPays \? \{ readyToPayEmailError \}/)
    expect(notice).toContain("subject: `FYI — owner pays, no check needed — ${sub.company_name || ''} · #${sub.jobs?.job_number || ''}`")
    expect(src).toMatch(/readyToPayEmailAttempted && readyToPayOwnerPays \? \{ readyToPayFyiError \}/)
    expect(notice).toContain(SENTENCE)
  })

  test('no hardcoded personal inboxes in the route (only the existing Resend sender)', () => {
    const src = read('app/api/billing-entry/route.js')
    const emails = [...new Set(src.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [])]
    expect(emails).toEqual(['onboarding@resend.dev'])
  })
})
