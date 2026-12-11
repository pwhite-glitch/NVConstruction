import { withBot, refusedMethods, badRequest, notFound, pageParams, paged, logBotChange, fmtAmt } from '../../../../../../../lib/bot-api'
import { requireBotRole, BOT_OFFICE_ROLES, pgErrorResponse, stripFlags } from '../../../../../../../lib/bot-v1-shared'
import { requireEstimateWriter } from '../../../../../../../lib/bot-owners'
import { validateLineItems, isEstimateLocked } from '../../../../../../../lib/bot-estimate-rules'
import { loadEstimate, casBumpEstimate, staleResponse, lockedResponse } from '../../../../../../../lib/bot-estimate-api'

// GET &limit= &offset= (order sort_order, id)
export const GET = withBot(async ({ bot, supabase, request, params }) => {
  const denied = await requireBotRole(supabase, bot.id, BOT_OFFICE_ROLES, 'This bot cannot read estimates.')
  if (denied) return denied
  const { estimate: est, error } = await loadEstimate(supabase, params.id)
  if (error) return pgErrorResponse(error)
  if (!est) return notFound('Estimate not found')
  const page = pageParams(new URL(request.url).searchParams)
  const { data, error: liErr } = await supabase.from('estimate_line_items').select('*').eq('estimate_id', est.id)
    .order('sort_order', { ascending: true })
    .order('id', { ascending: true })
    .range(page.from, page.to)
  if (liErr) return pgErrorResponse(liErr)
  return Response.json(paged(data, page))
})

// Add 1–200 line items (partner bots only): { expected_updated_at, items: [...] }.
// The estimate's updated_at is bumped (compare-and-swap) BEFORE the insert, so an open
// Estimator tab gets "stale" instead of replacing these lines on its next autosave.
// All items go in ONE insert statement.
export const POST = withBot(async ({ bot, supabase, request, params }) => {
  const denied = await requireEstimateWriter({ bot, supabase })
  if (denied) return denied
  let raw
  try { raw = await request.json() } catch { return badRequest('Invalid JSON') }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return badRequest('JSON object body required: { expected_updated_at, items }')
  const { body, flags } = stripFlags(raw, ['expected_updated_at', 'items'])
  const extra = Object.keys(body)
  if (extra.length) return badRequest(`Fields not allowed: ${extra.join(', ')}`)
  const { rows, error: invalid } = validateLineItems(flags.items)
  if (invalid) return badRequest(invalid)

  const { estimate: est, error } = await loadEstimate(supabase, params.id)
  if (error) return pgErrorResponse(error)
  if (!est) return notFound('Estimate not found')
  if (isEstimateLocked(est)) return lockedResponse()
  if (!('expected_updated_at' in flags)) return staleResponse(est.updated_at)

  // Default sort_order: current max + 1 + index
  if (rows.some(r => r.sort_order === undefined)) {
    const { data: top, error: topErr } = await supabase.from('estimate_line_items').select('sort_order').eq('estimate_id', est.id)
      .order('sort_order', { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle()
    if (topErr) return pgErrorResponse(topErr)
    const max = Number.isFinite(Number(top?.sort_order)) && top?.sort_order != null ? Number(top.sort_order) : -1
    rows.forEach((r, i) => { if (r.sort_order === undefined) r.sort_order = max + 1 + i })
  }

  const cas = await casBumpEstimate(supabase, est, flags.expected_updated_at)
  if (cas.error) return pgErrorResponse(cas.error)
  if (cas.stale) return staleResponse(cas.current_updated_at)

  const { data, error: insErr } = await supabase.from('estimate_line_items')
    .insert(rows.map(r => ({ ...r, estimate_id: est.id })))
    .select('id, description, amount')
  if (insErr) return pgErrorResponse(insErr)

  const inserted = data || []
  for (const li of inserted) {
    await logBotChange(bot, supabase, {
      job_id: est.job_id || null, entity_type: 'estimate_line_item', entity_id: li.id, field_name: 'created',
      new_value: `${li.description} — ${fmtAmt(li.amount ?? 0)}`,
      note: `Line item added to estimate ${est.estimate_number || est.id}`,
    })
  }
  return Response.json({ ok: true, ids: inserted.map(li => li.id), updated_at: cas.updated_at }, { status: 201 })
})

export const { PUT, PATCH, DELETE } = refusedMethods
