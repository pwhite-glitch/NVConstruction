import { createClient } from '@supabase/supabase-js'
import { authenticatePartnerBot } from '../../../../../lib/bot-bridge'
import { BUCKETS, SIGNED_URL_SECONDS, FILE_LIST_MAX, isSafeStoragePath } from '../../../../../lib/bot-tables'

// Prompt 146b: read-only storage access for partner bots only.
// GET ?bucket=&path=   → a 300-second signed download URL
// GET ?bucket=&prefix= → list objects under prefix ('' = bucket root)
// No upload, delete or move. The signed URL is only ever returned in the response body.

let adminSupabase = null
function getAdmin() {
  if (!adminSupabase) adminSupabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
  return adminSupabase
}

const json = (body, status = 200, headers) => Response.json(body, { status, headers })
const BAD_PATH = 'Invalid path: no "..", backslashes, control characters or leading "/"'

function intParam(raw, def, max) {
  if (raw == null || raw === '') return def
  if (!/^[0-9]+$/.test(raw)) return null
  const n = parseInt(raw, 10)
  return max != null ? Math.min(n, max) : n
}

export async function GET(request) {
  const auth = await authenticatePartnerBot(request)
  if (!auth) return json({ error: 'A partner Bot API key is required' }, 401)
  if (auth.error) return auth.error

  const sp = new URL(request.url).searchParams
  const bucket = sp.get('bucket')
  if (!BUCKETS.includes(bucket)) return json({ error: 'Unknown bucket', buckets: [...BUCKETS] }, 400)

  const path = sp.get('path')
  const prefix = sp.get('prefix')
  try {
    if (path != null) {
      if (path === '' || !isSafeStoragePath(path)) return json({ error: BAD_PATH }, 400)
      const { data, error } = await getAdmin().storage.from(bucket).createSignedUrl(path, SIGNED_URL_SECONDS)
      if (error || !data?.signedUrl) {
        const msg = error?.message || 'Could not sign the file URL'
        return json({ error: msg }, /not.?found/i.test(msg) ? 404 : 500)
      }
      return json({ signed_url: data.signedUrl, expires_in: SIGNED_URL_SECONDS })
    }

    if (prefix != null) {
      // A folder prefix may end in '/' ("<job id>/"); every segment before it must be safe.
      if (prefix !== '' && !isSafeStoragePath(prefix.replace(/\/+$/, ''))) return json({ error: BAD_PATH }, 400)
      const limit = intParam(sp.get('limit'), FILE_LIST_MAX, FILE_LIST_MAX)
      const offset = intParam(sp.get('offset'), 0)
      if (!limit || offset == null) return json({ error: 'limit must be 1-200 and offset a whole number' }, 400)
      const { data, error } = await getAdmin().storage.from(bucket).list(prefix, {
        limit, offset, sortBy: { column: 'name', order: 'asc' },
      })
      if (error) return json({ error: error.message || 'Could not list files' }, 500)
      const rows = (data || []).map(o => ({
        name: o.name, id: o.id ?? null, updated_at: o.updated_at ?? null, created_at: o.created_at ?? null, metadata: o.metadata ?? null,
      }))
      return json({ data: rows, limit, offset })
    }

    return json({ error: 'path or prefix is required' }, 400)
  } catch (e) {
    return json({ error: e?.message || 'Server error' }, 500)
  }
}

const notAllowed = () => json({ error: 'Method not allowed' }, 405, { Allow: 'GET' })
export const POST = notAllowed
export const PUT = notAllowed
export const PATCH = notAllowed
export const DELETE = notAllowed
