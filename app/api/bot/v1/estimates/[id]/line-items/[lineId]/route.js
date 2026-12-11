import { withBot, refuse, badRequest, notFound } from '../../../../../../../../lib/bot-api'
import { pgErrorResponse, stripFlags, logFieldChanges } from '../../../../../../../../lib/bot-v1-shared'
import { requireEstimateWriter } from '../../../../../../../../lib/bot-owners'
import { validateLineItem, isEstimateLocked } from '../../../../../../../../lib/bot-estimate-rules'
import { loadEstimate, casBumpEstimate, staleResponse, lockedResponse } from '../../../../../../../../lib/bot-estimate-api'

// Update one line item (partner bots only). expected_updated_at (the estimate's) is required;
// the estimate is bumped (compare-and-swap) before the line is written.
export const PATCH = withBot(async ({ bot, supabase, request, params }) => {
  const denied = await requireEstimateWriter({ bot, supabase })
  if (denied) return denied
  let raw
  try { raw = await request.json() } catch { return badRequest('Invalid JSON') }
  const { body, flags } = stripFlags(raw, ['expected_updated_at'])
  const { row, error: invalid } = validateLineItem(body, { partial: true })
  if (invalid) return badRequest(invalid)

  const { estimate: est, error } = await loadEstimate(supabase, params.id)
  if (error) return pgErrorResponse(error)
  if (!est) return notFound('Estimate not found')
  const { data: line, error: lineErr } = await supabase.from('estimate_line_items').select('*').eq('id', params.lineId).maybeSingle()
  if (lineErr) return pgErrorResponse(lineErr)
  if (!line || line.estimate_id !== est.id) return notFound('Line item not found on this estimate')
  if (isEstimateLocked(est)) return lockedResponse()

  const cas = await casBumpEstimate(supabase, est, flags.expected_updated_at)
  if (cas.error) return pgErrorResponse(cas.error)
  if (cas.stale) return staleResponse(cas.current_updated_at)

  const { data: updated, error: upErr } = await supabase.from('estimate_line_items').update(row)
    .eq('id', line.id).eq('estimate_id', est.id).select('id')
  if (upErr) return pgErrorResponse(upErr)
  if (!updated || updated.length === 0) return notFound('Line item not found on this estimate')

  await logFieldChanges(bot, supabase, {
    job_id: est.job_id || null, entity_type: 'estimate_line_item', entity_id: line.id,
    before: line, after: row, fields: Object.keys(row),
    note: `Line item on estimate ${est.estimate_number || est.id} updated`,
  })
  return Response.json({ ok: true, updated_at: cas.updated_at })
})

export const GET = refuse
export const POST = refuse
export const PUT = refuse
export const DELETE = refuse
