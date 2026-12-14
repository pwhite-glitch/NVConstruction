// Prompt 149: the standard NV Construction subcontract, built on the server for a one-call
// SignWell send (POST /api/signing-requests with subcontract_id and no document). SERVER ONLY:
// the caller passes a service-role client and has already done its role / job checks.
//
// Same template (lib/buildSubcontractHtml.js) and same prefill rules (lib/subcontract-generator.js)
// as the job page's Generate / Edit & Print Contract: the rows are loaded here the way the page
// loads them, and every "which value wins" decision is left to the shared generator.
// Reads only. The one thing stored is the merged exhibits PDF, by buildAndStoreExhibits itself.

import { buildSubcontractHtml } from './buildSubcontractHtml'
import {
  buildGeneratorDefaults, matchDirectoryEntry, latestSavedFields, isSameSub, readGeneratorRows,
  JOB_LEVEL_KEYS, SUB_LEVEL_KEYS,
} from './subcontract-generator'
import { buildAndStoreExhibits } from './subcontract-exhibits-server'
import { normalizeStateOfOrganization } from './state-of-organization'

const blank = v => String(v ?? '').trim() === ''

// Saved generator fields for this job's subcontracts and this sub's on any job (the job page's
// loadGeneratorRows, server side). A failed read only means fewer saved values.
async function loadGeneratorRows(admin, sc, jobId) {
  const esc = v => String(v).replace(/[\\%_]/g, c => '\\' + c)
  const queries = [cols => admin.from('subcontracts').select(cols).eq('job_id', jobId)]
  if (sc.sub_id) queries.push(cols => admin.from('subcontracts').select(cols).eq('sub_id', sc.sub_id).limit(200))
  if (String(sc.vendor_name || '').trim()) queries.push(cols => admin.from('subcontracts').select(cols).ilike('vendor_name', esc(sc.vendor_name.trim())).limit(200))
  const results = await Promise.all(queries.map(q => readGeneratorRows(q).catch(e => ({ rows: [], error: e }))))
  const byId = new Map()
  for (const r of results) {
    if (r.error) console.warn('server subcontract: saved fields not loaded:', r.error?.message || r.error)
    for (const row of r.rows || []) byId.set(row.id, row)
  }
  if (results.some(r => r.missing)) console.warn('server subcontract: generator_fields column missing (migration 079 not applied).')
  return [...byId.values()]
}

/**
 * Build the contract for one subcontract.
 *   subcontract  the row the route loaded (id, job_id, status, vendor_name, bid_proposal_url, generator_fields)
 *   jobId        the job (already checked to own the subcontract)
 *   baseUrl      site URL for the logo (getSiteUrl())
 *   include      { proposal, billing, extras } exhibits to attach (false leaves one out)
 *   stateOverride  state of organization for this send only (prompt153); beats every saved value
 * Returns { error, status, code } when nothing may be sent, else
 * { html, title, form, exhibits, warnings }: html WITHOUT the exhibits appendix (the route
 * sanitizes it, then appends exhibits.appendix); exhibits is the buildAndStoreExhibits result
 * when a PDF was stored, else null.
 */
export async function buildServerSubcontractContract(admin, { subcontract, jobId, baseUrl = '', include = { proposal: true, billing: true, extras: true }, now = new Date(), stateOverride = '' } = {}) {
  // a. job
  const { data: job, error: jobErr } = await admin.from('jobs').select('*').eq('id', jobId).maybeSingle()
  if (jobErr) return { error: jobErr.message, status: 500 }
  if (!job) return { error: 'Job not found.', status: 404 }

  // b. the full subcontract row (the route's own select is narrower)
  const { data: sc, error: scErr } = await admin.from('subcontracts').select('*').eq('id', subcontract.id).maybeSingle()
  if (scErr) return { error: scErr.message, status: 500 }
  if (!sc) return { error: 'Subcontract not found.', status: 404 }

  // c. saved generator fields (this job, same sub)
  const rows = await loadGeneratorRows(admin, sc, jobId)

  // d. the sub's Directory row and profile
  let directory = []
  try {
    const { data, error } = await admin.from('sub_directory').select('*').eq('status', 'approved')
    if (error) console.warn('server subcontract: sub directory not loaded:', error.message)
    else directory = data || []
  } catch (e) {
    console.warn('server subcontract: sub directory not loaded:', e?.message || e)
  }
  let profile = null
  if (sc.sub_id) {
    try {
      const { data } = await admin.from('profiles').select('company_name').eq('id', sc.sub_id).maybeSingle()
      profile = data || null
    } catch { profile = null }
  }
  const sub = matchDirectoryEntry(directory, { subId: sc.sub_id || null, email: null, names: [sc.vendor_name, profile?.company_name] })
  const subName = sc.vendor_name || profile?.company_name || ''

  // e. job contacts
  let contacts = []
  try {
    const { data, error } = await admin.from('job_contacts').select('*').eq('job_id', jobId).order('created_at', { ascending: true })
    if (error) console.warn('server subcontract: job contacts not loaded:', error.message)
    else contacts = data || []
  } catch (e) {
    console.warn('server subcontract: job contacts not loaded:', e?.message || e)
  }

  // f. position in the job's list (the "-001" part of the subcontract number)
  let position = 1
  try {
    const { data: list, error } = await admin.from('subcontracts').select('id').eq('job_id', jobId)
      .order('created_at', { ascending: true }).order('id', { ascending: true })
    const ids = error ? [] : (list || []).map(r => r.id)
    const idx = ids.indexOf(sc.id)
    position = (idx >= 0 ? idx : ids.length) + 1
  } catch {
    position = 1
  }

  // g. the form, by the shared prefill rules
  const own = rows.find(r => r.id === sc.id)
  const form = buildGeneratorDefaults({
    job, subcontract: sc, subName, sub, contacts,
    latestJobFields: latestSavedFields(rows.filter(r => r.job_id === jobId), JOB_LEVEL_KEYS, { excludeId: sc.id }),
    latestSubFields: latestSavedFields(rows, SUB_LEVEL_KEYS, { excludeId: sc.id, match: r => isSameSub(r, sc) }),
    saved: own?.generator_fields || sc.generator_fields || null,
    position, now,
  })
  const stateOv = normalizeStateOfOrganization(stateOverride)
  if (stateOv) form.state_of_organization = stateOv

  // h. scope
  if (blank(form.scope_of_work)) form.scope_of_work = String(sc.description || '')
  if (blank(form.scope_of_work)) {
    return { error: 'This subcontract has no scope of work. Add a description (or scope in the generator fields) before sending. Nothing was sent.', status: 422, code: 'scope_required' }
  }
  // i. amount
  if (!(Number(sc.contract_value) > 0)) {
    return { error: 'This subcontract has no contract value. Nothing was sent.', status: 422, code: 'contract_value_required' }
  }

  // j. exhibits first: the contract body lists what is attached
  let ex
  try {
    ex = await buildAndStoreExhibits(admin, sc, { include, subtitle: sc.vendor_name || '' })
  } catch (e) {
    ex = { error: e?.message || 'unknown error' }
  }
  if (ex.error && !ex.path) {
    return { error: 'Nothing was sent: could not attach the exhibits (' + ex.error + ').', status: ex.code === 'too_large' ? 413 : 502, ...(ex.code ? { code: ex.code } : {}) }
  }
  if (ex.unreadable?.length) {
    const letterOf = u => u.letter || (u.key === 'proposal' ? 'A' : u.key === 'billing' ? 'B' : '?')
    return { error: 'Nothing was sent: could not read ' + ex.unreadable.map(u => `Exhibit ${letterOf(u)} (${u.name})`).join(' and ') + '. Try again.', status: 502 }
  }
  const exhibits = ex.path ? ex : null
  form.exhibit_list = exhibits ? (ex.included_exhibits || []).map(e => ({ letter: e.letter, title: e.title })) : []

  // k / l. contract and title (same text as the job page)
  const html = buildSubcontractHtml(form, baseUrl)
  const title = 'Subcontract — ' + form.sub_name + ' — Job #' + form.job_number

  // m. warnings (never block)
  const warnings = []
  if (blank(form.sub_address)) warnings.push('No subcontractor address on file.')
  if (blank(form.owner_address)) warnings.push('No owner address on file.')

  return { html, title, form, exhibits, warnings }
}
