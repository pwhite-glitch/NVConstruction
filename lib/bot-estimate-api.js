import { sameUpdatedAt } from './estimate-save'
import { ESTIMATE_LOCKED_MESSAGE } from './bot-estimate-rules'

// Estimate reads / compare-and-swap writes for the Bot API, through the bot's RLS client.

// → { estimate } (null when the bot can't see it) | { error }
export async function loadEstimate(supabase, id) {
  if (!id) return { estimate: null }
  const { data, error } = await supabase.from('estimates').select('*').eq('id', id).maybeSingle()
  if (error) return { error }
  return { estimate: data || null }
}

export const staleResponse = (current_updated_at) =>
  Response.json({ error: 'stale', current_updated_at: current_updated_at ?? null }, { status: 409 })

export const lockedResponse = () =>
  Response.json({ error: ESTIMATE_LOCKED_MESSAGE, code: 'estimate_locked' }, { status: 409 })

// Compare-and-swap on estimates.updated_at, like /api/estimates update. `expected` is the
// updated_at the caller loaded (undefined = not sent → stale). `fields` (optional) are written
// in the same statement. → { updated_at } | { stale: true, current_updated_at } | { error }
export async function casBumpEstimate(supabase, est, expected, fields = {}) {
  if (expected === undefined || !sameUpdatedAt(expected, est.updated_at)) {
    return { stale: true, current_updated_at: est.updated_at ?? null }
  }
  const newUpdatedAt = new Date().toISOString()
  let q = supabase.from('estimates').update({ ...fields, updated_at: newUpdatedAt }).eq('id', est.id)
  q = est.updated_at == null ? q.is('updated_at', null) : q.eq('updated_at', est.updated_at)
  const { data, error } = await q.select('updated_at')
  if (error) return { error }
  if (!data || data.length === 0) {
    const { data: now } = await supabase.from('estimates').select('updated_at').eq('id', est.id).maybeSingle()
    return { stale: true, current_updated_at: now?.updated_at ?? null }
  }
  return { updated_at: data[0].updated_at ?? newUpdatedAt }
}
