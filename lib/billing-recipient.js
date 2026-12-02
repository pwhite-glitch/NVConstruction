// Who gets the lien waiver / approval email for a sub billing (prompt 120).
//
// One resolver for sendLienWaiver (lib/lien-waiver.js) and billingRecipient
// (app/api/billing-entry). Office-entered residential bills usually have no sub_email and no
// sub_id, so the old "sub_email, else profiles.<email>" lookup found nothing. public.profiles
// has NO email column (it has invite_email); this file never reads or writes one.
//
// Order (first non-empty email wins):
//   1. billing_submissions.sub_email                                   → 'sub_email'
//   2. billing sub_id: auth user email, then profiles.invite_email     → 'auth' / 'invite_email'
//   3. the job's subcontract for this company (sameCompany), its sub_id → 'subcontract'
//   4. a matching portal profile (company name / company id)           → 'profile'
//   5. sub_directory.email for the company                             → 'directory'
//   6. companies.email for the company                                 → 'company'
// Two different addresses at the same step → no email ({ email: null, ambiguous: step }), so
// the office is asked instead of a guess. Lookup errors (missing table / column) count as
// "nothing found" and never throw.
import { companyKey, sameCompany } from './company-name'

export const RECIPIENT_SOURCES = ['sub_email', 'auth', 'invite_email', 'subcontract', 'profile', 'directory', 'company']

// Loose shape check for an address typed by the office or found in a table.
export function looksLikeEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v ?? '').trim())
}

const clean = v => {
  const s = String(v ?? '').trim()
  return looksLikeEmail(s) ? s : null
}

// The single distinct email among `list` (case-insensitive), null when none,
// or { conflict: true } when two different addresses appear.
function unique(list) {
  const seen = new Map()
  for (const v of list) {
    const e = clean(v)
    if (e && !seen.has(e.toLowerCase())) seen.set(e.toLowerCase(), e)
  }
  if (seen.size > 1) return { conflict: true }
  return seen.size ? { email: [...seen.values()][0] } : null
}

// Longest word of the company key, used to narrow a name search server side (ilike);
// the exact match is sameCompany in JS. companyKey only keeps [a-z0-9 ], so no LIKE wildcards.
function nameProbe(name) {
  const words = companyKey(name).split(' ').filter(w => w && w !== 'and')
  if (!words.length) return null
  return words.reduce((a, b) => (b.length > a.length ? b : a))
}

async function safe(promise) {
  try {
    const { data, error } = await promise
    return error ? null : data
  } catch {
    return null
  }
}

// Email for one portal user: auth login first, then profiles.invite_email.
async function userEmail(db, authAdmin, userId) {
  if (!userId) return null
  if (authAdmin?.getUserById) {
    const data = await safe(authAdmin.getUserById(userId))
    const e = clean(data?.user?.email)
    if (e) return { email: e, via: 'auth' }
  }
  const prof = await safe(db.from('profiles').select('id, invite_email').eq('id', userId).maybeSingle())
  const e = clean(prof?.invite_email)
  return e ? { email: e, via: 'invite_email' } : null
}

const found = (email, source) => ({ email, source })
const ambiguous = step => ({ email: null, source: null, ambiguous: step })

// resolveWaiverRecipient(db, billing, { authAdmin?, subcontractId? }) → { email, source }
// `billing` needs: sub_email, sub_id, job_id, company_name. Read-only: nothing is written here.
export async function resolveWaiverRecipient(db, billing, { authAdmin = db?.auth?.admin, subcontractId = null } = {}) {
  if (!billing) return found(null, null)
  const company = String(billing.company_name ?? '')

  // 1. Address saved on the billing.
  const stored = clean(billing.sub_email)
  if (stored) return found(stored, 'sub_email')

  // 2. The billing's own portal user.
  const tried = new Set()
  if (billing.sub_id) {
    tried.add(billing.sub_id)
    const u = await userEmail(db, authAdmin, billing.sub_id)
    if (u) return found(u.email, u.via)
  }

  // 3. The job's subcontract for this company (or the one the office form picked).
  const companyIds = new Set()
  let contracts = []
  if (billing.job_id) {
    const rows = await safe(db.from('subcontracts').select('id, vendor_name, sub_id, company_id').eq('job_id', billing.job_id))
    contracts = (rows || []).filter(c => (subcontractId ? c.id === subcontractId : sameCompany(c.vendor_name, company)))
  }
  for (const c of contracts) if (c.company_id) companyIds.add(c.company_id)
  const contractUsers = [...new Set(contracts.map(c => c.sub_id).filter(id => id && !tried.has(id)))]
  if (contractUsers.length) {
    const emails = []
    for (const id of contractUsers) {
      tried.add(id)
      const u = await userEmail(db, authAdmin, id)
      if (u) emails.push(u.email)
    }
    const u = unique(emails)
    if (u?.conflict) return ambiguous('subcontract')
    if (u) return found(u.email, 'subcontract')
  }

  const probe = nameProbe(company)

  // Companies with this name (also feeds step 4's company-id match and step 6).
  let companies = []
  if (probe) {
    const rows = await safe(db.from('companies').select('id, name, email').ilike('name', `%${probe}%`))
    companies = (rows || []).filter(c => sameCompany(c.name, company))
  }
  for (const c of companies) companyIds.add(c.id)
  // Company-only job assignments whose company is one of these (Stanley House shape).
  if (billing.job_id && companyIds.size) {
    const rows = await safe(db.from('job_assignments').select('id, company_id, sub_id').eq('job_id', billing.job_id).in('company_id', [...companyIds]))
    for (const a of rows || []) if (a.company_id) companyIds.add(a.company_id)
  }

  // 4. A matching portal profile (by company name, or by company id).
  {
    const byName = probe ? await safe(db.from('profiles').select('id, company_name, company_id, invite_email').ilike('company_name', `%${probe}%`)) : null
    const byId = companyIds.size ? await safe(db.from('profiles').select('id, company_name, company_id, invite_email').in('company_id', [...companyIds])) : null
    const profiles = new Map()
    for (const p of byName || []) if (sameCompany(p.company_name, company)) profiles.set(p.id, p)
    for (const p of byId || []) profiles.set(p.id, p)
    for (const id of tried) profiles.delete(id)
    const emails = []
    for (const p of profiles.values()) {
      const e = clean(p.invite_email) || (await userEmail(db, authAdmin, p.id))?.email || null
      if (e) emails.push(e)
    }
    const u = unique(emails)
    if (u?.conflict) return ambiguous('profile')
    if (u) return found(u.email, 'profile')
  }

  // 5. Sub Directory.
  if (probe) {
    const rows = await safe(db.from('sub_directory').select('id, company_name, email').ilike('company_name', `%${probe}%`))
    const u = unique((rows || []).filter(d => sameCompany(d.company_name, company)).map(d => d.email))
    if (u?.conflict) return ambiguous('directory')
    if (u) return found(u.email, 'directory')
  }

  // 6. Companies table.
  {
    const u = unique(companies.map(c => c.email))
    if (u?.conflict) return ambiguous('company')
    if (u) return found(u.email, 'company')
  }

  return found(null, null)
}

// Message for "no recipient", shared by the waiver send and the approve path. Keeps the
// "No email on file" wording existing screens and tests look for.
export function noRecipientMessage(r) {
  if (r?.ambiguous) return `No email on file for this sub: more than one email matches ${r.ambiguous === 'directory' ? 'in the Sub Directory' : r.ambiguous === 'company' ? 'on the company' : 'for this company'}, so it was not guessed. Add the email with Send waiver.`
  return 'No email on file for this sub. Add an email with Send waiver to send it.'
}

// Client-safe pre-fill for the office billing form: the one Sub Directory email for this
// company (already loaded on the page). '' when none or more than one.
export function directoryEmailFor(directory, companyName) {
  const u = unique((directory || []).filter(d => sameCompany(d.company_name, companyName)).map(d => d.email))
  return u && !u.conflict ? u.email : ''
}
