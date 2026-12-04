import { createClient } from '@supabase/supabase-js'
import { requirePM } from '../../../lib/server-auth'
import { denyJob, isJobLimited } from '../../../lib/roles'
import { canEditBidPackage, NO_BID_ACCESS_MESSAGE } from '../../../lib/bid-access'
import { pickSubmissionInsert, pickSubmissionStatusPatch } from '../../../lib/bid-record-columns'

// Prompt 135: the office "Record Quote" and "Award" writes on /bid/[id].
// Live RLS on bid_submissions has a SELECT policy only, so the browser cannot
// insert or update; this route writes with the service role after the same
// package checks as /api/bid-packages. It never sends email.

const adminSupabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
)

async function denyPackageJob(auth, pkg) {
  if (!isJobLimited(auth.role)) return null
  return pkg?.job_id ? denyJob(adminSupabase, auth, pkg.job_id) : null
}

function editError(auth, pkg) {
  if (canEditBidPackage(auth.role, auth.userId, pkg)) return null
  if (auth.role === 'super') return 'Superintendents cannot change bid packages.'
  return auth.role === 'apm' ? NO_BID_ACCESS_MESSAGE : 'Forbidden'
}

const dbStatus = e => (e?.code === '23505' ? 409 : ['23502', '23514', '22P02', 'PGRST204'].includes(e?.code) ? 400 : 500)
const dbFail = e => Response.json({ error: e.message }, { status: dbStatus(e) })

// Load the package and run the package checks. Returns a Response when refused.
async function guardPackage(auth, packageId) {
  const { data: pkg, error } = await adminSupabase.from('bid_packages').select('*').eq('id', packageId).maybeSingle()
  if (error) return Response.json({ error: error.message }, { status: 500 })
  if (!pkg) return Response.json({ error: 'Bid package not found.' }, { status: 404 })
  const refused = editError(auth, pkg)
  if (refused) return Response.json({ error: refused }, { status: 403 })
  return denyPackageJob(auth, pkg)
}

export async function POST(request) {
  const auth = await requirePM(request)
  if (auth.error) return auth.error

  try {
    const body = await request.json().catch(() => null)
    const row = pickSubmissionInsert(body)
    if (row.error) return Response.json({ error: row.error }, { status: 400 })
    const refused = await guardPackage(auth, row.bid_package_id)
    if (refused) return refused

    const { data, error } = await adminSupabase.from('bid_submissions').insert(row).select('id').single()
    if (error) return dbFail(error)
    return Response.json({ ok: true, id: data.id })
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 })
  }
}

export async function PATCH(request) {
  const auth = await requirePM(request)
  if (auth.error) return auth.error

  try {
    const body = await request.json().catch(() => null)
    const id = typeof body?.id === 'string' ? body.id.trim() : ''
    if (!id) return Response.json({ error: 'id required' }, { status: 400 })
    const patch = pickSubmissionStatusPatch(body)
    if (patch.error) return Response.json({ error: patch.error }, { status: 400 })

    const { data: sub, error: subErr } = await adminSupabase.from('bid_submissions').select('id, bid_package_id').eq('id', id).maybeSingle()
    if (subErr) return Response.json({ error: subErr.message }, { status: 500 })
    if (!sub) return Response.json({ error: 'Quote not found.' }, { status: 404 })
    if (!sub.bid_package_id) return Response.json({ error: 'This quote is not on a bid package.' }, { status: 400 })
    const refused = await guardPackage(auth, sub.bid_package_id)
    if (refused) return refused

    const { error } = await adminSupabase.from('bid_submissions').update(patch).eq('id', id)
    if (error) return dbFail(error)
    return Response.json({ ok: true })
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 })
  }
}
