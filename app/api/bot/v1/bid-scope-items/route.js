import { withBot, refusedMethods, badRequest, pageParams, paged, logBotChange } from '../../../../../lib/bot-api'
import { pgErrorResponse, fetchAllRows, stripFlags } from '../../../../../lib/bot-v1-shared'
import { bidRole, loadReadablePackage, requirePackageWriter } from '../../../../../lib/bot-bid-api'
import {
  validateScopeItemsCreate, fillSortOrders, isPackageLocked, packageLockedResponse, SCOPE_ITEM_COLUMNS,
} from '../../../../../lib/bot-bid-rules'

// GET ?bid_package_id= (required) &limit= &offset= — ordered sort_order, id.
export const GET = withBot(async ({ bot, supabase, request }) => {
  const r = await bidRole(supabase, bot.id)
  if (r.response) return r.response
  const { searchParams } = new URL(request.url)
  const packageId = (searchParams.get('bid_package_id') || '').trim()
  if (!packageId) return badRequest('bid_package_id required')
  const loaded = await loadReadablePackage(supabase, bot.id, r.role, packageId)
  if (loaded.response) return loaded.response
  const page = pageParams(searchParams)
  const { data, error } = await supabase.from('bid_scope_items').select(SCOPE_ITEM_COLUMNS)
    .eq('bid_package_id', loaded.pkg.id)
    .order('sort_order', { ascending: true })
    .order('id', { ascending: true })
    .range(page.from, page.to)
  if (error) return pgErrorResponse(error)
  return Response.json(paged(data, page))
})

// bid_package_id + one item, or bid_package_id + items:[1..200]. One insert statement.
export const POST = withBot(async ({ bot, supabase, request }) => {
  const r = await bidRole(supabase, bot.id, { write: true })
  if (r.response) return r.response
  let raw
  try { raw = await request.json() } catch { return badRequest('Invalid JSON') }
  const { body, flags } = stripFlags(raw, ['items'])
  const v = validateScopeItemsCreate(body, flags)
  if (v.error) return badRequest(v.error)

  const loaded = await loadReadablePackage(supabase, bot.id, r.role, v.bid_package_id)
  if (loaded.response) return loaded.response
  const pkg = loaded.pkg
  const refused = requirePackageWriter(r.role, bot.id, pkg)
  if (refused) return refused
  if (isPackageLocked(pkg)) return packageLockedResponse()

  let rows = v.rows
  if (rows.some(row => row.sort_order === undefined)) {
    const { data: existing, error: exErr } = await fetchAllRows((from, to) => supabase.from('bid_scope_items')
      .select('id, sort_order').eq('bid_package_id', pkg.id)
      .order('sort_order', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to))
    if (exErr) return pgErrorResponse(exErr)
    const orders = existing.map(e => Number(e.sort_order)).filter(Number.isInteger)
    rows = fillSortOrders(rows, orders.length ? Math.max(...orders) : -1)
  }
  rows = rows.map(row => ({ ...row, bid_package_id: pkg.id }))

  const { data, error } = await supabase.from('bid_scope_items').insert(rows).select('id')
  if (error) return pgErrorResponse(error)
  const ids = (data || []).map(d => d.id)

  for (let i = 0; i < ids.length; i++) {
    await logBotChange(bot, supabase, {
      job_id: pkg.job_id || null, entity_type: 'bid_scope_item', entity_id: ids[i], field_name: 'created',
      new_value: rows[i].description, note: `Scope item added to bid package ${pkg.title || pkg.id}`,
    })
  }
  return Response.json({ ok: true, ids }, { status: 201 })
})

export const { PUT, PATCH, DELETE } = refusedMethods
