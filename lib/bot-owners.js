import { createClient } from '@supabase/supabase-js'
import { PARTNER_BOTS, PARTNER_IDS } from './partners'
import { isBotEmail } from './bot-rules'
import { requireBotRole, BOT_OFFICE_ROLES } from './bot-v1-shared'

// Which partner (Owner) a bot belongs to. There is no owner column: the link is the bot's
// login email, fixed in lib/partners.js PARTNER_BOTS (the single source). This file only
// inverts that map; it holds no emails or user ids of its own.

export const PARTNER_BOT_OWNERS = Object.freeze(Object.fromEntries(
  Object.entries(PARTNER_BOTS)
    .filter(([partnerId, b]) => PARTNER_IDS.has(partnerId) && typeof b?.email === 'string')
    .map(([partnerId, b]) => [b.email.trim().toLowerCase(), partnerId]),
))

// Partner user id for a bot login email, or null (not a bot address, or not a partner's bot).
export function partnerOwnerForEmail(email) {
  if (typeof email !== 'string') return null
  const e = email.trim().toLowerCase()
  if (!isBotEmail(e)) return null
  return Object.prototype.hasOwnProperty.call(PARTNER_BOT_OWNERS, e) ? PARTNER_BOT_OWNERS[e] : null
}

// The service role is used here ONLY for auth.admin.getUserById (read-only): profiles has no
// email column and the bot's token has no email claim. No table reads or writes with it.
let admin = null
function adminAuth() {
  if (!admin) admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
  return admin.auth.admin
}
const defaultGetUserById = (id) => adminAuth().getUserById(id)

export const OWNER_CACHE_TTL_MS = 10 * 60 * 1000
const ownerCache = new Map() // botId → { ownerId, at } (successful lookups only)
export function clearBotOwnerCache() { ownerCache.clear() }

// → { ownerId } (null when the bot is not a partner's bot) | { error }
export async function botOwner(botId, { getUserById = defaultGetUserById, now = Date.now() } = {}) {
  if (!botId) return { error: 'No bot id' }
  const hit = ownerCache.get(botId)
  if (hit && now - hit.at < OWNER_CACHE_TTL_MS) return { ownerId: hit.ownerId }
  let res
  try {
    res = await getUserById(botId)
  } catch (e) {
    return { error: e?.message || 'Bot user lookup failed' }
  }
  if (res?.error) return { error: res.error.message || String(res.error) }
  const user = res?.data?.user
  if (!user) return { error: 'Bot user not found' }
  const ownerId = partnerOwnerForEmail(user.email)
  ownerCache.set(botId, { ownerId, at: now })
  return { ownerId }
}

export const ESTIMATE_ROLE_MESSAGE = 'This bot cannot change estimates.'
export const OWNER_LOOKUP_FAILED_MESSAGE = 'Could not confirm which partner this bot belongs to.'
export const OWNER_ONLY_MESSAGE = 'Estimate changes through the Bot API are limited to the partners\' (Owner) bots.'

// null when this bot may write estimates, else a Response. Role first (no owner lookup for a
// wrong role), then the owner check, which fails closed.
export async function requireEstimateWriter({ bot, supabase }, opts = {}) {
  const roleDenied = await requireBotRole(supabase, bot?.id, BOT_OFFICE_ROLES, ESTIMATE_ROLE_MESSAGE)
  if (roleDenied) return roleDenied
  const owner = await botOwner(bot.id, opts)
  if (owner.error) {
    console.error('[bot-owners] owner lookup', owner.error)
    return Response.json({ error: OWNER_LOOKUP_FAILED_MESSAGE, code: 'owner_lookup_failed' }, { status: 503 })
  }
  if (!owner.ownerId) return Response.json({ error: OWNER_ONLY_MESSAGE, code: 'owner_only' }, { status: 403 })
  return null
}
