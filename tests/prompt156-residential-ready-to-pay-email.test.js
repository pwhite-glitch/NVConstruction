/**
 * Prompt 156: the admin "Check ready to pay" email also goes out when a partner bot set
 * ready_to_pay through /api/bot/v1/tables — at the moment the billing is both approved and
 * ready to pay, once. Residential job R-101.
 * All data is in memory (tests/helpers/mock-db.js); Resend is mocked; nothing is really sent.
 */
const { mockState, resetMockState, supabaseModule } = require('./helpers/mock-db')

const mockSend = jest.fn()
jest.mock('@supabase/supabase-js', () => require('./helpers/mock-db').supabaseModule)
jest.mock('resend', () => ({ Resend: function () { this.emails = { send: (...a) => mockSend(...a) } } }))
jest.mock('../lib/server-auth', () => {
  const { mockState } = require('./helpers/mock-db')
  const PM = new Set(['principal', 'pm', 'apm', 'super', 'admin'])
  const SUB = new Set(['subcontractor', 'sub_estimator', 'sub_pm', 'sub_admin'])
  return {
    requireAuth: async () => mockState.auth,
    requirePM: async () => mockState.auth,
    isPM: r => PM.has(r),
    isSub: r => SUB.has(r),
    PM_ROLES: PM,
    SUB_ROLES: SUB,
  }
})
jest.mock('../lib/bot-bridge', () => ({
  authenticatePartnerBot: jest.fn(async () => ({ userId: 'bot-vivek', role: 'principal', viaBotKey: true, error: null })),
}))
jest.mock('../lib/change-log', () => ({ logChange: jest.fn(async () => ({ ok: true })) }))

const billingRoute = require('../app/api/billing-entry/route')
const rowRoute = require('../app/api/bot/v1/tables/[table]/[id]/route')
const tableRoute = require('../app/api/bot/v1/tables/[table]/route')

const ID = {
  pending: 'a1a1a1a1-0000-4000-8000-000000000001',
  pendingReady: 'a1a1a1a1-0000-4000-8000-000000000002',
  approved: 'a1a1a1a1-0000-4000-8000-000000000003',
  approvedReady: 'a1a1a1a1-0000-4000-8000-000000000004',
  rejectedReady: 'a1a1a1a1-0000-4000-8000-000000000005',
  ownPendingReady: 'a1a1a1a1-0000-4000-8000-000000000006',
  ownApproved: 'a1a1a1a1-0000-4000-8000-000000000007',
  poInvoice: 'a1a1a1a1-0000-4000-8000-000000000008',
}
const CHECK = 'Check ready to pay — '
const FYI = 'FYI — owner pays, no check needed'
const ADMINS = ['ann@nv.test', 'bob@nv.test']
const authEmails = { 'u-ad1': 'ann@nv.test', 'u-ad2': 'bob@nv.test', 'u-pm': 'pm@nv.test', 'sub-1': 'sub@mg.test' }

const client = supabaseModule.createClient()
const origGetUserById = client.auth.admin.getUserById
const savedAp = process.env.AP_EMAILS

const bill = (id, extra) => ({
  id, job_id: 'JR', status: 'approved', amount_billed: 16307, retainage_held: 0, retainage_pct: 0,
  paid_at: null, payment_amount: null, draw_request_id: null, company_name: 'MG Paint', sub_id: 'sub-1',
  nv_cuts_check: false, ready_to_pay: false, ...extra,
})

beforeEach(() => {
  delete process.env.AP_EMAILS
  jest.spyOn(console, 'error').mockImplementation(() => {})
  mockSend.mockReset()
  mockSend.mockResolvedValue({ data: { id: 'e1' }, error: null })
  client.auth.admin.getUserById = async id => ({ data: { user: { id, email: authEmails[id] ?? null } }, error: null })
  resetMockState({
    jobs: [
      { id: 'JR', job_number: 'R-101', project_name: 'Smith Residence', job_type: 'residential', payment_type: 'nv_pays', po_payer: 'nv' },
      { id: 'JRO', job_number: 'R-102', project_name: 'Jones Residence', job_type: 'residential', payment_type: 'owner_pays_direct', po_payer: 'nv' },
    ],
    billing_submissions: [
      bill(ID.pending, { status: 'pending' }),
      bill(ID.pendingReady, { status: 'pending', ready_to_pay: true }),
      bill(ID.approved),
      bill(ID.approvedReady, { ready_to_pay: true }),
      bill(ID.rejectedReady, { status: 'rejected', ready_to_pay: true }),
      bill(ID.ownPendingReady, { job_id: 'JRO', status: 'pending', ready_to_pay: true }),
      bill(ID.ownApproved, { job_id: 'JRO' }),
    ],
    po_invoices: [{ id: ID.poInvoice, job_id: 'JR', status: 'approved', ready_to_pay: false }],
    pm_job_assignments: [],
    notifications: [],
    change_log: [],
    profiles: [
      { id: 'u-ad1', role: 'admin', full_name: 'Ann Admin', is_bot: false, invite_email: null },
      { id: 'u-ad2', role: 'admin', full_name: 'Bob Admin', is_bot: false, invite_email: null },
      { id: 'u-pm', role: 'pm', full_name: 'Pat PM', is_bot: false, invite_email: null },
    ],
  })
  mockState.auth = { userId: 'pr1', role: 'principal', email: 'x@nv.test', error: null }
})
afterEach(() => jest.restoreAllMocks())
afterAll(() => {
  client.auth.admin.getUserById = origGetUserById
  if (savedAp === undefined) delete process.env.AP_EMAILS
  else process.env.AP_EMAILS = savedAp
})

const req = (url, method, body) => new Request(`http://x${url}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const json = async res => ({ status: res.status, body: await res.json() })
const entryPatch = body => billingRoute.PATCH(req('/api/billing-entry', 'PATCH', body)).then(json)
const botPatch = (id, body, table = 'billing_submissions') => rowRoute.PATCH(req(`/api/bot/v1/tables/${table}/${id}`, 'PATCH', body), { params: { table, id } }).then(json)
const botPost = (body, table = 'billing_submissions') => tableRoute.POST(req(`/api/bot/v1/tables/${table}`, 'POST', body), { params: { table } }).then(json)
const row = id => mockState.db.billing_submissions.find(b => b.id === id)
const sent = prefix => mockSend.mock.calls.map(c => c[0]).filter(m => m.subject.startsWith(prefix))
const notices = () => [...sent(CHECK), ...sent(FYI)]
// Only the ready-to-pay notice fails; the sub's approval email still works.
const failNotice = how => mockSend.mockImplementation(async m => {
  if (!m.subject.startsWith(CHECK)) return { data: { id: 'e1' }, error: null }
  if (how === 'throws') throw new Error('Resend is down')
  return { data: null, error: { message: 'Resend is down' } }
})

describe('billing-entry approval', () => {
  test.each(['principal', 'pm'])('1. %s approves a pending billing a bot already marked ready → one check email to the admins', async role => {
    mockState.auth.role = role
    mockState.db.pm_job_assignments.push({ id: 'a1', job_id: 'JR', user_id: 'pr1' })
    const r = await entryPatch({ id: ID.pendingReady, status: 'approved' })
    expect(r.status).toBe(200)
    expect(row(ID.pendingReady)).toMatchObject({ status: 'approved', ready_to_pay: true })
    expect(notices()).toHaveLength(1)
    expect(sent(CHECK)[0].subject).toBe('Check ready to pay — MG Paint · #R-101')
    expect(sent(CHECK)[0].to).toEqual(ADMINS)
    expect(sent(CHECK)[0].html).toContain('$16,307.00')
    expect(r.body.readyToPayEmailError).toBe(null)
    expect('readyToPayFyiError' in r.body).toBe(false)
  })

  test('2. approving a pending billing that is not ready → no notice, no response key', async () => {
    const r = await entryPatch({ id: ID.pending, status: 'approved' })
    expect(r.status).toBe(200)
    expect(row(ID.pending).status).toBe('approved')
    expect(notices()).toEqual([])
    expect('readyToPayEmailError' in r.body).toBe(false)
  })

  test('3. approve + ready_to_pay in one request → exactly one, whether or not it was already ready', async () => {
    expect((await entryPatch({ id: ID.pending, status: 'approved', ready_to_pay: true })).status).toBe(200)
    expect(notices()).toHaveLength(1)
    mockSend.mockClear()
    expect((await entryPatch({ id: ID.pendingReady, status: 'approved', ready_to_pay: true })).status).toBe(200)
    expect(notices()).toHaveLength(1)
  })

  test('approving and clearing ready_to_pay in one request → no notice', async () => {
    expect((await entryPatch({ id: ID.pendingReady, status: 'approved', ready_to_pay: false })).status).toBe(200)
    expect(row(ID.pendingReady).ready_to_pay).toBe(false)
    expect(notices()).toEqual([])
  })

  test('4. false → true on an approved billing still sends exactly one', async () => {
    const r = await entryPatch({ id: ID.approved, ready_to_pay: true })
    expect(r.status).toBe(200)
    expect(r.body.readyToPayEmailError).toBe(null)
    expect(sent(CHECK)).toHaveLength(1)
    expect(mockSend).toHaveBeenCalledTimes(1)
  })

  test('5. owner-pays job, already ready → one FYI, no check email', async () => {
    const r = await entryPatch({ id: ID.ownPendingReady, status: 'approved' })
    expect(r.status).toBe(200)
    expect(sent(FYI)).toHaveLength(1)
    expect(sent(FYI)[0].to).toEqual(ADMINS)
    expect(sent(CHECK)).toEqual([])
    expect(r.body.readyToPayFyiError).toBe(null)
    expect('readyToPayEmailError' in r.body).toBe(false)
  })

  test('6. rejected → approved is refused (422), no email; rejecting a ready billing sends no notice', async () => {
    const r = await entryPatch({ id: ID.rejectedReady, status: 'approved' })
    expect(r.status).toBe(422)
    expect(r.body.error).toBe("Cannot transition status from 'rejected' to 'approved'")
    expect(row(ID.rejectedReady).status).toBe('rejected')
    expect(mockSend).not.toHaveBeenCalled()
    expect((await entryPatch({ id: ID.pendingReady, status: 'rejected', rejection_reason: 'Wrong amount' })).status).toBe(200)
    expect(notices()).toEqual([])
  })
})

describe('bot tables PATCH', () => {
  test('7. marking a pending billing ready → saved, no email yet', async () => {
    const r = await botPatch(ID.pending, { ready_to_pay: true })
    expect(r.status).toBe(200)
    expect(row(ID.pending)).toMatchObject({ status: 'pending', ready_to_pay: true })
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('8. marking an approved billing ready → saved, one check email, response unchanged', async () => {
    const r = await botPatch(ID.approved, { ready_to_pay: true })
    expect(r.status).toBe(200)
    expect(Object.keys(r.body)).toEqual(['data'])
    expect(r.body.data).toMatchObject({ id: ID.approved, ready_to_pay: true })
    expect(mockSend).toHaveBeenCalledTimes(1)
    expect(sent(CHECK)[0].subject).toBe('Check ready to pay — MG Paint · #R-101')
    expect(sent(CHECK)[0].to).toEqual(ADMINS)
  })

  test('approving and marking ready in one PATCH → one check email', async () => {
    expect((await botPatch(ID.pending, { status: 'approved', ready_to_pay: true })).status).toBe(200)
    expect(sent(CHECK)).toHaveLength(1)
  })

  // Prompt 156b: the bot approves a billing that was already marked ready
  test.each([[{ status: 'approved' }], [{ status: 'approved', ready_to_pay: true }]])('approving a pending, already ready billing with %j → one check email; repeating it → none', async changes => {
    const r = await botPatch(ID.pendingReady, changes)
    expect(r.status).toBe(200)
    expect(Object.keys(r.body)).toEqual(['data'])
    expect(row(ID.pendingReady)).toMatchObject({ status: 'approved', ready_to_pay: true })
    expect(mockSend).toHaveBeenCalledTimes(1)
    expect(sent(CHECK)[0].to).toEqual(ADMINS)
    mockSend.mockClear()
    expect((await botPatch(ID.pendingReady, changes)).status).toBe(200)
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('bot marks a pending billing ready, then approves it in a second PATCH → one email in all', async () => {
    await botPatch(ID.pending, { ready_to_pay: true })
    await botPatch(ID.pending, { status: 'approved' })
    expect(mockSend).toHaveBeenCalledTimes(1)
    expect(sent(CHECK)).toHaveLength(1)
  })

  test('approving a pending billing that is not ready → no email', async () => {
    expect((await botPatch(ID.pending, { status: 'approved' })).status).toBe(200)
    expect(mockSend).not.toHaveBeenCalled()
  })

  test.each([[{ status: 'approved' }], [{ status: 'approved', ready_to_pay: true }]])('rejected → approved with %j → saved, no email', async changes => {
    expect((await botPatch(ID.rejectedReady, changes)).status).toBe(200)
    expect(row(ID.rejectedReady)).toMatchObject({ status: 'approved', ready_to_pay: true })
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('approving a pending, ready row on another table → no email', async () => {
    Object.assign(mockState.db.po_invoices[0], { status: 'pending', ready_to_pay: true })
    expect((await botPatch(ID.poInvoice, { status: 'approved' }, 'po_invoices')).status).toBe(200)
    expect(mockState.db.po_invoices[0].status).toBe('approved')
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('owner-pays billing → the FYI, no check email', async () => {
    expect((await botPatch(ID.ownApproved, { ready_to_pay: true })).status).toBe(200)
    expect(sent(FYI)).toHaveLength(1)
    expect(sent(CHECK)).toEqual([])
  })

  test.each([[{ ready_to_pay: true }], [{ company_name: 'MG Paint LLC' }], [{ ready_to_pay: false }]])('9. approved and already ready, PATCH %j → no email', async changes => {
    expect((await botPatch(ID.approvedReady, changes)).status).toBe(200)
    expect(row(ID.approvedReady)).toMatchObject(changes)
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('10. another table (po_invoices) → saved, no email', async () => {
    expect((await botPatch(ID.poInvoice, { ready_to_pay: true }, 'po_invoices')).status).toBe(200)
    expect(mockState.db.po_invoices[0].ready_to_pay).toBe(true)
    expect(mockSend).not.toHaveBeenCalled()
  })
})

describe('bot tables POST', () => {
  const NEW = { job_id: 'JR', company_name: 'New Co', amount_billed: 500, retainage_held: 0 }

  test('11. only the approved + ready rows send, one each', async () => {
    const r = await botPost([
      { ...NEW, status: 'approved', ready_to_pay: true },
      { ...NEW, status: 'pending', ready_to_pay: true },
      { ...NEW, status: 'approved', ready_to_pay: false },
    ])
    expect(r.status).toBe(201)
    expect(r.body.data).toHaveLength(3)
    expect(mockSend).toHaveBeenCalledTimes(1)
    expect(sent(CHECK)[0].subject).toBe('Check ready to pay — New Co · #R-101')
  })

  test('another table → no email', async () => {
    expect((await botPost({ job_id: 'JR', status: 'approved', ready_to_pay: true }, 'po_invoices')).status).toBe(201)
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('an insert rolled back by the audit sends nothing', async () => {
    const { logChange } = require('../lib/change-log')
    logChange.mockResolvedValueOnce({ ok: false })
    expect((await botPost({ ...NEW, status: 'approved', ready_to_pay: true })).status).toBe(503)
    expect(mockState.db.billing_submissions.some(b => b.company_name === 'New Co')).toBe(false)
    expect(mockSend).not.toHaveBeenCalled()
  })
})

describe('12. email failure never changes the save', () => {
  test.each(['returns an error', 'throws'])('send %s', async how => {
    failNotice(how)
    const p = await botPatch(ID.approved, { ready_to_pay: true })
    expect(p.status).toBe(200)
    expect(Object.keys(p.body)).toEqual(['data'])
    expect(row(ID.approved).ready_to_pay).toBe(true)

    const i = await botPost({ job_id: 'JR', company_name: 'New Co', amount_billed: 500, status: 'approved', ready_to_pay: true })
    expect(i.status).toBe(201)
    expect(Object.keys(i.body)).toEqual(['data'])
    expect(row(i.body.data[0].id)).toMatchObject({ status: 'approved', ready_to_pay: true })

    const e = await entryPatch({ id: ID.pendingReady, status: 'approved' })
    expect(e.status).toBe(200)
    expect(e.body.ok).toBe(true)
    expect(e.body.readyToPayEmailError).toBe('Resend is down')
    expect(row(ID.pendingReady).status).toBe('approved')

    expect(sent(CHECK)).toHaveLength(3) // all three were attempted
    expect(console.error).toHaveBeenCalledWith('[billing-entry] ready-to-pay email', 'Resend is down')
  })
})

test('13. live sequence: bot marks a pending billing ready, then the office approves → one email in all', async () => {
  expect((await botPatch(ID.pending, { ready_to_pay: true })).status).toBe(200)
  expect(notices()).toEqual([])
  const r = await entryPatch({ id: ID.pending, status: 'approved' })
  expect(r.status).toBe(200)
  expect(r.body.readyToPayEmailError).toBe(null)
  expect(sent(CHECK)).toHaveLength(1)
  expect(notices()).toHaveLength(1)
})

test('lib/ready-to-pay-notice.js has no hardcoded inbox', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../lib/ready-to-pay-notice.js'), 'utf8')
  expect(src).not.toMatch(/PM_EMAIL|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)
})
