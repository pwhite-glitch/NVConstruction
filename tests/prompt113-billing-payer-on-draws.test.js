/**
 * Prompt 113: draw requests follow each sub billing's "Owner pays / NV cuts check" choice.
 * - subBillingPaymentRoute(job, billing) honours billing.nv_cuts_check on owner-pays jobs.
 * - subBillingNetAmount nets retainage (cash-outlook rule for bad retainage).
 * - billing-entry PATCH saves nv_cuts_check as a boolean and logs who-pays changes.
 * - Job page / Admin dropdowns save through the API and show errors; draw panel per billing.
 * mock-db stands in for Supabase; nothing live.
 */
const fs = require('fs')
const path = require('path')
const { mockState, resetMockState } = require('./helpers/mock-db')

jest.mock('@supabase/supabase-js', () => require('./helpers/mock-db').supabaseModule)
jest.mock('../lib/server-auth', () => {
  const { mockState } = require('./helpers/mock-db')
  const PM = new Set(['principal', 'pm', 'apm', 'super', 'admin'])
  const SUB = new Set(['subcontractor', 'sub_estimator', 'sub_pm', 'sub_admin'])
  const unauth = () => ({ error: Response.json({ error: 'Unauthorized' }, { status: 401 }) })
  return {
    requireAuth: async () => mockState.auth || unauth(),
    requirePM: async () => (mockState.auth && PM.has(mockState.auth.role) ? mockState.auth : { error: Response.json({ error: 'Forbidden' }, { status: 403 }) }),
    isPM: r => PM.has(r),
    isSub: r => SUB.has(r),
  }
})
jest.mock('../lib/roles', () => ({ denyJob: jest.fn(async () => null), denyJobOf: jest.fn(async () => null) }))
jest.mock('resend', () => ({
  Resend: function Resend() { this.emails = { send: async () => ({ data: {}, error: null }) } },
}))

const roles = require('../lib/roles')
const billingEntry = require('../app/api/billing-entry/route')
const {
  CHECK_TO_VENDOR, REIMBURSEMENT, subBillingPaymentRoute, subBillingNetAmount, totalsByPaymentRoute,
} = require('../lib/payment-route')
const { billingPayerLockError, payerChangeNotAloneError, PAYER_DRAW_UNCONFIRMED_ERROR, PAYER_NOT_ALONE_ERROR } = require('../lib/billing-fields')

const OWNER_PAYS = { payment_type: 'owner_pays_direct' }
const NV_PAYS = { payment_type: 'nv_pays' }

describe('subBillingPaymentRoute(job, billing)', () => {
  test('owner-pays job + NV cuts check → reimbursement to NV', () => {
    expect(subBillingPaymentRoute(OWNER_PAYS, { nv_cuts_check: true })).toBe(REIMBURSEMENT)
  })
  test('owner-pays job + owner pays (false / null / missing) → check to vendor', () => {
    expect(subBillingPaymentRoute(OWNER_PAYS, { nv_cuts_check: false })).toBe(CHECK_TO_VENDOR)
    expect(subBillingPaymentRoute(OWNER_PAYS, { nv_cuts_check: null })).toBe(CHECK_TO_VENDOR)
    expect(subBillingPaymentRoute(OWNER_PAYS, {})).toBe(CHECK_TO_VENDOR)
  })
  test('NV-pays job → reimbursement either way', () => {
    expect(subBillingPaymentRoute(NV_PAYS, { nv_cuts_check: true })).toBe(REIMBURSEMENT)
    expect(subBillingPaymentRoute(NV_PAYS, { nv_cuts_check: false })).toBe(REIMBURSEMENT)
    expect(subBillingPaymentRoute({}, { nv_cuts_check: true })).toBe(REIMBURSEMENT)
  })
  test('job-only call is unchanged', () => {
    expect(subBillingPaymentRoute(OWNER_PAYS)).toBe(CHECK_TO_VENDOR)
    expect(subBillingPaymentRoute(NV_PAYS)).toBe(REIMBURSEMENT)
    expect(subBillingPaymentRoute({})).toBe(REIMBURSEMENT)
    expect(subBillingPaymentRoute(null)).toBe(REIMBURSEMENT)
  })
})

describe('subBillingNetAmount', () => {
  test('billed less retainage', () => {
    expect(subBillingNetAmount({ amount_billed: 1000, retainage_held: 100 })).toBe(900)
    expect(subBillingNetAmount({ amount_billed: '1234.56', retainage_held: '123.45' })).toBe(1111.11)
  })
  test('null retainage → billed', () => {
    expect(subBillingNetAmount({ amount_billed: 1000, retainage_held: null })).toBe(1000)
    expect(subBillingNetAmount({ amount_billed: 1000 })).toBe(1000)
  })
  test('negative or > billed retainage counts as 0', () => {
    expect(subBillingNetAmount({ amount_billed: 1000, retainage_held: -5 })).toBe(1000)
    expect(subBillingNetAmount({ amount_billed: 1000, retainage_held: 1000.02 })).toBe(1000)
    expect(subBillingNetAmount({ amount_billed: 1000, retainage_held: 1000 })).toBe(0) // full retainage is valid
  })
})

describe('draw subtotals', () => {
  test('two billings on an owner-pays job split by who pays, net of retainage', () => {
    const billings = [
      { amount_billed: 1000, retainage_held: 100, nv_cuts_check: false },
      { amount_billed: 500, retainage_held: 50, nv_cuts_check: true },
    ]
    const totals = totalsByPaymentRoute(billings.map(b => ({ route: subBillingPaymentRoute(OWNER_PAYS, b), amount: subBillingNetAmount(b) })))
    expect(totals).toEqual({ [CHECK_TO_VENDOR]: 900, [REIMBURSEMENT]: 450 })
  })
})

// ── billing-entry PATCH ──────────────────────────────────────────────────────
const J1 = 'job-1'
const BILL = {
  id: 'b1', job_id: J1, sub_id: 'u1', sub_email: 'me@acme.test', company_name: 'Acme Electric',
  status: 'approved', amount_billed: 1000, retainage_pct: 10, retainage_held: 100, billing_period: '2026-10-01',
  draw_request_id: null, paid_at: null, payment_amount: null, invoice_number: 'INV-1', nv_cuts_check: false,
  ready_to_pay: false, lien_waiver_sent_at: null, lien_waiver_signed_at: null, lien_waiver_signer_name: null, lien_waiver_signature: null,
  lien_waiver_amount: null, lien_waiver_through: null, lien_waiver_history: [],
}
function seed(bill = BILL, draws = []) {
  resetMockState({
    billing_submissions: [{ ...bill }],
    jobs: [{ id: J1, job_number: '100', project_name: 'Job One', payment_type: 'owner_pays_direct' }],
    profiles: [{ id: 'u1', full_name: 'Sam Sub' }, { id: 'pm1', full_name: 'Pat PM' }],
    change_log: [],
    draw_requests: draws,
  })
}
const json = body => new Request('http://x/api/billing-entry', {
  method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer t' }, body: JSON.stringify(body),
})
const asSub = () => { mockState.auth = { userId: 'u1', email: 'me@acme.test', role: 'subcontractor', error: null } }
const asPM = () => { mockState.auth = { userId: 'pm1', email: 'pm@nv.test', role: 'pm', error: null } }
const row = () => mockState.db.billing_submissions[0]
const patch = body => billingEntry.PATCH(json({ id: 'b1', ...body }))
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)) }
const payerLogs = () => mockState.db.change_log.filter(l => l.field_name === 'nv_cuts_check')
const billingUpdates = () => mockState.calls.filter(c => c.table === 'billing_submissions' && c.op === 'update')

beforeEach(() => { seed(); mockState.auth = null; roles.denyJob.mockClear() })

describe('billing-entry PATCH nv_cuts_check', () => {
  test('PM on the job toggles it → 200, saved as boolean, one change_log row', async () => {
    asPM()
    const res = await patch({ nv_cuts_check: true })
    expect(res.status).toBe(200)
    await flush()
    expect(row().nv_cuts_check).toBe(true)
    expect(roles.denyJob).toHaveBeenCalled()
    const logs = payerLogs()
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({ job_id: J1, entity_type: 'billing', entity_id: 'b1', old_value: 'Owner pays', new_value: 'NV cuts check', changed_by: 'pm1' })
    expect(logs[0].note).toBe('Who pays changed — Acme Electric')
  })

  test('string "false" is saved as a real false, not truthy', async () => {
    seed({ ...BILL, nv_cuts_check: true })
    asPM()
    expect((await patch({ nv_cuts_check: 'false' })).status).toBe(200)
    await flush()
    expect(row().nv_cuts_check).toBe(false)
    expect(payerLogs()[0]).toMatchObject({ old_value: 'NV cuts check', new_value: 'Owner pays' })
  })

  test('unchanged value → no log', async () => {
    asPM()
    expect((await patch({ nv_cuts_check: false })).status).toBe(200)
    await flush()
    expect(row().nv_cuts_check).toBe(false)
    expect(payerLogs()).toHaveLength(0)
  })

  test('PM not on the job → 403, nothing saved, no log', async () => {
    roles.denyJob.mockImplementationOnce(async () => Response.json({ error: 'Forbidden' }, { status: 403 }))
    asPM()
    const res = await patch({ nv_cuts_check: true })
    expect(res.status).toBe(403)
    await flush()
    expect(row().nv_cuts_check).toBe(false)
    expect(mockState.calls.filter(c => c.table === 'billing_submissions' && c.op === 'update')).toHaveLength(0)
    expect(payerLogs()).toHaveLength(0)
  })

  test('sub cannot set it (field dropped / refused as today)', async () => {
    seed({ ...BILL, status: 'pending' })
    asSub()
    const res = await patch({ nv_cuts_check: true })
    expect(res.status).toBe(400) // only nv_cuts_check sent → nothing to update
    await flush()
    expect(row().nv_cuts_check).toBe(false)
    expect(payerLogs()).toHaveLength(0)
    // On an approved billing the sub is refused outright.
    seed()
    asSub()
    expect((await patch({ nv_cuts_check: true })).status).toBe(422)
    expect(row().nv_cuts_check).toBe(false)
  })

  // prompt113 lock: was "allowed on a closed draw"; who pays is now locked once the draw closes.
  test('closed draw: payer change → 409, nothing written, no log', async () => {
    seed({ ...BILL, draw_request_id: 'd1' }, [{ id: 'd1', job_id: J1, status: 'closed', draw_number: 4 }])
    asPM()
    const res = await patch({ nv_cuts_check: true })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('Draw #4 is closed — who pays is locked. Reopen the draw to change it.')
    await flush()
    expect(row().nv_cuts_check).toBe(false)
    expect(billingUpdates()).toHaveLength(0)
    expect(payerLogs()).toHaveLength(0)
  })

  test('closed draw: a payer change refuses the whole PATCH, even with other fields', async () => {
    seed({ ...BILL, draw_request_id: 'd1' }, [{ id: 'd1', job_id: J1, status: 'closed', draw_number: 4 }])
    asPM()
    const res = await patch({ nv_cuts_check: true, notes: 'hello' })
    expect(res.status).toBe(409)
    expect(billingUpdates()).toHaveLength(0)
  })

  test('open draw: payer change → 200 and the log names the draw', async () => {
    seed({ ...BILL, draw_request_id: 'd1' }, [{ id: 'd1', job_id: J1, status: 'open', draw_number: 4 }])
    asPM()
    expect((await patch({ nv_cuts_check: true })).status).toBe(200)
    await flush()
    expect(row().nv_cuts_check).toBe(true)
    expect(row().draw_request_id).toBe('d1')
    expect(payerLogs()).toHaveLength(1)
    expect(payerLogs()[0].note).toBe('Who pays changed — Acme Electric (on Draw #4)')
  })

  test('no draw: payer change → 200 (unchanged behaviour)', async () => {
    asPM()
    expect((await patch({ nv_cuts_check: true })).status).toBe(200)
    expect(row().nv_cuts_check).toBe(true)
  })

  test('draw row missing → 409 (fail closed), nothing written', async () => {
    seed({ ...BILL, draw_request_id: 'gone' }, [])
    asPM()
    const res = await patch({ nv_cuts_check: true })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe(PAYER_DRAW_UNCONFIRMED_ERROR)
    expect(billingUpdates()).toHaveLength(0)
  })

  test('draw read error → 500, nothing written', async () => {
    seed({ ...BILL, draw_request_id: 'd1' }, [{ id: 'd1', job_id: J1, status: 'open', draw_number: 4 }])
    mockState.failSelect = { draw_requests: 'boom' }
    asPM()
    expect((await patch({ nv_cuts_check: true })).status).toBe(500)
    expect(billingUpdates()).toHaveLength(0)
    expect(row().nv_cuts_check).toBe(false)
  })

  test('pre-write re-check errors → 500, nothing written', async () => {
    seed({ ...BILL, draw_request_id: 'd1' }, [{ id: 'd1', job_id: J1, status: 'open', draw_number: 4 }])
    mockState.beforeSelect = (table, cols) => { if (table === 'draw_requests' && cols === 'id, status') mockState.failSelect = { draw_requests: 'boom' } }
    asPM()
    const res = await patch({ nv_cuts_check: true })
    expect(res.status).toBe(500)
    expect((await res.json()).error).toMatch(/Nothing was changed/)
    expect(billingUpdates()).toHaveLength(0)
  })

  test('draw closes between the pre-check and the write → 409, nothing written, no log', async () => {
    seed({ ...BILL, draw_request_id: 'd1' }, [{ id: 'd1', job_id: J1, status: 'open', draw_number: 4 }])
    // Closed right before the pre-write re-read (drawIsOpen selects 'id, status').
    mockState.beforeSelect = (table, cols) => { if (table === 'draw_requests' && cols === 'id, status') mockState.db.draw_requests[0].status = 'closed' }
    asPM()
    const res = await patch({ nv_cuts_check: true })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('Draw #4 is closed — who pays is locked. Reopen the draw to change it.')
    await flush()
    expect(billingUpdates()).toHaveLength(0)
    expect(row().nv_cuts_check).toBe(false)
    expect(payerLogs()).toHaveLength(0)
  })

  test('draw closes right after the write → who pays undone, 409, no log', async () => {
    seed({ ...BILL, draw_request_id: 'd1' }, [{ id: 'd1', job_id: J1, status: 'open', draw_number: 4 }])
    mockState.beforeWrite = table => { if (table === 'billing_submissions') mockState.db.draw_requests[0].status = 'closed' }
    asPM()
    const res = await patch({ nv_cuts_check: true })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/Draw #4 is closed — who pays is locked\..*undone/)
    await flush()
    const ups = billingUpdates()
    expect(ups).toHaveLength(2)
    expect(ups[1].payload).toEqual({ nv_cuts_check: false })
    expect(row().nv_cuts_check).toBe(false)
    expect(payerLogs()).toHaveLength(0)
  })

  test('after-write check errors → undone, 500', async () => {
    seed({ ...BILL, draw_request_id: 'd1' }, [{ id: 'd1', job_id: J1, status: 'open', draw_number: 4 }])
    let checks = 0
    mockState.beforeSelect = (table, cols) => { if (table === 'draw_requests' && cols === 'id, status' && ++checks === 2) mockState.failSelect = { draw_requests: 'boom' } }
    asPM()
    const res = await patch({ nv_cuts_check: true })
    expect(res.status).toBe(500)
    expect((await res.json()).error).toMatch(/undone/)
    await flush()
    expect(row().nv_cuts_check).toBe(false)
    expect(payerLogs()).toHaveLength(0)
  })

  test('closes after the write and the undo matches nothing → 409 "could not be undone automatically"', async () => {
    seed({ ...BILL, draw_request_id: 'd1' }, [{ id: 'd1', job_id: J1, status: 'open', draw_number: 4 }])
    let writes = 0
    mockState.beforeWrite = table => {
      if (table !== 'billing_submissions') return
      if (++writes === 1) mockState.db.draw_requests[0].status = 'closed'
      else row().nv_cuts_check = 'changed-elsewhere' // someone else changed it before our undo
    }
    asPM()
    const res = await patch({ nv_cuts_check: true })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/could not be undone automatically/)
    await flush()
    // The change that landed is logged, flagged as not undone.
    const logs = payerLogs()
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({ job_id: J1, entity_type: 'billing', entity_id: 'b1', old_value: 'Owner pays', new_value: 'NV cuts check', changed_by: 'pm1' })
    expect(logs[0].note).toBe('Who pays changed — Acme Electric (on Draw #4, closed during the change; could not be undone)')
  })

  test('open draw: payer + ready_to_pay in one save → 400, nothing written, no log', async () => {
    seed({ ...BILL, draw_request_id: 'd1' }, [{ id: 'd1', job_id: J1, status: 'open', draw_number: 4 }])
    asPM()
    const res = await patch({ nv_cuts_check: true, ready_to_pay: true })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe(PAYER_NOT_ALONE_ERROR)
    await flush()
    expect(billingUpdates()).toHaveLength(0)
    expect(row().nv_cuts_check).toBe(false)
    expect(row().ready_to_pay).toBe(false)
    expect(payerLogs()).toHaveLength(0)
  })

  test('open draw: same-value payer + other fields → not a change, 200', async () => {
    seed({ ...BILL, draw_request_id: 'd1' }, [{ id: 'd1', job_id: J1, status: 'open', draw_number: 4 }])
    asPM()
    expect((await patch({ nv_cuts_check: false, ready_to_pay: true })).status).toBe(200)
    await flush()
    expect(row().ready_to_pay).toBe(true)
  })

  test('no draw: payer + other fields in one save → 200 (mixed save still allowed)', async () => {
    asPM()
    expect((await patch({ nv_cuts_check: true, ready_to_pay: true, notes: 'hi' })).status).toBe(200)
    await flush()
    expect(row().nv_cuts_check).toBe(true)
    expect(row().ready_to_pay).toBe(true)
    expect(row().notes).toBe('hi')
    expect(payerLogs()).toHaveLength(1)
  })

  test('ready_to_pay alone on a closed draw → still 200 (other settlement fields unaffected)', async () => {
    seed({ ...BILL, draw_request_id: 'd1' }, [{ id: 'd1', job_id: J1, status: 'closed', draw_number: 4 }])
    asPM()
    expect((await patch({ ready_to_pay: true })).status).toBe(200)
    await flush()
    expect(row().ready_to_pay).toBe(true)
  })

  test('same-value nv_cuts_check on a closed draw → not blocked, no log', async () => {
    seed({ ...BILL, draw_request_id: 'd1', nv_cuts_check: true }, [{ id: 'd1', job_id: J1, status: 'closed', draw_number: 4 }])
    asPM()
    expect((await patch({ nv_cuts_check: 'true' })).status).toBe(200)
    await flush()
    expect(row().nv_cuts_check).toBe(true)
    expect(payerLogs()).toHaveLength(0)
  })
})

describe('billingPayerLockError', () => {
  const cur = { draw_request_id: 'd1', nv_cuts_check: false }
  test('no draw on the billing → null', () => {
    expect(billingPayerLockError({ draw_request_id: null, nv_cuts_check: false }, null, { nv_cuts_check: true })).toBeNull()
  })
  test('open draw → null', () => {
    expect(billingPayerLockError(cur, { id: 'd1', status: 'open', draw_number: 2 }, { nv_cuts_check: true })).toBeNull()
  })
  test('closed draw → 409 with the draw number', () => {
    expect(billingPayerLockError(cur, { id: 'd1', status: 'closed', draw_number: 2 }, { nv_cuts_check: true }))
      .toEqual({ status: 409, error: 'Draw #2 is closed — who pays is locked. Reopen the draw to change it.' })
  })
  test('missing draw row → 409 (fail closed)', () => {
    expect(billingPayerLockError(cur, null, { nv_cuts_check: true })).toEqual({ status: 409, error: PAYER_DRAW_UNCONFIRMED_ERROR })
  })
  test('same value / not sent → null', () => {
    expect(billingPayerLockError(cur, { id: 'd1', status: 'closed', draw_number: 2 }, { nv_cuts_check: false })).toBeNull()
    expect(billingPayerLockError(cur, { id: 'd1', status: 'closed', draw_number: 2 }, { ready_to_pay: true })).toBeNull()
  })
})

describe('payerChangeNotAloneError', () => {
  const cur = { draw_request_id: 'd1', nv_cuts_check: false }
  test('payer change alone on a draw → null (id ignored)', () => {
    expect(payerChangeNotAloneError(cur, { nv_cuts_check: true })).toBeNull()
    expect(payerChangeNotAloneError(cur, { id: 'b1', nv_cuts_check: true })).toBeNull()
  })
  test('payer change + another field on a draw → 400', () => {
    expect(payerChangeNotAloneError(cur, { nv_cuts_check: true, notes: 'x' })).toEqual({ status: 400, error: PAYER_NOT_ALONE_ERROR })
  })
  test('no draw, or same value → null', () => {
    expect(payerChangeNotAloneError({ draw_request_id: null, nv_cuts_check: false }, { nv_cuts_check: true, notes: 'x' })).toBeNull()
    expect(payerChangeNotAloneError(cur, { nv_cuts_check: false, notes: 'x' })).toBeNull()
  })
})

// ── Source checks ────────────────────────────────────────────────────────────
const src = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8')
const fnBody = (s, name) => {
  const i = s.indexOf(`async function ${name}(`)
  expect(i).toBeGreaterThan(-1)
  return s.slice(i, s.indexOf('\n  }\n', i))
}

describe('source checks', () => {
  const job = src('app/jobdetail/page.js')
  const admin = src('app/admin/page.js')

  test('job page toggleNvCutsCheck saves through billing-entry and alerts on error', () => {
    const body = fnBody(job, 'toggleNvCutsCheck')
    expect(body).toContain("'/api/billing-entry'")
    expect(body).toContain('nv_cuts_check: !current')
    expect(body).not.toContain('.update({ nv_cuts_check')
    expect(body).toContain("alert('Could not change who pays: ' + r.error)")
    expect(body).toMatch(/finally\s*\{[\s\S]*setTogglingNvCheck\(null\)[\s\S]*loadBillingForJob\(\)/)
  })

  // Rule: who pays changes only through PATCH /api/billing-entry.
  const PAYER_WRITE = /\.update\(\{\s*nv_cuts_check/
  const PAYER_WRITE_ALLOWLIST = {
    'app/api/billing-entry/route.js': 'the PATCH itself; its post-write undo writes nv_cuts_check back',
  }
  const payerWriteViolations = files => files.filter(f => !(f.rel in PAYER_WRITE_ALLOWLIST) && PAYER_WRITE.test(f.text)).map(f => f.rel)

  test('who pays is only written by /api/billing-entry', () => {
    const root = path.join(__dirname, '..')
    const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]))
    const files = walk(path.join(root, 'app')).filter(f => /\.(js|jsx)$/.test(f))
      .map(f => ({ rel: path.relative(root, f).split(path.sep).join('/'), text: fs.readFileSync(f, 'utf8') }))
    expect(files.some(f => f.rel === 'app/api/billing-entry/route.js')).toBe(true)
    expect(payerWriteViolations(files)).toEqual([])
    // The allowlisted route still holds the literal undo the exemption is for.
    expect(src('app/api/billing-entry/route.js')).toContain('.update({ nv_cuts_check: !!current.nv_cuts_check })')
  })

  test('payer-write guard matcher: allowlisted route passes, the same write elsewhere fails', () => {
    const write = "await supabase.from('billing_submissions').update({ nv_cuts_check: true }).eq('id', id)"
    expect(payerWriteViolations([{ rel: 'app/api/billing-entry/route.js', text: write }])).toEqual([])
    expect(payerWriteViolations([{ rel: 'app/jobdetail/page.js', text: write }])).toEqual(['app/jobdetail/page.js'])
    expect(payerWriteViolations([{ rel: 'app/x.js', text: '.update({\n  nv_cuts_check: v })' }])).toEqual(['app/x.js'])
    expect(payerWriteViolations([{ rel: 'app/x.js', text: ".update({ notes: 'x' })" }])).toEqual([])
  })

  test('job page who-pays dropdown is disabled once the draw is closed (fail closed when not loaded)', () => {
    expect(job).toContain('disabled={togglingNvCheck === b.id || payerLocked}')
    expect(job).toContain("'Draw is closed — payer locked'")
    expect(job).toContain(`"Can't confirm the draw is open — payer locked"`)
    expect(job).toMatch(/cursor: payerLocked \? 'not-allowed'/)
    expect(job).toMatch(/opacity: payerLocked \? 0\.6/)
    expect(fnBody(job, 'toggleNvCutsCheck')).toMatch(/if \(payerLockReason\([^\n]*\)\) return/)
  })

  test('admin toggleNvCutsCheck checks the response', () => {
    const body = fnBody(admin, 'toggleNvCutsCheck')
    expect(body).toContain('if (!res.ok)')
    expect(body).toContain('Could not change who pays: ')
  })

  test('draw panel routes and totals each billing on its own, net of retainage', () => {
    expect(job).not.toMatch(/subBillingPaymentRoute\(job\)/)
    expect(job).not.toContain('billingRoute')
    expect(job).toContain('route: subBillingPaymentRoute(job, b), amount: subBillingNetAmount(b)')
    expect(job).toContain('{payTag(subBillingPaymentRoute(job, b))}')
    expect(job).toContain('Sub billings count once approved, net of retainage.')
    expect(job).toMatch(/less \$\{ret\.toLocaleString\(\)\} retainage/)
  })
})
