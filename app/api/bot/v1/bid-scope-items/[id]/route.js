import { withBot, refuse, badRequest, logBotChange } from '../../../../../../lib/bot-api'
import { pgErrorResponse, logFieldChanges } from '../../../../../../lib/bot-v1-shared'
import { bidRole, loadChildWithPackage, requirePackageWriter, rlsNoRows } from '../../../../../../lib/bot-bid-api'
import {
  validateScopeItem, isPackageLocked, packageLockedResponse, scopeItemSnapshot, SCOPE_ITEM_COLUMNS,
} from '../../../../../../lib/bot-bid-rules'

const loadItem = (supabase, bot, role, id) => loadChildWithPackage(supabase, bot.id, role, {
  table: 'bid_scope_items', id, columns: SCOPE_ITEM_COLUMNS, label: 'Scope item',
})

// description, trade, budget_amount, sort_order. bid_package_id (or anything else) → 400.
export const PATCH = withBot(async ({ bot, supabase, request, params }) => {
  const r = await bidRole(supabase, bot.id, { write: true })
  if (r.response) return r.response
  let body
  try { body = await request.json() } catch { return badRequest('Invalid JSON') }
  const { row, error: invalid } = validateScopeItem(body, { partial: true })
  if (invalid) return badRequest(invalid)

  const loaded = await loadItem(supabase, bot, r.role, params.id)
  if (loaded.response) return loaded.response
  const { row: item, pkg } = loaded
  const refused = requirePackageWriter(r.role, bot.id, pkg)
  if (refused) return refused
  if (isPackageLocked(pkg)) return packageLockedResponse()

  const { data, error } = await supabase.from('bid_scope_items').update(row)
    .eq('id', item.id).eq('bid_package_id', pkg.id).select('id')
  if (error) return pgErrorResponse(error)
  if (!data || data.length === 0) return rlsNoRows()

  await logFieldChanges(bot, supabase, {
    job_id: pkg.job_id || null, entity_type: 'bid_scope_item', entity_id: item.id,
    before: item, after: row, fields: Object.keys(row), note: `Scope item updated on bid package ${pkg.title || pkg.id}`,
  })
  return Response.json({ ok: true })
})

// The only DELETE in the Bot API. Refused (409) while the item has Bid Leveling entries,
// because deleting it would cascade-delete them.
export const DELETE = withBot(async ({ bot, supabase, params }) => {
  const r = await bidRole(supabase, bot.id, { write: true })
  if (r.response) return r.response
  const loaded = await loadItem(supabase, bot, r.role, params.id)
  if (loaded.response) return loaded.response
  const { row: item, pkg } = loaded
  const refused = requirePackageWriter(r.role, bot.id, pkg)
  if (refused) return refused
  if (isPackageLocked(pkg)) return packageLockedResponse()

  const { count, error: cErr } = await supabase.from('bid_leveling_entries')
    .select('id', { count: 'exact', head: true }).eq('bid_scope_item_id', item.id)
  if (cErr) return pgErrorResponse(cErr)
  if ((count ?? 0) > 0) {
    return Response.json({ error: 'This scope item has Bid Leveling entries. Remove it in the portal.', code: 'has_leveling' }, { status: 409 })
  }

  const { data, error } = await supabase.from('bid_scope_items').delete()
    .eq('id', item.id).eq('bid_package_id', pkg.id).select('id')
  if (error) return pgErrorResponse(error)
  if (!data || data.length === 0) return rlsNoRows()

  await logBotChange(bot, supabase, {
    job_id: pkg.job_id || null, entity_type: 'bid_scope_item', entity_id: item.id, field_name: 'deleted',
    old_value: scopeItemSnapshot(item), new_value: null, note: `Scope item deleted from bid package ${pkg.title || pkg.id}`,
  })
  return Response.json({ ok: true })
})

export const GET = refuse
export const POST = refuse
export const PUT = refuse
