// Prompt 116d: residential job page crashed on load with "ReferenceError: FLAT is not defined"
// (116c used style={FLAT} on six Overview cells without defining FLAT). This is a no-undef
// style scope check on both job pages, plus a regex check, so any unbound identifier in
// either page fails here instead of in production. Source scans only; nothing renders.
//
// The babel check runs in a plain Node child process (tests/helpers/scope-check.js):
// @babel/traverse in node_modules is an ES module that jest's runtime cannot require,
// but Node itself can. If babel cannot be loaded there, the regex check still asserts.
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const FILES = ['app/residentialjobdetail/page.js', 'app/jobdetail/page.js']
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8')

function babelScopeCheck(rel) {
  const out = execFileSync(process.execPath, [path.join(__dirname, 'helpers', 'scope-check.js'), path.join(ROOT, rel)], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  return JSON.parse(out)
}

// Every style={NAME} with an uppercase identifier needs a const/let/var NAME = or an
// import of NAME in the same file. This alone would have caught FLAT.
function undefinedStyleConsts(src) {
  const imported = new Set()
  for (const m of src.matchAll(/^import\s+(?:(\w+)\s*,?\s*)?(?:\{([^}]*)\})?\s*from/gm)) {
    if (m[1]) imported.add(m[1])
    for (const part of (m[2] || '').split(',')) {
      const local = part.trim().split(/\s+as\s+/).pop().trim()
      if (local) imported.add(local)
    }
  }
  const hits = []
  for (const m of src.matchAll(/style=\{([A-Z][A-Za-z0-9_$]*)\}/g)) {
    const name = m[1]
    if (imported.has(name)) continue
    if (new RegExp(`(?:const|let|var)\\s+${name}\\s*=`).test(src)) continue
    hits.push(`${name} (line ${src.slice(0, m.index).split('\n').length})`)
  }
  return hits
}

describe('prompt116d: job pages have no unbound identifiers', () => {
  for (const rel of FILES) {
    test(`${rel}: babel scope check finds no unbound identifiers`, () => {
      const res = babelScopeCheck(rel)
      if (!res.ok) {
        // Babel could not be loaded/parsed: fall back to the regex check, never skip.
        const hits = undefinedStyleConsts(read(rel))
        if (hits.length) throw new Error(`${rel}: style={NAME} with no declaration: ${hits.join(', ')}`)
        return
      }
      if (res.hits.length) throw new Error(`${rel}: unbound identifier(s): ${res.hits.join(', ')}`)
      expect(res.hits).toEqual([])
    })

    test(`${rel}: every style={UPPERCASE} has a matching declaration or import`, () => {
      const hits = undefinedStyleConsts(read(rel))
      if (hits.length) throw new Error(`${rel}: style={NAME} with no declaration: ${hits.join(', ')}`)
      expect(hits).toEqual([])
    })
  }
})

describe('prompt116d: residential Overview FLAT fix stays in place', () => {
  const residential = read('app/residentialjobdetail/page.js')

  test('FLAT is defined at module level', () => {
    expect(residential).toMatch(/^const FLAT ?=/m)
  })

  test('the six Overview cells still use style={FLAT}', () => {
    const n = (residential.match(/<div className="nv-ov-cell" style=\{FLAT\}>/g) || []).length
    expect(n).toBeGreaterThanOrEqual(6)
  })
})
