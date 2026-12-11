import { withBot, refuse, badRequest } from '../../../../../../lib/bot-api'
import { pgErrorResponse, logFieldChanges } from '../../../../../../lib/bot-v1-shared'
import { bidRole, loadChildWithPackage, requirePackageWriter, checkProfileId, rlsNoRows } from '../../../../../../lib/bot-bid-api'
import { validateInvitationPatch, isPackageLocked, packageLockedResponse } from '../../../../../../lib/bot-bid-rules'
import { BID_INVITATIONS_LIVE_COLUMNS } from '../../../../../../lib/bid-record-columns'

// status (invited | viewed | submitted | declined) and sub_id (profile or null).
// sub_email / bid_package_id / send_email → 400. Never sends anything.
export const PATCH = withBot(async ({ bot, supabase, request, params }) => {
  const r = await bidRole(supabase, bot.id, { write: true })
  if (r.response) return r.response
  let body
  try { body = await request.json() } catch { return badRequest('Invalid JSON') }
  const { row, error: invalid } = validateInvitationPatch(body)
  if (invalid) return badRequest(invalid)

  const loaded = await loadChildWithPackage(supabase, bot.id, r.role, {
    table: 'bid_invitations', id: params.id, columns: BID_INVITATIONS_LIVE_COLUMNS.join(', '), label: 'Invitation',
  })
  if (loaded.response) return loaded.response
  const { row: inv, pkg } = loaded
  const refused = requirePackageWriter(r.role, bot.id, pkg)
  if (refused) return refused
  if (isPackageLocked(pkg)) return packageLockedResponse()
  const badSub = await checkProfileId(supabase, row.sub_id)
  if (badSub) return badSub

  const { data, error } = await supabase.from('bid_invitations').update(row)
    .eq('id', inv.id).eq('bid_package_id', pkg.id).select('id')
  if (error) return pgErrorResponse(error)
  if (!data || data.length === 0) return rlsNoRows()

  await logFieldChanges(bot, supabase, {
    job_id: pkg.job_id || null, entity_type: 'bid_invitation', entity_id: inv.id,
    before: inv, after: row, fields: Object.keys(row), note: `Invitation for ${inv.sub_email || ''} updated`.replace(/\s+/g, ' '),
  })
  return Response.json({ ok: true })
})

export const GET = refuse
export const POST = refuse
export const PUT = refuse
export const DELETE = refuse
