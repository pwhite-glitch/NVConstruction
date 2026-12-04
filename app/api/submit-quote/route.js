import { createClient } from '@supabase/supabase-js'
import { requireAuth, isSub } from '../../../lib/server-auth'
import { pickSubmissionInsert } from '../../../lib/bid-record-columns'

// Prompt 137: the sub side of bidding on /submit (Bid Invites tab).
// Live RLS on bid_invitations / bid_submissions is SELECT-only and bid_packages /
// bid_plans are staff-only, so a sub's browser can neither read the package nor
// record a quote. This route does the reads and writes with the service role,
// only for a signed-in sub (staff get 403), only on packages the caller was
// invited to. It never sends email: the /submit page still sends the office
// notice itself after a successful save.
//
//   GET                     → { invitations: [...] }  the caller's invitations
//   GET ?id=<package id>    → { package, plans, myBid, invitation }  (marks 'invited' → 'viewed')
//   POST { action: 'upload-url', bid_package_id, file_name } → { signedUrl, path }  (bid-docs)
//   POST { action: 'submit', bid_package_id, amount, notes?, doc_url? } → { ok, id }

const adminSupabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
)

const BID_DOCS_BUCKET = 'bid-docs'
const CLOSED_STATUSES = new Set(['closed', 'awarded'])
// What a sub may see of a package (the fields the Bid Invites tab shows).
const SAFE_PACKAGE_FIELDS = ['id', 'title', 'status', 'due_date', 'project_address', 'bid_instructions', 'insurance_req', 'description', 'scope_of_work']

const norm = v => (typeof v === 'string' ? v.trim().toLowerCase() : '')
const json = (body, status = 200) => Response.json(body, { status })
const dbStatus = e => (e?.code === '23505' ? 409 : ['23502', '23514', '22P02', '22003', 'PGRST204'].includes(e?.code) ? 400 : 500)
const dbFail = e => json({ error: e.message }, dbStatus(e))
const packageIdOf = v => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '')
// Escape LIKE wildcards so an email such as a_b@x.com matches only itself.
const likeLiteral = s => s.replace(/[\\%_]/g, c => `\\${c}`)

function safePackage(pkg) {
  if (!pkg) return null
  const out = {}
  for (const k of SAFE_PACKAGE_FIELDS) out[k] = pkg[k] ?? null
  return out
}

function safePlan(p) {
  return { id: p.id, file_name: p.file_name, storage_path: p.storage_path, uploaded_at: p.uploaded_at ?? null }
}

// requireAuth + sub role + the caller's identity for invite matching.
async function subCaller(request) {
  const auth = await requireAuth(request)
  if (auth.error) return { error: auth.error }
  if (!isSub(auth.role)) return { error: json({ error: 'Forbidden' }, 403) }
  const { data: profile, error } = await adminSupabase.from('profiles').select('*').eq('id', auth.userId).maybeSingle()
  if (error) return { error: json({ error: error.message }, 500) }
  const emails = [...new Set([norm(profile?.invite_email), norm(auth.email)].filter(Boolean))]
  return {
    auth,
    emails,
    companyName: (typeof profile?.company_name === 'string' && profile.company_name.trim()) || 'Unknown',
    subEmail: norm(auth.email) || norm(profile?.invite_email) || null,
  }
}

// An invitation / submission row belongs to the caller: same sub_id, or its
// sub_email (trimmed, case-insensitive) is the caller's invite_email or login email.
const isMine = (me, row) => !!row && ((row.sub_id && row.sub_id === me.auth.userId) || me.emails.includes(norm(row.sub_email)))

async function myInvitationsOn(me, packageId) {
  const { data, error } = await adminSupabase.from('bid_invitations').select('*').eq('bid_package_id', packageId)
  if (error) return { error: json({ error: error.message }, 500) }
  return { rows: (data || []).filter(r => isMine(me, r)) }
}

async function mySubmissionsOn(me, packageIds) {
  if (!packageIds.length) return { rows: [] }
  const { data, error } = await adminSupabase.from('bid_submissions').select('*').in('bid_package_id', packageIds)
  if (error) return { error: json({ error: error.message }, 500) }
  return { rows: (data || []).filter(r => isMine(me, r)) }
}

// The caller must hold an invitation on the package, and the package must exist.
async function guardInvited(me, packageId) {
  if (!packageId) return { error: json({ error: 'bid_package_id is required.' }, 400) }
  const inv = await myInvitationsOn(me, packageId)
  if (inv.error) return inv
  if (!inv.rows.length) return { error: json({ error: 'You are not invited to bid on this package.' }, 403) }
  const { data: pkg, error } = await adminSupabase.from('bid_packages').select('*').eq('id', packageId).maybeSingle()
  if (error) return { error: json({ error: error.message }, 500) }
  if (!pkg) return { error: json({ error: 'Bid package not found.' }, 404) }
  return { invitations: inv.rows, pkg }
}

const closedError = pkg => (CLOSED_STATUSES.has(pkg.status) ? json({ error: 'Bidding is closed for this package.' }, 409) : null)

// Basename only: no folders, no "..", no control characters.
function safeFileName(name) {
  if (typeof name !== 'string') return ''
  const base = name.split(/[\\/]/).pop() || ''
  return base.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\.\.+/g, '.').replace(/^\.+/, '').trim().slice(-120)
}

const docPrefix = (packageId, userId) => `${packageId}/${userId}-`
function ownDocPath(v, packageId, userId) {
  if (typeof v !== 'string') return null
  const p = v.trim()
  const prefix = docPrefix(packageId, userId)
  if (!p.startsWith(prefix) || p.length === prefix.length) return null
  const rest = p.slice(prefix.length)
  return rest.includes('/') || rest.includes('\\') || rest.includes('..') ? null : p
}

export async function GET(request) {
  const me = await subCaller(request)
  if (me.error) return me.error
  try {
    const id = packageIdOf(new URL(request.url).searchParams.get('id'))
    return id ? await detail(me, id) : await list(me)
  } catch (e) {
    return json({ error: e.message }, 500)
  }
}

async function list(me) {
  const found = new Map()
  const add = rows => { for (const r of rows || []) if (isMine(me, r)) found.set(r.id, r) }
  {
    const { data, error } = await adminSupabase.from('bid_invitations').select('*').eq('sub_id', me.auth.userId)
    if (error) return json({ error: error.message }, 500)
    add(data)
  }
  for (const email of me.emails) {
    // %…% tolerates stray whitespace in the stored email; isMine() then requires an exact match.
    const { data, error } = await adminSupabase.from('bid_invitations').select('*').ilike('sub_email', `%${likeLiteral(email)}%`)
    if (error) return json({ error: error.message }, 500)
    add(data)
  }
  const sorted = [...found.values()].sort((a, b) => String(b.sent_at || '').localeCompare(String(a.sent_at || '')))
  // One row per package (a sub may match two invitations on one package by id and by email).
  const invites = []
  const seen = new Set()
  for (const r of sorted) {
    if (seen.has(r.bid_package_id)) continue
    seen.add(r.bid_package_id)
    invites.push(r)
  }
  const pkgIds = invites.map(r => r.bid_package_id).filter(Boolean)
  let pkgs = []
  if (pkgIds.length) {
    const { data, error } = await adminSupabase.from('bid_packages').select('*').in('id', pkgIds)
    if (error) return json({ error: error.message }, 500)
    pkgs = data || []
  }
  const subs = await mySubmissionsOn(me, pkgIds)
  if (subs.error) return subs.error
  const invitations = invites.map(r => ({
    id: r.id,
    bid_package_id: r.bid_package_id,
    sub_email: r.sub_email ?? null,
    sub_id: r.sub_id ?? null,
    status: r.status,
    sent_at: r.sent_at ?? null,
    bid_packages: safePackage(pkgs.find(p => p.id === r.bid_package_id)),
    bid_submissions: subs.rows.filter(s => s.bid_package_id === r.bid_package_id),
  }))
  return json({ invitations })
}

async function detail(me, packageId) {
  const g = await guardInvited(me, packageId)
  if (g.error) return g.error
  const { data: plans, error: planErr } = await adminSupabase
    .from('bid_plans').select('id, file_name, storage_path, uploaded_at').eq('bid_package_id', packageId).order('uploaded_at')
  if (planErr) return json({ error: planErr.message }, 500)
  const subs = await mySubmissionsOn(me, [packageId])
  if (subs.error) return subs.error
  const myBid = subs.rows.sort((a, b) => String(b.submitted_at || '').localeCompare(String(a.submitted_at || '')))[0] || null

  // Opening an invite marks it viewed (only the caller's rows, only while still 'invited').
  const toView = g.invitations.filter(r => r.status === 'invited').map(r => r.id)
  if (toView.length) {
    const { error } = await adminSupabase.from('bid_invitations').update({ status: 'viewed' }).in('id', toView).eq('status', 'invited')
    if (error) return dbFail(error)
    for (const r of g.invitations) if (toView.includes(r.id)) r.status = 'viewed'
  }
  const inv = g.invitations[0]
  return json({
    package: safePackage(g.pkg),
    plans: (plans || []).map(safePlan),
    myBid,
    invitation: { id: inv.id, bid_package_id: inv.bid_package_id, sub_email: inv.sub_email ?? null, sub_id: inv.sub_id ?? null, status: inv.status, sent_at: inv.sent_at ?? null },
  })
}

export async function POST(request) {
  const me = await subCaller(request)
  if (me.error) return me.error
  try {
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return json({ error: 'Invalid request.' }, 400)
    const action = body.action || 'submit'
    if (action === 'upload-url') return await uploadUrl(me, body)
    if (action === 'submit') return await submit(me, body)
    return json({ error: 'Unknown action.' }, 400)
  } catch (e) {
    return json({ error: e.message }, 500)
  }
}

async function uploadUrl(me, body) {
  if (body.path != null || body.storage_path != null) return json({ error: 'The server chooses the upload path.' }, 400)
  const packageId = packageIdOf(body.bid_package_id)
  const g = await guardInvited(me, packageId)
  if (g.error) return g.error
  const closed = closedError(g.pkg)
  if (closed) return closed
  const safeName = safeFileName(body.file_name)
  if (!safeName) return json({ error: 'file_name is required.' }, 400)
  const path = `${docPrefix(packageId, me.auth.userId)}${Date.now()}-${safeName}`
  const { data, error } = await adminSupabase.storage.from(BID_DOCS_BUCKET).createSignedUploadUrl(path)
  if (error) return json({ error: error.message }, 500)
  return json({ signedUrl: data.signedUrl, path })
}

async function submit(me, body) {
  const packageId = packageIdOf(body.bid_package_id)
  const g = await guardInvited(me, packageId)
  if (g.error) return g.error
  const closed = closedError(g.pkg)
  if (closed) return closed

  // Amount / notes validation shared with the office picker (Prompt 135).
  const base = pickSubmissionInsert({ bid_package_id: packageId, amount: body.amount, notes: body.notes })
  if (base.error) return json({ error: base.error }, 400)

  const existing = await mySubmissionsOn(me, [packageId])
  if (existing.error) return existing.error
  if (existing.rows.length) return json({ error: 'You already submitted a quote on this package.' }, 409)

  // Identity, company and status come from the server, never the body.
  const row = {
    bid_package_id: packageId,
    sub_id: me.auth.userId,
    sub_email: me.subEmail,
    company_name: me.companyName,
    amount: base.amount,
    status: 'pending',
  }
  if (base.notes) row.notes = base.notes
  const doc = ownDocPath(body.doc_url, packageId, me.auth.userId)
  if (doc) row.doc_url = doc

  const { data, error } = await adminSupabase.from('bid_submissions').insert(row).select('id').single()
  if (error) return dbFail(error)

  const ids = g.invitations.map(r => r.id)
  const { error: invErr } = await adminSupabase.from('bid_invitations').update({ status: 'submitted' }).in('id', ids)
  // The quote is saved either way (a retry would 409), so report this as a warning.
  if (invErr) return json({ ok: true, id: data.id, warning: `Your quote was saved, but the invitation status was not updated: ${invErr.message}` })
  return json({ ok: true, id: data.id })
}
