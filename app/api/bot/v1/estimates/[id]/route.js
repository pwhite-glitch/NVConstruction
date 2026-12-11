import { withBot, refuse, badRequest, notFound, dbError } from '../../../../../../lib/bot-api'
import { requireBotRole, BOT_OFFICE_ROLES, fetchAllRows, pgErrorResponse, stripFlags, logFieldChanges } from '../../../../../../lib/bot-v1-shared'
import { requireEstimateWriter } from '../../../../../../lib/bot-owners'
import { validateEstimate, isEstimateLocked } from '../../../../../../lib/bot-estimate-rules'
import { loadEstimate, casBumpEstimate, staleResponse, lockedResponse } from '../../../../../../lib/bot-estimate-api'
import { estimateBreakdown } from '../../../../../../lib/calc-total'

// One estimate with every line item (sort_order, id) and its totals (estimateBreakdown).
export const GET = withBot(async ({ bot, supabase, params }) => {
  const denied = await requireBotRole(supabase, bot.id, BOT_OFFICE_ROLES, 'This bot cannot read estimates.')
  if (denied) return denied
  const { estimate: est, error } = await loadEstimate(supabase, params.id)
  if (error) return pgErrorResponse(error)
  if (!est) return notFound('Estimate not found')
  const { data: lines, error: liErr } = await fetchAllRows((from, to) => supabase.from('estimate_line_items')
    .select('*').eq('estimate_id', est.id)
    .order('sort_order', { ascending: true })
    .order('id', { ascending: true })
    .range(from, to))
  if (liErr) return dbError(liErr)
  return Response.json({ data: { ...est, line_items: lines, totals: estimateBreakdown(est, lines) } })
})

// Update estimate fields (partner bots only). expected_updated_at is required (compare-and-swap).
export const PATCH = withBot(async ({ bot, supabase, request, params }) => {
  const denied = await requireEstimateWriter({ bot, supabase })
  if (denied) return denied
  let raw
  try { raw = await request.json() } catch { return badRequest('Invalid JSON') }
  const { body, flags } = stripFlags(raw, ['expected_updated_at'])
  const { row, error: invalid } = validateEstimate(body, { partial: true })
  if (invalid) return badRequest(invalid)

  const { estimate: est, error } = await loadEstimate(supabase, params.id)
  if (error) return pgErrorResponse(error)
  if (!est) return notFound('Estimate not found')
  if (isEstimateLocked(est)) return lockedResponse()

  const cas = await casBumpEstimate(supabase, est, flags.expected_updated_at, row)
  if (cas.error) return pgErrorResponse(cas.error)
  if (cas.stale) return staleResponse(cas.current_updated_at)

  await logFieldChanges(bot, supabase, {
    job_id: est.job_id || null, entity_type: 'estimate', entity_id: est.id,
    before: est, after: row, fields: Object.keys(row),
    note: `Estimate ${est.estimate_number || ''} updated`.replace(/\s+/g, ' ').trim(),
  })
  return Response.json({ ok: true, updated_at: cas.updated_at })
})

export const POST = refuse
export const PUT = refuse
export const DELETE = refuse
