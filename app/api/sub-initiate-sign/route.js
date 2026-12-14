import { createClient } from '@supabase/supabase-js'
import { requireAuth, isSub } from '../../../lib/server-auth'
import { buildSubcontractHtml } from '../../../lib/buildSubcontractHtml'
import { getSiteUrl } from '../../../lib/site-url'
import { withExhibitAppendix } from '../../../lib/subcontract-exhibits'
import { buildAndStoreExhibits } from '../../../lib/subcontract-exhibits-server'
import { isSignwellOpen } from '../../../lib/signwell-status'
import { matchDirectoryEntry, resolveContractAddresses } from '../../../lib/subcontract-generator'
import { resolveStateOfOrganization } from '../../../lib/state-of-organization'

const adminSupabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
)

// Merging the exhibits reads every file from Storage server-side.
export const maxDuration = 60

export async function POST(request) {
  // Sub must be authenticated — derive identity from session, never from body
  const auth = await requireAuth(request)
  if (auth.error) return auth.error

  try {
    const { subcontract_id } = await request.json()
    if (!subcontract_id) return Response.json({ error: 'subcontract_id required' }, { status: 400 })

    const sub_user_id = auth.userId  // always from verified session

    // Verify the subcontract belongs to this sub (or their company)
    const { data: sc } = await adminSupabase
      .from('subcontracts')
      .select('*, jobs(*)')
      .eq('id', subcontract_id)
      .single()

    if (!sc || sc.status === 'draft') return Response.json({ error: 'Subcontract not found' }, { status: 404 })

    const isDirectSub = sc.sub_id === sub_user_id
    let isCompanySub = false
    if (!isDirectSub && auth.companyId) {
      isCompanySub = sc.company_id === auth.companyId
    }
    if (!isDirectSub && !isCompanySub) {
      return Response.json({ error: 'Not authorized' }, { status: 403 })
    }

    // Prompt 98: out for signature on SignWell → the sub signs from SignWell's email, not here
    // (no second, built-in signing link). Before migration 081 these fields are undefined.
    if (sc.signwell_document_id && isSignwellOpen(sc.signwell_status)) {
      return Response.json({ error: 'This subcontract was sent to you through SignWell. Please sign it from the SignWell email.', code: 'signwell_open' }, { status: 409 })
    }

    // Return existing request if one exists
    const { data: existing } = await adminSupabase
      .from('signing_requests')
      .select('token, status')
      .eq('subcontract_id', subcontract_id)
      .in('status', ['pending', 'signed']) // a voided link is never handed out again
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (existing) return Response.json({ token: existing.token, status: existing.status })

    // Get sub email from auth — never from profiles.email which may be stale
    const { data: authUser } = await adminSupabase.auth.admin.getUserById(sub_user_id)
    const signer_email = authUser?.user?.email || ''

    // Prompt 102: the same sub / owner addresses the Gen Contract form would start with
    // (saved generator_fields → Directory row / job). A failed Directory read only leaves
    // the sub address blank.
    let dirSub = null
    try {
      const { data: dirRows, error: dirErr } = await adminSupabase.from('sub_directory').select('*').eq('status', 'approved')
      if (dirErr) console.error('sub-initiate-sign: directory read failed:', dirErr.message)
      else dirSub = matchDirectoryEntry(dirRows, { subId: sc.sub_id, email: signer_email, names: [sc.vendor_name] })
    } catch (e) {
      console.error('sub-initiate-sign: directory read failed:', e.message)
    }

    // Build subcontract HTML
    const job = sc.jobs || {}
    const addr = resolveContractAddresses({ saved: sc.generator_fields, sub: dirSub, job })
    const yr = new Date().getFullYear()
    const jobNum = job.job_number || '000'
    const f = {
      date: new Date().toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' }),
      sub_name: sc.vendor_name || 'Subcontractor',
      sub_address: addr.sub_address,
      entity_type: 'sole proprietorship',
      state_of_organization: resolveStateOfOrganization({ saved: sc.generator_fields?.state_of_organization, sub: dirSub }),
      trade: sc.description || '',
      project_name: job.project_name || '',
      project_address: job.location || '',
      owner_name: job.owner_company || job.owner_name || '',
      owner_address: addr.owner_address,
      contract_amount: String(sc.contract_value || 0),
      pay_pct: '100',
      scope_of_work: sc.description || '',
      job_number: jobNum,
      subcontract_number: `${yr}-${jobNum}-001`,
      pm_name: 'Peyton White',
      superintendent: 'Landon Moore',
      cover_letter_body: 'Please carefully review paragraphs # 5 and #23 of the enclosed contract. All change orders must have written authorization (defined as a formal NV Construction change order or an email approval defining scope and cost) from the Project Manager before work is commenced in order to ensure you will be paid for the work.',
      contract_documents: 'Subcontractor Proposal\nLink to Current Plan Sheets\nExhibit A Attached\nExhibit B Attached\nSchedule',
      scope_notes: '* Change Orders: You must receive written authorization from the Project Manager before you begin the work.\n* Daily broom swept clean-up of all trash & debris\n* Comply with all OSHA regulations.',
    }

    // Prompt 97: attach Exhibit A (proposal) / B (job billing schedule) when on file, and
    // (prompt 103) the extra exhibits C, D, … saved on the subcontract. The sub can't choose
    // here, so missing ones are skipped and a failure only leaves them off (logged). Built
    // first so the contract body lists exactly the exhibits attached.
    let ex = null
    try {
      ex = await buildAndStoreExhibits(adminSupabase, sc, { subtitle: sc.vendor_name || '' })
      if (!ex.path && ex.error) console.error('sub-initiate-sign: exhibits not attached:', ex.error)
    } catch (e) {
      ex = null
      console.error('sub-initiate-sign: exhibits not attached:', e.message)
    }
    f.exhibit_list = ex?.path ? (ex.included_exhibits || []).map(e => ({ letter: e.letter, title: e.title })) : []

    const baseUrl = getSiteUrl()
    let document_html = buildSubcontractHtml(f, baseUrl)
    if (ex?.path) document_html = withExhibitAppendix(document_html, ex.appendix)
    const document_title = `Subcontract — ${sc.vendor_name || 'Sub'} · #${jobNum}`

    // The signer is the logged-in person (profiles.full_name), never the company.
    // No name on file: store null so the sign page accepts their typed full name.
    const { data: profile } = await adminSupabase
      .from('profiles')
      .select('full_name')
      .eq('id', sub_user_id)
      .maybeSingle()
    const signer_name = String(profile?.full_name || '').trim() || null

    const { data: row, error: insertErr } = await adminSupabase
      .from('signing_requests')
      .insert({
        job_id: sc.job_id,
        subcontract_id,
        signer_email,
        signer_name,
        document_html,
        document_title,
        created_by: sub_user_id,
      })
      .select('token')
      .single()

    if (insertErr) return Response.json({ error: insertErr.message }, { status: 500 })
    return Response.json({ token: row.token })
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 })
  }
}
