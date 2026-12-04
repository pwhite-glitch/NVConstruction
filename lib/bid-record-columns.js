// Prompt 135: the live columns of bid_invitations / bid_submissions (read-only
// check of the live project on 12/3) and pickers that build write payloads
// from only those columns. Pure: no DB, no fetch, no env.
//
// bid_invitations has NO company_name and NO trade column.
// bid_submissions has company_name but NO trade column.
// Writes omit 'id' (the database default generates it). sent_at /
// submitted_at are passed through only when the caller sends a valid date;
// otherwise they are left out so the DB default now() stamps them.

export const BID_INVITATIONS_LIVE_COLUMNS = ['id', 'bid_package_id', 'sub_email', 'sub_id', 'status', 'sent_at']

export const BID_SUBMISSIONS_LIVE_COLUMNS = [
  'id', 'bid_package_id', 'sub_id', 'sub_email', 'company_name',
  'amount', 'notes', 'submitted_at', 'status', 'doc_url',
]

export const BID_INVITATION_STATUS_VALUES = ['invited', 'viewed', 'submitted', 'declined']

export const BID_SUBMISSION_STATUS_VALUES = ['pending', 'awarded', 'rejected']

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const text = v => (typeof v === 'string' ? v.trim() : '')
const email = v => text(v).toLowerCase()
const isUuid = v => typeof v === 'string' && UUID_RE.test(v.trim())

function isoOrNull(v) {
  if (v == null || v === '') return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

function packageId(v) {
  if (typeof v === 'string') return v.trim()
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  return ''
}

// Office "Add Invitation": { bid_package_id, sub_email, status: 'invited', sent_at?, sub_id? }
export function pickInvitationInsert(input) {
  const src = input || {}
  const bid_package_id = packageId(src.bid_package_id)
  if (!bid_package_id) return { error: 'bid_package_id is required.' }
  const sub_email = email(src.sub_email)
  if (!sub_email) return { error: 'Enter an email address.' }
  const out = { bid_package_id, sub_email, status: 'invited' }
  const sent_at = isoOrNull(src.sent_at)
  if (sent_at) out.sent_at = sent_at
  if (isUuid(src.sub_id)) out.sub_id = src.sub_id.trim()
  return out
}

// Office "Record Quote": { bid_package_id, sub_email, company_name, amount, status: 'pending',
// submitted_at?, notes?, doc_url?, sub_id? }
export function pickSubmissionInsert(input) {
  const src = input || {}
  const bid_package_id = packageId(src.bid_package_id)
  if (!bid_package_id) return { error: 'bid_package_id is required.' }
  const raw = typeof src.amount === 'string' ? src.amount.trim() : src.amount
  const amount = raw === '' || raw == null || typeof raw === 'boolean' ? NaN : Number(raw)
  if (!Number.isFinite(amount)) return { error: 'Enter a valid amount.' }
  const sub_email = email(src.sub_email) || null
  const company_name = text(src.company_name) || sub_email
  const out = { bid_package_id, sub_email, company_name, amount, status: 'pending' }
  const submitted_at = isoOrNull(src.submitted_at)
  if (submitted_at) out.submitted_at = submitted_at
  const notes = text(src.notes)
  if (notes) out.notes = notes
  const doc_url = text(src.doc_url)
  if (doc_url) out.doc_url = doc_url
  if (isUuid(src.sub_id)) out.sub_id = src.sub_id.trim()
  return out
}

// Award / reject: { status } only.
export function pickSubmissionStatusPatch(input) {
  const status = text(input?.status)
  if (!BID_SUBMISSION_STATUS_VALUES.includes(status)) {
    return { error: `status must be one of: ${BID_SUBMISSION_STATUS_VALUES.join(', ')}.` }
  }
  return { status }
}
