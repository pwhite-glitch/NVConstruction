import { withBot, refuse, badRequest } from '../../../../../../lib/bot-api'
import { pgErrorResponse, logFieldChanges } from '../../../../../../lib/bot-v1-shared'
import { bidRole, loadChildWithPackage, requirePackageWriter, checkProfileId, rlsNoRows } from '../../../../../../lib/bot-bid-api'
import { validateSubmissionPatch, mergeQuoteNotes, isPackageLocked, packageLockedResponse } from '../../../../../../lib/bot-bid-rules'
import { BID_SUBMISSIONS_LIVE_COLUMNS } from '../../../../../../lib/bid-record-columns'

// amount | subtotal (+ tax), notes, company_name, doc_url, sub_id, status (pending | rejected).
// 'awarded' → 403 (awarding stays in the portal). With subtotal/tax the first
// "Subtotal $… + tax $… = $…" notes line is replaced (or one is prepended).
export const PATCH = withBot(async ({ bot, supabase, request, params }) => {
  const r = await bidRole(supabase, bot.id, { write: true })
  if (r.response) return r.response
  let body
  try { body = await request.json() } catch { return badRequest('Invalid JSON') }
  const v = validateSubmissionPatch(body)
  if (v.error) return Response.json({ error: v.error }, { status: v.status || 400 })

  const loaded = await loadChildWithPackage(supabase, bot.id, r.role, {
    table: 'bid_submissions', id: params.id, columns: BID_SUBMISSIONS_LIVE_COLUMNS.join(', '), label: 'Quote',
  })
  if (loaded.response) return loaded.response
  const { row: quoteRow, pkg } = loaded
  const refused = requirePackageWriter(r.role, bot.id, pkg)
  if (refused) return refused
  if (isPackageLocked(pkg)) return packageLockedResponse()
  const badSub = await checkProfileId(supabase, v.row.sub_id)
  if (badSub) return badSub

  const row = mergeQuoteNotes(v.row, v.quote, quoteRow.notes)
  if (row.error) return badRequest(row.error)

  const { data, error } = await supabase.from('bid_submissions').update(row)
    .eq('id', quoteRow.id).eq('bid_package_id', pkg.id).select('id')
  if (error) return pgErrorResponse(error)
  if (!data || data.length === 0) return rlsNoRows()

  await logFieldChanges(bot, supabase, {
    job_id: pkg.job_id || null, entity_type: 'bid_submission', entity_id: quoteRow.id,
    before: quoteRow, after: row, fields: Object.keys(row),
    note: `Quote from ${quoteRow.company_name || quoteRow.sub_email || ''} updated`.replace(/\s+/g, ' '),
  })
  const amount = 'amount' in row ? row.amount : (quoteRow.amount == null ? null : Number(quoteRow.amount))
  return Response.json({ ok: true, amount })
})

export const GET = refuse
export const POST = refuse
export const PUT = refuse
export const DELETE = refuse
