// Purchase-order delete / numbering rules (prompt 128) used by app/api/purchase-orders.
// Pure — no DB imports.

// Prompt 128: POs are never closed any more (a wrong PO is deleted). A legacy closed PO
// may only be reopened, to received (the job pages' Reopen) or issued.
export const PO_CANT_CLOSE_MESSAGE = "POs can't be closed. Delete a wrong PO instead."

// DELETE refusals (prompt 128), checked in this order. All 409.
export const PO_DELETE_MESSAGES = {
  onDraw: n => (n != null && n !== '' ? `Take it off Draw #${n} first` : 'Take it off the draw first'),
  paid: 'A payment or approval is recorded on this PO. Remove that first.',
  invoice: 'Delete the invoice first',
  linkedDc: 'An approved direct cost is linked to this PO. Unlink or remove that first.',
}

// PO-<job#>-NNN: the next number is the highest existing suffix on this job + 1 (not
// count + 1, which reuses a number after a middle PO is deleted).
const escapeRe = t => String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export function nextPONumber(jobNumber, existingNumbers = []) {
  const prefix = `PO-${jobNumber || 'XX'}-`
  const re = new RegExp(`^${escapeRe(prefix)}(\\d+)$`)
  let max = 0
  for (const n of existingNumbers || []) {
    const m = re.exec(String(n || '').trim())
    if (m) max = Math.max(max, parseInt(m[1], 10) || 0)
  }
  return { prefix, seq: max + 1, po_number: prefix + String(max + 1).padStart(3, '0') }
}
