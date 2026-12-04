/**
 * Prompt 135 — /bid/[id] office "Add Invitation", "Record Quote" and "Award"
 * write only live columns, through service-role routes (live RLS on
 * bid_invitations / bid_submissions is SELECT-only), and never send email.
 * All DB access is the in-memory mock; nothing real is touched. No migration.
 */
import { describe, test, expect, beforeEach, afterEach, jest } from '@jest/globals'
const fs = require('fs')
const path = require('path')
const { mockState, resetMockState } = require('./helpers/mock-db')

jest.mock('@supabase/supabase-js', () => require('./helpers/mock-db').supabaseModule)
jest.mock('../lib/server-auth', () => {
  const { mockState } = require('./helpers/mock-db')
  const PM = new Set(['principal', 'pm', 'apm', 'super', 'admin'])
  const forbid = () => ({ error: Response.json({ error: 'Forbidden' }, { status: 403 }) })
  const unauth = () => ({ error: Response.json({ error: 'Unauthorized' }, { status: 401 }) })
  return {
    requireAuth: async () => (mockState.auth ? mockState.auth : unauth()),
    requirePM: async () => (!mockState.auth ? unauth() : PM.has(mockState.auth.role) ? mockState.auth : forbid()),
    isPM: r => PM.has(r),
    PM_ROLES: PM,
  }
})

const {
  BID_INVITATIONS_LIVE_COLUMNS, BID_SUBMISSIONS_LIVE_COLUMNS,
  BID_INVITATION_STATUS_VALUES, BID_SUBMISSION_STATUS_VALUES,
  pickInvitationInsert, pickSubmissionInsert, pickSubmissionStatusPatch,
} = require('../lib/bid-record-columns')
const invites = require('../app/api/bid-invitations/route')
const quotes = require('../app/api/bid-submissions/route')

const root = path.join(__dirname, '..')
const read = p => fs.readFileSync(path.join(root, p), 'utf8')

const as = (role, userId = `${role}1`) => { mockState.auth = role ? { userId, role, email: `${userId}@x.com`, error: null } : null }
const jreq = (url, method, body) => new Request(`http://x${url}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
const call = async (handler, url, method, body) => {
  const res = await handler(jreq(url, method, body))
  return { status: res.status, body: await res.json() }
}

// Ground truth from the live schema (12/3).
const LIVE_INV = ['id', 'bid_package_id', 'sub_email', 'sub_id', 'status', 'sent_at']
const LIVE_SUB = ['id', 'bid_package_id', 'sub_id', 'sub_email', 'company_name', 'amount', 'notes', 'submitted_at', 'status', 'doc_url']
const onlyLive = (obj, live) => Object.keys(obj).every(k => live.includes(k))

function seed() {
  resetMockState({
    bid_packages: [
      { id: 'P1', title: 'Pre-award A', job_id: null, status: 'open', allowed_users: ['apm1'] },
      { id: 'P2', title: 'Pre-award B', job_id: null, status: 'open', allowed_users: [] },
    ],
    bid_invitations: [],
    bid_submissions: [],
    pm_job_assignments: [],
    jobs: [],
  })
  // A write naming a non-live column fails like PostgREST (PGRST204).
  mockState.missingCols = { bid_invitations: ['company_name', 'trade'], bid_submissions: ['trade'] }
  // UNIQUE (bid_package_id, sub_email) on bid_invitations.
  mockState.unique = { bid_invitations: [r => (r.bid_package_id && r.sub_email ? `${r.bid_package_id}|${r.sub_email}` : null)] }
}

let fetchSpy
beforeEach(() => {
  seed()
  as('principal')
  fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(() => { throw new Error('no network in tests') })
})
afterEach(() => fetchSpy.mockRestore())

const tablesWritten = () => [...new Set(mockState.calls.map(c => c.table))]

// ─────────────────────────────────────────────────────────────────────────────
describe('lib/bid-record-columns', () => {
  test('live column / status lists match the live schema exactly', () => {
    expect(BID_INVITATIONS_LIVE_COLUMNS).toStrictEqual(LIVE_INV)
    expect(BID_SUBMISSIONS_LIVE_COLUMNS).toStrictEqual(LIVE_SUB)
    expect(BID_INVITATION_STATUS_VALUES).toStrictEqual(['invited', 'viewed', 'submitted', 'declined'])
    expect(BID_SUBMISSION_STATUS_VALUES).toStrictEqual(['pending', 'awarded', 'rejected'])
    expect(BID_INVITATIONS_LIVE_COLUMNS).not.toContain('company_name')
    expect(BID_INVITATIONS_LIVE_COLUMNS).not.toContain('trade')
    expect(BID_SUBMISSIONS_LIVE_COLUMNS).toContain('company_name')
    expect(BID_SUBMISSIONS_LIVE_COLUMNS).not.toContain('trade')
  })

  test('pickInvitationInsert drops company_name / trade / unknown keys; status always invited', () => {
    const out = pickInvitationInsert({
      bid_package_id: 'P1', sub_email: '  Sub@Example.COM ', company_name: 'Acme', trade: 'Electrical',
      sent_at: '2026-12-03T21:47:00.000Z', status: 'submitted', id: 'x', notes: 'n', foo: 1,
    })
    expect(onlyLive(out, LIVE_INV)).toBe(true)
    expect(out).not.toHaveProperty('company_name')
    expect(out).not.toHaveProperty('trade')
    expect(out).not.toHaveProperty('id')
    expect(out).toStrictEqual({ bid_package_id: 'P1', sub_email: 'sub@example.com', status: 'invited', sent_at: '2026-12-03T21:47:00.000Z' })
  })

  test('pickInvitationInsert: sent_at omitted when missing or invalid (DB default now()); sub_id only for a uuid', () => {
    expect(pickInvitationInsert({ bid_package_id: 'P1', sub_email: 'a@x.com' })).toStrictEqual({ bid_package_id: 'P1', sub_email: 'a@x.com', status: 'invited' })
    expect(pickInvitationInsert({ bid_package_id: 'P1', sub_email: 'a@x.com', sent_at: 'nope' })).not.toHaveProperty('sent_at')
    expect(pickInvitationInsert({ bid_package_id: 'P1', sub_email: 'a@x.com', sub_id: 'abc' })).not.toHaveProperty('sub_id')
    const uuid = '0b5f7c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b'
    expect(pickInvitationInsert({ bid_package_id: 'P1', sub_email: 'a@x.com', sub_id: uuid }).sub_id).toBe(uuid)
    expect(pickInvitationInsert({ sub_email: 'a@x.com' }).error).toBeTruthy()
    expect(pickInvitationInsert({ bid_package_id: 'P1', sub_email: '   ' }).error).toBeTruthy()
    expect(pickInvitationInsert(null).error).toBeTruthy()
  })

  test('pickSubmissionInsert drops trade / unknown keys; status always pending; company falls back to email', () => {
    const out = pickSubmissionInsert({
      bid_package_id: 'P1', sub_email: ' Sub@X.com', company_name: '  ', amount: '1234.5', trade: 'Electrical',
      notes: ' call first ', status: 'awarded', id: 'x', foo: 1,
    })
    expect(onlyLive(out, LIVE_SUB)).toBe(true)
    expect(out).not.toHaveProperty('trade')
    expect(out).not.toHaveProperty('id')
    expect(out).toStrictEqual({ bid_package_id: 'P1', sub_email: 'sub@x.com', company_name: 'sub@x.com', amount: 1234.5, status: 'pending', notes: 'call first' })
    expect(pickSubmissionInsert({ bid_package_id: 'P1', sub_email: 'a@x.com', company_name: 'Acme', amount: 5 }).company_name).toBe('Acme')
  })

  test('pickSubmissionInsert requires a package and a finite amount', () => {
    for (const amount of [undefined, null, '', 'abc', NaN, Infinity, true]) {
      expect(pickSubmissionInsert({ bid_package_id: 'P1', amount }).error).toBeTruthy()
    }
    expect(pickSubmissionInsert({ amount: 5 }).error).toBeTruthy()
    expect(pickSubmissionInsert({ bid_package_id: 'P1', amount: 0 }).amount).toBe(0)
  })

  test('pickSubmissionStatusPatch allows only submission statuses', () => {
    expect(pickSubmissionStatusPatch({ status: 'awarded', amount: 9 })).toStrictEqual({ status: 'awarded' })
    expect(pickSubmissionStatusPatch({ status: 'rejected' })).toStrictEqual({ status: 'rejected' })
    expect(pickSubmissionStatusPatch({ status: 'pending' })).toStrictEqual({ status: 'pending' })
    for (const status of ['submitted', 'invited', 'foo', '', undefined]) expect(pickSubmissionStatusPatch({ status }).error).toBeTruthy()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('POST /api/bid-invitations', () => {
  const body = { bid_package_id: 'P1', sub_email: ' New.Sub@Example.com ', company_name: 'Acme', trade: 'Electrical', sent_at: '2026-12-03T21:47:00.000Z' }

  test('company_name + trade in the body: 200, insert has only live keys, email lowercased, status invited', async () => {
    const r = await call(invites.POST, '/api/bid-invitations', 'POST', body)
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(true)
    expect(r.body.id).toBeTruthy()
    const ins = mockState.calls.filter(c => c.table === 'bid_invitations' && c.op === 'insert')
    expect(ins).toHaveLength(1)
    const p = ins[0].payload
    expect(onlyLive(p, LIVE_INV)).toBe(true)
    expect(p).not.toHaveProperty('company_name')
    expect(p).not.toHaveProperty('trade')
    expect(p.sub_email).toBe('new.sub@example.com')
    expect(p.status).toBe('invited')
    expect(p.bid_package_id).toBe('P1')
    expect(mockState.db.bid_invitations).toHaveLength(1)
    // Only the invitation table was written; no email table, no network.
    expect(tablesWritten()).toEqual(['bid_invitations'])
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('duplicate sub_email on the same package → 409 "already invited"', async () => {
    expect((await call(invites.POST, '/api/bid-invitations', 'POST', body)).status).toBe(200)
    const r = await call(invites.POST, '/api/bid-invitations', 'POST', { ...body, sub_email: 'NEW.SUB@example.com' })
    expect(r.status).toBe(409)
    expect(r.body.error).toMatch(/already invited/i)
    expect(mockState.db.bid_invitations).toHaveLength(1)
    // Same email on another package is fine.
    expect((await call(invites.POST, '/api/bid-invitations', 'POST', { ...body, bid_package_id: 'P2' })).status).toBe(200)
  })

  test('missing email / package → 400; unknown package → 404', async () => {
    expect((await call(invites.POST, '/api/bid-invitations', 'POST', { bid_package_id: 'P1', sub_email: ' ' })).status).toBe(400)
    expect((await call(invites.POST, '/api/bid-invitations', 'POST', { sub_email: 'a@x.com' })).status).toBe(400)
    expect((await call(invites.POST, '/api/bid-invitations', 'POST', { bid_package_id: 'NOPE', sub_email: 'a@x.com' })).status).toBe(404)
    expect(mockState.calls).toHaveLength(0)
  })

  test('super 403; unauthenticated gets the requirePM error; APM only on their package', async () => {
    as('super')
    expect((await call(invites.POST, '/api/bid-invitations', 'POST', body)).status).toBe(403)
    as(null)
    expect((await call(invites.POST, '/api/bid-invitations', 'POST', body)).status).toBe(401)
    as('subcontractor')
    expect((await call(invites.POST, '/api/bid-invitations', 'POST', body)).status).toBe(403)
    as('apm', 'apm2')
    expect((await call(invites.POST, '/api/bid-invitations', 'POST', body)).status).toBe(403)
    as('apm', 'apm1')
    expect((await call(invites.POST, '/api/bid-invitations', 'POST', { ...body, bid_package_id: 'P2' })).status).toBe(403)
    expect(mockState.calls).toHaveLength(0)
    expect((await call(invites.POST, '/api/bid-invitations', 'POST', body)).status).toBe(200)
    as('pm')
    expect((await call(invites.POST, '/api/bid-invitations', 'POST', { ...body, bid_package_id: 'P2' })).status).toBe(200)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('POST / PATCH /api/bid-submissions', () => {
  const body = { bid_package_id: 'P1', sub_email: 'Sub@X.com', company_name: 'Acme Electric', amount: 12500, trade: 'Electrical', notes: 'incl. permit' }

  test('trade in the body: 200, insert has company_name, amount, status pending, only live keys', async () => {
    const r = await call(quotes.POST, '/api/bid-submissions', 'POST', body)
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ ok: true })
    expect(r.body.id).toBeTruthy()
    const ins = mockState.calls.filter(c => c.table === 'bid_submissions' && c.op === 'insert')
    expect(ins).toHaveLength(1)
    const p = ins[0].payload
    expect(onlyLive(p, LIVE_SUB)).toBe(true)
    expect(p).not.toHaveProperty('trade')
    expect(p).toMatchObject({ bid_package_id: 'P1', sub_email: 'sub@x.com', company_name: 'Acme Electric', amount: 12500, status: 'pending', notes: 'incl. permit' })
    expect(tablesWritten()).toEqual(['bid_submissions'])
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('bad amount → 400, nothing written', async () => {
    expect((await call(quotes.POST, '/api/bid-submissions', 'POST', { ...body, amount: 'abc' })).status).toBe(400)
    expect(mockState.calls).toHaveLength(0)
  })

  test('PATCH award → awarded; submitted / foo rejected 400', async () => {
    mockState.db.bid_submissions.push({ id: 'S1', bid_package_id: 'P1', sub_email: 'a@x.com', amount: 10, status: 'pending' })
    let r = await call(quotes.PATCH, '/api/bid-submissions', 'PATCH', { id: 'S1', status: 'submitted' })
    expect(r.status).toBe(400)
    r = await call(quotes.PATCH, '/api/bid-submissions', 'PATCH', { id: 'S1', status: 'foo' })
    expect(r.status).toBe(400)
    expect(mockState.db.bid_submissions[0].status).toBe('pending')
    // 'submitted' is a valid invitation status, not a submission one.
    expect(BID_INVITATION_STATUS_VALUES).toContain('submitted')
    r = await call(quotes.PATCH, '/api/bid-submissions', 'PATCH', { id: 'S1', status: 'awarded', amount: 1 })
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ ok: true })
    const up = mockState.calls.filter(c => c.table === 'bid_submissions' && c.op === 'update')
    expect(up).toHaveLength(1)
    expect(up[0].payload).toStrictEqual({ status: 'awarded' })
    expect(up[0].ids).toEqual(['S1'])
    expect(mockState.db.bid_submissions[0]).toMatchObject({ status: 'awarded', amount: 10 })
    expect((await call(quotes.PATCH, '/api/bid-submissions', 'PATCH', { id: 'NOPE', status: 'awarded' })).status).toBe(404)
    expect((await call(quotes.PATCH, '/api/bid-submissions', 'PATCH', { status: 'awarded' })).status).toBe(400)
  })

  test('super 403 on POST and PATCH; unauthenticated refused; APM only on their package', async () => {
    mockState.db.bid_submissions.push(
      { id: 'S1', bid_package_id: 'P1', amount: 10, status: 'pending' },
      { id: 'S2', bid_package_id: 'P2', amount: 20, status: 'pending' },
    )
    as('super')
    expect((await call(quotes.POST, '/api/bid-submissions', 'POST', body)).status).toBe(403)
    expect((await call(quotes.PATCH, '/api/bid-submissions', 'PATCH', { id: 'S1', status: 'awarded' })).status).toBe(403)
    as(null)
    expect((await call(quotes.POST, '/api/bid-submissions', 'POST', body)).status).toBe(401)
    expect((await call(quotes.PATCH, '/api/bid-submissions', 'PATCH', { id: 'S1', status: 'awarded' })).status).toBe(401)
    as('apm', 'apm2')
    expect((await call(quotes.POST, '/api/bid-submissions', 'POST', body)).status).toBe(403)
    expect((await call(quotes.PATCH, '/api/bid-submissions', 'PATCH', { id: 'S1', status: 'awarded' })).status).toBe(403)
    as('apm', 'apm1')
    expect((await call(quotes.PATCH, '/api/bid-submissions', 'PATCH', { id: 'S2', status: 'awarded' })).status).toBe(403)
    expect(mockState.calls).toHaveLength(0)
    expect((await call(quotes.POST, '/api/bid-submissions', 'POST', body)).status).toBe(200)
    expect((await call(quotes.PATCH, '/api/bid-submissions', 'PATCH', { id: 'S1', status: 'awarded' })).status).toBe(200)
    expect(mockState.db.bid_submissions.find(s => s.id === 'S2').status).toBe('pending')
  })

  test('DB errors are surfaced, not swallowed', async () => {
    mockState.failWrite = { bid_submissions: { insert: 'boom' } }
    const r = await call(quotes.POST, '/api/bid-submissions', 'POST', body)
    expect(r.status).toBe(500)
    expect(r.body.error).toBe('boom')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('route sources: no email', () => {
  test.each(['app/api/bid-invitations/route.js', 'app/api/bid-submissions/route.js', 'lib/bid-record-columns.js'])('%s imports no mailer', f => {
    const src = read(f)
    expect(src).not.toMatch(/from ['"]resend['"]|require\(['"]resend['"]\)/)
    expect(src).not.toMatch(/lib\/email|send-email|invite-sub|notifyBidSubmitted|new Resend/)
    expect(src).not.toMatch(/\bfetch\(/)
  })

  test('the helper is pure (no DB, no env)', () => {
    const src = read('lib/bid-record-columns.js')
    expect(src).not.toMatch(/^import /m)
    expect(src).not.toMatch(/process\.env|supabase/)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('/bid/[id] page source', () => {
  const page = read('app/bid/[id]/page.js')
  const start = page.indexOf('function InvitationsSection(')
  const end = page.indexOf('\nfunction ', start + 1)
  const region = page.slice(start, end > start ? end : undefined)
  const fn = name => {
    const i = region.indexOf(`async function ${name}(`)
    const j = region.indexOf('\n  }\n', i)
    return region.slice(i, j)
  }

  test('InvitationsSection exists and its three writers use authFetch through saveBidRecord', () => {
    expect(start).toBeGreaterThan(-1)
    expect(fn('sendInvitation')).toMatch(/saveBidRecord\('\/api\/bid-invitations', 'POST'/)
    expect(fn('recordSubmission')).toMatch(/saveBidRecord\('\/api\/bid-submissions', 'POST'/)
    expect(fn('setSubmissionStatus')).toMatch(/saveBidRecord\('\/api\/bid-submissions', 'PATCH', \{ id: subId, status \}\)/)
    expect(fn('setSubmissionStatus')).toMatch(/if \(error\) \{ setErr\(error\); return \}/)
    const helper = page.slice(page.indexOf('async function saveBidRecord('), start)
    expect(helper).toMatch(/await authFetch\(url, \{ method/)
  })

  test('InvitationsSection no longer talks to bid_invitations / bid_submissions from the browser', () => {
    expect(region).not.toMatch(/from\(['"]bid_invitations['"]\)/)
    expect(region).not.toMatch(/from\(['"]bid_submissions['"]\)/)
    expect(page).not.toMatch(/from\(['"]bid_invitations['"]\)\.(insert|update|upsert|delete)/)
    expect(page).not.toMatch(/from\(['"]bid_submissions['"]\)\.(insert|update|upsert|delete)/)
  })

  test('Add Invitation / Record Quote / Award controls and the "not yet wired" note remain; no email send added', () => {
    expect(region).toMatch(/'Add Invitation'/)
    expect(region).toMatch(/'Record Quote'/)
    expect(region).toMatch(/>Award</)
    expect(region).toMatch(/Sending actual ITB emails from this portal is not yet wired\. Record the invitation here; send documents through your email client\./)
    expect(page).not.toMatch(/send-email|invite-sub|notifyBidSubmitted|lib\/email/)
  })

  test('/submit is left alone (out of scope; still client-writes — reported, not changed)', () => {
    expect(read('app/submit/page.js')).toMatch(/bid_submissions/)
  })
})
