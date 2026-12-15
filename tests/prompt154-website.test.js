/**
 * prompt154 — company website on documents is nvconstructionco.com, not nvim.co.
 * Email addresses (@nvim.co) are intentionally unchanged.
 * fs/regex only: no network, no DB.
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')

function walk(dir) {
  const out = []
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(p))
    else if (/\.(js|jsx|ts|tsx)$/.test(entry.name)) out.push(p)
  }
  return out
}

const EMAIL_RE = /[\w.+-]+@[\w-]+(\.[\w-]+)*/g
const WEBSITE_RE = /(^|[^\w.@-])(https?:\/\/)?(www\.)?nvim\.co(?![\w.-])/i

const FILES = {
  'lib/generate-estimate-pdf.js': 3,
  'app/bid/[id]/page.js': 2,
  'app/jobdetail/page.js': 2,
  'app/dashboard/page.js': 1,
}

const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8')

describe('prompt154 — company website on documents', () => {
  it('no standalone nvim.co website text remains in app/ or lib/ (emails excluded)', () => {
    const sources = [...walk(path.join(ROOT, 'app')), ...walk(path.join(ROOT, 'lib'))]
    expect(sources.length).toBeGreaterThan(0)
    const bad = []
    for (const p of sources) {
      const src = fs.readFileSync(p, 'utf8').replace(EMAIL_RE, '')
      if (WEBSITE_RE.test(src)) bad.push(path.relative(ROOT, p))
    }
    expect(bad).toEqual([])
  })

  for (const rel of Object.keys(FILES)) {
    it(`${rel} shows nvconstructionco.com and keeps management@nvim.co`, () => {
      const src = read(rel)
      expect(src).toContain('nvconstructionco.com')
      expect(src).toContain('management@nvim.co')
    })
  }

  for (const [rel, count] of Object.entries(FILES)) {
    it(`${rel} contains nvconstructionco.com exactly ${count} time(s)`, () => {
      const matches = read(rel).match(/nvconstructionco\.com/g) || []
      expect(matches.length).toBe(count)
    })
  }
})
