/**
 * Prompt 145: Bot Access is a hidden page (/bot-access), partners only, out of Office Admin.
 *
 * - /admin no longer has a Bot Access tab; old /admin?tab=bots links send partners to /bot-access.
 * - /bot-access gates on the partner id list only (never a role); others see a plain 404.
 * - /api/admin/bot-keys answers 404 (not 403) to signed-in non-partners; 401 when signed out.
 * All Supabase calls are mocks: no network, no DB, no real key, no email.
 */
import fs from 'fs'
import path from 'path'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-dummy'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-dummy'

const ROOT = path.join(__dirname, '..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

const PEYTON = 'aac9f9d3-2dad-4c82-adc2-c9785d6b52c9'
const NISHIL = 'd212ce95-68eb-496a-b50a-b95c526ff18f'
const VIVEK = 'f0cb21f1-2bbf-446e-b79b-550c9ba9c375'
const OTHER_VIVEK = 'b0e83ea3-0000-4000-8000-000000000000' // sub "Vivek Patel", not a partner

// ── Minimal Supabase admin mock (records every write) ──
let calls
let mockAuth
function mockQuery() {
  const q = {
    select: () => q, eq: () => q, in: () => q, is: () => q, order: () => q,
    update: (u) => { calls.writes.push(['update', u]); return q },
    insert: (u) => { calls.writes.push(['insert', u]); return q },
    upsert: (u) => { calls.writes.push(['upsert', u]); return q },
    delete: () => { calls.writes.push(['delete']); return q },
    single: () => Promise.resolve({ data: null, error: null }),
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
    then: (res, rej) => Promise.resolve({ data: [], error: null }).then(res, rej),
  }
  return q
}
const mockAdmin = {
  from: (t) => { calls.from.push(t); return mockQuery() },
  auth: {
    admin: {
      listUsers: async () => { calls.admin.push('listUsers'); return { data: { users: [] }, error: null } },
      getUserById: async () => { calls.admin.push('getUserById'); return { data: { user: null }, error: null } },
      createUser: async () => { calls.writes.push(['createUser']); return { data: null, error: { message: 'no' } } },
      updateUserById: async () => { calls.writes.push(['updateUserById']); return { data: null, error: null } },
    },
  },
}

jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockAdmin }))
jest.mock('../lib/server-auth', () => ({ requireAuth: async () => mockAuth }))
jest.mock('../lib/change-log', () => ({ logChange: jest.fn() }))

const route = require('../app/api/admin/bot-keys/route')
const { logChange } = require('../lib/change-log')
const { adminTarget } = require('../lib/notification-labels')

beforeEach(() => {
  calls = { from: [], admin: [], writes: [] }
  mockAuth = { userId: PEYTON, role: 'principal', error: null }
  logChange.mockClear()
})

const req = (body) => ({ headers: { get: () => null }, json: async () => body })
const as = (userId, role = 'principal') => { mockAuth = { userId, role, error: null } }
async function call(fn, body) {
  const res = await route[fn](req(body))
  return { status: res.status, json: await res.json() }
}
const POST_BODIES = [
  { action: 'generate' },
  { action: 'rotate' },
  { action: 'set_enabled', key_id: 'k', enabled: false },
  { action: 'revoke', key_id: 'k' },
  { action: 'explode' },
]

const admin = read('app/admin/page.js')
const page = read('app/bot-access/page.js')
const layout = read('app/bot-access/layout.js')

describe('1. /admin has no Bot Access tab', () => {
  test('no panel import or render, no bots nav item or label', () => {
    expect(admin).not.toMatch(/import\s+BotAccessPanel/)
    expect(admin).not.toContain('<BotAccessPanel')
    expect(admin).not.toContain("tab: 'bots'")
    expect(admin).not.toContain("label: 'Bot Access'")
    expect(admin).not.toContain("activeTab === 'bots'")
  })

  test('openAdminTarget passes ADMIN_TAB_KEYS as is, and it has no bots key', () => {
    expect(admin).toContain('adminTarget(linkOrSearch, ADMIN_TAB_KEYS, PO_VIEW_KEYS)')
    expect(admin).not.toContain("['bots']")
    const m = admin.match(/const ADMIN_TAB_KEYS = (\[[^\]]*\])/)
    expect(m).toBeTruthy()
    const keys = JSON.parse(m[1].replace(/'/g, '"'))
    expect(keys).not.toContain('bots')
    const views = JSON.parse(admin.match(/const PO_VIEW_KEYS = (\[[^\]]*\])/)[1].replace(/'/g, '"'))
    expect(adminTarget('?tab=bots', keys, views)).toEqual({ tab: null, view: null })
    expect(adminTarget('/admin?tab=bots', keys, views).tab).toBeNull()
    expect(adminTarget('?tab=permissions', keys, views).tab).toBe('permissions')
  })

  test('role gate unchanged: admin role or partner', () => {
    expect(admin).toContain("(!prof || (prof.role !== 'admin' && !isPartner(prof.id)))) { router.push('/login'); return }")
  })
})

describe('2. old /admin?tab=bots link redirects partners to /bot-access', () => {
  test('redirect checks the partner id and tab=bots, before the role gate', () => {
    const redirect = admin.indexOf("if (isPartner(session.user.id) && new URLSearchParams(window.location.search).get('tab') === 'bots') {")
    const replace = admin.indexOf("router.replace('/bot-access'); return", redirect)
    const sessionCheck = admin.indexOf("if (!session) { router.push('/login'); return }")
    const roleGate = admin.indexOf("prof.role !== 'admin' && !isPartner(prof.id)")
    expect(sessionCheck).toBeGreaterThan(-1)
    expect(redirect).toBeGreaterThan(sessionCheck)
    expect(replace).toBeGreaterThan(redirect)
    expect(replace - redirect).toBeLessThan(200)
    expect(roleGate).toBeGreaterThan(replace)
    // the profile load comes after the redirect too
    expect(admin.indexOf("from('profiles').select('*').eq('id', session.user.id)")).toBeGreaterThan(replace)
  })
})

describe('3. hidden /bot-access page', () => {
  test('client page that gates the panel on isPartner only', () => {
    expect(page.startsWith("'use client'")).toBe(true)
    expect(page).toMatch(/import \{ isPartner \} from '\.\.\/\.\.\/lib\/partners'/)
    expect(page).toMatch(/import BotAccessPanel from '\.\.\/admin\/BotAccessPanel'/)
    expect(page).toContain('supabase.auth.getSession()')
    expect(page).toContain("if (!session) { router.push('/login'); return }")
    // the not-found return comes before the only panel render
    const gate = page.indexOf('if (!isPartner(userId)) return <NotFoundView />')
    expect(gate).toBeGreaterThan(-1)
    expect(page.split('<BotAccessPanel').length - 1).toBe(1)
    expect(page.indexOf('<BotAccessPanel')).toBeGreaterThan(gate)
    // and loading comes before both
    expect(page.indexOf('Loading...')).toBeGreaterThan(-1)
    expect(page.indexOf('Loading...')).toBeLessThan(gate)
  })

  test('no role checks, no fetch, no portal chrome', () => {
    const code = page.split('\n').filter(l => !l.trim().startsWith('//')).join('\n')
    expect(code).not.toMatch(/'principal'|"principal"|'admin'|"admin"|\.role\b|nvc_dev_role/)
    expect(code).not.toMatch(/authFetch|fetch\(|bot-keys|from\('profiles'\)/)
    expect(code).not.toMatch(/MobileTopBar|NotificationBell/)
  })

  test('not-found view looks like Next 404 and says nothing about bots', () => {
    const nf = page.slice(page.indexOf('function NotFoundView'), page.indexOf('export default'))
    expect(nf).toContain('404')
    expect(nf).toContain('This page could not be found.')
    expect(nf).not.toMatch(/bot/i)
  })

  test('partner view: logo, Back to portal link, theme tokens only', () => {
    expect(page).toContain('src="/logo.png"')
    expect(page).toContain('<a href="/"')
    expect(page).toContain('Back to portal')
    expect(page).toContain("'var(--nv-page)'")
    expect(page).toMatch(/maxWidth: '960px'/)
    expect(page).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(page).not.toMatch(/rgba?\(/)
  })

  test('layout is a server component with noindex metadata', () => {
    expect(layout).not.toContain('use client')
    expect(layout).toContain("title: 'NV Construction'")
    expect(layout).toContain('robots: { index: false, follow: false }')
    expect(layout).toMatch(/return children/)
  })
})

describe('4. /api/admin/bot-keys: 404 for non-partners', () => {
  test.each([['principal'], ['admin'], ['pm'], ['subcontractor']])('role %s, not a partner id: GET and every POST 404, zero writes', async (role) => {
    for (const id of [OTHER_VIVEK, 'random-user']) {
      as(id, role)
      const get = await call('GET')
      expect(get.status).toBe(404)
      expect(get.json).toEqual({ error: 'Not found' })
      for (const body of POST_BODIES) {
        const r = await call('POST', body)
        expect([body.action, r.status]).toEqual([body.action, 404])
        expect(r.json).toEqual({ error: 'Not found' })
      }
    }
    expect(calls.writes).toEqual([])
    expect(calls.from).toEqual([])
    expect(calls.admin).toEqual([])
    expect(logChange).not.toHaveBeenCalled()
  })

  test.each([['Peyton', PEYTON], ['Nishil', NISHIL], ['Vivek', VIVEK]])('%s (partner) gets 200 on GET', async (_n, id) => {
    as(id, 'pm')
    const r = await call('GET')
    expect(r.status).toBe(200)
    expect(Array.isArray(r.json.bots)).toBe(true)
  })

  test('signed out: 401 passes straight through on GET and POST', async () => {
    mockAuth = { error: Response.json({ error: 'Unauthorized' }, { status: 401 }) }
    expect((await call('GET')).status).toBe(401)
    mockAuth = { error: Response.json({ error: 'Unauthorized' }, { status: 401 }) }
    expect((await call('POST', { action: 'generate' })).status).toBe(401)
    expect(calls.writes).toEqual([])
  })

  test('requirePartner returns 404; own-bot 403s stay', () => {
    const src = read('app/api/admin/bot-keys/route.js')
    const fn = src.slice(src.indexOf('async function requirePartner'), src.indexOf('const sameEmail'))
    expect(fn).toContain("Response.json({ error: 'Not found' }, { status: 404 })")
    expect(fn).not.toContain('403')
    expect(src).toContain('You can only generate a key for your own bot.')
  })
})

describe('5. nothing links to the hidden page', () => {
  const walk = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })
    .flatMap(e => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))
  const files = walk('app').filter(f => /\.(js|jsx|ts|tsx)$/.test(f)).map(f => f.split(path.sep).join('/'))

  test('no tab=bots and no link/href/push to /bot-access in app/**', () => {
    const own = new Set(['app/bot-access/page.js', 'app/bot-access/layout.js'])
    const linkRe = /(href|router\.(push|replace)|window\.location[^=]*=|link:|url:)\s*[=(:]?\s*[{(]?\s*['"`][^'"`]*\/bot-access/
    const offenders = []
    for (const f of files) {
      if (own.has(f)) continue
      const src = read(f)
      if (f === 'app/admin/page.js') {
        // only the redirect may name /bot-access
        const hits = src.match(/router\.\w+\('\/bot-access'\)/g) || []
        expect(hits).toEqual(["router.replace('/bot-access')"])
        expect(src).not.toMatch(/href=["{]?['"`]?\/bot-access/)
        continue
      }
      if (src.includes('tab=bots')) offenders.push(`${f}: tab=bots`)
      if (linkRe.test(src) || src.includes("'/bot-access'") || src.includes('"/bot-access"')) offenders.push(`${f}: /bot-access`)
    }
    expect(offenders).toEqual([])
  })

  test('docs/bot-api.md points to /bot-access; /admin?tab=bots only in the redirect note', () => {
    const doc = read('docs/bot-api.md')
    expect(doc).toContain('/bot-access')
    expect(doc).toContain('**/bot-access** (partners only)')
    expect(doc).not.toContain('/admin → Bot Access')
    const lines = doc.split('\n').filter(l => l.includes('tab=bots'))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('the old /admin?tab=bots link redirects there')
    expect(lines[0]).not.toContain('`/admin?tab=bots`')
  })

  test('lib/partners.js comment names the hidden page', () => {
    expect(read('lib/partners.js')).toContain('(the hidden /bot-access page and /api/admin/bot-keys)')
  })
})
