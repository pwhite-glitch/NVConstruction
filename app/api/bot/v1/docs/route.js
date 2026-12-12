import { requireBotKey, parseBotKey } from '../../../../../lib/bot-auth'
import { requireAuth } from '../../../../../lib/server-auth'
import { isPartner } from '../../../../../lib/partners'
import { refuse, refusedMethods } from '../../../../../lib/bot-api'
import { BOT_API_DOCS_MD } from '../../../../../lib/bot-api-docs'

// Prompt 146a: the Bot API docs as Markdown. Readable with a bot key, or by a partner
// signed in to the portal. Anyone else gets the same 401 / 404 as other hidden pages.
export async function GET(request) {
  if (parseBotKey(request.headers.get('authorization'))) {
    const bot = await requireBotKey(request)
    if (bot.error) return bot.error
  } else {
    const auth = await requireAuth(request)
    if (auth.error) return auth.error
    if (auth.viaBotKey || !isPartner(auth.userId)) return Response.json({ error: 'Not found' }, { status: 404 })
  }
  return new Response(BOT_API_DOCS_MD, {
    status: 200,
    headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}

export const POST = refuse
export const { PUT, PATCH, DELETE } = refusedMethods
