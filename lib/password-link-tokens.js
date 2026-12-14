// Server-only. Portal-issued password links (prompt151): reset and invite emails carry
//   <site>/set-password?token=<43-char base64url>
// that works once and stays valid for 30 days (Supabase's own links cap at 24 hours).
//
// Only the SHA-256 hex of the token is stored (public.password_link_tokens, migration 097).
// The raw token exists only in the emailed URL. Never log the raw token, its hash or a password.
//
// Until migration 097 is applied the table is missing: issuePasswordLink returns
// { ok:false, missingTable:true } and the callers fall back to the old Supabase links.
import { randomBytes, createHash } from 'crypto'
import { getSiteUrl } from './site-url'

export const PASSWORD_LINK_TTL_DAYS = 30
export const PASSWORD_LINK_PURPOSES = ['reset', 'invite']

const TABLE = 'password_link_tokens'
const DAY_MS = 24 * 60 * 60 * 1000

export function generateRawToken() {
  return randomBytes(32).toString('base64url')
}

export function hashToken(raw) {
  return createHash('sha256').update(String(raw)).digest('hex')
}

export function isPlausibleToken(raw) {
  return typeof raw === 'string' && /^[A-Za-z0-9_-]{43}$/.test(raw)
}

export function isMissingTokenTable(error) {
  if (!error) return false
  if (error.code === '42P01' || error.code === 'PGRST205') return true
  const msg = String(error.message || '')
  return /password_link_tokens/i.test(msg) && /does not exist|schema cache/i.test(msg)
}

export function passwordLinkUrl(raw) {
  return `${getSiteUrl()}/set-password?token=${raw}`
}

async function invalidateLive(db, userId, purpose, nowIso) {
  const { error } = await db.from(TABLE)
    .update({ used_at: nowIso })
    .eq('user_id', userId)
    .eq('purpose', purpose)
    .is('used_at', null)
  return error || null
}

/**
 * Issue a new 30-day link for userId + purpose. An older unused link of the same user and
 * purpose is marked used first (a newer link replaces the older one).
 * Returns { ok:true, url, raw, expiresAt } or { ok:false, missingTable, error }. Never throws.
 */
export async function issuePasswordLink(db, { userId, purpose, createdBy } = {}) {
  try {
    if (!userId) return { ok: false, missingTable: false, error: { message: 'userId required' } }
    if (!PASSWORD_LINK_PURPOSES.includes(purpose)) return { ok: false, missingTable: false, error: { message: 'bad purpose' } }
    for (let attempt = 0; attempt < 2; attempt++) {
      const now = Date.now()
      const nowIso = new Date(now).toISOString()
      const upErr = await invalidateLive(db, userId, purpose, nowIso)
      if (upErr) return { ok: false, missingTable: isMissingTokenTable(upErr), error: upErr }
      const raw = generateRawToken()
      const expiresAt = new Date(now + PASSWORD_LINK_TTL_DAYS * DAY_MS).toISOString()
      const { error } = await db.from(TABLE).insert({
        user_id: userId,
        token_hash: hashToken(raw),
        purpose,
        expires_at: expiresAt,
        created_by: createdBy || null,
      })
      if (!error) return { ok: true, url: passwordLinkUrl(raw), raw, expiresAt }
      // 23505: a concurrent issue for the same user + purpose won the partial unique index.
      if (error.code === '23505' && attempt === 0) continue
      return { ok: false, missingTable: isMissingTokenTable(error), error }
    }
    return { ok: false, missingTable: false, error: { message: 'could not issue link' } }
  } catch (e) {
    return { ok: false, missingTable: false, error: { message: e?.message || 'could not issue link' } }
  }
}

/** Look at a token without using it. { ok:true, purpose } or { ok:false }. Never throws. */
export async function peekPasswordLink(db, raw) {
  try {
    if (!isPlausibleToken(raw)) return { ok: false }
    const nowIso = new Date().toISOString()
    const { data, error } = await db.from(TABLE)
      .select('id, purpose')
      .eq('token_hash', hashToken(raw))
      .is('used_at', null)
      .gte('expires_at', nowIso)
    if (error || !Array.isArray(data) || data.length !== 1) return { ok: false }
    return { ok: true, purpose: data[0].purpose }
  } catch {
    return { ok: false }
  }
}

/**
 * Use a token (atomic, single use): one UPDATE ... WHERE token_hash AND used_at IS NULL AND
 * expires_at >= now RETURNING. Unknown / used / expired / replaced all give { ok:false }.
 */
export async function consumePasswordLink(db, raw) {
  try {
    if (!isPlausibleToken(raw)) return { ok: false }
    const nowIso = new Date().toISOString()
    const { data, error } = await db.from(TABLE)
      .update({ used_at: nowIso })
      .eq('token_hash', hashToken(raw))
      .is('used_at', null)
      .gte('expires_at', nowIso)
      .select('id, user_id, purpose, expires_at')
    if (error || !Array.isArray(data) || data.length !== 1) return { ok: false }
    return { ok: true, row: data[0] }
  } catch {
    return { ok: false }
  }
}

/** Undo a consume (setting the password failed server side), only while the link is unexpired. */
export async function releasePasswordLink(db, id) {
  try {
    if (!id) return { ok: false }
    const { error } = await db.from(TABLE)
      .update({ used_at: null })
      .eq('id', id)
      .gte('expires_at', new Date().toISOString())
    return { ok: !error }
  } catch {
    return { ok: false }
  }
}

/** After a successful password set: every other unused link of this user (all purposes) dies. */
export async function revokeOtherLinks(db, userId) {
  try {
    if (!userId) return { ok: false }
    const { error } = await db.from(TABLE)
      .update({ used_at: new Date().toISOString() })
      .eq('user_id', userId)
      .is('used_at', null)
    return { ok: !error }
  } catch {
    return { ok: false }
  }
}
