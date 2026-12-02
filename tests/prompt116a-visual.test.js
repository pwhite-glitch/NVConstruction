/**
 * Prompt 116a — job pages visual cleanup, phase 1: quiet "Ask about this job" control,
 * sentence case, no emoji. Source scans only (looks-only change).
 */
const fs = require('fs')
const path = require('path')

const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8')
const PAGES = ['app/jobdetail/page.js', 'app/residentialjobdetail/page.js']
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}\u{2705}]/u
// Allowed: ★ (starred/rating) and ✕ close/remove glyphs (typographic, kept by the spec).
const ALLOWED_GLYPHS = new Set(['★', '✕'])

// Strip generated-document template literals (draw-package HTML, e-sign iframe script, …)
// so the scan only sees on-screen JSX.
function withoutGeneratedStrings(src) {
  return src
    .split('\n')
    .filter(l => !/^\s*\$\{.*<span style="/.test(l)) // draw-package HTML header chips
    .filter(l => !l.includes('nvSendBtn.textContent')) // e-sign iframe script ("Sent ✓")
    .join('\n')
}

describe('prompt116a: AI assistant is a quiet header control', () => {
  for (const f of PAGES) {
    test(`${f}: no floating button, no dark panel, no Gemini subtitle`, () => {
      const src = read(f)
      expect(src).not.toContain('title="AI Job Assistant"')
      expect(src).not.toContain('Powered by Gemini')
      for (const c of ['#0f0f1a', '#1e1e30', '#2a2a3e', '#1a1a2e']) expect(src).not.toContain(c)
      expect(src).not.toMatch(/position: 'fixed', bottom: 'calc\(24px \+ env\(safe-area-inset-bottom\)\)', right: '24px', zIndex: 1100/)
    })

    test(`${f}: "Ask about this job" sits in the header next to Sign out and toggles the panel`, () => {
      const src = read(f)
      const header = src.slice(src.indexOf('<header style={s.header}'), src.indexOf('</header>'))
      expect(header).toContain('Ask about this job')
      expect(header).toContain('aria-expanded={aiOpen}')
      expect(header).toContain('aria-label="Ask about this job"')
      expect(header).toContain('onClick={() => setAiOpen(o => !o)}')
      expect(header).toContain('>Sign out</button>')
      expect(header.indexOf('Ask about this job')).toBeLessThan(header.indexOf('>Sign out</button>'))
    })

    test(`${f}: panel keeps its handlers and uses light surfaces`, () => {
      const src = read(f)
      const panel = src.slice(src.indexOf('{aiOpen && ('), src.indexOf('{aiOpen && (') + 6000)
      expect(panel).toContain("top: 'calc(64px + env(safe-area-inset-top))'")
      expect(panel).toContain("background: 'var(--nv-surface)'")
      expect(panel).toContain('onClick={() => setAiMessages([])}')
      expect(panel).toContain('onClick={() => setAiOpen(false)}')
      expect(panel).toContain('onClick={() => sendAiMessage(q)}')
      expect(panel).toContain('disabled={!aiInput.trim() || aiLoading}')
      expect(panel).toContain('className="nv-ask-starter"')
      expect(panel).not.toContain("borderRadius: '20px'")
    })
  }

  test('globals.css has the quiet control rules and the short mobile label', () => {
    const css = read('app/globals.css')
    expect(css).toMatch(/\.nv-ask-btn \{[^}]*background: none;[^}]*border: none;/)
    expect(css).toMatch(/@media \(max-width: 640px\) \{\s*\.nv-ask-full \{ display: none; \}\s*\.nv-ask-short \{ display: inline; \}/)
  })
})

describe('prompt116a: sentence case', () => {
  test('residential header/status chips are not shouted', () => {
    const res = read('app/residentialjobdetail/page.js')
    for (const lit of ["'COMPLETE'", "'ON HOLD'", "'ACTIVE'", "'SIGNED'", '>ARCHIVED<', '>WAIVER SIGNED<', '>NO WAIVER YET<']) {
      expect(res).not.toContain(lit)
    }
    expect(res).toContain("statusNorm === 'complete' ? 'Complete' : statusNorm === 'on_hold' ? 'On hold' : 'Active'")
  })

  test('complete-job button is sentence case on both pages', () => {
    for (const f of PAGES) {
      const src = read(f)
      expect(src).toContain("'Complete job and report'")
      expect(src).not.toContain('Complete Job & Report\'')
      expect(src).toContain("'Generate report'")
    }
  })

  test('card titles / sidebar group labels lose uppercase and wide tracking', () => {
    const css = read('app/globals.css')
    const group = css.slice(css.indexOf('.rx-sidebar-group {'), css.indexOf('}', css.indexOf('.rx-sidebar-group {')))
    expect(group).toContain('text-transform: none')
    expect(group).toContain('letter-spacing: 0')
    for (const f of PAGES) {
      const src = read(f)
      const cardTitle = src.slice(src.indexOf('  cardTitle: {'), src.indexOf('\n', src.indexOf('  cardTitle: {')))
      expect(cardTitle).toContain("textTransform: 'none'")
      expect(cardTitle).toContain("fontSize: '15px'") // Prompt 125: 15px / 600 / primary ink
    }
    const job = read('app/jobdetail/page.js')
    for (const t of ['Needs attention', 'Upcoming milestones', 'Key contacts', 'Financial summary', 'Recent activity', 'Quick actions']) {
      expect(job).toContain(`ovSec('${t}')`)
    }
  })

  test('data statuses shown through a display-only helper, not CSS uppercase', () => {
    for (const f of PAGES) {
      const src = read(f)
      expect(src).toContain('const sentenceLabel = v =>')
      // only uppercase left on the job pages is the file-type code chip
      expect((src.match(/textTransform: 'uppercase'/g) || []).length).toBeLessThanOrEqual(1)
    }
  })
})

describe('prompt116a: no emoji on screen', () => {
  for (const f of [...PAGES, 'app/components/NoBudgetLinePill.js']) {
    test(`${f}: emoji scan (generated documents excluded)`, () => {
      const src = withoutGeneratedStrings(read(f))
      const hits = []
      src.split('\n').forEach((l, i) => {
        for (const ch of l.match(new RegExp(EMOJI.source, 'gu')) || []) {
          if (!ALLOWED_GLYPHS.has(ch)) hits.push(`${i + 1}: ${ch}`)
        }
      })
      expect(hits).toEqual([])
    })
  }

  test('generated documents are untouched (draw package chips, e-sign "Sent ✓")', () => {
    const job = read('app/jobdetail/page.js')
    expect(job).toContain('⚠ Draft — ${draftPeriodNote}')
    expect(job).toContain('"Sent ✓"')
  })

  test('NvCheck is a monochrome inline SVG used for state checks', () => {
    const icon = read('app/components/NvIcon.js')
    expect(icon).toContain('stroke="currentColor"')
    expect(icon).toContain('width="1em"')
    expect(icon).toContain("aria-hidden={labelled ? undefined : 'true'}")
    const job = read('app/jobdetail/page.js')
    expect(job).toContain("import { NvCheck } from '../components/NvIcon'")
    expect(job).toContain('<NvCheck title="Balanced" />')
    expect(read('app/components/NoBudgetLinePill.js')).toContain('>No budget line</span>')
  })
})
