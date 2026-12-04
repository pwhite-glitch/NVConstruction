import { createClient } from '@supabase/supabase-js'
import { requirePM } from '../../../lib/server-auth'
import { denyJob, isJobLimited } from '../../../lib/roles'
import { canEditBidPackage, NO_BID_ACCESS_MESSAGE } from '../../../lib/bid-access'
import { pickInvitationInsert } from '../../../lib/bid-record-columns'

// Prompt 135: the office "Add Invitation" record on /bid/[id]. Live RLS on
// bid_invitations has a SELECT policy only, so the browser cannot insert;
// this route writes with the service role after the same package checks as
// /api/bid-packages. It only records the invitation: it never sends email.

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

export async function POST(request) {
  const auth = await requirePM(request)
  if (auth.error) return auth.error

  try {
    const body = await request.json().catch(() => null)
    const row = pickInvitationInsert(body)
    if (row.error) return Response.json({ error: row.error }, { status: 400 })

    const { data: pkg, error: pkgErr } = await adminSupabase.from('bid_packages').select('*').eq('id', row.bid_package_id).maybeSingle()
    if (pkgErr) return Response.json({ error: pkgErr.message }, { status: 500 })
    if (!pkg) return Response.json({ error: 'Bid package not found.' }, { status: 404 })
    const refused = editError(auth, pkg)
    if (refused) return Response.json({ error: refused }, { status: 403 })
    const denied = await denyPackageJob(auth, pkg)
    if (denied) return denied

    const { data, error } = await adminSupabase.from('bid_invitations').insert(row).select('id').single()
    if (error) {
      const status = dbStatus(error)
      const message = status === 409 ? `${row.sub_email} is already invited to this bid package.` : error.message
      return Response.json({ error: message }, { status })
    }
    return Response.json({ ok: true, id: data.id })
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 })
  }
}
