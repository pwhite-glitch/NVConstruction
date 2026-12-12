import { BOT_API_ENDPOINTS } from '../../../../../lib/bot-api'

// Anything not listed in BOT_API_ENDPOINTS: 404 for every method (prompt 146b).
function unknown() {
  return Response.json({ error: 'Unknown Bot API endpoint', endpoints: BOT_API_ENDPOINTS }, { status: 404 })
}

export const GET = unknown
export const POST = unknown
export const PUT = unknown
export const PATCH = unknown
export const DELETE = unknown
