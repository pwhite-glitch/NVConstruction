/**
 * Prompt 143b — static checks on supabase/migrations/096_bid_tables_write_policies.sql.
 * The SQL is read as text only: nothing is executed or applied. No network, DB or email.
 */
import fs from 'fs'
import path from 'path'
import { describe, test, expect } from '@jest/globals'

const root = path.join(__dirname, '..')
const file = path.join(root, 'supabase', 'migrations', '096_bid_tables_write_policies.sql')
const sql = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
// Code only: full-line comments and trailing -- comments removed
const code = sql.split('\n').filter(l => !l.trim().startsWith('--')).map(l => l.replace(/--.*$/, '')).join('\n')
const statements = code.split(';').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean)

const WRITERS = "ARRAY['pm','principal','apm','admin']"
const READERS = "ARRAY['pm','principal','apm','super','admin']"
const EXPECTED = [
  { name: 'bid96_packages_insert', table: 'bid_packages', cmd: 'INSERT' },
  { name: 'bid96_packages_update', table: 'bid_packages', cmd: 'UPDATE' },
  { name: 'bid96_invitations_insert', table: 'bid_invitations', cmd: 'INSERT' },
  { name: 'bid96_invitations_update', table: 'bid_invitations', cmd: 'UPDATE' },
  { name: 'bid96_submissions_insert', table: 'bid_submissions', cmd: 'INSERT' },
  { name: 'bid96_submissions_update', table: 'bid_submissions', cmd: 'UPDATE' },
  { name: 'bid96_leveling_select', table: 'bid_leveling_entries', cmd: 'SELECT' },
]
const NAMES = EXPECTED.map(p => p.name)
const TABLES = ['bid_packages', 'bid_invitations', 'bid_submissions', 'bid_leveling_entries']

const creates = statements.filter(s => /^CREATE POLICY/i.test(s)).map(s => {
  const m = /^CREATE POLICY (\S+) ON public\.(\w+) AS PERMISSIVE FOR (\w+) TO authenticated(.*)$/i.exec(s)
  return m ? { name: m[1], table: m[2], cmd: m[3], rest: m[4].trim(), text: s } : { text: s }
})
const clause = (rest, kw) => {
  const re = kw === 'USING' ? /USING \((.*?)\)(?= WITH CHECK|$)/ : /WITH CHECK \((.*)\)$/
  const m = re.exec(rest)
  return m ? m[1] : undefined
}

describe('migration 096 bid table write policies (static)', () => {
  test('1. file exists; first statement BEGIN, last COMMIT', () => {
    expect(fs.existsSync(file)).toBe(true)
    expect(statements[0]).toBe('BEGIN')
    expect(statements[statements.length - 1]).toBe('COMMIT')
    expect(statements.filter(s => /^(BEGIN|COMMIT)$/i.test(s))).toEqual(['BEGIN', 'COMMIT'])
    // the only 096 in both migration folders
    const all = ['migrations', path.join('supabase', 'migrations')]
      .flatMap(d => fs.readdirSync(path.join(root, d))).filter(f => f.startsWith('096_'))
    expect(all).toEqual(['096_bid_tables_write_policies.sql'])
  })

  test('header: approval, what it does NOT do, commented rollback for each policy', () => {
    expect(sql).toMatch(/Peyton/)
    expect(sql).toMatch(/12\/10.*11:17 PM CT/)
    expect(sql).toMatch(/What this does NOT do/)
    for (const p of EXPECTED) {
      expect(sql).toContain(`-- DROP POLICY IF EXISTS ${p.name} ON public.${p.table};`)
    }
  })

  test('2. exactly the 7 CREATE POLICY statements, each preceded by its DROP POLICY IF EXISTS', () => {
    expect(creates.map(c => [c.name, c.table, c.cmd])).toEqual(EXPECTED.map(p => [p.name, p.table, p.cmd]))
    for (const p of EXPECTED) {
      const drop = statements.indexOf(`DROP POLICY IF EXISTS ${p.name} ON public.${p.table}`)
      const create = statements.findIndex(s => s.startsWith(`CREATE POLICY ${p.name} ON public.${p.table} `))
      expect([p.name, drop > -1, create === drop + 1]).toEqual([p.name, true, true])
    }
    expect(statements.filter(s => /^DROP POLICY/i.test(s))).toHaveLength(7)
  })

  test('2. role arrays and USING / WITH CHECK shape per command', () => {
    const fn = (arr) => `public.get_my_role() = ANY (${arr})`
    for (const c of creates) {
      if (c.cmd === 'INSERT') {
        expect([c.name, clause(c.rest, 'USING'), clause(c.rest, 'WITH CHECK')]).toEqual([c.name, undefined, fn(WRITERS)])
      } else if (c.cmd === 'UPDATE') {
        expect([c.name, clause(c.rest, 'USING'), clause(c.rest, 'WITH CHECK')]).toEqual([c.name, fn(WRITERS), fn(WRITERS)])
      } else {
        expect([c.name, clause(c.rest, 'USING'), clause(c.rest, 'WITH CHECK')]).toEqual([c.name, fn(READERS), undefined])
      }
    }
  })

  test('3. nothing else: no DELETE / ALL policy, DDL, RLS toggles, grants, functions, triggers, data changes, open checks', () => {
    expect(code).not.toMatch(/FOR\s+DELETE|FOR\s+ALL/i)
    expect(code).not.toMatch(/ALTER\s+TABLE|CREATE\s+TABLE|DROP\s+TABLE/i)
    expect(code).not.toMatch(/(DISABLE|FORCE|ENABLE)\s+ROW\s+LEVEL\s+SECURITY/i)
    expect(code).not.toMatch(/\bGRANT\b|\bREVOKE\b/i)
    expect(code).not.toMatch(/CREATE\s+(OR\s+REPLACE\s+)?FUNCTION|CREATE\s+TRIGGER|\bTRIGGER\b|\bFUNCTION\b/i)
    expect(code).not.toMatch(/INSERT\s+INTO|DELETE\s+FROM|\bUPDATE\s+(public\.)?\w+\s+SET\b|\bTRUNCATE\b|\bCOPY\b/i)
    expect(code).not.toMatch(/USING\s*\(\s*true\s*\)|WITH\s+CHECK\s*\(\s*true\s*\)/i)
    expect(code).not.toMatch(/RESTRICTIVE|TO\s+anon|TO\s+public\b/i)
    // every statement is BEGIN, COMMIT, or a DROP / CREATE POLICY
    for (const s of statements) expect([s, /^(BEGIN|COMMIT|DROP POLICY IF EXISTS |CREATE POLICY )/.test(s)]).toEqual([s, true])
  })

  test('3. every DROP / CREATE POLICY names one of the 7 bid96_* policies on the 4 allowed tables', () => {
    const named = statements.filter(s => /POLICY/i.test(s)).map(s => /POLICY (?:IF EXISTS )?(\S+) ON public\.(\w+)/i.exec(s))
    expect(named.every(Boolean)).toBe(true)
    for (const [, name, table] of named) {
      expect(NAMES).toContain(name)
      expect(TABLES).toContain(table)
    }
    // no other table, and nothing touching the existing select / scope / plans / rfis / sub policies
    const tablesMentioned = [...code.matchAll(/public\.(\w+)/g)].map(m => m[1]).filter(t => t !== 'get_my_role')
    expect([...new Set(tablesMentioned)].sort()).toEqual([...TABLES].sort())
    expect(code).not.toMatch(/bid_invitations_select|bid_submissions_select|bid_packages_select|bid_scope_items|bid_plans|bid_rfis|\bsub_/i)
  })

  test('095 and 202609160001 are unchanged by this prompt (still present)', () => {
    expect(fs.existsSync(path.join(root, 'supabase', 'migrations', '095_bid_scope_items_policies.sql'))).toBe(true)
    expect(fs.existsSync(path.join(root, 'supabase', 'migrations', '202609160001_scope_review.sql'))).toBe(true)
  })
})
