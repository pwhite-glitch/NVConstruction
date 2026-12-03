import { createClient } from '@supabase/supabase-js'
import { requirePM } from '../../../lib/server-auth'
import { isMissingPaymentTypeColumn, PAYMENT_TYPE_NOT_SAVED_WARNING } from '../../../lib/payment-route'
import { todayCentral } from '../../../lib/central-date'
import { denyUnlessOnJob, seesAllJobs } from '../../../lib/roles'
import { logChange } from '../../../lib/change-log'
import { rejectMultipart, inlineFileContentError, verifyAttachment, attachmentErrorResponse } from '../../../lib/file-upload-server'
import { normalizePayerOverride, effectivePOPayer, jobPOPayer, paymentTypeForPayer, PO_PAYER_LABELS } from '../../../lib/po-invoices'
import { isMissingColumnError, missingColumnName } from '../../../lib/missing-column-retry'
import { isMissingPoLinkColumn } from '../../../lib/po-cash'
import { PO_CANT_CLOSE_MESSAGE, PO_DELETE_MESSAGES, nextPONumber } from '../../../lib/po-delete'
import { isMissingRelation } from '../../../lib/budget-line-refs'

const adminSupabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
)

// Every job-scoped PO operation uses denyUnlessOnJob: Owner/admin pass,
// PM/APM/super only on their own jobs (an unassigned super is refused).

// Columns of the STORED PO used for the status gates and change_log diffs.
const PO_GUARD_COLS = 'id, job_id, attachment_url, status, vendor_name, amount, payment_type, budget_item_id, draw_request_id, description, notes, po_number'

// A closed PO may only change status (reopen later); everything else is locked.
const CLOSED_EDITABLE = new Set(['status', 'issued_date'])
// Prompt 128: a legacy closed PO may only be reopened (received or issued) or deleted.
const CLOSED_REOPEN_TO = new Set(['received', 'issued'])

const isUniqueViolation = err => err?.code === '23505'

// Normalized the same way PUT stores lines, so a stored line and its re-sent copy match.
const lineKey = i => [i.description ?? '', parseFloat(i.qty) || 1, i.unit || '', parseFloat(i.unit_price) || 0].join('|')
const fmtAmount = n => String(Number(n) || 0)

// purchase_orders.payer_override (migration 082): 'nv' | 'owner' | null (follow the job).
const isMissingPayerOverride = err => isMissingColumnError(err) && missingColumnName(err) === 'payer_override'
const PAYER_OVERRIDE_NOT_SAVED_WARNING = 'The per-PO "who pays" choice was not saved: it needs database migration 082. The rest of the PO was saved.'
const payerText = v => (v ? PO_PAYER_LABELS[v] + ' (this PO)' : 'Follow job')

// Load a PO by id and guard its real job. Returns { po } or { denied }.
async function loadPOForCaller(auth, id) {
  const { data: po, error } = await adminSupabase.from('purchase_orders').select(PO_GUARD_COLS).eq('id', id).maybeSingle()
  if (error) return { denied: Response.json({ error: error.message }, { status: 500 }) }
  if (!po) return { denied: Response.json({ error: 'Purchase order not found.' }, { status: 404 }) }
  const denied = await denyUnlessOnJob(adminSupabase, auth, po.job_id)
  if (denied) return { denied }
  return { po }
}

// budget_item_id / draw_request_id must belong to the PO's job. Returns a Response or null.
async function denyForeignRefs(jobId, { budget_item_id, draw_request_id }) {
  const checks = [['budget_items', budget_item_id, 'Budget line'], ['draw_requests', draw_request_id, 'Draw']]
  for (const [table, refId, label] of checks) {
    if (!refId) continue
    const { data, error } = await adminSupabase.from(table).select('id, job_id').eq('id', refId).maybeSingle()
    if (error) return Response.json({ error: error.message }, { status: 500 })
    if (!data || data.job_id !== jobId) return Response.json({ error: `${label} is not on this purchase order's job.` }, { status: 400 })
  }
  return null
}

// A new attachment is attachment: { path, uploadReceipt }, uploaded directly to Storage
// (POST /api/file-upload, target po-attachment) for this job (and, on PUT, this PO).
// Multipart is refused. attachment_url stays the raw storage path.
async function readPOBody(request) {
  const multipart = rejectMultipart(request)
  if (multipart) return { error: multipart }
  let body
  try { body = await request.json() } catch { return { error: Response.json({ error: 'Invalid JSON body' }, { status: 400 }) } }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: Response.json({ error: 'Invalid JSON body' }, { status: 400 }) }
  const inline = inlineFileContentError(body)
  if (inline) return { error: Response.json({ error: inline }, { status: 400 }) }
  return { body }
}

export async function GET(request) {
  const auth = await requirePM(request)
  if (auth.error) return auth.error
  const { searchParams } = new URL(request.url)

  const sign = searchParams.get('sign')
  if (sign) {
    // Only sign a path that is a real PO's attachment, and only for callers on that PO's job.
    const { data: po, error: poErr } = await adminSupabase.from('purchase_orders').select('id, job_id').eq('attachment_url', sign).limit(1).maybeSingle()
    if (poErr) return Response.json({ error: poErr.message }, { status: 500 })
    if (!po) return Response.json({ error: 'Attachment not found.' }, { status: 404 })
    const denied = await denyUnlessOnJob(adminSupabase, auth, po.job_id)
    if (denied) return denied
    const { data, error } = await adminSupabase.storage.from('purchase-order-docs').createSignedUrl(sign, 3600)
    if (error || !data?.signedUrl) return Response.json({ error: error?.message || 'Could not generate URL' }, { status: 500 })
    return Response.json({ signedUrl: data.signedUrl })
  }

  const job_id = searchParams.get('job_id')

  // No job_id: list POs across all jobs (admin Purchase Orders tab). Owner/admin only.
  if (!job_id) {
    if (!seesAllJobs(auth.role)) {
      return Response.json({ error: 'Only an Owner or Admin can list purchase orders across all jobs. Open a job to see its POs.' }, { status: 403 })
    }
    const { data: pos, error } = await adminSupabase
      .from('purchase_orders')
      .select('*, jobs(job_number, project_name)')
      .order('created_at', { ascending: false })
    if (error) return Response.json({ error: error.message }, { status: 500 })
    return Response.json({ purchase_orders: pos || [] })
  }

  const denied = await denyUnlessOnJob(adminSupabase, auth, job_id)
  if (denied) return denied

  const { data: pos, error } = await adminSupabase
    .from('purchase_orders')
    .select('*, purchase_order_items(*)')
    .eq('job_id', job_id)
    .order('created_at', { ascending: false })

  if (error) return Response.json({ error: error.message }, { status: 500 })

  const sorted = (pos || []).map(po => ({
    ...po,
    purchase_order_items: (po.purchase_order_items || []).sort((a, b) => a.sort_order - b.sort_order),
  }))

  return Response.json({ purchase_orders: sorted })
}

export async function POST(request) {
  const auth = await requirePM(request)
  if (auth.error) return auth.error
  try {
    const parsed = await readPOBody(request)
    if (parsed.error) return parsed.error
    const body = parsed.body
    let attachment_url = null

    const { job_id, vendor_name, description, budget_item_id, notes, status = 'draft', items = [], created_by, attachment } = body
    let { payment_type } = body
    const payerOverride = normalizePayerOverride(body.payer_override)
    if (payerOverride === 'invalid') return Response.json({ error: 'Who pays must be "nv", "owner" or blank (follow the job).' }, { status: 400 })

    if (!job_id || !vendor_name) return Response.json({ error: 'job_id and vendor_name required' }, { status: 400 })
    if (status === 'closed') return Response.json({ error: PO_CANT_CLOSE_MESSAGE }, { status: 400 })
    const denied = await denyUnlessOnJob(adminSupabase, auth, job_id)
    if (denied) return denied
    const { data: jobRow, error: jobErr } = await adminSupabase.from('jobs').select('*').eq('id', job_id).maybeSingle()
    if (jobErr) return Response.json({ error: jobErr.message }, { status: 500 })
    if (!jobRow) return Response.json({ error: 'Job not found.' }, { status: 404 })
    const refDenied = await denyForeignRefs(job_id, { budget_item_id })
    if (refDenied) return refDenied
    if (attachment !== undefined && attachment !== null) {
      const v = await verifyAttachment(adminSupabase, attachment, { target: 'po-attachment', subject: auth.userId, ctx: { job: job_id } })
      if (!v.ok) return attachmentErrorResponse(v)
      attachment_url = v.path
    }

    const { data: numRows, error: numErr } = await adminSupabase.from('purchase_orders').select('po_number').eq('job_id', job_id)
    if (numErr) return Response.json({ error: numErr.message }, { status: 500 })
    const numbering = nextPONumber(jobRow?.job_number, (numRows || []).map(r => r.po_number))
    let seq = numbering.seq
    const po_number = numbering.po_number

    const amount = items.reduce((a, i) => a + (parseFloat(i.qty) || 1) * (parseFloat(i.unit_price) || 0), 0)

    const insertRow = { job_id, po_number, vendor_name, description: description || null, budget_item_id: budget_item_id || null, notes: notes || null, status, amount, issued_date: status === 'issued' ? todayCentral() : null, created_by: created_by || null, attachment_url }

    // Migration 082: the job's "who pays vendors" + an optional per-PO override decide the payer;
    // the legacy payment_type is written to match it, so older readers agree.
    if (payerOverride !== undefined) insertRow.payer_override = payerOverride
    if (jobPOPayer(jobRow)) payment_type = paymentTypeForPayer(effectivePOPayer({ payer_override: payerOverride ?? null }, jobRow))

    // Try with payment_type first; if the column doesn't exist yet (migration 004), save the rest and warn
    if (payment_type) insertRow.payment_type = payment_type
    let warning = null
    let po = null, poErr = null
    // A unique conflict on po_number (two POs saved at once) takes the next number and retries.
    for (let attempt = 0; attempt < 5; attempt++) {
      ({ data: po, error: poErr } = await adminSupabase.from('purchase_orders').insert(insertRow).select().single())
      if ('payer_override' in insertRow && isMissingPayerOverride(poErr)) {
        delete insertRow.payer_override
        const retry = await adminSupabase.from('purchase_orders').insert(insertRow).select().single()
        po = retry.data; poErr = retry.error
        if (!poErr && payerOverride) warning = PAYER_OVERRIDE_NOT_SAVED_WARNING
      }
      if (payment_type && isMissingPaymentTypeColumn(poErr)) {
        delete insertRow.payment_type
        const retry = await adminSupabase.from('purchase_orders').insert(insertRow).select().single()
        po = retry.data; poErr = retry.error
        if (!poErr) warning = PAYMENT_TYPE_NOT_SAVED_WARNING
      }
      if (!isUniqueViolation(poErr)) break
      seq += 1
      insertRow.po_number = numbering.prefix + String(seq).padStart(3, '0')
    }

    if (poErr) return Response.json({ error: poErr.message }, { status: 500 })

    if (items.length > 0) {
      const lineItems = items.map((i, idx) => ({
        po_id: po.id,
        description: i.description,
        qty: parseFloat(i.qty) || 1,
        unit: i.unit || null,
        unit_price: parseFloat(i.unit_price) || 0,
        amount: (parseFloat(i.qty) || 1) * (parseFloat(i.unit_price) || 0),
        sort_order: idx,
      }))
      const { error: itemsErr } = await adminSupabase.from('purchase_order_items').insert(lineItems)
      if (itemsErr) {
        // Don't leave a PO with an amount but no lines.
        const { error: undoErr } = await adminSupabase.from('purchase_orders').delete().eq('id', po.id)
        return Response.json({ error: 'PO line items not saved: ' + itemsErr.message + (undoErr ? ` (PO ${po.po_number} was created without lines: ${undoErr.message})` : ' — nothing was saved.') }, { status: 500 })
      }
    }

    return Response.json(warning ? { purchase_order: po, warning } : { purchase_order: po })
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 })
  }
}

export async function PUT(request) {
  const auth = await requirePM(request)
  if (auth.error) return auth.error
  try {
    const parsed = await readPOBody(request)
    if (parsed.error) return parsed.error
    let newAttachmentUrl = undefined

    // attachment omitted / null keeps the saved attachment.
    const { id, items, attachment, ...fields } = parsed.body
    if (!id) return Response.json({ error: 'id required' }, { status: 400 })
    const { po, denied } = await loadPOForCaller(auth, id)
    if (denied) return denied
    // Prompt 128: nothing closes a PO any more (closed → closed included).
    if (fields.status === 'closed') return Response.json({ error: PO_CANT_CLOSE_MESSAGE }, { status: 400 })
    // The saved PO's job is authoritative. A PO can't be moved to another job here.
    if (fields.job_id !== undefined && fields.job_id !== po.job_id) {
      return Response.json({ error: 'A purchase order cannot be moved to another job.' }, { status: 400 })
    }
    const updates = {}
    if (fields.status !== undefined) {
      updates.status = fields.status
      if (fields.status === 'issued' && !fields.issued_date) updates.issued_date = todayCentral()
    }
    if (fields.vendor_name !== undefined) updates.vendor_name = fields.vendor_name
    if (fields.description !== undefined) updates.description = fields.description || null
    if (fields.budget_item_id !== undefined) updates.budget_item_id = fields.budget_item_id || null
    if (fields.notes !== undefined) updates.notes = fields.notes || null
    if (fields.payment_type) updates.payment_type = fields.payment_type  // requires migration 004
    if (fields.draw_request_id !== undefined) updates.draw_request_id = fields.draw_request_id || null
    if (fields.drawn_at !== undefined) updates.drawn_at = fields.drawn_at || null
    // Per-PO "who pays" override (migration 082). Before 082 it is dropped with a warning.
    const payerOverride = normalizePayerOverride(fields.payer_override)
    if (payerOverride === 'invalid') return Response.json({ error: 'Who pays must be "nv", "owner" or blank (follow the job).' }, { status: 400 })
    let oldPayerOverride = null
    let payerWarning = null
    if (payerOverride !== undefined) {
      const { data: cur, error: curErr } = await adminSupabase.from('purchase_orders').select('payer_override').eq('id', id).maybeSingle()
      if (curErr && !isMissingColumnError(curErr)) return Response.json({ error: curErr.message }, { status: 500 })
      if (curErr) {
        if (payerOverride) payerWarning = PAYER_OVERRIDE_NOT_SAVED_WARNING
      } else {
        oldPayerOverride = cur?.payer_override ?? null
        updates.payer_override = payerOverride
        const { data: jobRow, error: jobErr } = await adminSupabase.from('jobs').select('*').eq('id', po.job_id).maybeSingle()
        if (jobErr) return Response.json({ error: jobErr.message }, { status: 500 })
        if (jobPOPayer(jobRow)) updates.payment_type = paymentTypeForPayer(effectivePOPayer({ payer_override: payerOverride }, jobRow))
      }
    }

    // Gate on the STORED status, never the client's. A closed PO accepts a status-only
    // change; any other column, line items (even []) or a new attachment is refused.
    const wantsUpload = attachment !== undefined && attachment !== null
    if (po.status === 'closed' && (items !== undefined || wantsUpload || Object.keys(updates).some(k => !CLOSED_EDITABLE.has(k)))) {
      return Response.json({ error: 'This purchase order is closed and cannot be edited.' }, { status: 409 })
    }
    // A legacy closed PO can only be reopened (to received or issued) — or deleted.
    if (po.status === 'closed' && 'status' in updates && !CLOSED_REOPEN_TO.has(updates.status)) {
      return Response.json({ error: 'A closed (legacy) PO can only be reopened as received or issued, or deleted.' }, { status: 409 })
    }

    // Prompt 111: POs go onto a draw only through /api/draw-requests (open draw, issued /
    // received, budget line set). Clearing (null) still works here for back-compat.
    if (updates.draw_request_id || updates.drawn_at) {
      return Response.json({ error: 'Add POs to a draw from the Draws tab (/api/draw-requests).' }, { status: 400 })
    }
    // A PO on a draw must keep a budget line (another same-job line is fine).
    const clearsLine = 'budget_item_id' in updates && !updates.budget_item_id && !!po.budget_item_id
    const staysOnDraw = !!po.draw_request_id && !('draw_request_id' in updates)
    if (clearsLine && staysOnDraw) {
      return Response.json({ error: 'This PO is on a draw request. Pick another line or take it off the draw first.' }, { status: 409 })
    }

    const refDenied = await denyForeignRefs(po.job_id, {
      budget_item_id: fields.budget_item_id || null,
      draw_request_id: fields.draw_request_id || null,
    })
    if (refDenied) return refDenied

    // Prior lines, for the change_log line-items summary (read before they are replaced).
    let oldItems = null
    if (items !== undefined) {
      const { data: prior, error: priorErr } = await adminSupabase.from('purchase_order_items').select('id, description, qty, unit, unit_price, amount, sort_order').eq('po_id', id)
      if (priorErr) return Response.json({ error: 'PO line items not saved: ' + priorErr.message }, { status: 500 })
      oldItems = (prior || []).slice().sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    }

    if (wantsUpload) {
      // Verified for THIS PO on its stored job. The closed gate above used the status read in
      // this request, so a PO closed while the file was uploading stays locked.
      const v = await verifyAttachment(adminSupabase, attachment, { target: 'po-attachment', subject: auth.userId, ctx: { job: po.job_id, rec: po.id } })
      if (!v.ok) return attachmentErrorResponse(v)
      newAttachmentUrl = v.path
    }
    if (newAttachmentUrl !== undefined) updates.attachment_url = newAttachmentUrl

    if (items !== undefined) {
      updates.amount = items.reduce((a, i) => a + (parseFloat(i.qty) || 1) * (parseFloat(i.unit_price) || 0), 0)
      const { error: delItemsErr } = await adminSupabase.from('purchase_order_items').delete().eq('po_id', id)
      if (delItemsErr) return Response.json({ error: 'PO line items not saved: ' + delItemsErr.message }, { status: 500 })
      if (items.length > 0) {
        const { error: insItemsErr } = await adminSupabase.from('purchase_order_items').insert(
          items.map((i, idx) => ({
            po_id: id,
            description: i.description,
            qty: parseFloat(i.qty) || 1,
            unit: i.unit || null,
            unit_price: parseFloat(i.unit_price) || 0,
            amount: (parseFloat(i.qty) || 1) * (parseFloat(i.unit_price) || 0),
            sort_order: idx,
          }))
        )
        if (insItemsErr) return Response.json({ error: 'PO line items not saved: ' + insItemsErr.message }, { status: 500 })
      }
    }

    let warning = null
    if (Object.keys(updates).length > 0) {
      // With a new attachment the write also requires the PO to still not be closed (a close that
      // lands while this request runs refuses the attachment instead of slipping it in).
      // Clearing the budget line also requires the PO to still be off every draw (a draw add
      // that lands while this request runs keeps its line instead).
      const guardLine = clearsLine && !('draw_request_id' in updates)
      const write = u => {
        let q = adminSupabase.from('purchase_orders').update(u).eq('id', id).eq('job_id', po.job_id)
        if (guardLine) q = q.is('draw_request_id', null)
        return wantsUpload ? q.neq('status', 'closed').select('id') : guardLine ? q.select('id') : q
      }
      let { data: upRows, error: upErr } = await write(updates)
      if ('payment_type' in updates && isMissingPaymentTypeColumn(upErr)) {
        const { payment_type: _pt, ...updatesWithout } = updates
        upErr = null
        if (Object.keys(updatesWithout).length > 0) {
          ({ data: upRows, error: upErr } = await write(updatesWithout))
        }
        if (!upErr) warning = PAYMENT_TYPE_NOT_SAVED_WARNING
      }
      if (upErr) return Response.json({ error: upErr.message }, { status: 500 })
      if (wantsUpload && !upRows?.length) return Response.json({ error: guardLine ? 'This purchase order changed (closed, or added to a draw request). Refresh and try again.' : 'This purchase order is closed and cannot be edited.' }, { status: 409 })
      if (guardLine && !upRows?.length) return Response.json({ error: 'This PO is on a draw request. Pick another line or take it off the draw first.' }, { status: 409 })
    }

    // change_log (server-only). Only real changes; logChange never throws.
    const diffs = []
    const add = (field_name, oldV, newV) => {
      const o = oldV == null || oldV === '' ? null : String(oldV)
      const n = newV == null || newV === '' ? null : String(newV)
      if (o !== n) diffs.push({ field_name, old_value: o, new_value: n })
    }
    if ('vendor_name' in updates) add('vendor_name', po.vendor_name, updates.vendor_name)
    if ('payment_type' in updates && !warning) add('payment_type', po.payment_type, updates.payment_type)
    if ('payer_override' in updates && oldPayerOverride !== updates.payer_override) add('payer_override', payerText(oldPayerOverride), payerText(updates.payer_override))
    if ('budget_item_id' in updates) add('budget_item_id', po.budget_item_id, updates.budget_item_id)
    if ('status' in updates) add('status', po.status, updates.status)
    if (items !== undefined) {
      add('amount', fmtAmount(po.amount), fmtAmount(updates.amount))
      const sameLines = oldItems.length === items.length && oldItems.every((o, idx) => lineKey(o) === lineKey(items[idx]))
      const oldSummary = `${oldItems.length} lines / ${fmtAmount(po.amount)}`
      const newSummary = `${items.length} lines / ${fmtAmount(updates.amount)}`
      // Same count and total but different lines still gets a row, marked so it isn't a no-op.
      if (!sameLines || oldSummary !== newSummary) add('line_items', oldSummary, oldSummary === newSummary ? `${newSummary} (lines changed)` : newSummary)
    }
    for (const d of diffs) {
      await logChange({ job_id: po.job_id, entity_type: 'purchase_order', entity_id: po.id, changed_by: auth.userId, ...d })
    }

    const warnings = [warning, payerWarning].filter(Boolean)
    return Response.json(warnings.length ? { ok: true, warning: warnings.join(' ') } : { ok: true })
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 })
  }
}

// Prompt 128: a PO can be deleted at any status (POs are no longer closed or cancelled),
// unless money or a draw already depends on it. HARD delete, like the old draft delete.
//  • requirePM (session) + loadPOForCaller (object level: Owner/admin pass, PM/APM only on
//    their job). Supers are refused (403) even on their job. The body is only { id }.
//  • Refused (409), in order: on a draw; an invoice with a payment / approval / ready to
//    pay / paid by owner; any invoice (po_invoices.po_id is ON DELETE RESTRICT — invoices
//    and payments are never cascaded); an approved direct cost linked through
//    direct_costs.purchase_order_id (only when that column exists — migration 067).
//  • change_log is written FIRST; if that write fails nothing is deleted.
//  • Then: sales_supplier_orders.linked_purchase_order_id is cleared (no FK), the PO's
//    lines are deleted (not relying on a cascade), then the PO. The attachment file stays.
const DELETE_FAILED = 'Could not delete this PO. Nothing was deleted. Try again, or ask the office.'
const deleteFail = (where, error, message = DELETE_FAILED) => {
  console.error(`[po delete] ${where}:`, error?.message || error)
  return Response.json({ error: message }, { status: 500 })
}

export async function DELETE(request) {
  const auth = await requirePM(request)
  if (auth.error) return auth.error
  if (auth.role === 'super') return Response.json({ error: 'Forbidden: supers cannot delete purchase orders.' }, { status: 403 })
  try {
    let body
    try { body = await request.json() } catch { return Response.json({ error: 'Invalid JSON body' }, { status: 400 }) }
    const id = body && typeof body === 'object' && !Array.isArray(body) ? body.id : null
    if (!id) return Response.json({ error: 'id required' }, { status: 400 })
    const { po, denied } = await loadPOForCaller(auth, id)
    if (denied) return denied

    // 1. On a draw.
    if (po.draw_request_id) {
      const { data: draw, error: drawErr } = await adminSupabase.from('draw_requests').select('id, draw_number').eq('id', po.draw_request_id).maybeSingle()
      return Response.json({ error: PO_DELETE_MESSAGES.onDraw(drawErr ? null : draw?.draw_number) }, { status: 409 })
    }

    // 2 / 3. Invoices (migration 082). No table yet = no invoices.
    const { data: invoices, error: invErr } = await adminSupabase.from('po_invoices')
      .select('id, paid_amount, paid_at, approved_at, ready_to_pay, paid_by_owner').eq('po_id', id)
    if (invErr && !isMissingRelation(invErr)) return deleteFail('po_invoices', invErr)
    const invs = invErr ? [] : (invoices || [])
    if (invs.some(i => Number(i.paid_amount || 0) > 0 || i.paid_at || i.approved_at || i.ready_to_pay || i.paid_by_owner)) {
      return Response.json({ error: PO_DELETE_MESSAGES.paid }, { status: 409 })
    }
    if (invs.length > 0) return Response.json({ error: PO_DELETE_MESSAGES.invoice }, { status: 409 })

    // 4. Approved direct cost linked to the PO — only when the 067 column exists.
    const { data: linked, error: dcErr } = await adminSupabase.from('direct_costs')
      .select('id').eq('purchase_order_id', id).eq('status', 'approved').limit(1)
    if (dcErr && !isMissingPoLinkColumn(dcErr)) return deleteFail('direct_costs', dcErr)
    if (!dcErr && (linked || []).length > 0) return Response.json({ error: PO_DELETE_MESSAGES.linkedDc }, { status: 409 })

    // Lines: counted for the log, kept to put back if the PO delete itself fails.
    const { data: lines, error: linesErr } = await adminSupabase.from('purchase_order_items').select('*').eq('po_id', id)
    if (linesErr) return deleteFail('purchase_order_items read', linesErr)
    const lineCount = (lines || []).length

    // change_log FIRST. logChange never throws; a failed write stops the delete.
    const money = '$' + (Number(po.amount) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    const logged = await logChange({
      job_id: po.job_id, entity_type: 'purchase_order', entity_id: po.id, changed_by: auth.userId,
      field_name: 'deleted',
      old_value: [po.po_number || '(no PO #)', po.vendor_name || '(no vendor)', money, po.status || '(no status)'].join(' · '),
      new_value: null,
      note: `attachment: ${po.attachment_url || 'none'} · ${lineCount} line${lineCount === 1 ? '' : 's'}`,
    })
    if (!logged?.ok) return deleteFail('change_log', logged?.error, 'Could not record the delete in the change log, so nothing was deleted. Try again.')

    // Supplier orders that point at this PO (no FK): clear the link. No column = nothing to clear.
    const { error: soErr } = await adminSupabase.from('sales_supplier_orders').update({ linked_purchase_order_id: null }).eq('linked_purchase_order_id', id)
    if (soErr && !isMissingRelation(soErr) && !isMissingColumnError(soErr)) return deleteFail('sales_supplier_orders', soErr)

    const { error: delLinesErr } = await adminSupabase.from('purchase_order_items').delete().eq('po_id', id)
    if (delLinesErr) return deleteFail('purchase_order_items delete', delLinesErr)

    // Still off every draw at the moment of the delete (a draw add can land meanwhile).
    const { data: gone, error } = await adminSupabase.from('purchase_orders').delete()
      .eq('id', id).eq('job_id', po.job_id).is('draw_request_id', null).select('id')
    if (error || !(gone || []).length) {
      // Put the lines back so the PO is not left without them.
      if (lineCount) {
        const { error: undoErr } = await adminSupabase.from('purchase_order_items').insert(lines)
        if (undoErr) console.error('[po delete] restoring lines:', undoErr.message)
      }
      if (error?.code === '23503') return Response.json({ error: PO_DELETE_MESSAGES.invoice }, { status: 409 })
      if (error) return deleteFail('purchase_orders delete', error)
      return Response.json({ error: 'This PO changed (it was added to a draw). Refresh and try again.' }, { status: 409 })
    }
    return Response.json({ ok: true })
  } catch (e) {
    return deleteFail('unexpected', e)
  }
}
