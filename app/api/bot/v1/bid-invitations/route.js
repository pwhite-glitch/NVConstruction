import { withBot, refusedMethods, badRequest, pageParams, paged, logBotChange } from '../../../../../lib/bot-api'
import { pgErrorResponse, fetchAllRows, stripFlags, strictBoolean } from '../../../../../lib/bot-v1-shared'
import { bidRole, loadReadablePackage, requirePackageWriter, checkProfileId } from '../../../../../lib/bot-bid-api'
import { validateInvitationCreate, isPackageLocked, packageLockedResponse } from '../../../../../lib/bot-bid-rules'
import { BID_INVITATIONS_LIVE_COLUMNS } from '../../../../../lib/bid-record-columns'
// The one exception to "the Bot API never sends email": send_email === true below.
import { sendBotBidInvitation } from '../../../../../lib/bot-bid-invite-email'

const COLUMNS = BID_INVITATIONS_LIVE_COLUMNS.join(', ')

// GET ?bid_package_id= (required) &limit= &offset= — ordered sent_at, id.
export const GET = withBot(async ({ bot, supabase, request }) => {
  const r = await bidRole(supabase, bot.id)
  if (r.response) return r.response
  const { searchParams } = new URL(request.url)
  const packageId = (searchParams.get('bid_package_id') || '').trim()
  if (!packageId) return badRequest('bid_package_id required')
  const loaded = await loadReadablePackage(supabase, bot.id, r.role, packageId)
  if (loaded.response) return loaded.response
  const page = pageParams(searchParams)
  const { data, error } = await supabase.from('bid_invitations').select(COLUMNS)
    .eq('bid_package_id', loaded.pkg.id)
    .order('sent_at', { ascending: true })
    .order('id', { ascending: true })
    .range(page.from, page.to)
  if (error) return pgErrorResponse(error)
  return Response.json(paged(data, page))
})

// Record an invitation (status 'invited'). Email goes out ONLY when send_email === true, and
// only after the row was saved. A duplicate (23505) → 409 and no email.
export const POST = withBot(async ({ bot, supabase, request }) => {
  const r = await bidRole(supabase, bot.id, { write: true })
  if (r.response) return r.response
  let raw
  try { raw = await request.json() } catch { return badRequest('Invalid JSON') }
  const { body, flags } = stripFlags(raw, ['send_email'])
  let wantsEmail = false
  if ('send_email' in flags) {
    const f = strictBoolean(flags.send_email, 'send_email')
    if (f.error) return badRequest(f.error)
    wantsEmail = f.value
  }
  const { row, error: invalid } = validateInvitationCreate(body)
  if (invalid) return badRequest(invalid)

  const loaded = await loadReadablePackage(supabase, bot.id, r.role, row.bid_package_id)
  if (loaded.response) return loaded.response
  const pkg = loaded.pkg
  const refused = requirePackageWriter(r.role, bot.id, pkg)
  if (refused) return refused
  if (isPackageLocked(pkg)) return packageLockedResponse()
  const badSub = await checkProfileId(supabase, row.sub_id)
  if (badSub) return badSub

  const insertRow = { ...row, bid_package_id: pkg.id }
  const { data, error } = await supabase.from('bid_invitations').insert(insertRow).select('id').single()
  if (error) {
    if (error.code === '23505') {
      return Response.json({ error: `${row.sub_email} is already invited to this bid package.`, code: 'conflict' }, { status: 409 })
    }
    return pgErrorResponse(error)
  }

  await logBotChange(bot, supabase, {
    job_id: pkg.job_id || null, entity_type: 'bid_invitation', entity_id: data.id, field_name: 'created',
    new_value: row.sub_email, note: `Invitation recorded on bid package ${pkg.title || pkg.id}`,
  })

  if (wantsEmail !== true) return Response.json({ ok: true, id: data.id, email_sent: false }, { status: 201 })

  let result
  const { data: scopeItems, error: scopeErr } = await fetchAllRows((from, to) => supabase.from('bid_scope_items')
    .select('id, description, trade, sort_order').eq('bid_package_id', pkg.id)
    .order('sort_order', { ascending: true })
    .order('id', { ascending: true })
    .range(from, to))
  if (scopeErr) result = { ok: false, error: `Could not load the scope items: ${scopeErr.message || scopeErr}` }
  else result = await sendBotBidInvitation({ to: row.sub_email, pkg, scopeItems })

  await logBotChange(bot, supabase, {
    job_id: pkg.job_id || null, entity_type: 'bid_invitation', entity_id: data.id, field_name: 'email',
    new_value: row.sub_email,
    note: result.ok ? `Invitation email sent to ${row.sub_email}` : `Invitation email to ${row.sub_email} failed: ${result.error}`,
  })
  if (!result.ok) return Response.json({ ok: true, id: data.id, email_sent: false, email_error: result.error }, { status: 201 })
  return Response.json({ ok: true, id: data.id, email_sent: true }, { status: 201 })
})

export const { PUT, PATCH, DELETE } = refusedMethods
