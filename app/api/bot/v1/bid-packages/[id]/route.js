import { withBot, refuse, badRequest } from '../../../../../../lib/bot-api'
import { pgErrorResponse, logFieldChanges } from '../../../../../../lib/bot-v1-shared'
import { bidRole, loadReadablePackage, requirePackageWriter, rlsNoRows } from '../../../../../../lib/bot-bid-api'
import { validatePackagePatch, isPackageLocked, packageLockedResponse } from '../../../../../../lib/bot-bid-rules'

// One package with counts of its scope items, invitations and quotes.
export const GET = withBot(async ({ bot, supabase, params }) => {
  const r = await bidRole(supabase, bot.id)
  if (r.response) return r.response
  const loaded = await loadReadablePackage(supabase, bot.id, r.role, params.id)
  if (loaded.response) return loaded.response
  const pkg = loaded.pkg
  const counts = {}
  for (const [key, table] of [['scope_items', 'bid_scope_items'], ['invitations', 'bid_invitations'], ['submissions', 'bid_submissions']]) {
    const { count, error } = await supabase.from(table).select('id', { count: 'exact', head: true }).eq('bid_package_id', pkg.id)
    if (error) return pgErrorResponse(error)
    counts[key] = count ?? 0
  }
  return Response.json({ data: pkg, counts })
})

// Text fields, due_date and status (open | closed). job_id / allowed_users / created_by → 400.
export const PATCH = withBot(async ({ bot, supabase, request, params }) => {
  const r = await bidRole(supabase, bot.id, { write: true })
  if (r.response) return r.response
  let body
  try { body = await request.json() } catch { return badRequest('Invalid JSON') }
  const { row, error: invalid } = validatePackagePatch(body)
  if (invalid) return badRequest(invalid)

  const loaded = await loadReadablePackage(supabase, bot.id, r.role, params.id)
  if (loaded.response) return loaded.response
  const pkg = loaded.pkg
  const refused = requirePackageWriter(r.role, bot.id, pkg)
  if (refused) return refused
  if (isPackageLocked(pkg)) return packageLockedResponse()

  const { data, error } = await supabase.from('bid_packages').update(row).eq('id', pkg.id).select('id')
  if (error) return pgErrorResponse(error)
  if (!data || data.length === 0) return rlsNoRows()

  await logFieldChanges(bot, supabase, {
    job_id: pkg.job_id || null, entity_type: 'bid_package', entity_id: pkg.id,
    before: pkg, after: row, fields: Object.keys(row), note: 'Bid package updated',
  })
  return Response.json({ ok: true })
})

export const POST = refuse
export const PUT = refuse
export const DELETE = refuse
