/**
 * Prompt 131: hide the company cash outlook UI behind one flag.
 * lib/feature-flags.js SHOW_CASH_OUTLOOK = false hides the dashboard
 * "Cash outlook — all jobs" card and the three Owner-only expected-payment-date
 * inputs. UI only: the APIs, lib/cash-outlook.js, lib/po-cash.js and saved
 * dates stay in place. Source checks only — no database, no network.
 */
const fs = require('fs')
const path = require('path')
const { execSync, execFileSync } = require('child_process')
import { SHOW_CASH_OUTLOOK } from '../lib/feature-flags'
import * as flags from '../lib/feature-flags'

const root = path.join(__dirname, '..')
const read = p => fs.readFileSync(path.join(root, p), 'utf8')

// Body of a top-level function: from its declaration to the next top-level `}` line.
function fnBody(src, header) {
  const i = src.indexOf(header)
  if (i < 0) return ''
  const end = src.indexOf('\n}\n', i)
  return src.slice(i, end < 0 ? undefined : end + 2)
}

describe('flag module', () => {
  test('SHOW_CASH_OUTLOOK is exported and strictly false', () => {
    expect(SHOW_CASH_OUTLOOK).toBe(false)
    expect(Object.keys(flags)).toEqual(['SHOW_CASH_OUTLOOK'])
  })

  test('module is tiny: a plain constant, no env lookup, fetch or side effects', () => {
    const src = read('lib/feature-flags.js')
    expect(src).toMatch(/^export const SHOW_CASH_OUTLOOK = false$/m)
    const code = src.replace(/\/\/.*$/gm, '')
    expect(code).not.toMatch(/process\.env|fetch|import|require|window|localStorage/)
    expect(code.match(/\bexport\b/g)).toHaveLength(1)
  })
})

describe('call sites are gated on SHOW_CASH_OUTLOOK and keep their Owner / status gates', () => {
  const dash = read('app/dashboard/page.js')
  const jd = read('app/jobdetail/page.js')
  const rj = read('app/residentialjobdetail/page.js')

  test('each gated page imports the flag and keeps the component import', () => {
    for (const src of [dash, jd, rj]) {
      expect(src).toMatch(/import \{ SHOW_CASH_OUTLOOK \} from '\.\.\/\.\.\/lib\/feature-flags'/)
    }
    expect(dash).toMatch(/import CashOutlookCard from '\.\.\/components\/CashOutlookCard'/)
    expect(jd).toMatch(/import ExpectedPayDateEditor from '\.\.\/components\/ExpectedPayDateEditor'/)
    expect(rj).toMatch(/import ExpectedPayDateEditor from '\.\.\/components\/ExpectedPayDateEditor'/)
  })

  test('dashboard Overview card', () => {
    expect(dash).toMatch(/\{SHOW_CASH_OUTLOOK && isPrincipal\(profile\?\.role\) && <CashOutlookCard \/>\}/)
    expect(dash.match(/<CashOutlookCard\b/g)).toHaveLength(1)
  })

  test('jobdetail Billing "Planned pay date"', () => {
    expect(jd).toMatch(/\{SHOW_CASH_OUTLOOK && isPrincipal\(userRole\) && b\.status === 'approved' && !b\.paid_at && \(\s*<div[^>]*>\s*<ExpectedPayDateEditor entity="billing_submission"[^>]*label="Planned pay date"/)
  })

  test('jobdetail Cash Flow "Expected pay:" on each draw row', () => {
    expect(jd).toMatch(/\{SHOW_CASH_OUTLOOK && isPrincipal\(userRole\) && !a\.payment_received && a\.status !== 'draft' && \(\s*<div[^>]*>\s*<ExpectedPayDateEditor entity="aia_application"/)
  })

  test('residential Owner/Lender Draws "Expected funding"', () => {
    expect(rj).toMatch(/\{SHOW_CASH_OUTLOOK && isOwnerRole && d\.status !== 'void' && \(\s*<div[^>]*>\s*<ExpectedPayDateEditor entity="res_owner_draw"[^>]*label="Expected funding"/)
  })

  test('no ungated ExpectedPayDateEditor / CashOutlookCard call site exists in app/', () => {
    const out = execSync("grep -rn --include=*.js -e '<ExpectedPayDateEditor' -e '<CashOutlookCard' app", { cwd: root, encoding: 'utf8' })
    const lines = out.trim().split('\n')
    // jobdetail x2, residential x1, dashboard x1, plus the in-card editor and the two wrappers
    expect(lines).toHaveLength(7)
    const pages = lines.filter(l => !l.startsWith('app/components/'))
    expect(pages).toHaveLength(4)
  })
})

describe('component wrappers return null when the flag is false (hooks-safe)', () => {
  test('CashOutlookCard default export is a thin wrapper that skips /api/cash-outlook', () => {
    const src = read('app/components/CashOutlookCard.js')
    expect(src).toMatch(/import \{ SHOW_CASH_OUTLOOK \} from '\.\.\/\.\.\/lib\/feature-flags'/)
    const wrapper = fnBody(src, 'export default function CashOutlookCard(')
    expect(wrapper).toMatch(/^export default function CashOutlookCard\(\) \{\n\s*if \(!SHOW_CASH_OUTLOOK\) return null\n\s*return <CashOutlookCardInner \/>\n\}/)
    expect(wrapper).not.toMatch(/authFetch|cash-outlook|\buse[A-Z]\w*\(/)
    // The fetch and hooks live only in the inner component
    const inner = fnBody(src, 'function CashOutlookCardInner(')
    expect(inner).toMatch(/authFetch\('\/api\/cash-outlook'/)
    expect(inner).toMatch(/useState\(/)
    expect(inner).not.toMatch(/SHOW_CASH_OUTLOOK/)
  })

  test('ExpectedPayDateEditor default export is a thin wrapper that passes props through', () => {
    const src = read('app/components/ExpectedPayDateEditor.js')
    expect(src).toMatch(/import \{ SHOW_CASH_OUTLOOK \} from '\.\.\/\.\.\/lib\/feature-flags'/)
    const wrapper = fnBody(src, 'export default function ExpectedPayDateEditor(')
    expect(wrapper).toMatch(/^export default function ExpectedPayDateEditor\(props\) \{\n\s*if \(!SHOW_CASH_OUTLOOK\) return null\n\s*return <ExpectedPayDateEditorInner \{\.\.\.props\} \/>\n\}/)
    expect(wrapper).not.toMatch(/authFetch|expected-payment-date|\buse[A-Z]\w*\(|<input/)
    const inner = fnBody(src, 'function ExpectedPayDateEditorInner(')
    expect(inner).toMatch(/\{ entity, id, value, onSaved, label = 'Expected pay', compact = false \}/)
    expect(inner).toMatch(/<input type="date"/)
    expect(inner).toMatch(/authFetch\('\/api\/expected-payment-date'/)
  })

  test('wrappers add no DOM handlers or hex colors', () => {
    for (const [p, wrapperHeader] of [
      ['app/components/CashOutlookCard.js', 'export default function CashOutlookCard('],
      ['app/components/ExpectedPayDateEditor.js', 'export default function ExpectedPayDateEditor('],
    ]) {
      const wrapper = fnBody(read(p), wrapperHeader)
      expect(wrapper).not.toMatch(/\bon[A-Z]\w*=|#[0-9a-fA-F]{3,8}\b|style=/)
    }
  })
})

describe('APIs, helpers, migrations and Cash Flow math left in place', () => {
  test('no new client fetch of /api/cash-outlook or /api/expected-payment-date', () => {
    const out = execSync("grep -rln --include=*.js -e \"'/api/cash-outlook'\" -e \"'/api/expected-payment-date'\" app lib", { cwd: root, encoding: 'utf8' })
    expect(out.trim().split('\n').sort()).toEqual(['app/components/CashOutlookCard.js', 'app/components/ExpectedPayDateEditor.js'])
  })

  test('routes, lib/cash-outlook.js and lib/po-cash.js untouched and not no-op\'d', () => {
    expect(() => execSync('git diff --quiet HEAD -- app/api/cash-outlook/route.js app/api/expected-payment-date/route.js lib/cash-outlook.js lib/po-cash.js', { cwd: root })).not.toThrow()
    expect(read('app/api/cash-outlook/route.js')).toMatch(/export async function GET\(request\)/)
    expect(read('app/api/expected-payment-date/route.js')).toMatch(/export async function PATCH\(request\)/)
    expect(read('lib/cash-outlook.js')).toMatch(/export function outlookSummaryText\b/)
  })

  test('no new or changed migration file', () => {
    const out = execSync('git status --porcelain -- migrations supabase/migrations', { cwd: root, encoding: 'utf8' })
    // Only guard prompt131's own scope: ignore unrelated new/changed migrations from later prompts
    const own = out.split('\n').filter(l => /cash_outlook|cash-outlook|prompt131/i.test(l))
    expect(own).toEqual([])
    expect(fs.readdirSync(path.join(root, 'supabase/migrations')).filter(f => /^085_/.test(f))).toEqual([])
    expect(fs.readdirSync(path.join(root, 'migrations')).filter(f => /^085_/.test(f))).toEqual([])
  })

  test('scope check is clean on every touched file', () => {
    for (const p of ['lib/feature-flags.js', 'app/components/CashOutlookCard.js', 'app/components/ExpectedPayDateEditor.js',
      'app/dashboard/page.js', 'app/jobdetail/page.js', 'app/residentialjobdetail/page.js']) {
      const out = JSON.parse(execFileSync(process.execPath, [path.join(root, 'tests/helpers/scope-check.js'), path.join(root, p)], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
      expect({ p, ...out }).toEqual({ p, ok: true, hits: [] })
    }
  })
})
