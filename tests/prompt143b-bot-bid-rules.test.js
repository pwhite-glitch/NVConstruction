/**
 * Prompt 143b: pure validator tests for lib/bot-bid-rules.js (no DB, no network, no email).
 */
import { describe, test, expect } from '@jest/globals'

process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'http://localhost:54321'
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'service'

const R = require('../lib/bot-bid-rules')
const { leveledTotal, entryMap, levelingSubs } = require('../lib/bid-leveling')

const PID = 'P1'
const UUID = '11111111-2222-4333-8444-555555555555'

describe('quoteTotal / tax note (test 13)', () => {
  test('subtotal 10000 + tax 825 → 10825; amount alone; both → error; negatives → error', () => {
    expect(R.quoteTotal({ subtotal: 10000, tax: 825 })).toEqual({ amount: 10825, subtotal: 10000, tax: 825, split: true })
    expect(R.quoteTotal({ subtotal: '999.995' })).toEqual({ amount: 1000, subtotal: 1000, tax: 0, split: true })
    expect(R.quoteTotal({ amount: 5000 })).toEqual({ amount: 5000, split: false })
    expect(R.quoteTotal({ amount: 5000, tax: 1 }).error).toMatch(/not both/)
    expect(R.quoteTotal({ amount: 5000, subtotal: 1 }).error).toMatch(/not both/)
    expect(R.quoteTotal({ subtotal: 100, tax: -1 }).error).toMatch(/tax must be >= 0/)
    expect(R.quoteTotal({ amount: -1 }).error).toMatch(/amount must be >= 0/)
    expect(R.quoteTotal({ amount: 'abc' }).error).toMatch(/number/)
    expect(R.quoteTotal({ amount: Infinity }).error).toMatch(/number/)
    expect(R.quoteTotal({ amount: true }).error).toMatch(/number/)
    expect(R.quoteTotal({ tax: 5 }).error).toMatch(/tax needs subtotal/)
    expect(R.quoteTotal({}).error).toMatch(/required/)
    expect(R.quoteTotal({}, { required: false })).toEqual({ none: true })
  })

  test('taxNoteLine and replaceTaxNote (never two lines)', () => {
    const line = R.taxNoteLine({ subtotal: 10000, tax: 825, amount: 10825 })
    expect(line).toBe('Subtotal $10,000.00 + tax $825.00 = $10,825.00')
    expect(R.replaceTaxNote(null, line)).toBe(line)
    expect(R.replaceTaxNote('Includes demo', line)).toBe(`${line}\nIncludes demo`)
    const again = R.replaceTaxNote(`${line}\nIncludes demo`, 'Subtotal $1.00 + tax $0.00 = $1.00')
    expect(again).toBe('Subtotal $1.00 + tax $0.00 = $1.00\nIncludes demo')
    expect(again.split('\n').filter(l => l.startsWith('Subtotal'))).toHaveLength(1)
  })
})

describe('Bid Leveling compares against the stored amount (test 14)', () => {
  test('vs bid uses submission.amount = 10825 (tax included)', () => {
    const { row } = R.validateSubmissionCreate({ bid_package_id: PID, company_name: 'Acme', subtotal: 10000, tax: 825 })
    expect(row.amount).toBe(10825)
    const sub = { id: 'S1', ...row }
    const items = [{ id: 'I1' }, { id: 'I2' }]
    const map = entryMap([
      { bid_submission_id: 'S1', bid_scope_item_id: 'I1', amount: 6000, included: true },
      { bid_submission_id: 'S1', bid_scope_item_id: 'I2', amount: 4000, included: true },
    ])
    const leveled = leveledTotal(sub, items, map)
    expect(leveled).toBe(10000)
    expect(R.storedQuoteAmount(sub)).toBe(10825)
    expect(R.storedQuoteAmount(sub) - leveled).toBe(825)
    expect(levelingSubs([sub])).toEqual([sub])
  })
})

describe('packages', () => {
  test('create: title required ≤200, due_date real date, server-owned fields refused', () => {
    expect(R.validatePackageCreate({ title: '  Roofing  ', due_date: '2027-02-28', job_id: 'J1' })).toEqual({ row: { title: 'Roofing', due_date: '2027-02-28', job_id: 'J1' } })
    expect(R.validatePackageCreate({}).error).toBe('title required')
    expect(R.validatePackageCreate({ title: 'x'.repeat(201) }).error).toMatch(/200/)
    expect(R.validatePackageCreate({ title: 'x', due_date: '2027-02-30' }).error).toMatch(/real date/)
    expect(R.validatePackageCreate({ title: 'x', due_date: '02/01/2027' }).error).toMatch(/YYYY-MM-DD/)
    expect(R.validatePackageCreate({ title: 'x', scope_of_work: 'y'.repeat(20001) }).error).toMatch(/20000/)
    for (const k of ['status', 'created_by', 'allowed_users', 'id', 'created_at']) {
      expect(R.validatePackageCreate({ title: 'x', [k]: 'v' }).error).toBe(`Fields not allowed: ${k}`)
    }
  })

  test('patch: open | closed only; parent keys refused', () => {
    expect(R.validatePackagePatch({ status: 'closed' })).toEqual({ row: { status: 'closed' } })
    for (const s of ['won', 'awarded', 'lost', 'bogus']) expect(R.validatePackagePatch({ status: s }).error).toMatch(/status must be one of: open, closed/)
    for (const k of ['job_id', 'allowed_users', 'created_by', 'bid_package_id']) {
      expect(R.validatePackagePatch({ title: 'x', [k]: 'v' }).error).toBe(`Fields not allowed: ${k}`)
    }
    expect(R.validatePackagePatch({}).error).toBe('No fields to update')
  })

  test('isPackageLocked', () => {
    for (const s of ['awarded', 'won', 'lost']) expect(R.isPackageLocked({ status: s })).toBe(true)
    for (const s of ['open', 'closed', null]) expect(R.isPackageLocked({ status: s })).toBe(false)
    expect(R.BOT_PACKAGE_STATUSES).toEqual(['open', 'closed'])
    expect(R.BOT_SUBMISSION_STATUSES).toEqual(['pending', 'rejected'])
  })
})

describe('scope items (test 16)', () => {
  test('one item or items[1..200]; trade "" → null; budget ≥ 0; scope_review refused', () => {
    expect(R.validateScopeItemsCreate({ bid_package_id: PID, description: 'Demo', trade: '' })).toEqual({ bid_package_id: PID, rows: [{ description: 'Demo', trade: null, budget_amount: 0 }] })
    const three = R.validateScopeItemsCreate({ bid_package_id: PID }, { items: [{ description: 'a' }, { description: 'b', budget_amount: '12.5' }, { description: 'c' }] })
    expect(three.rows).toHaveLength(3)
    expect(R.validateScopeItemsCreate({ bid_package_id: PID }, { items: Array(201).fill({ description: 'a' }) }).error).toMatch(/At most 200/)
    expect(R.validateScopeItemsCreate({ bid_package_id: PID }, { items: [] }).error).toMatch(/non-empty/)
    expect(R.validateScopeItemsCreate({ bid_package_id: PID, description: 'x' }, { items: [{ description: 'a' }] }).error).toMatch(/not both/)
    expect(R.validateScopeItemsCreate({ description: 'x' }).error).toBe('bid_package_id required')
    expect(R.validateScopeItemsCreate({ bid_package_id: PID, description: 'x', scope_review: {} }).error).toBe('Fields not allowed: scope_review')
    expect(R.validateScopeItem({ description: 'x', budget_amount: -1 }).error).toMatch(/>= 0/)
    expect(R.validateScopeItem({ description: 'x'.repeat(2001) }).error).toMatch(/2000/)
    expect(R.validateScopeItem({ description: 'x', trade: 't'.repeat(101) }).error).toMatch(/100/)
    expect(R.validateScopeItem({ description: 'x', sort_order: 1.5 }).error).toMatch(/whole number/)
    expect(R.validateScopeItem({ bid_package_id: 'P2' }, { partial: true }).error).toBe('Fields not allowed: bid_package_id')
  })

  test('fillSortOrders appends after the max, keeps explicit ones', () => {
    expect(R.fillSortOrders([{ description: 'a' }, { description: 'b' }, { description: 'c' }], 4).map(r => r.sort_order)).toEqual([5, 6, 7])
    expect(R.fillSortOrders([{ description: 'a' }, { description: 'b', sort_order: 0 }], -1).map(r => r.sort_order)).toEqual([0, 0])
  })

  test('snapshot JSON', () => {
    expect(JSON.parse(R.scopeItemSnapshot({ id: 'x', description: 'D', trade: null, budget_amount: 5, sort_order: 2, scope_review: { a: 1 } })))
      .toEqual({ description: 'D', trade: null, budget_amount: 5, sort_order: 2 })
  })
})

describe('invitations', () => {
  test('email required and lowercased; trade / company_name refused; sub_id uuid', () => {
    expect(R.validateInvitationCreate({ bid_package_id: PID, sub_email: ' Sub@X.com ' })).toEqual({ row: { bid_package_id: PID, sub_email: 'sub@x.com', status: 'invited' } })
    expect(R.validateInvitationCreate({ bid_package_id: PID }).error).toBe('sub_email required')
    expect(R.validateInvitationCreate({ bid_package_id: PID, sub_email: 'nope' }).error).toMatch(/valid email/)
    expect(R.validateInvitationCreate({ bid_package_id: PID, sub_email: 'a@b.co', trade: 'x' }).error).toBe('Fields not allowed: trade')
    expect(R.validateInvitationCreate({ bid_package_id: PID, sub_email: 'a@b.co', status: 'viewed' }).error).toBe('Fields not allowed: status')
    expect(R.validateInvitationCreate({ bid_package_id: PID, sub_email: 'a@b.co', sub_id: 'x' }).error).toMatch(/uuid/)
    expect(R.validateInvitationCreate({ bid_package_id: PID, sub_email: 'a@b.co', sub_id: UUID, sent_at: '2026-12-01T10:00:00Z' }).row)
      .toEqual({ bid_package_id: PID, sub_email: 'a@b.co', status: 'invited', sub_id: UUID, sent_at: '2026-12-01T10:00:00.000Z' })
    expect(R.validateInvitationCreate({ bid_package_id: PID, sub_email: 'a@b.co', sent_at: 'yesterday' }).error).toMatch(/ISO/)
  })

  test('patch: status values, sub_id or null; sub_email / bid_package_id / send_email refused', () => {
    expect(R.validateInvitationPatch({ status: 'declined', sub_id: null })).toEqual({ row: { status: 'declined', sub_id: null } })
    expect(R.validateInvitationPatch({ status: 'awarded' }).error).toMatch(/status must be one of/)
    for (const k of ['sub_email', 'bid_package_id', 'send_email']) expect(R.validateInvitationPatch({ [k]: 'x' }).error).toBe(`Fields not allowed: ${k}`)
  })
})

describe('quotes', () => {
  test('create: tax note first line, company_name defaults to sub_email, status forced pending', () => {
    const v = R.validateSubmissionCreate({ bid_package_id: PID, sub_email: 'Sub@X.com', subtotal: 10000, tax: 825, notes: 'Excludes permits' })
    expect(v.row).toMatchObject({ bid_package_id: PID, sub_email: 'sub@x.com', company_name: 'sub@x.com', amount: 10825, status: 'pending' })
    expect(v.row.notes).toBe('Subtotal $10,000.00 + tax $825.00 = $10,825.00\nExcludes permits')
    const a = R.validateSubmissionCreate({ bid_package_id: PID, company_name: 'Acme', amount: 5000, notes: 'n' })
    expect(a.row).toMatchObject({ amount: 5000, notes: 'n', company_name: 'Acme' })
    expect(R.validateSubmissionCreate({ bid_package_id: PID, company_name: 'A', amount: 1, tax_amount: 2 }).error).toBe('Fields not allowed: tax_amount')
    expect(R.validateSubmissionCreate({ bid_package_id: PID, company_name: 'A', amount: 1, status: 'awarded' })).toMatchObject({ status: 403 })
    expect(R.validateSubmissionCreate({ bid_package_id: PID, company_name: 'A', amount: 1, doc_url: 'http://x.com/a.pdf' }).error).toMatch(/https/)
    expect(R.validateSubmissionCreate({ bid_package_id: PID, company_name: 'A', amount: 1, doc_url: 'https://x.com/a.pdf' }).row.doc_url).toBe('https://x.com/a.pdf')
    expect(R.validateSubmissionCreate({ bid_package_id: PID, company_name: 'A', amount: 1, sub_email: 'bad' }).error).toMatch(/valid email/)
  })

  test('patch: awarded → 403, rejected ok, amount + tax → 400, merge notes', () => {
    expect(R.validateSubmissionPatch({ status: 'awarded' })).toEqual({ error: 'Awarding a quote is not available through the Bot API.', status: 403 })
    expect(R.validateSubmissionPatch({ status: 'rejected' }).row).toEqual({ status: 'rejected' })
    expect(R.validateSubmissionPatch({ amount: 1, tax: 1 }).error).toMatch(/not both/)
    for (const k of ['sub_email', 'bid_package_id']) expect(R.validateSubmissionPatch({ [k]: 'x' }).error).toBe(`Fields not allowed: ${k}`)
    const v = R.validateSubmissionPatch({ subtotal: 200, tax: 16.5 })
    const merged = R.mergeQuoteNotes(v.row, v.quote, 'Subtotal $100.00 + tax $8.25 = $108.25\nold')
    expect(merged).toEqual({ amount: 216.5, notes: 'Subtotal $200.00 + tax $16.50 = $216.50\nold' })
    const plain = R.validateSubmissionPatch({ amount: 9 })
    expect(R.mergeQuoteNotes(plain.row, plain.quote, 'keep')).toEqual({ amount: 9 })
  })

  test('findDuplicateQuote: trimmed, case-insensitive; rejected ignored', () => {
    const existing = [
      { id: 'Q1', company_name: 'ACME  Roofing ', sub_email: null, status: 'rejected', amount: 1 },
      { id: 'Q2', company_name: 'Other', sub_email: 'sub@x.com', status: 'pending', amount: 2 },
    ]
    expect(R.findDuplicateQuote(existing, { company_name: ' acme roofing' })).toBeNull()
    expect(R.findDuplicateQuote([{ ...existing[0], status: 'pending' }], { company_name: ' acme roofing' }).id).toBe('Q1')
    expect(R.findDuplicateQuote(existing, { company_name: 'New', sub_email: 'SUB@x.com' }).id).toBe('Q2')
    expect(R.findDuplicateQuote(existing, {})).toBeNull()
  })
})

describe('imports (spec FILES)', () => {
  test('lib/bot-bid-rules.js imports only the four allowed modules', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'lib', 'bot-bid-rules.js'), 'utf8')
    const imports = [...src.matchAll(/^import .* from ['"]([^'"]+)['"]/gm)].map(m => m[1]).sort()
    expect(imports).toEqual(['./bid-leveling', './bid-record-columns', './bot-api', './daily-report-export'])
  })
})
