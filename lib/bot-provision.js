import crypto from 'crypto'
import { findAuthUserByEmail } from './auth-users'
import { isBotEmail } from './bot-rules'

// Creates (or re-applies) a Portal Bot user, the same way scripts/create-bot-users.js does.
// The admin (service role) client is passed in, so this module reads no env.
// The random password is never returned, logged or stored. email_confirm is true,
// so Supabase sends nothing; the ban stops password sign-in (the Bot API mints its own tokens).
const BAN_DURATION = '876000h' // ~100 years

const isAlreadyExistsError = (error) =>
  error?.code === 'email_exists' || error?.code === 'user_already_exists' ||
  /already (been )?registered|already exists/i.test(String(error?.message || ''))

export async function ensureBotUser(admin, { email, full_name } = {}) {
  if (!isBotEmail(email)) throw new Error('Not a bot account address')

  let user = await findAuthUserByEmail(admin, email)
  let created = false
  if (!user) {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: crypto.randomBytes(32).toString('base64url'),
      email_confirm: true,
      user_metadata: { full_name },
      ban_duration: BAN_DURATION,
    })
    if (error) {
      // Two partners clicking at once, or a retry after a partial failure: look it up again once
      if (!isAlreadyExistsError(error)) throw new Error(`createUser: ${error.message}`)
      user = await findAuthUserByEmail(admin, email)
      if (!user) throw new Error(`createUser: ${error.message}`)
    } else {
      user = data?.user
      if (!user?.id) throw new Error('createUser returned no user')
      created = true
    }
  }
  if (!created) {
    const { error } = await admin.auth.admin.updateUserById(user.id, { email_confirm: true, ban_duration: BAN_DURATION })
    if (error) throw new Error(`updateUserById: ${error.message}`)
  }

  // The signup trigger creates the profile as 'subcontractor' (migration 029); set the real values
  const { error: profErr } = await admin.from('profiles').upsert({
    id: user.id,
    full_name,
    role: 'pm',
    is_bot: true,
  }, { onConflict: 'id' })
  if (profErr) throw new Error(`profile: ${profErr.message}`)

  return { userId: user.id, created }
}
