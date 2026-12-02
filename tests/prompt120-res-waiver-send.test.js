/**
 * Prompt 120: residential "Send waiver" finds a recipient and can email the sub.
 *
 * - lib/billing-recipient.js resolveWaiverRecipient: sub_email → auth / invite_email →
 *   subcontract → profile → Sub Directory → company; ambiguous → no guess; never profiles.email.
 * - sendLienWaiver + POST /api/lien-waiver: preview (no send, no writes), real send (mocked
 *   Resend) stamps lien_waiver_sent_at and a blank sub_email.
 * - billing-entry approve uses the same resolver; "no email on file" still saves the approval.
 * - Residential page: Send waiver on the Billing tab, prompt for a missing email.
 * All data is in memory (tests/helpers/mock-db.js). Resend is always mocked; nothing is sent.
 * Addresses below are made-up *.test fixtures, not real vendor addresses.
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const { mockState, resetMockState } = require('./helpers/mock-db')

jest.mock('@supabase/supabase-js', () => require('./helpers/mock-db').supabaseModule)
jest.mock('resend', () => ({
  Resend: function () {
    const { mockState } = require('./helpers/mock-db')
    this.emails = { send: async msg => { (mockState.emails = mockState.emails || []).push(msg); return mockState.resendFail ? { error: { message: 'fail' } } : { data: { id: 'e1' }, error: null } } }
  },
}))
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

const { resolveWaiverRecipient, directoryEmailFor, looksLikeEmail } = require('../lib/billing-recipient')
const { sendLienWaiver } = require('../lib/lien-waiver')
const { PM_INSERT_FIELDS, PM_PATCH_FIELDS } = require('../lib/billing-fields')
const db = require('./helpers/mock-db').supabaseModule.createClient()
const waiverRoute = require('../app/api/lien-waiver/route')
const billing = require('../app/api/billing-entry/route')

const ROOT = path.join(__dirname, '..')
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const req = (url, method, body) => new Request(`http://x${url}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const row = (t, id) => mockState.db[t].find(r => r.id === id)

const SMELLEY = 'office@smelley.test'
const ONTIME = 'leah@ontime.test'
const MGPAINT = 'mg@mgpaint.test'
// No auth users unless a test says so (the shared mock invents one for every id).
const noAuth = { getUserById: async () => ({ data: { user: null }, error: { message: 'User not found' } }) }

function seed() {
  resetMockState({
    jobs: [{ id: 'J1', job_number: '7554', project_name: 'Stanley House', job_type: 'residential' }, { id: 'J2', job_number: 'R-101', project_name: 'NoLo Lot 2', job_type: 'residential' }],
    pm_job_assignments: [{ id: 'pa1', job_id: 'J1', user_id: 'pm1' }, { id: 'pa2', job_id: 'J2', user_id: 'pm1' }],
    billing_submissions: [
      // Stanley House shape: office-entered, no sub_id, no sub_email, approved, waiver not sent.
      { id: 'stanley', job_id: 'J1', status: 'approved', amount_billed: 70000, company_name: 'Mike S Smelley', sub_id: null, sub_email: null, contact_name: null, lien_waiver_sent_at: null, lien_waiver_signed_at: null },
      // On Time shape: sub_id set, sub_email blank.
      { id: 'ontime', job_id: 'J2', status: 'approved', amount_billed: 14576.97, company_name: 'On Time Plumbing LLC', sub_id: 'leah', sub_email: '', lien_waiver_sent_at: null, lien_waiver_signed_at: null },
      // MG Paint with a trailing space.
      { id: 'mg', job_id: 'J2', status: 'approved', amount_billed: 12800, company_name: 'MG Paint ', sub_id: null, sub_email: null, lien_waiver_sent_at: null, lien_waiver_signed_at: null },
      { id: 'pend', job_id: 'J1', status: 'pending', amount_billed: 10, company_name: 'Mike S Smelley', sub_id: null, sub_email: null, lien_waiver_sent_at: null },
      { id: 'rej', job_id: 'J1', status: 'rejected', amount_billed: 10, company_name: 'Mike S Smelley', sub_id: null, sub_email: null, lien_waiver_sent_at: null },
      { id: 'nomail', job_id: 'J1', status: 'approved', amount_billed: 5, company_name: 'No Mail', sub_id: null, sub_email: null, lien_waiver_sent_at: null },
    ],
    subcontracts: [{ id: 'c1', job_id: 'J1', vendor_name: 'Mike S Smelley', sub_id: null, company_id: null }],
    sub_directory: [
      { id: 'd1', company_name: 'Mike S Smelley', contact_name: 'Davis Smelley', email: SMELLEY, status: 'approved', profile_id: null },
      { id: 'd2', company_name: 'MG Paint ', email: MGPAINT, status: 'approved' },
      { id: 'd3', company_name: 'On Time Plumbing LLC', email: ONTIME, status: 'approved' },
    ],
    profiles: [
      { id: 'davis', full_name: 'Davis Smelley', role: 'subcontractor', company_name: 'Mike S Smelley', company_id: 'co_s', invite_email: SMELLEY.toUpperCase() },
      { id: 'leah', full_name: 'Leah', role: 'subcontractor', company_name: 'On Time Plumbing LLC', company_id: 'co_o', invite_email: ONTIME },
    ],
    companies: [{ id: 'co_s', name: 'Mike S Smelley', email: '' }, { id: 'co_mg', name: 'MG Paint', email: MGPAINT }],
    job_assignments: [{ id: 'ja1', job_id: 'J1', company_id: 'co_s', sub_id: null, sub_email: '' }],
  })
  // public.profiles has no email column: any select naming it fails like PostgREST.
  mockState.missingSelectCols = { profiles: ['email'] }
  mockState.auth = { userId: 'pm1', role: 'pm', email: 'pm1@x.test', error: null }
  mockState.emails = []
  mockState.resendFail = false
}
beforeEach(seed)

const sub = id => ({ ...row('billing_submissions', id) })

// ── Resolver ─────────────────────────────────────────────────────────────────
describe('resolveWaiverRecipient', () => {
  test('Stanley-shaped billing (no sub_id, no sub_email) → the unique profile / directory address', async () => {
    const r = await resolveWaiverRecipient(db, sub('stanley'), { authAdmin: noAuth })
    expect(r.email.toLowerCase()).toBe(SMELLEY)
    expect(['profile', 'directory']).toContain(r.source)
  })
  test('directory alone (no profile) also resolves, source directory', async () => {
    mockState.db.profiles = []
    expect(await resolveWaiverRecipient(db, sub('stanley'), { authAdmin: noAuth })).toEqual({ email: SMELLEY, source: 'directory' })
  })
  test('trailing-space "MG Paint " matches "MG Paint" (sameCompany)', async () => {
    const r = await resolveWaiverRecipient(db, sub('mg'), { authAdmin: noAuth })
    expect(r).toEqual({ email: MGPAINT, source: 'directory' })
    // and the billing without the space finds the directory row that has one
    expect((await resolveWaiverRecipient(db, { ...sub('mg'), company_name: 'MG Paint' }, { authAdmin: noAuth })).email).toBe(MGPAINT)
  })
  test('On Time shape: sub_id set, sub_email blank → auth email, else invite_email; profiles without an email column never throw', async () => {
    const auth = { getUserById: async id => ({ data: { user: { id, email: 'login@ontime.test' } }, error: null }) }
    expect(await resolveWaiverRecipient(db, sub('ontime'), { authAdmin: auth })).toEqual({ email: 'login@ontime.test', source: 'auth' })
    expect(await resolveWaiverRecipient(db, sub('ontime'), { authAdmin: noAuth })).toEqual({ email: ONTIME, source: 'invite_email' })
    const throwing = { getUserById: async () => { throw new Error('network') } }
    expect(await resolveWaiverRecipient(db, sub('ontime'), { authAdmin: throwing })).toEqual({ email: ONTIME, source: 'invite_email' })
  })
  test('never selects profiles.email (every profiles select is recorded)', async () => {
    const seen = []
    const spyDb = { ...db, from: t => { const q = db.from(t); const sel = q.select; q.select = (c, o) => { if (t === 'profiles') seen.push(c); return sel(c, o) }; return q } }
    await resolveWaiverRecipient(spyDb, sub('stanley'), { authAdmin: noAuth })
    await resolveWaiverRecipient(spyDb, sub('ontime'), { authAdmin: noAuth })
    expect(seen.length).toBeGreaterThan(0)
    for (const cols of seen) expect(cols.replace(/\b\w+_email\b/g, '')).not.toMatch(/(^|[^\w])email\b/)
  })
  test('stored sub_email wins over directory / profile', async () => {
    const r = await resolveWaiverRecipient(db, { ...sub('stanley'), sub_email: '  saved@smelley.test ' }, { authAdmin: noAuth })
    expect(r).toEqual({ email: 'saved@smelley.test', source: 'sub_email' })
  })
  test('subcontract sub_id is used when the billing has none', async () => {
    row('subcontracts', 'c1').sub_id = 'davis'
    const auth = { getUserById: async id => ({ data: { user: id === 'davis' ? { id, email: 'davis-login@smelley.test' } : null }, error: null }) }
    expect(await resolveWaiverRecipient(db, sub('stanley'), { authAdmin: auth })).toEqual({ email: 'davis-login@smelley.test', source: 'subcontract' })
  })
  test('two different emails at the same step → no email, no guess', async () => {
    mockState.db.profiles.push({ id: 'other', company_name: 'Mike S Smelley, LLC', invite_email: 'someone-else@smelley.test' })
    const r = await resolveWaiverRecipient(db, sub('stanley'), { authAdmin: noAuth })
    expect(r).toMatchObject({ email: null, source: null, ambiguous: 'profile' })
    mockState.db.profiles = []
    mockState.db.sub_directory.push({ id: 'd9', company_name: 'Mike S. Smelley', email: 'two@smelley.test' })
    expect(await resolveWaiverRecipient(db, sub('stanley'), { authAdmin: noAuth })).toMatchObject({ email: null, ambiguous: 'directory' })
  })
  test('same address twice (case / spaces differ) is not a conflict', async () => {
    mockState.db.sub_directory.push({ id: 'd9', company_name: 'Mike S Smelley', email: ` ${SMELLEY.toUpperCase()} ` })
    mockState.db.profiles = []
    expect((await resolveWaiverRecipient(db, sub('stanley'), { authAdmin: noAuth })).email).toBe(SMELLEY)
  })
  test('companies.email is the last step', async () => {
    mockState.db.sub_directory = []
    mockState.db.profiles = []
    expect(await resolveWaiverRecipient(db, { ...sub('mg') }, { authAdmin: noAuth })).toEqual({ email: MGPAINT, source: 'company' })
  })
  test('nothing anywhere → { email: null, source: null }', async () => {
    expect(await resolveWaiverRecipient(db, sub('nomail'), { authAdmin: noAuth })).toEqual({ email: null, source: null })
  })
  test('client pre-fill helper: unique directory email or blank', () => {
    expect(directoryEmailFor(mockState.db.sub_directory, 'MG Paint')).toBe(MGPAINT)
    expect(directoryEmailFor([...mockState.db.sub_directory, { company_name: 'MG Paint', email: 'x@y.test' }], 'MG Paint')).toBe('')
    expect(directoryEmailFor(mockState.db.sub_directory, 'Nobody')).toBe('')
    expect(looksLikeEmail('a@b.co')).toBe(true)
    expect(looksLikeEmail('not an email')).toBe(false)
  })
})

// ── sendLienWaiver (fake Resend passed in) ───────────────────────────────────
describe('sendLienWaiver', () => {
  const fakeResend = () => ({ emails: { send: jest.fn(async () => ({ data: { id: 'x' }, error: null })) } })

  test.each(['pend', 'rej'])('%s billing is refused before any lookup or send', async id => {
    const resend = fakeResend()
    const out = await sendLienWaiver({ db, resend, submissionId: id, authAdmin: noAuth })
    expect(out).toMatchObject({ ok: false, status: 422, error: 'Only an approved billing gets a lien waiver.' })
    expect(resend.emails.send).not.toHaveBeenCalled()
  })
  test('preview: recipient + source, no email, no sent stamp, no sub_email write', async () => {
    const resend = fakeResend()
    const out = await sendLienWaiver({ db, resend, submissionId: 'stanley', preview: true, resendRequested: true, authAdmin: noAuth })
    expect(out).toMatchObject({ ok: true, preview: true, source: expect.stringMatching(/^(profile|directory)$/) })
    expect(out.recipient.toLowerCase()).toBe(SMELLEY)
    expect(resend.emails.send).not.toHaveBeenCalled()
    expect(row('billing_submissions', 'stanley')).toMatchObject({ lien_waiver_sent_at: null, sub_email: null })
    expect(mockState.calls.filter(c => c.op !== 'select')).toEqual([])
  })
  test('real send (mocked Resend): emails the resolved address, stamps sent_at and the blank sub_email', async () => {
    const resend = fakeResend()
    const out = await sendLienWaiver({ db, resend, submissionId: 'stanley', resendRequested: true, authAdmin: noAuth })
    expect(out).toMatchObject({ ok: true, sent_at: expect.any(String) })
    expect(resend.emails.send).toHaveBeenCalledTimes(1)
    expect(resend.emails.send.mock.calls[0][0].to.toLowerCase()).toBe(SMELLEY)
    const r = row('billing_submissions', 'stanley')
    expect(r.lien_waiver_sent_at).toEqual(expect.any(String))
    expect(r.sub_email.toLowerCase()).toBe(SMELLEY)
    expect(r.sub_id).toBeNull() // never backfilled
  })
  test('a saved sub_email is never overwritten', async () => {
    row('billing_submissions', 'stanley').sub_email = 'kept@smelley.test'
    const resend = fakeResend()
    await sendLienWaiver({ db, resend, submissionId: 'stanley', authAdmin: noAuth })
    expect(resend.emails.send.mock.calls[0][0].to).toBe('kept@smelley.test')
    expect(row('billing_submissions', 'stanley').sub_email).toBe('kept@smelley.test')
    expect(mockState.calls.filter(c => c.op === 'update' && 'sub_email' in (c.payload || {}))).toEqual([])
  })
  test('email failure: no sub_email stamp, waiver stays not sent', async () => {
    const resend = { emails: { send: jest.fn(async () => ({ error: { message: 'boom' } })) } }
    const out = await sendLienWaiver({ db, resend, submissionId: 'stanley', authAdmin: noAuth })
    expect(out.ok).toBe(false)
    expect(row('billing_submissions', 'stanley')).toMatchObject({ lien_waiver_sent_at: null, sub_email: null })
  })
  test('no recipient → 400 no_recipient, nothing sent or written', async () => {
    const resend = fakeResend()
    const out = await sendLienWaiver({ db, resend, submissionId: 'nomail', resendRequested: true, authAdmin: noAuth })
    expect(out).toMatchObject({ ok: false, status: 400, code: 'no_recipient', error: expect.stringMatching(/No email on file/) })
    expect(resend.emails.send).not.toHaveBeenCalled()
    expect(mockState.calls.filter(c => c.op !== 'select')).toEqual([])
  })
})

// ── POST /api/lien-waiver ────────────────────────────────────────────────────
describe('POST /api/lien-waiver (mocked Resend)', () => {
  const send = body => waiverRoute.POST(req('/api/lien-waiver', 'POST', body))

  test('preview: true → ok, recipient, source; Resend not called; nothing written', async () => {
    mockState.db.profiles = mockState.db.profiles.filter(p => p.id !== 'davis')
    const res = await send({ submission_id: 'stanley', preview: true })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, preview: true, recipient: SMELLEY, source: 'directory' })
    expect(mockState.emails).toHaveLength(0)
    expect(row('billing_submissions', 'stanley')).toMatchObject({ lien_waiver_sent_at: null, sub_email: null })
    expect(mockState.calls.filter(c => c.op !== 'select')).toEqual([])
  })
  test('preview: true + resend: true still never sends', async () => {
    const out = await (await send({ submission_id: 'stanley', preview: true, resend: true })).json()
    expect(out).toMatchObject({ ok: true, preview: true })
    expect(mockState.emails).toHaveLength(0)
    expect(row('billing_submissions', 'stanley').lien_waiver_sent_at).toBeNull()
  })
  test('preview on an already-sent waiver still reports the recipient (no skip, no send)', async () => {
    row('billing_submissions', 'ontime').lien_waiver_sent_at = '2026-11-01T00:00:00Z'
    const out = await (await send({ submission_id: 'ontime', preview: true })).json()
    expect(out).toMatchObject({ ok: true, preview: true, recipient: expect.any(String), source: expect.stringMatching(/^(auth|invite_email)$/) })
    expect(mockState.emails).toHaveLength(0)
    expect(row('billing_submissions', 'ontime').lien_waiver_sent_at).toBe('2026-11-01T00:00:00Z')
  })
  test('preview with no recipient → 400 with a clear error, no send, no writes', async () => {
    const res = await send({ submission_id: 'nomail', preview: true })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: 'no_recipient', error: expect.stringMatching(/No email on file/) })
    expect(mockState.emails).toHaveLength(0)
    expect(mockState.calls.filter(c => c.op !== 'select')).toEqual([])
  })
  test('preview still checks job access (unassigned PM → 403)', async () => {
    mockState.db.pm_job_assignments = []
    expect((await send({ submission_id: 'stanley', preview: true })).status).toBe(403)
  })
  test('Send / Resend (mocked Resend): emails the resolved address, stamps sent_at + sub_email', async () => {
    mockState.db.profiles = mockState.db.profiles.filter(p => p.id !== 'davis')
    const res = await send({ submission_id: 'stanley', resend: true })
    expect(res.status).toBe(200)
    expect(mockState.emails.map(e => e.to)).toEqual([SMELLEY])
    expect(row('billing_submissions', 'stanley')).toMatchObject({ sub_email: SMELLEY, lien_waiver_sent_at: expect.any(String), sub_id: null })
  })
})

// ── billing-entry: approve + approval email use the same resolver ────────────
describe('billing-entry approve uses the shared resolver', () => {
  const patch = body => billing.PATCH(req('/api/billing-entry', 'PATCH', body))
  const create = body => billing.POST(req('/api/billing-entry', 'POST', body))

  test('Stanley-shaped office bill: approval email + waiver reach the directory address', async () => {
    mockState.db.profiles = []
    row('billing_submissions', 'stanley').status = 'pending'
    const out = await (await patch({ id: 'stanley', status: 'approved' })).json()
    expect(out).toMatchObject({ ok: true, emailError: null, waiverSent: true, waiverError: null })
    expect(mockState.emails.map(e => `${e.to}|${e.subject}`)).toEqual([
      expect.stringMatching(new RegExp(`^${SMELLEY.replace('.', '\\.')}\\|Billing approved`)),
      expect.stringMatching(new RegExp(`^${SMELLEY.replace('.', '\\.')}\\|Lien Waiver Required`)),
    ])
    expect(row('billing_submissions', 'stanley')).toMatchObject({ status: 'approved', sub_email: SMELLEY, sub_id: null })
  })
  test('no email anywhere: approval still saves, waiverError reported, waiver stays NOT SENT', async () => {
    row('billing_submissions', 'nomail').status = 'pending'
    const res = await patch({ id: 'nomail', status: 'approved' })
    expect(res.status).toBe(200)
    const out = await res.json()
    expect(out.waiverError).toMatch(/No email on file/)
    expect(out.waiverError).toMatch(/Send waiver/)
    expect(row('billing_submissions', 'nomail')).toMatchObject({ status: 'approved', lien_waiver_sent_at: null })
    expect(mockState.emails).toHaveLength(0)
  })
  test('PATCH sub_email alone saves it (trimmed); a bad address is refused', async () => {
    expect((await patch({ id: 'nomail', sub_email: '  ap@nomail.test ' })).status).toBe(200)
    expect(row('billing_submissions', 'nomail').sub_email).toBe('ap@nomail.test')
    expect((await patch({ id: 'nomail', sub_email: 'nope' })).status).toBe(400)
    expect(row('billing_submissions', 'nomail').sub_email).toBe('ap@nomail.test')
  })
  test('office POST keeps sub_email', async () => {
    expect((await create({ job_id: 'J1', company_name: 'Mike S Smelley', amount_billed: 1, status: 'pending', sub_email: SMELLEY })).status).toBe(200)
    expect(mockState.db.billing_submissions.at(-1)).toMatchObject({ company_name: 'Mike S Smelley', sub_email: SMELLEY })
  })
})

describe('lib/billing-fields: PM may write sub_email', () => {
  test('sub_email is in PM_INSERT_FIELDS and PM_PATCH_FIELDS', () => {
    expect(PM_INSERT_FIELDS.has('sub_email')).toBe(true)
    expect(PM_PATCH_FIELDS.has('sub_email')).toBe(true)
  })
})

// ── Source: never profiles.email (modelled on tests/bot-routes.test.js) ──────
describe('waiver send path never selects or writes profiles.email', () => {
  const files = ['lib/lien-waiver.js', 'lib/billing-recipient.js', 'app/api/lien-waiver/route.js']
  const hasEmail = text => /(^|[^\w])email\b/.test(text.replace(/\b\w+_email\b/g, ''))
  test.each(files)('%s', rel => {
    const src = read(rel)
    const selects = [...src.matchAll(/from\(['"]profiles['"]\)\s*\.select\(\s*['"`]([^'"`]*)['"`]/g)].map(m => m[1])
    const writes = [...src.matchAll(/from\(['"]profiles['"]\)\s*\.(?:upsert|insert|update)\(\s*\{([\s\S]*?)\}/g)].map(m => m[1])
    expect([...selects, ...writes].filter(hasEmail)).toEqual([])
  })
  test('billing-recipient.js reads profiles only for invite_email', () => {
    const selects = [...read('lib/billing-recipient.js').matchAll(/from\('profiles'\)\.select\('([^']*)'\)/g)].map(m => m[1])
    expect(selects.length).toBeGreaterThan(0)
    for (const s of selects) expect(s).toMatch(/invite_email/)
  })
})

// ── Residential page (source text) ───────────────────────────────────────────
describe('residential page: Send waiver on Billing, prompt for a missing email', () => {
  const src = read('app/residentialjobdetail/page.js')
  const billingTab = src.slice(src.indexOf('Sub Billing Submissions ('), src.indexOf('Approved billing total'))
  const waiverTab = src.slice(src.indexOf('Waivers on approved sub billings'), src.indexOf('Manual waiver log ('))
  const sendFn = src.slice(src.indexOf('async function sendWaiver(b)'), src.indexOf('async function deleteBilling'))

  test('Billing tab: Send waiver / Resend for approved, unsigned bills, office only, calls sendWaiver', () => {
    expect(billingTab).toMatch(/\{b\.status === 'approved' && !b\.lien_waiver_signed_at && isOffice && \(\s*<button[^>]*onClick=\{\(\) => sendWaiver\(b\)\}/)
    expect(billingTab).toMatch(/b\.lien_waiver_sent_at \? 'Resend' : 'Send waiver'/)
    expect(billingTab).toMatch(/No waiver yet/)
  })
  test('Lien Waivers tab still has Send waiver', () => {
    expect(waiverTab).toMatch(/!b\.lien_waiver_signed_at && isOffice && \(\s*<button[^>]*onClick=\{\(\) => sendWaiver\(b\)\}/)
    expect(waiverTab).toMatch(/'Send waiver'/)
  })
  test('missing email prompts, validates, saves sub_email, then sends; cancel sends nothing', () => {
    expect(sendFn).toMatch(/r\.data\?\.code === 'no_recipient'/)
    expect(sendFn).toMatch(/window\.prompt\(/)
    expect(sendFn).toMatch(/if \(typed == null\) \{[^}]*return \}/)
    expect(sendFn).toMatch(/looksLikeEmail\(email\)/)
    expect(sendFn).toMatch(/api\('\/api\/billing-entry', jsonOpts\('PATCH', \{ id: b\.id, sub_email: email \}\)\)/)
    expect(sendFn).toMatch(/api\('\/api\/lien-waiver', jsonOpts\('POST', \{ submission_id: b\.id, resend: true \}\)\)/)
    expect(sendFn).not.toMatch(/preview/)
  })
  test('office billing form sends an optional, pre-filled sub_email', () => {
    expect(src).toMatch(/sub_email: billingForm\.sub_email\?\.trim\(\) \|\| null/)
    expect(src).toMatch(/sub_email: directoryEmailFor\(subDirectory, c\?\.vendor_name \|\| f\.company_name\) \|\| f\.sub_email/)
    expect(src).toMatch(/Sub email \(optional, for the lien waiver\)/)
  })
  test('scope check: no unbound identifiers on the residential page', () => {
    const out = JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'helpers', 'scope-check.js'), path.join(ROOT, 'app/residentialjobdetail/page.js')], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }))
    expect(out.ok).toBe(true)
    expect(out.hits).toEqual([])
  })
})
