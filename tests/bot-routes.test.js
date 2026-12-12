import fs from 'fs'
import path from 'path'
import { describe, it, expect, beforeAll } from '@jest/globals'

// Route modules create Supabase clients at import time; they only need a URL and key shape.
process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'http://localhost:54321'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||= 'anon'
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'service'

const ROOT = path.join(__dirname, '..', 'app', 'api', 'bot', 'v1')
const routeFiles = []
;(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p)
    else if (e.name === 'route.js') routeFiles.push(p)
  }
})(ROOT)

const rel = (p) => path.relative(ROOT, p) || 'route.js'
const mods = {}
beforeAll(async () => {
  for (const f of routeFiles) mods[f] = await import(f)
})

describe('Bot API routes', () => {
  it('finds all the routes', () => {
    expect(routeFiles.map(rel).sort()).toEqual([
      '[...path]/route.js', 'attachments/route.js', 'billings/route.js', 'budgets/route.js',
      'change-orders/route.js', 'contracts/route.js', 'job-companies/route.js', 'jobs/[id]/route.js',
      'jobs/route.js', 'route.js', 'subcontracts/route.js', 'docs/route.js',
      'estimates/route.js', 'estimates/[id]/route.js', 'estimates/[id]/line-items/route.js',
      'estimates/[id]/line-items/[lineId]/route.js',
      'bid-packages/route.js', 'bid-packages/[id]/route.js', 'bid-scope-items/route.js', 'bid-scope-items/[id]/route.js',
      'bid-invitations/route.js', 'bid-invitations/[id]/route.js', 'bid-submissions/route.js', 'bid-submissions/[id]/route.js',
      'tables/[table]/route.js', 'tables/[table]/[id]/route.js', 'files/route.js',
    ].sort())
  })

  // Prompt 146b: the catch-all answers 404 for every method; the tables / files routes answer
  // 405 for methods they don't support (instead of refuse()'s 403).
  const OTHER_STATUS = {
    '[...path]/route.js': { DELETE: 404, PUT: 404, PATCH: 404, POST: 404 },
    'tables/[table]/route.js': { DELETE: 405, PUT: 405, PATCH: 405 },
    'tables/[table]/[id]/route.js': { PUT: 405, POST: 405 },
    'files/route.js': { DELETE: 405, PUT: 405, PATCH: 405, POST: 405 },
  }
  const expectedStatus = (f, m) => OTHER_STATUS[rel(f)]?.[m] ?? 403

  // Prompt 143a: PATCH is a real (bot-key) endpoint on these routes only; PUT stays 403 everywhere.
  // Prompt 143b: PATCH on the 4 bid [id] routes; DELETE only on bid-scope-items/[id].
  const ALLOWED = {
    PATCH: ['estimates/[id]/route.js', 'estimates/[id]/line-items/[lineId]/route.js',
      'bid-packages/[id]/route.js', 'bid-scope-items/[id]/route.js', 'bid-invitations/[id]/route.js', 'bid-submissions/[id]/route.js',
      'tables/[table]/[id]/route.js'],
    DELETE: ['bid-scope-items/[id]/route.js', 'tables/[table]/[id]/route.js'],
    PUT: [],
  }
  it('refuses DELETE, PUT and PATCH everywhere with 403 (except the allow-listed PATCH / DELETE routes)', async () => {
    for (const f of routeFiles) {
      for (const m of ['DELETE', 'PUT', 'PATCH']) {
        expect(typeof mods[f][m]).toBe('function')
        if (ALLOWED[m].includes(rel(f))) continue
        const res = await mods[f][m]({ headers: { get: () => null } })
        expect([rel(f), m, res.status]).toEqual([rel(f), m, expectedStatus(f, m)])
      }
    }
  })

  it('POST exists only on the write endpoints; elsewhere it is refused', async () => {
    const writes = ['attachments/route.js', 'billings/route.js', 'job-companies/route.js', 'subcontracts/route.js',
      'estimates/route.js', 'estimates/[id]/line-items/route.js',
      'bid-packages/route.js', 'bid-scope-items/route.js', 'bid-invitations/route.js', 'bid-submissions/route.js',
      'tables/[table]/route.js']
    for (const f of routeFiles) {
      if (writes.includes(rel(f))) continue
      const res = await mods[f].POST({ headers: { get: () => null } })
      expect([rel(f), res.status]).toEqual([rel(f), expectedStatus(f, 'POST')])
    }
  })

  it('never imports email, notification or e-signature code', () => {
    const bannedImport = /email|notify|notification|resend|sign|invite|draw/i
    const bannedCall = /\bnotify\(|\bsendEmail\(|resend\.|\/api\/(send-email|notify-sub|invite-sub|sub-initiate-sign|signing-requests|draw-requests)/i
    const sources = [...routeFiles, ...['bot-api.js', 'bot-auth.js', 'bot-v1-shared.js', 'bot-owners.js', 'bot-estimate-rules.js', 'bot-estimate-api.js',
      'bot-bid-api.js', 'bot-bid-rules.js']
      .map(f => path.join(__dirname, '..', 'lib', f))]
    // Prompt 143b: the ONE exception — POST /bid-invitations may send the invitation email
    // (send_email: true), through lib/bot-bid-invite-email only.
    const EXCEPTION = { 'bid-invitations/route.js': ['../../../../../lib/bot-bid-invite-email'] }
    for (const f of sources) {
      const src = fs.readFileSync(f, 'utf8')
      const imports = [...src.matchAll(/^import .* from ['"]([^'"]+)['"]/gm)].map(m => m[1])
      const allowed = routeFiles.includes(f) ? EXCEPTION[rel(f)] || [] : []
      expect([f, imports.filter(i => bannedImport.test(i))]).toEqual([f, allowed])
      expect([f, bannedCall.test(src)]).toEqual([f, false])
      // No route imports lib/email or resend directly
      expect([f, imports.filter(i => /(^|\/)email$|^resend$/.test(i))]).toEqual([f, []])
    }
  })

  // public.profiles has no email column (only invite_email); the login email lives in auth.users
  it('never selects or writes profiles.email', () => {
    const repo = path.join(__dirname, '..')
    const files = [
      ...routeFiles,
      ...['lib/bot-auth.js', 'lib/bot-api.js', 'lib/bot-rules.js', 'app/api/admin/bot-keys/route.js', 'scripts/create-bot-users.js',
        'lib/bot-v1-shared.js', 'lib/bot-owners.js', 'lib/bot-estimate-rules.js', 'lib/bot-estimate-api.js',
        'lib/bot-bid-api.js', 'lib/bot-bid-rules.js', 'lib/bot-bid-invite-email.js']
        .map(f => path.join(repo, f)),
    ]
    const hasEmail = (text) => /(^|[^\w])email\b/.test(text.replace(/\b\w+_email\b/g, ''))
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8')
      const selects = [...src.matchAll(/from\(['"]profiles['"]\)\s*\.select\(\s*['"`]([^'"`]*)['"`]/g)].map(m => m[1])
      const writes = [...src.matchAll(/from\(['"]profiles['"]\)\s*\.(?:upsert|insert|update)\(\s*\{([\s\S]*?)\}/g)].map(m => m[1])
      expect([rel(f), [...selects, ...writes].filter(hasEmail)]).toEqual([rel(f), []])
    }
    // The check itself catches what it should
    expect(hasEmail('id, full_name, email')).toBe(true)
    expect(hasEmail('\n id: user.id,\n email: bot.email,\n')).toBe(true)
    expect(hasEmail('id, invite_email')).toBe(false)
  })

  it('every write route requires a bot key', async () => {
    const writes = [
      ['attachments', 'POST'], ['billings', 'POST'], ['job-companies', 'POST'], ['subcontracts', 'POST'],
      ['estimates', 'POST'], ['estimates/[id]', 'PATCH'], ['estimates/[id]/line-items', 'POST'],
      ['estimates/[id]/line-items/[lineId]', 'PATCH'],
      ['bid-packages', 'POST'], ['bid-packages/[id]', 'PATCH'], ['bid-scope-items', 'POST'], ['bid-scope-items/[id]', 'PATCH'],
      ['bid-scope-items/[id]', 'DELETE'], ['bid-invitations', 'POST'], ['bid-invitations/[id]', 'PATCH'],
      ['bid-submissions', 'POST'], ['bid-submissions/[id]', 'PATCH'],
    ]
    for (const [name, m] of writes) {
      const f = routeFiles.find(p => rel(p) === `${name}/route.js`)
      process.env.SUPABASE_JWT_SECRET = 'x'.repeat(40)
      const res = await mods[f][m]({ headers: { get: () => null } }, { params: { id: 'e1', lineId: 'l1' } })
      expect([name, m, res.status]).toEqual([name, m, 401])
    }
  })

  // Prompt 143a test 1: no key → 401 on every new estimate handler, reads included
  it('every estimate handler (GET, POST, PATCH) requires a bot key', async () => {
    const handlers = [
      ['estimates', 'GET'], ['estimates', 'POST'], ['estimates/[id]', 'GET'], ['estimates/[id]', 'PATCH'],
      ['estimates/[id]/line-items', 'GET'], ['estimates/[id]/line-items', 'POST'], ['estimates/[id]/line-items/[lineId]', 'PATCH'],
    ]
    process.env.SUPABASE_JWT_SECRET = 'x'.repeat(40)
    for (const [name, m] of handlers) {
      const f = routeFiles.find(p => rel(p) === `${name}/route.js`)
      const res = await mods[f][m]({ headers: { get: () => null } }, { params: { id: 'e1', lineId: 'l1' } })
      expect([name, m, res.status]).toEqual([name, m, 401])
    }
  })

  // Prompt 143b test 4: no key → 401 on every new bid handler (reads and writes)
  it('every bid handler (GET, POST, PATCH, DELETE) requires a bot key', async () => {
    const handlers = [
      ['bid-packages', 'GET'], ['bid-packages', 'POST'], ['bid-packages/[id]', 'GET'], ['bid-packages/[id]', 'PATCH'],
      ['bid-scope-items', 'GET'], ['bid-scope-items', 'POST'], ['bid-scope-items/[id]', 'PATCH'], ['bid-scope-items/[id]', 'DELETE'],
      ['bid-invitations', 'GET'], ['bid-invitations', 'POST'], ['bid-invitations/[id]', 'PATCH'],
      ['bid-submissions', 'GET'], ['bid-submissions', 'POST'], ['bid-submissions/[id]', 'PATCH'],
    ]
    process.env.SUPABASE_JWT_SECRET = 'x'.repeat(40)
    for (const [name, m] of handlers) {
      const f = routeFiles.find(p => rel(p) === `${name}/route.js`)
      const res = await mods[f][m]({ headers: { get: () => null } }, { params: { id: 'b1' } })
      expect([name, m, res.status]).toEqual([name, m, 401])
    }
  })
})
