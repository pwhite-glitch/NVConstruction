import { withBot, refusedMethods, badRequest, pageParams, paged, logBotChange, fmtAmt } from '../../../../../lib/bot-api'
import { pgErrorResponse, fetchAllRows, stripFlags, strictBoolean } from '../../../../../lib/bot-v1-shared'
import { bidRole, loadReadablePackage, requirePackageWriter, checkProfileId } from '../../../../../lib/bot-bid-api'
import { validateSubmissionCreate, findDuplicateQuote, isPackageLocked, packageLockedResponse } from '../../../../../lib/bot-bid-rules'
import { BID_SUBMISSIONS_LIVE_COLUMNS } from '../../../../../lib/bid-record-columns'

const COLUMNS = BID_SUBMISSIONS_LIVE_COLUMNS.join(', ')

// GET ?bid_package_id= (required) &limit= &offset= — ordered submitted_at, id.
export const GET = withBot(async ({ bot, supabase, request }) => {
  const r = await bidRole(supabase, bot.id)
  if (r.response) return r.response
  const { searchParams } = new URL(request.url)
  const packageId = (searchParams.get('bid_package_id') || '').trim()
  if (!packageId) return badRequest('bid_package_id required')
  const loaded = await loadReadablePackage(supabase, bot.id, r.role, packageId)
  if (loaded.response) return loaded.response
  const page = pageParams(searchParams)
  const { data, error } = await supabase.from('bid_submissions').select(COLUMNS)
    .eq('bid_package_id', loaded.pkg.id)
    .order('submitted_at', { ascending: true })
    .order('id', { ascending: true })
    .range(page.from, page.to)
  if (error) return pgErrorResponse(error)
  return Response.json(paged(data, page))
})

// Record a quote (status 'pending'). amount = total with tax, or subtotal (+ tax): then the
// stored amount is subtotal + tax and notes get a "Subtotal $… + tax $… = $…" first line.
// Duplicate guard: a non-rejected quote on this package from the same sub_email or
// company_name → 409 needs_confirm unless confirm_duplicate === true. Invitations untouched.
export const POST = withBot(async ({ bot, supabase, request }) => {
  const r = await bidRole(supabase, bot.id, { write: true })
  if (r.response) return r.response
  let raw
  try { raw = await request.json() } catch { return badRequest('Invalid JSON') }
  const { body, flags } = stripFlags(raw, ['confirm_duplicate'])
  let confirmDuplicate = false
  if ('confirm_duplicate' in flags) {
    const f = strictBoolean(flags.confirm_duplicate, 'confirm_duplicate')
    if (f.error) return badRequest(f.error)
    confirmDuplicate = f.value
  }
  const v = validateSubmissionCreate(body)
  if (v.error) return Response.json({ error: v.error }, { status: v.status || 400 })
  const { row, quote } = v

  const loaded = await loadReadablePackage(supabase, bot.id, r.role, row.bid_package_id)
  if (loaded.response) return loaded.response
  const pkg = loaded.pkg
  const refused = requirePackageWriter(r.role, bot.id, pkg)
  if (refused) return refused
  if (isPackageLocked(pkg)) return packageLockedResponse()
  const badSub = await checkProfileId(supabase, row.sub_id)
  if (badSub) return badSub

  const { data: existing, error: exErr } = await fetchAllRows((from, to) => supabase.from('bid_submissions')
    .select('id, amount, status, sub_email, company_name').eq('bid_package_id', pkg.id)
    .order('submitted_at', { ascending: true })
    .order('id', { ascending: true })
    .range(from, to))
  if (exErr) return pgErrorResponse(exErr)
  const dup = findDuplicateQuote(existing, row)
  if (dup && !confirmDuplicate) {
    return Response.json({
      error: `A quote from ${row.company_name || row.sub_email} is already on this bid package (${fmtAmt(dup.amount)}, ${dup.status || 'pending'}). Send confirm_duplicate: true only if this is a separate quote.`,
      needs_confirm: true,
      duplicate: { id: dup.id, amount: dup.amount == null ? null : Number(dup.amount), status: dup.status || 'pending' },
    }, { status: 409 })
  }

  const insertRow = { ...row, bid_package_id: pkg.id }
  const { data, error } = await supabase.from('bid_submissions').insert(insertRow).select('id').single()
  if (error) return pgErrorResponse(error)

  await logBotChange(bot, supabase, {
    job_id: pkg.job_id || null, entity_type: 'bid_submission', entity_id: data.id, field_name: 'created',
    new_value: fmtAmt(row.amount), note: `Quote recorded (pending) — ${row.company_name || row.sub_email || ''}`.trim(),
  })
  if (dup) {
    await logBotChange(bot, supabase, {
      job_id: pkg.job_id || null, entity_type: 'bid_submission', entity_id: data.id, field_name: 'duplicate',
      old_value: null, new_value: dup.id, note: `Saved despite possible duplicate of quote ${dup.id} (${fmtAmt(dup.amount)}, ${dup.status || 'pending'})`,
    })
  }
  return Response.json({
    ok: true, id: data.id, amount: row.amount,
    ...(quote.split ? { subtotal: quote.subtotal, tax: quote.tax } : {}),
  }, { status: 201 })
})

export const { PUT, PATCH, DELETE } = refusedMethods
