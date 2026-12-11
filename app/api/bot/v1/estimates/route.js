import { withBot, refusedMethods, badRequest, pageParams, paged, logBotChange } from '../../../../../lib/bot-api'
import { requireBotRole, BOT_OFFICE_ROLES, sanitizeSearch, pgErrorResponse } from '../../../../../lib/bot-v1-shared'
import { requireEstimateWriter } from '../../../../../lib/bot-owners'
import { validateEstimate, nextEstimateNumber, ESTIMATE_STATUSES } from '../../../../../lib/bot-estimate-rules'

const ESTIMATE_READ_DENIED ='This bot cannot read estimates.'

// GET ?q=<project name or estimate number> &status= &limit= &offset=
export const GET = withBot(async ({ bot, supabase, request }) => {
  const denied = await requireBotRole(supabase, bot.id, BOT_OFFICE_ROLES, ESTIMATE_READ_DENIED)
  if (denied) return denied
  const { searchParams } = new URL(request.url)
  const page = pageParams(searchParams)
  const status = (searchParams.get('status') || '').trim()
  if (status && !ESTIMATE_STATUSES.includes(status)) return badRequest(`status must be one of: ${ESTIMATE_STATUSES.join(', ')}`)
  let q = supabase.from('estimates').select('*')
    .order('created_at', { ascending: false })
    .order('id', { ascending: true })
    .range(page.from, page.to)
  if (status) q = q.eq('status', status)
  const search = sanitizeSearch(searchParams.get('q'))
  if (search) q = q.or(`project_name.ilike.%${search}%,estimate_number.ilike.%${search}%`)
  const { data, error } = await q
  if (error) return pgErrorResponse(error)
  return Response.json(paged(data, page))
})

// Create an estimate (partner bots only). No line items here: POST /estimates/{id}/line-items.
export const POST = withBot(async ({ bot, supabase, request }) => {
  const denied = await requireEstimateWriter({ bot, supabase })
  if (denied) return denied
  let body
  try { body = await request.json() } catch { return badRequest('Invalid JSON') }
  const { row, error: invalid } = validateEstimate(body, { partial: false })
  if (invalid) return badRequest(invalid)

  // Next number, same algorithm as app/api/estimates (read through the bot's client)
  const year = new Date().getFullYear()
  const { data: last, error: lastErr } = await supabase.from('estimates')
    .select('estimate_number')
    .like('estimate_number', `EST-${year}-%`)
    .order('estimate_number', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (lastErr) return pgErrorResponse(lastErr)
  const estimate_number = nextEstimateNumber(last?.estimate_number || null, year)

  const insertRow = { ...row, estimate_number, created_by: bot.id, updated_at: new Date().toISOString() }
  const { data, error } = await supabase.from('estimates').insert(insertRow).select('id, estimate_number, updated_at').single()
  if (error) return pgErrorResponse(error)

  await logBotChange(bot, supabase, {
    job_id: null, entity_type: 'estimate', entity_id: data.id, field_name: 'created',
    new_value: row.project_name, note: `Estimate ${data.estimate_number || estimate_number} created (${row.status})`,
  })
  return Response.json({ ok: true, id: data.id, estimate_number: data.estimate_number || estimate_number, updated_at: data.updated_at ?? insertRow.updated_at }, { status: 201 })
})

export const { PUT, PATCH, DELETE } = refusedMethods
