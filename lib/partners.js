// The three partner accounts. Only they may see or manage Bot API keys
// (the Bot Access tab on /admin and /api/admin/bot-keys).
export const PARTNER_IDS = new Set([
  'aac9f9d3-2dad-4c82-adc2-c9785d6b52c9', // Peyton
  'd212ce95-68eb-496a-b50a-b95c526ff18f', // Nishil
  'f0cb21f1-2bbf-446e-b79b-550c9ba9c375', // Vivek
])

export const isPartner = (userId) => typeof userId === 'string' && PARTNER_IDS.has(userId)

// Each partner's own Portal Bot (same emails and names as scripts/create-bot-users.js).
export const PARTNER_BOTS = {
  'aac9f9d3-2dad-4c82-adc2-c9785d6b52c9': { key: 'peyton', email: 'bot-peyton@bots.nv.construction', full_name: 'Portal Bot (Peyton)' },
  'd212ce95-68eb-496a-b50a-b95c526ff18f': { key: 'nishil', email: 'bot-nishil@bots.nv.construction', full_name: 'Portal Bot (Nishil)' },
  'f0cb21f1-2bbf-446e-b79b-550c9ba9c375': { key: 'vivek',  email: 'bot-vivek@bots.nv.construction',  full_name: 'Portal Bot (Vivek)' },
}

export const partnerBot = (userId) => (isPartner(userId) ? PARTNER_BOTS[userId] || null : null)
