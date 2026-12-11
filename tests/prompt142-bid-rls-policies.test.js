/**
 * Prompt 142 — static checks on supabase/migrations/095_bid_scope_items_policies.sql.
 * The SQL is read as text only — nothing is executed or applied. No network, DB or email.
 */
import fs from 'fs'
import path from 'path'

const root = path.join(__dirname, '..')
const file = path.join(root, 'supabase', 'migrations', '095_bid_scope_items_policies.sql')
const sql = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
const code = sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n')
const creates = [...code.matchAll(/CREATE POLICY\s+"(\w+)"\s+ON\s+([\w.]+)([\s\S]*?);/g)]
  .map(m => ({ name: m[1], table: m[2], body: m[3] }))
const policy = name => creates.find(p => p.name === name)
const roles = clause => clause && new Set(clause.match(/IN \(([^)]*)\)/)[1].split(',').map(s => s.trim().replace(/'/g, '')))
const using = p => (p.body.match(/USING\s*(\(public\.get_my_role\(\)[^;]*?\)\))/) || [])[1]
const check = p => (p.body.match(/WITH CHECK\s*(\(public\.get_my_role\(\)[^;]*?\)\))/) || [])[1]
const WRITERS = ['admin', 'apm', 'pm', 'principal']
const sorted = s => [...s].sort()

describe('migration 095 bid_scope_items policies', () => {
  test('exists, says PROPOSED / NOT APPLIED, unique number, one transaction', () => {
    expect(sql).toMatch(/PROPOSED/)
    expect(sql).toMatch(/NOT applied/i)
    const all = ['migrations', path.join('supabase', 'migrations')]
      .flatMap(d => fs.readdirSync(path.join(root, d))).filter(f => f.startsWith('095_'))
    expect(all).toEqual(['095_bid_scope_items_policies.sql'])
    expect(code).toMatch(/^BEGIN;/m)
    expect(code).toMatch(/^COMMIT;/m)
  })
  test('exactly 4 policies on bid_scope_items, each preceded by its own DROP IF EXISTS', () => {
    expect(creates.map(p => p.name)).toEqual(['select', 'insert', 'update', 'delete'].map(c => `bid_scope_items_${c}`))
    creates.forEach(p => expect(p.table).toBe('public.bid_scope_items'))
    expect(code.match(/DROP /g)).toHaveLength(4)
    expect(code.match(/DROP POLICY IF EXISTS/g)).toHaveLength(4)
    creates.forEach(p => {
      const drop = `DROP POLICY IF EXISTS "${p.name}" ON public.bid_scope_items;`
      expect(code.indexOf(drop)).toBeGreaterThan(-1)
      expect(code.indexOf(drop)).toBeLessThan(code.indexOf(`CREATE POLICY "${p.name}"`))
    })
  })
  test('permissive, TO authenticated, get_my_role(), never open', () => {
    creates.forEach(p => {
      expect(p.body).toMatch(/TO authenticated/)
      expect(p.body).toMatch(/public\.get_my_role\(\)/)
    })
    expect(code).not.toMatch(/RESTRICTIVE|TO anon|TO public|USING \(true\)|WITH CHECK \(true\)/i)
  })
  test('FOR clause, USING / WITH CHECK shape and role sets per policy', () => {
    const sel = policy('bid_scope_items_select'), ins = policy('bid_scope_items_insert')
    const upd = policy('bid_scope_items_update'), del = policy('bid_scope_items_delete')
    expect(sel.body).toMatch(/FOR SELECT/); expect(ins.body).toMatch(/FOR INSERT/)
    expect(upd.body).toMatch(/FOR UPDATE/); expect(del.body).toMatch(/FOR DELETE/)
    expect(sorted(roles(using(sel)))).toEqual(['admin', 'apm', 'pm', 'principal', 'super'])
    expect(check(sel)).toBeUndefined()
    expect(using(ins)).toBeUndefined()
    expect(sorted(roles(check(ins)))).toEqual(WRITERS)
    expect(sorted(roles(using(upd)))).toEqual(WRITERS)
    expect(sorted(roles(check(upd)))).toEqual(WRITERS)
    expect(sorted(roles(using(del)))).toEqual(WRITERS)
    expect(check(del)).toBeUndefined()
  })
  test("'super' only reads; sub / client / estimator roles never appear", () => {
    expect(policy('bid_scope_items_select').body).toMatch(/'super'/)
    ;['insert', 'update', 'delete'].forEach(c => expect(policy(`bid_scope_items_${c}`).body).not.toMatch(/super/))
    ;['subcontractor', 'sub_pm', 'sub_estimator', 'sub_admin', 'roofing_rep', 'metal_rep', 'owner', 'estimator']
      .forEach(r => expect(code).not.toContain(r))
  })
  test('scope guard: only bid_scope_items, no DDL beyond policies, no 054 helpers', () => {
    const names = new Set([...code.matchAll(/public\.(\w+)/g)].map(m => m[1]))
    expect(sorted(names)).toEqual(['bid_scope_items', 'get_my_role'])
    expect(code).not.toMatch(/ALTER TABLE|CREATE TABLE|GRANT|REVOKE|ENABLE ROW LEVEL SECURITY|CREATE (OR REPLACE )?FUNCTION|TRIGGER/i)
    expect(code).not.toMatch(/bid54_|can_read_bid_package/)
  })
  test('source sanity: browser scope-item calls and service-role leveling unchanged', () => {
    const page = fs.readFileSync(path.join(root, 'app', 'bid', '[id]', 'page.js'), 'utf8')
    expect(page).toContain("supabase.from('bid_scope_items').insert(")
    expect(page).toContain("supabase.from('bid_scope_items').update(")
    expect(page).toContain("supabase.from('bid_scope_items').delete()")
    expect(page).toContain("supabase.from('bid_scope_items').select('*').eq('bid_package_id', id)")
    const lev = fs.readFileSync(path.join(root, 'app', 'api', 'bid-leveling', 'route.js'), 'utf8')
    expect(lev).toContain("adminSupabase.from('bid_leveling_entries')")
  })
})
