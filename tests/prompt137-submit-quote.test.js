/**
 * Prompt 137 — the sub side of bidding on /submit goes through a service-role
 * route, /api/submit-quote (live RLS on bid_invitations / bid_submissions is
 * SELECT-only and bid_packages / bid_plans are staff-only). Subs only, on
 * packages they were invited to; staff get 403. The route sends no email; the
 * page still calls notifyBidSubmitted after a successful save.
 * All DB access is the in-memory mock; fetch and lib/email are mocked, so
 * nothing real is touched and no email can be sent. No migration.
 */
import { describe, test, expect, beforeEach, afterEach, jest } from '@jest/globals'
const fs = require('fs')
const path = require('path')
const { mockState, resetMockState } = require('./helpers/mock-db')

jest.mock('@supabase/supabase-js', () => require('./helpers/mock-db').supabaseModule)
jest.mock('../lib/server-auth', () => {
  const { mockState } = require('./helpers/mock-db')
  const PM = new Set(['principal', 'pm', 'apm', 'super', 'admin'])
  const SUB = new Set(['subcontractor', 'sub_estimator', 'sub_pm', 'sub_admin'])
  const forbid = () => ({ error: Response.json({ error: 'Forbidden' }, { status: 403 }) })
  const unauth = () => ({ error: Response.json({ error: 'Unauthorized' }, { status: 401 }) })
  return {
    requireAuth: async () => (mockState.auth ? mockState.auth : unauth()),
    requirePM: async () => (!mockState.auth ? unauth() : PM.has(mockState.auth.role) ? mockState.auth : forbid()),
    isPM: r => PM.has(r),
    isSub: r => SUB.has(r),
    PM_ROLES: PM,
    SUB_ROLES: SUB,
  }
})
// Belt and braces: even if something reached the mailer, it could not send.
jest.mock('../lib/email', () => ({ notifyBidSubmitted: jest.fn(), sendEmail: jest.fn(), escapeHtml: s => String(s) }))

const email = require('../lib/email')
const route = require('../app/api/submit-quote/route')

const root = path.join(__dirname, '..')
const read = p => fs.readFileSync(path.join(root, p), 'utf8')

const LIVE_SUB = ['id', 'bid_package_id', 'sub_id', 'sub_email', 'company_name', 'amount', 'notes', 'submitted_at', 'status', 'doc_url']
const onlyLive = (obj, live) => Object.keys(obj).every(k => live.includes(k))

const as = (role, userId, mail) => { mockState.auth = role ? { userId, role, email: mail ?? null, companyId: null, error: null } : null }
const asS1 = () => as('subcontractor', 'S1', 'sub@x.com')
const asS2 = () => as('sub_pm', 'S2', 'two@y.com')

const req = (url, method, body) => new Request(`http://x${url}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
const get = async (url = '/api/submit-quote') => { const r = await route.GET(req(url, 'GET')); return { status: r.status, body: await r.json() } }
const post = async body => { const r = await route.POST(req('/api/submit-quote', 'POST', body)); return { status: r.status, body: await r.json() } }

const writes = () => mockState.calls
const inserts = t => mockState.calls.filter(c => c.table === t && c.op === 'insert')
const invOf = (pkg, subEmail) => mockState.db.bid_invitations.find(i => i.bid_package_id === pkg && i.sub_email === subEmail)

function seed() {
  resetMockState({
    profiles: [
      { id: 'S1', role: 'subcontractor', company_name: 'Acme Electric', invite_email: 'sub@x.com' },
      { id: 'S2', role: 'sub_pm', company_name: 'Two Plumbing', invite_email: 'two@y.com' },
      { id: 'S3', role: 'sub_admin', company_name: 'Invite-Email Co', invite_email: 'Invited.Only@Z.com ' },
      { id: 'S4', role: 'sub_estimator', company_name: '', invite_email: null },
    ],
    bid_packages: [
      { id: 'P1', title: 'Pre-award A', status: 'open', due_date: '2026-12-20', project_address: '1 Main', bid_instructions: 'Email us', insurance_req: 'GL 1M', description: 'desc', scope_of_work: 'sow', allowed_users: ['apm1'], job_id: null, created_by: 'staff1' },
      { id: 'P2', title: 'Pre-award B', status: 'open', due_date: null, allowed_users: [], job_id: null },
      { id: 'P3', title: 'Closed C', status: 'closed', allowed_users: [], job_id: null },
    ],
    bid_invitations: [
      { id: 'I1', bid_package_id: 'P1', sub_email: 'sub@x.com', sub_id: 'S1', status: 'invited', sent_at: '2026-12-01T10:00:00Z' },
      { id: 'I2', bid_package_id: 'P2', sub_email: 'two@y.com', sub_id: 'S2', status: 'invited', sent_at: '2026-12-02T10:00:00Z' },
      { id: 'I3', bid_package_id: 'P1', sub_email: ' invited.only@z.com', sub_id: null, status: 'invited', sent_at: '2026-12-01T11:00:00Z' },
      { id: 'I4', bid_package_id: 'P2', sub_email: 'old-address@q.com', sub_id: 'S4', status: 'invited', sent_at: '2026-12-01T12:00:00Z' },
      { id: 'I5', bid_package_id: 'P3', sub_email: 'sub@x.com', sub_id: 'S1', status: 'viewed', sent_at: '2026-11-01T12:00:00Z' },
    ],
    bid_submissions: [],
    bid_plans: [
      { id: 'PL1', bid_package_id: 'P1', file_name: 'A1.pdf', storage_path: 'P1/a1.pdf', uploaded_at: '2026-12-01', uploaded_by: 'staff1' },
      { id: 'PL2', bid_package_id: 'P2', file_name: 'B1.pdf', storage_path: 'P2/b1.pdf', uploaded_at: '2026-12-01', uploaded_by: 'staff1' },
    ],
  })
  mockState.missingCols = { bid_invitations: ['company_name', 'trade'], bid_submissions: ['trade'] }
}

let fetchSpy
beforeEach(() => {
  seed()
  asS1()
  email.notifyBidSubmitted.mockClear()
  fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(() => { throw new Error('no network in tests') })
})
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled()
  expect(email.notifyBidSubmitted).not.toHaveBeenCalled()
  fetchSpy.mockRestore()
})

const submitBody = { action: 'submit', bid_package_id: 'P1', amount: 12500, notes: ' incl. permit ' }

// ─────────────────────────────────────────────────────────────────────────────
describe('auth: subs only', () => {
  test('unauthenticated GET / POST → 401', async () => {
    as(null)
    expect((await get()).status).toBe(401)
    expect((await get('/api/submit-quote?id=P1')).status).toBe(401)
    expect((await post(submitBody)).status).toBe(401)
    expect((await post({ action: 'upload-url', bid_package_id: 'P1', file_name: 'a.pdf' })).status).toBe(401)
    expect(writes()).toHaveLength(0)
  })

  test.each(['principal', 'pm', 'apm', 'admin', 'super', null])('%s → 403 on GET and POST, nothing written', async role => {
    // Even staff whose login email matches an invitation are refused.
    if (role) as(role, `${role}1`, 'sub@x.com')
    else as('no-role-user', 'S1', 'sub@x.com')
    if (!role) mockState.auth.role = null
    expect((await get()).status).toBe(403)
    expect((await get('/api/submit-quote?id=P1')).status).toBe(403)
    expect((await post(submitBody)).status).toBe(403)
    expect((await post({ action: 'upload-url', bid_package_id: 'P1', file_name: 'a.pdf' })).status).toBe(403)
    expect(writes()).toHaveLength(0)
    expect(mockState.storageCalls).toHaveLength(0)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('GET list', () => {
  test('S1 sees P1 with the package title (and the closed P3), not P2; nothing marked viewed', async () => {
    const r = await get()
    expect(r.status).toBe(200)
    const ids = r.body.invitations.map(i => i.bid_package_id)
    expect(ids).toEqual(['P1', 'P3'])
    const p1 = r.body.invitations[0]
    expect(p1.bid_packages).toStrictEqual({ id: 'P1', title: 'Pre-award A', status: 'open', due_date: '2026-12-20', project_address: '1 Main', bid_instructions: 'Email us', insurance_req: 'GL 1M', description: 'desc', scope_of_work: 'sow' })
    // Staff-only fields are not exposed.
    expect(p1.bid_packages).not.toHaveProperty('allowed_users')
    expect(p1.bid_packages).not.toHaveProperty('created_by')
    expect(p1).toMatchObject({ id: 'I1', status: 'invited', bid_submissions: [] })
    expect(writes()).toHaveLength(0)
  })

  test('S2 does not see P1; sees P2', async () => {
    asS2()
    const r = await get()
    expect(r.status).toBe(200)
    expect(r.body.invitations.map(i => i.bid_package_id)).toEqual(['P2'])
    expect(r.body.invitations[0].bid_packages.title).toBe('Pre-award B')
  })

  test('list carries only the caller\'s own submissions, never another sub\'s quote', async () => {
    mockState.db.bid_submissions.push(
      { id: 'Q1', bid_package_id: 'P1', sub_id: 'S1', sub_email: 'sub@x.com', amount: 10, status: 'pending' },
      { id: 'Q2', bid_package_id: 'P1', sub_id: 'S9', sub_email: 'other@x.com', amount: 5, status: 'pending' },
    )
    const r = await get()
    expect(r.body.invitations[0].bid_submissions.map(s => s.id)).toEqual(['Q1'])
  })

  test('invite_email match (sub_id null, stored email padded / mixed case) and sub_id-only match both list', async () => {
    as('sub_admin', 'S3', 'different-login@z.com')
    expect((await get()).body.invitations.map(i => i.id)).toEqual(['I3'])
    as('sub_estimator', 'S4', 'new-address@q.com')
    expect((await get()).body.invitations.map(i => i.id)).toEqual(['I4'])
  })

  test('a LIKE wildcard in the caller email does not match other invitations', async () => {
    mockState.db.profiles.push({ id: 'S5', role: 'subcontractor', invite_email: null })
    as('subcontractor', 'S5', 's_b@x.com')
    mockState.db.bid_invitations.push({ id: 'I9', bid_package_id: 'P2', sub_email: 'sub@x.com', sub_id: null, status: 'invited' })
    expect((await get()).body.invitations).toEqual([])
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('GET detail ?id=', () => {
  test('S1 on P1: package, plans (safe fields), myBid null, invitation; invited → viewed for S1 only', async () => {
    const r = await get('/api/submit-quote?id=P1')
    expect(r.status).toBe(200)
    expect(r.body.package.title).toBe('Pre-award A')
    expect(r.body.plans).toStrictEqual([{ id: 'PL1', file_name: 'A1.pdf', storage_path: 'P1/a1.pdf', uploaded_at: '2026-12-01' }])
    expect(r.body.myBid).toBeNull()
    expect(r.body.invitation).toMatchObject({ id: 'I1', status: 'viewed' })
    expect(invOf('P1', 'sub@x.com').status).toBe('viewed')
    // The other sub's invitation on the same package is untouched.
    expect(mockState.db.bid_invitations.find(i => i.id === 'I3').status).toBe('invited')
    const up = mockState.calls.filter(c => c.table === 'bid_invitations' && c.op === 'update')
    expect(up).toHaveLength(1)
    expect(up[0].payload).toStrictEqual({ status: 'viewed' })
    expect(up[0].ids).toEqual(['I1'])
  })

  test('submitted / declined are not changed back to viewed', async () => {
    mockState.db.bid_invitations.find(i => i.id === 'I1').status = 'submitted'
    expect((await get('/api/submit-quote?id=P1')).status).toBe(200)
    expect(invOf('P1', 'sub@x.com').status).toBe('submitted')
    mockState.db.bid_invitations.find(i => i.id === 'I1').status = 'declined'
    expect((await get('/api/submit-quote?id=P1')).status).toBe(200)
    expect(invOf('P1', 'sub@x.com').status).toBe('declined')
    expect(writes()).toHaveLength(0)
  })

  test('S1 cannot view or mark P2 (403); unknown package 403', async () => {
    const r = await get('/api/submit-quote?id=P2')
    expect(r.status).toBe(403)
    expect(r.body).not.toHaveProperty('plans')
    expect(mockState.db.bid_invitations.find(i => i.id === 'I2').status).toBe('invited')
    expect((await get('/api/submit-quote?id=NOPE')).status).toBe(403)
    expect(writes()).toHaveLength(0)
  })

  test('myBid is the caller\'s own quote only', async () => {
    mockState.db.bid_submissions.push({ id: 'Q2', bid_package_id: 'P1', sub_id: 'S9', sub_email: 'other@x.com', amount: 5, status: 'pending' })
    expect((await get('/api/submit-quote?id=P1')).body.myBid).toBeNull()
    mockState.db.bid_submissions.push({ id: 'Q1', bid_package_id: 'P1', sub_id: 'S1', sub_email: 'sub@x.com', amount: 10, status: 'pending' })
    expect((await get('/api/submit-quote?id=P1')).body.myBid.id).toBe('Q1')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('POST submit', () => {
  test('S1 on P1 → 200; only live keys; sub_id/status/company/email from the server, not the body', async () => {
    const r = await post({
      ...submitBody,
      sub_id: '0b5f7c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b', sub_email: 'evil@x.com', company_name: 'Spoofed Inc',
      status: 'awarded', trade: 'Electrical', id: 'forced', submitted_at: '2020-01-01', foo: 1,
    })
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(true)
    expect(r.body.id).toBeTruthy()
    const ins = inserts('bid_submissions')
    expect(ins).toHaveLength(1)
    const p = ins[0].payload
    expect(onlyLive(p, LIVE_SUB)).toBe(true)
    expect(p).not.toHaveProperty('trade')
    expect(p).not.toHaveProperty('id')
    expect(p).toStrictEqual({ bid_package_id: 'P1', sub_id: 'S1', sub_email: 'sub@x.com', company_name: 'Acme Electric', amount: 12500, status: 'pending', notes: 'incl. permit' })
  })

  test('invitation becomes submitted for S1 on P1 only', async () => {
    expect((await post(submitBody)).status).toBe(200)
    expect(invOf('P1', 'sub@x.com').status).toBe('submitted')
    expect(mockState.db.bid_invitations.find(i => i.id === 'I3').status).toBe('invited')
    expect(mockState.db.bid_invitations.find(i => i.id === 'I2').status).toBe('invited')
    expect(mockState.db.bid_invitations.find(i => i.id === 'I5').status).toBe('viewed')
    const up = mockState.calls.filter(c => c.table === 'bid_invitations' && c.op === 'update')
    expect(up).toHaveLength(1)
    expect(up[0]).toMatchObject({ payload: { status: 'submitted' }, ids: ['I1'] })
    expect([...new Set(writes().map(c => c.table))].sort()).toEqual(['bid_invitations', 'bid_submissions'])
  })

  test('S1 on P2 → 403; nothing written', async () => {
    const r = await post({ ...submitBody, bid_package_id: 'P2' })
    expect(r.status).toBe(403)
    expect(writes()).toHaveLength(0)
    expect(mockState.db.bid_submissions).toHaveLength(0)
  })

  test('invited only by invite_email (sub_id null on the invitation) can submit', async () => {
    as('sub_admin', 'S3', 'different-login@z.com')
    const r = await post(submitBody)
    expect(r.status).toBe(200)
    expect(inserts('bid_submissions')[0].payload).toMatchObject({ sub_id: 'S3', company_name: 'Invite-Email Co', sub_email: 'different-login@z.com' })
    expect(mockState.db.bid_invitations.find(i => i.id === 'I3').status).toBe('submitted')
    expect(invOf('P1', 'sub@x.com').status).toBe('invited')
  })

  test('invited only by sub_id can submit; blank company falls back to Unknown', async () => {
    as('sub_estimator', 'S4', 'new-address@q.com')
    const r = await post({ ...submitBody, bid_package_id: 'P2', notes: '   ' })
    expect(r.status).toBe(200)
    expect(inserts('bid_submissions')[0].payload).toStrictEqual({ bid_package_id: 'P2', sub_id: 'S4', sub_email: 'new-address@q.com', company_name: 'Unknown', amount: 12500, status: 'pending' })
    expect(mockState.db.bid_invitations.find(i => i.id === 'I4').status).toBe('submitted')
    expect(mockState.db.bid_invitations.find(i => i.id === 'I2').status).toBe('invited')
  })

  test('a missing action is treated as submit', async () => {
    const { action, ...rest } = submitBody
    expect(action).toBe('submit')
    expect((await post(rest)).status).toBe(200)
    expect(inserts('bid_submissions')).toHaveLength(1)
  })

  test('second submit on the same package → 409 (also when the first row only matches by email)', async () => {
    expect((await post(submitBody)).status).toBe(200)
    const r = await post({ ...submitBody, amount: 1 })
    expect(r.status).toBe(409)
    expect(inserts('bid_submissions')).toHaveLength(1)

    seed()
    mockState.db.bid_submissions.push({ id: 'Q0', bid_package_id: 'P1', sub_id: null, sub_email: 'SUB@x.com ', amount: 3, status: 'pending' })
    expect((await post(submitBody)).status).toBe(409)
    expect(writes()).toHaveLength(0)
  })

  test('another sub\'s quote on the package does not block mine', async () => {
    mockState.db.bid_submissions.push({ id: 'Q9', bid_package_id: 'P1', sub_id: 'S9', sub_email: 'other@x.com', amount: 3, status: 'pending' })
    expect((await post(submitBody)).status).toBe(200)
  })

  test.each([undefined, null, '', 'abc', 'Infinity', true, {}])('amount %p → 400, nothing written', async amount => {
    const r = await post({ ...submitBody, amount })
    expect(r.status).toBe(400)
    expect(writes()).toHaveLength(0)
  })

  test('closed package → 409; missing bid_package_id → 400', async () => {
    expect((await post({ ...submitBody, bid_package_id: 'P3' })).status).toBe(409)
    expect((await post({ ...submitBody, bid_package_id: '' })).status).toBe(400)
    expect(writes()).toHaveLength(0)
  })

  test('doc_url: own scoped path kept; any other path ignored and the quote saved without a file', async () => {
    expect((await post({ ...submitBody, doc_url: 'P1/S1-1700000000000-est.pdf' })).status).toBe(200)
    expect(inserts('bid_submissions')[0].payload.doc_url).toBe('P1/S1-1700000000000-est.pdf')

    for (const bad of ['P2/S1-1-est.pdf', 'P1/S2-1-est.pdf', 'P1/S1-', 'P1/S1-../../x.pdf', 'P1/S1-a/b.pdf', '../other', 'S1-1-est.pdf', 42, { p: 1 }]) {
      seed()
      const r = await post({ ...submitBody, doc_url: bad })
      expect(r.status).toBe(200)
      expect(inserts('bid_submissions')[0].payload).not.toHaveProperty('doc_url')
    }
  })

  test('DB errors are surfaced, not swallowed', async () => {
    mockState.failWrite = { bid_submissions: { insert: 'boom' } }
    const r = await post(submitBody)
    expect(r.status).toBe(500)
    expect(r.body.error).toBe('boom')
    seed()
    mockState.failWrite = { bid_submissions: { insert: { message: 'bad value', code: '23514' } } }
    expect((await post(submitBody)).status).toBe(400)
    // Invitation update failure after a saved quote: ok with a visible warning.
    seed()
    mockState.failWrite = { bid_invitations: { update: 'inv boom' } }
    const w = await post(submitBody)
    expect(w.status).toBe(200)
    expect(w.body.ok).toBe(true)
    expect(w.body.warning).toMatch(/inv boom/)
    expect(inserts('bid_submissions')).toHaveLength(1)
  })

  test('unknown action → 400', async () => {
    expect((await post({ action: 'delete', bid_package_id: 'P1' })).status).toBe(400)
    expect(writes()).toHaveLength(0)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('POST upload-url', () => {
  test('returns a server-built bid-docs path under ${P1}/${S1}-', async () => {
    const r = await post({ action: 'upload-url', bid_package_id: 'P1', file_name: 'My Estimate.pdf' })
    expect(r.status).toBe(200)
    expect(r.body.path.startsWith('P1/S1-')).toBe(true)
    expect(r.body.path).toMatch(/^P1\/S1-\d+-My Estimate\.pdf$/)
    expect(r.body.signedUrl).toBeTruthy()
    expect(mockState.storageCalls).toEqual([expect.objectContaining({ bucket: 'bid-docs', op: 'createSignedUploadUrl', path: r.body.path })])
    expect(writes()).toHaveLength(0)
  })

  test('file_name is reduced to its basename (no folders, no ..)', async () => {
    for (const file_name of ['../other', '../../P2/x.pdf', 'a\\b\\..\\c.pdf', 'P2/S1-1-x.pdf']) {
      const r = await post({ action: 'upload-url', bid_package_id: 'P1', file_name })
      expect(r.status).toBe(200)
      expect(r.body.path.startsWith('P1/S1-')).toBe(true)
      const rest = r.body.path.slice('P1/S1-'.length)
      expect(rest).not.toMatch(/[\\/]|\.\./)
    }
    expect((await post({ action: 'upload-url', bid_package_id: 'P1', file_name: '../' })).status).toBe(400)
    expect((await post({ action: 'upload-url', bid_package_id: 'P1' })).status).toBe(400)
  })

  test('a client-supplied path is refused', async () => {
    expect((await post({ action: 'upload-url', bid_package_id: 'P1', file_name: 'a.pdf', path: 'P2/S1-1-a.pdf' })).status).toBe(400)
    expect((await post({ action: 'upload-url', bid_package_id: 'P1', file_name: 'a.pdf', path: '../other' })).status).toBe(400)
    expect((await post({ action: 'upload-url', bid_package_id: 'P1', file_name: 'a.pdf', storage_path: 'x' })).status).toBe(400)
    expect(mockState.storageCalls).toHaveLength(0)
  })

  test('not invited (P2) → 403; closed package → 409; no URL issued', async () => {
    expect((await post({ action: 'upload-url', bid_package_id: 'P2', file_name: 'a.pdf' })).status).toBe(403)
    expect((await post({ action: 'upload-url', bid_package_id: 'P3', file_name: 'a.pdf' })).status).toBe(409)
    expect(mockState.storageCalls).toHaveLength(0)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('route source: no email', () => {
  const src = read('app/api/submit-quote/route.js')
  test('imports no mailer and calls no fetch', () => {
    expect(src).not.toMatch(/from ['"]resend['"]|require\(['"]resend['"]\)|new Resend/)
    expect(src).not.toMatch(/lib\/email|send-email|notifyBidSubmitted/)
    expect(src).not.toMatch(/\bfetch\(/)
  })
  test('requireAuth + isSub on every handler; never requirePM', () => {
    expect(src).toMatch(/import \{ requireAuth, isSub \} from '..\/..\/..\/lib\/server-auth'/)
    expect(src).not.toMatch(/requirePM/)
    expect(src).toMatch(/export async function GET\(request\) \{\n  const me = await subCaller\(request\)/)
    expect(src).toMatch(/export async function POST\(request\) \{\n  const me = await subCaller\(request\)/)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('/submit page source', () => {
  const page = read('app/submit/page.js')
  const fn = name => {
    const i = page.indexOf(`async function ${name}(`)
    const j = page.indexOf('\n  }\n', i)
    return page.slice(i, j)
  }

  test('submitBid still calls notifyBidSubmitted(bidPackageId) after a successful save', () => {
    const body = fn('submitBid')
    expect(page).toMatch(/import \{ notifyBidSubmitted \} from '..\/..\/lib\/email'/)
    expect(body).toMatch(/await notifyBidSubmitted\(bidPackageId\)/)
    const save = body.indexOf("action: 'submit'")
    const guard = body.indexOf("if (!r.ok) throw new Error(r.error")
    const notify = body.indexOf('await notifyBidSubmitted(bidPackageId)')
    expect(save).toBeGreaterThan(-1)
    expect(guard).toBeGreaterThan(save)
    expect(notify).toBeGreaterThan(guard)
  })

  test('submitBid uses /api/submit-quote (upload-url → signed PUT → submit), shows errors, resets in finally', () => {
    const body = fn('submitBid')
    expect(body).toMatch(/fetchJson\(authFetch, '\/api\/submit-quote', jsonInit\('POST', \{ action: 'upload-url', bid_package_id: bidPackageId, file_name: bidFile\.name \}\)\)/)
    expect(body).toMatch(/putToSignedUrl\(fetch, urlRes\.data\.signedUrl, bidFile\)/)
    expect(body).toMatch(/if \(!up\.ok\) throw new Error\(up\.error\)/)
    expect(body).toMatch(/alert\(err\?\.message/)
    expect(body).toMatch(/finally \{\n\s+setSubmittingBidFor\(null\)/)
  })

  test('loaders and submitBid no longer touch bid tables / bid-docs upload from the browser', () => {
    for (const name of ['submitBid', 'loadBidInvitations', 'loadBidPackageDetail']) {
      const body = fn(name)
      expect(body.length).toBeGreaterThan(20)
      expect(body).not.toMatch(/supabase\.from\(['"](bid_submissions|bid_invitations|bid_plans)['"]\)/)
      expect(body).not.toMatch(/storage\.from\(['"]bid-docs['"]\)\.upload/)
      expect(body).toMatch(/\/api\/submit-quote/)
    }
    expect(page).not.toMatch(/from\(['"]bid_submissions['"]\)\.insert/)
    expect(page).not.toMatch(/storage\.from\(['"]bid-docs['"]\)\.upload/)
    expect(page).not.toMatch(/from\(['"](bid_invitations|bid_submissions|bid_plans)['"]\)/)
  })

  test('Bid Invites UI keeps the inv.bid_packages shape and the plan opener on /api/bid-plan', () => {
    expect(page).toMatch(/const pkg = inv\.bid_packages\n\s+if \(!pkg\) return null/)
    expect(page).toMatch(/openBidPlan\(fetch, storagePath\)/)
  })
})
