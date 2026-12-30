import { createClient } from '@supabase/supabase-js'
import { requireAuth } from '../../../../lib/server-auth'
import { isPartner, partnerBot } from '../../../../lib/partners'
import { generateBotKey, hashBotKey, keyDisplayPrefix, parseBotKey } from '../../../../lib/bot-auth'
import { findAuthUserByEmail } from '../../../../lib/auth-users'
import { ensureBotUser } from '../../../../lib/bot-provision'
import { logChange } from '../../../../lib/change-log'

const adminSupabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
)

const NO_STORE = { 'Cache-Control': 'no-store' }

// Partners only (lib/partners.js), checked here on the server, not just in the UI.
// Anyone else signed in gets 404, as if the route didn't exist (the page is hidden too).
// Bot keys never reach this route (prompt 146a): human partner sessions only.
async function requirePartner(request) {
  if (parseBotKey(request.headers.get('authorization'))) return { error: Response.json({ error: 'Not found' }, { status: 404 }) }
  const auth = await requireAuth(request)
  if (auth.error) return auth
  if (auth.viaBotKey) return { error: Response.json({ error: 'Not found' }, { status: 404 }) }
  if (!isPartner(auth.userId)) return { error: Response.json({ error: 'Not found' }, { status: 404 }) }
  return auth
}

const sameEmail = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase()

const MAX_LABEL = 80
const MAX_RAW_LABEL = 1000

// Key name typed by a partner → { label } (empty string when nothing usable was given) or { error }.
// Errors never repeat the submitted value.
function cleanKeyLabel(value) {
  if (value == null) return { label: '' }
  if (typeof value !== 'string') return { error: 'Label must be text.' }
  const tooLong = { error: `Label must be ${MAX_LABEL} characters or fewer.` }
  if (value.length > MAX_RAW_LABEL) return tooLong
  const label = value.normalize('NFKC')
    .replace(/[\t\n\v\f\r]/g, ' ')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (label.length > MAX_LABEL) return tooLong
  if (/nvb_[A-Za-z0-9_-]{20,}/i.test(label)) return { error: 'Label cannot contain an API key.' }
  return { label }
}

// Oldest key first, then by id. ISO timestamps from the DB compare correctly as strings.
const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const byCreated = (a, b) => compareText(String(a.created_at || ''), String(b.created_at || '')) || compareText(String(a.id), String(b.id))

// GET → {
//   bots: [{ id, full_name, email, mine, provisioned, keys, key }],
//          the caller's own bot first (a placeholder with id null until its first Generate), then the others by name
//          keys: every non-revoked key, disabled ones included, oldest first:
//                [{ id, bot_user_id, label, key_prefix, enabled, created_at, rotated_at, last_used_at }]
//          key: the first of keys, or null (kept for older clients)
//   me: { full_name, email, provisioned },
//   jwt_secret_configured: boolean (whether the Bot API can mint tokens; the value itself is never read out)
// }
export async function GET(request) {
  const auth = await requirePartner(request)
  if (auth.error) return auth.error
  const own = partnerBot(auth.userId)
  const { data: profiles, error } = await adminSupabase.from('profiles').select('id, full_name').eq('is_bot', true).order('full_name')
  if (error) return Response.json({ error: `${error.message} (has migration 036 been applied?)` }, { status: 500 })
  // profiles has no email column; the login email lives in auth
  const bots = await Promise.all((profiles || []).map(async (p) => {
    const { data } = await adminSupabase.auth.admin.getUserById(p.id)
    return { ...p, email: data?.user?.email || null }
  }))
  const ids = bots.map(b => b.id)
  let keys = []
  if (ids.length) {
    const { data, error: keyErr } = await adminSupabase.from('bot_api_keys')
      .select('id, bot_user_id, label, key_prefix, enabled, created_at, rotated_at, last_used_at')
      .in('bot_user_id', ids).is('revoked_at', null)
    if (keyErr) return Response.json({ error: keyErr.message }, { status: 500 })
    keys = [...(data || [])].sort(byCreated)
  }
  const ownId = own ? bots.find(b => sameEmail(b.email, own.email))?.id || null : null
  const list = bots.map(b => {
    const botKeys = keys.filter(k => k.bot_user_id === b.id)
    return { ...b, key: botKeys[0] || null, keys: botKeys, mine: b.id === ownId, provisioned: true }
  })
  const mineFirst = [...list.filter(b => b.mine), ...list.filter(b => !b.mine)]
  if (own && !ownId) mineFirst.unshift({ id: null, full_name: own.full_name, email: own.email, key: null, keys: [], mine: true, provisioned: false })
  return Response.json({
    bots: mineFirst,
    me: own ? { full_name: own.full_name, email: own.email, provisioned: !!ownId } : null,
    jwt_secret_configured: Boolean(process.env.SUPABASE_JWT_SECRET),
  }, { headers: NO_STORE })
}

// POST { action: 'generate' }                     → the caller's OWN bot only: creates the bot user on first use,
//                                                   revokes ALL its live keys, issues a new one; the raw key is returned ONCE
//                                                   ('rotate' is accepted as an alias)
// POST { action: 'add_key', label }               → one more named key for the caller's OWN existing bot (same permissions);
//                                                   existing keys, the bot user and its profile are never touched;
//                                                   the raw key is returned ONCE; blank label = "<bot name> key";
//                                                   409 until migration 100_bot_api_keys_multiple_live is applied
// POST { action: 'set_enabled', key_id, enabled } → turn a live key on/off (any partner, any bot: kill switch)
// POST { action: 'revoke', key_id }               → revoke a key, no replacement (any partner, any bot)
export async function POST(request) {
  const auth = await requirePartner(request)
  if (auth.error) return auth.error
  try {
    const { action, bot_user_id, key_id, enabled, label } = await request.json()
    const now = new Date().toISOString()

    if (action === 'generate' || action === 'rotate') {
      const own = partnerBot(auth.userId)
      if (!own) return Response.json({ error: 'Forbidden' }, { status: 403 })
      // The bot is always derived from the signed-in partner, never from the body
      if (bot_user_id != null && bot_user_id !== '') {
        const existing = await findAuthUserByEmail(adminSupabase, own.email)
        if (!existing || existing.id !== bot_user_id) {
          return Response.json({ error: 'You can only generate a key for your own bot.' }, { status: 403 })
        }
      }

      let provisioned
      try {
        provisioned = await ensureBotUser(adminSupabase, own)
      } catch (e) {
        console.error('bot-keys: ensureBotUser failed:', e.message)
        return Response.json({ error: 'Could not set up your bot user. Nothing was changed.' }, { status: 500 })
      }
      const botId = provisioned.userId

      const { data: revoked, error: revErr } = await adminSupabase.from('bot_api_keys')
        .update({ revoked_at: now, enabled: false }).eq('bot_user_id', botId).is('revoked_at', null).select('id')
      if (revErr) return Response.json({ error: revErr.message }, { status: 500 })

      const rawKey = generateBotKey()
      const { data: row, error } = await adminSupabase.from('bot_api_keys').insert({
        bot_user_id: botId,
        label: `${own.full_name} key`,
        key_prefix: keyDisplayPrefix(rawKey),
        key_hash: hashBotKey(rawKey),
        enabled: true,
        created_by: auth.userId,
        rotated_at: revoked?.length ? now : null,
      }).select('id, key_prefix').single()
      if (error) return Response.json({ error: error.message }, { status: 500 })

      logChange({
        entity_type: 'bot_api_key', entity_id: row.id, field_name: 'key', new_value: row.key_prefix, changed_by: auth.userId,
        note: `Bot API key ${revoked?.length ? 'rotated' : 'generated'}: ${own.full_name} (${row.key_prefix})${provisioned.created ? ', bot user created' : ''}`,
      })
      return Response.json({
        ok: true, key: rawKey, key_prefix: row.key_prefix, key_id: row.id, bot_user_id: botId, created_bot_user: provisioned.created,
      }, { headers: NO_STORE })
    }

    if (action === 'add_key') {
      const own = partnerBot(auth.userId)
      if (!own) return Response.json({ error: 'Forbidden' }, { status: 403 })
      const cleaned = cleanKeyLabel(label)
      if (cleaned.error) return Response.json({ error: cleaned.error }, { status: 400 })
      const cleanLabel = cleaned.label || `${own.full_name} key`

      const existing = await findAuthUserByEmail(adminSupabase, own.email)
      if (bot_user_id != null && bot_user_id !== '' && existing?.id !== bot_user_id) {
        return Response.json({ error: 'You can only generate a key for your own bot.' }, { status: 403 })
      }
      if (!existing) return Response.json({ error: 'Generate your first key before adding another key.' }, { status: 409 })
      // Read only: ensureBotUser would rewrite the auth user and profile
      const { data: profile, error: profErr } = await adminSupabase.from('profiles').select('id, is_bot').eq('id', existing.id).maybeSingle()
      if (profErr) return Response.json({ error: 'Could not check your bot user. Nothing was changed.' }, { status: 500 })
      if (profile?.is_bot !== true) return Response.json({ error: 'Your bot user is not set up. Nothing was changed.' }, { status: 409 })

      const rawKey = generateBotKey()
      const { data: row, error } = await adminSupabase.from('bot_api_keys').insert({
        bot_user_id: existing.id,
        label: cleanLabel,
        key_prefix: keyDisplayPrefix(rawKey),
        key_hash: hashBotKey(rawKey),
        enabled: true,
        created_by: auth.userId,
        rotated_at: null,
      }).select('id, key_prefix').single()
      if (error) {
        // Before migration 100 the old index still allows only one live key per bot
        if (error.code === '23505' && `${error.message || ''} ${error.details || ''}`.includes('bot_api_keys_one_live_per_bot_idx')) {
          return Response.json({ error: 'Additional keys are not available until database migration 100_bot_api_keys_multiple_live is applied. Your existing keys were not changed.' }, { status: 409 })
        }
        // Code only: the error details can contain the key hash
        console.error('bot-keys: add_key insert failed:', error.code || 'unknown')
        return Response.json({ error: 'Could not add the key. Your existing keys were not changed.' }, { status: 500 })
      }

      logChange({
        entity_type: 'bot_api_key',
        entity_id: row.id,
        field_name: 'key',
        new_value: row.key_prefix,
        changed_by: auth.userId,
        note: `Bot API key added: ${own.full_name}, label "${cleanLabel}" (${row.key_prefix})`,
      })
      return Response.json({
        ok: true, key: rawKey, key_prefix: row.key_prefix, key_id: row.id, bot_user_id: existing.id, label: cleanLabel,
      }, { headers: NO_STORE })
    }

    if (action === 'set_enabled' || action === 'revoke') {
      if (!key_id) return Response.json({ error: 'key_id required' }, { status: 400 })
      if (action === 'set_enabled' && typeof enabled !== 'boolean') return Response.json({ error: 'enabled must be true or false' }, { status: 400 })
      const update = action === 'revoke' ? { revoked_at: now, enabled: false } : { enabled }
      const { data: row, error } = await adminSupabase.from('bot_api_keys').update(update)
        .eq('id', key_id).is('revoked_at', null).select('id, key_prefix, bot_user_id').maybeSingle()
      if (error) return Response.json({ error: error.message }, { status: 500 })
      if (!row) return Response.json({ error: 'Key not found or already revoked' }, { status: 404 })
      const { data: bot } = await adminSupabase.from('profiles').select('full_name').eq('id', row.bot_user_id).maybeSingle()
      const what = action === 'revoke' ? 'revoked' : enabled ? 'enabled' : 'disabled'
      logChange({ entity_type: 'bot_api_key', entity_id: row.id, field_name: 'key', new_value: what, changed_by: auth.userId, note: `Bot API key ${row.key_prefix} ${what} — ${bot?.full_name || ''}` })
      return Response.json({ ok: true })
    }

    return Response.json({ error: 'Unknown action' }, { status: 400 })
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 })
  }
}
