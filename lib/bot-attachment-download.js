// Prompt 152: read-only file download for any bot key (GET /api/bot/v1/attachments).
// Pure helpers: no Supabase import. The route checks bucket, path and job scope with these,
// audits, then signs a short-lived URL with the service client.

// The only buckets this endpoint serves (exact, case sensitive).
export const BUCKET_ALLOWLIST = Object.freeze(['purchase-order-docs', 'receipts'])

// Lifetime of the signed URL, in seconds.
export const SIGNED_URL_SECONDS = 300

const MAX_PATH_LENGTH = 512
const MAX_DECODE_ROUNDS = 3
const CONTROL_CHARS = /[\x00-\x1f\x7f]/
const ENCODED_DANGER = /%(2e|2f|5c|00)/i

// Structural checks on one form of the path. true when it is safe.
function plainPathOk(p) {
  if (!p.trim()) return false
  if (p.length > MAX_PATH_LENGTH) return false
  if (CONTROL_CHARS.test(p)) return false
  if (p.includes('\\')) return false
  if (p.startsWith('/')) return false
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.' || seg === '..') return false
  }
  return true
}

// → { path } | { error: 'Invalid path' }
// The raw path and every form after up to 3 rounds of decodeURIComponent must pass the same
// checks, so encoded (%2e%2e, %2f, %5c, %00) and double-encoded variants are rejected too.
export function validateDownloadPath(path) {
  const invalid = { error: 'Invalid path' }
  if (typeof path !== 'string') return invalid
  if (!plainPathOk(path)) return invalid
  let current = path
  for (let i = 0; i < MAX_DECODE_ROUNDS; i++) {
    let decoded
    try { decoded = decodeURIComponent(current) } catch { return invalid }
    if (!plainPathOk(decoded)) return invalid
    if (decoded === current) break
    current = decoded
  }
  if (ENCODED_DANGER.test(current)) return invalid
  if (ENCODED_DANGER.test(path)) return invalid
  return { path }
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const JOB_FOLDER = new RegExp(`^(${UUID})/`, 'i')
const CO_ATTACHMENT = new RegExp(`^co-attachments/(${UUID})_`, 'i')

// The job id a storage path belongs to: '<uuid>/...' or 'co-attachments/<uuid>_...'. Null if none.
export function jobIdFromPath(path) {
  if (typeof path !== 'string') return null
  const m = JOB_FOLDER.exec(path) || CO_ATTACHMENT.exec(path)
  return m ? m[1].toLowerCase() : null
}
