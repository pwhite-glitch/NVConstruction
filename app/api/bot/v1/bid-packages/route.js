import { withBot, refusedMethods, badRequest, notFound, pageParams, paged, logBotChange } from '../../../../../lib/bot-api'
import { pgErrorResponse } from '../../../../../lib/bot-v1-shared'
import { canReadBidPackage, canCreateBidPackage } from '../../../../../lib/bid-access'
import { bidRole } from '../../../../../lib/bot-bid-api'
import { validatePackageCreate, PACKAGE_STATUSES } from '../../../../../lib/bot-bid-rules'

// GET ?job_id= &status= &limit= &offset= — the packages this bot may read (newest first).
// An apm bot only sees packages whose allowed_users lists it (filtered after the page is read,
// so a page can hold fewer than `limit` rows; next_offset still says whether more exist).
export const GET = withBot(async ({ bot, supabase, request }) => {
  const r = await bidRole(supabase, bot.id)
  if (r.response) return r.response
  const { searchParams } = new URL(request.url)
  const page = pageParams(searchParams)
  const status = (searchParams.get('status') || '').trim()
  if (status && !PACKAGE_STATUSES.includes(status)) return badRequest(`status must be one of: ${PACKAGE_STATUSES.join(', ')}`)
  const jobId = (searchParams.get('job_id') || '').trim()
  let q = supabase.from('bid_packages').select('*')
  if (jobId) q = q.eq('job_id', jobId)
  if (status) q = q.eq('status', status)
  const { data, error } = await q
    .order('created_at', { ascending: false })
    .order('id', { ascending: true })
    .range(page.from, page.to)
  if (error) return pgErrorResponse(error)
  const out = paged(data, page)
  return Response.json({ ...out, data: out.data.filter(p => canReadBidPackage(r.role, bot.id, p)) })
})

// Create a package. Server sets status 'open', created_by = bot; an apm bot is put on it.
export const POST = withBot(async ({ bot, supabase, request }) => {
  const r = await bidRole(supabase, bot.id, { write: true })
  if (r.response) return r.response
  if (!canCreateBidPackage(r.role)) return Response.json({ error: 'This bot cannot change bid packages.', code: 'role_denied' }, { status: 403 })
  let body
  try { body = await request.json() } catch { return badRequest('Invalid JSON') }
  const { row, error: invalid } = validatePackageCreate(body)
  if (invalid) return badRequest(invalid)

  if (row.job_id) {
    const { data: job, error: jobErr } = await supabase.from('jobs').select('id').eq('id', row.job_id).maybeSingle()
    if (jobErr && jobErr.code !== '22P02') return pgErrorResponse(jobErr)
    if (!job) return notFound('Job not found')
  }

  const insertRow = {
    ...row,
    status: 'open',
    created_by: bot.id,
    ...(r.role === 'apm' ? { allowed_users: [bot.id] } : {}),
  }
  const { data, error } = await supabase.from('bid_packages').insert(insertRow).select('id').single()
  if (error) return pgErrorResponse(error)

  await logBotChange(bot, supabase, {
    job_id: row.job_id || null, entity_type: 'bid_package', entity_id: data.id, field_name: 'created',
    new_value: row.title, note: 'Bid package created (open)',
  })
  return Response.json({ ok: true, id: data.id }, { status: 201 })
})

export const { PUT, PATCH, DELETE } = refusedMethods
