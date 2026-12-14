// Prompt 147: commercial Budget "lines" table keeps its columns aligned on phones.
// Every grid row (header, data, unassigned overage, unassigned POs) shares one fixed track
// template plus a 1080px minWidth, so the rx-scroll-x wrapper scrolls instead of each row
// collapsing its fr tracks to its own min-content. Source scan only (no render, no network).
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const src = fs.readFileSync(path.join(ROOT, 'app/jobdetail/page.js'), 'utf8')

const GRID = "gridTemplateColumns: '3fr 1fr 1fr 1fr 1fr 1fr 72px 130px'"
const styleLine = name => {
  const line = src.split('\n').find(l => l.trimStart().startsWith(`${name}: {`))
  if (!line) throw new Error(`style line not found: ${name}`)
  return line
}

const START = '<div className="rx-scroll-x">\n                  <div style={s.budgetTableHeader}>'
const END = '{/* Cost to Complete Forecast */}'
const a = src.indexOf(START)
const b = src.indexOf(END, a)
const block = src.slice(a, b)

// Count the direct child cells of the row whose opening tag starts at `openIdx`:
// lines indented exactly two spaces deeper than the row that open a <div or <span.
const cellsOfRow = openIdx => {
  const lines = block.slice(block.lastIndexOf('\n', openIdx) + 1).split('\n')
  const indent = lines[0].match(/^ */)[0].length
  let cells = 0
  for (const line of lines.slice(1)) {
    const lead = line.match(/^ */)[0].length
    if (lead <= indent) break
    if (lead === indent + 2 && /^\s*<(div|span)[\s>/]/.test(line + ' ')) cells++
  }
  return cells
}

describe('prompt147: commercial Budget table mobile alignment', () => {
  test('header and row styles share grid, gap and 1080px minWidth', () => {
    for (const name of ['budgetTableHeader', 'budgetTableRow']) {
      const line = styleLine(name)
      expect(line).toContain(GRID)
      expect(line).toContain("gap: '12px'")
      expect(line).toContain("minWidth: '1080px'")
    }
  })

  test('budget block is found between the scroll wrapper and the forecast comment', () => {
    expect(a).toBeGreaterThan(-1)
    expect(b).toBeGreaterThan(a)
  })

  test('every grid row spreads s.budgetTableRow and no inline grid template exists', () => {
    expect((block.match(/\.\.\.s\.budgetTableRow/g) || []).length).toBe(3)
    expect(block).not.toMatch(/gridTemplateColumns/)
  })

  test('committed drill-down panel carries the same minWidth', () => {
    const m = block.match(/<div style=\{\{ gridColumn: '1 \/ -1'[^\n]*/)
    expect(m).not.toBeNull()
    expect(m[0]).toContain("minWidth: '1080px'")
    expect(m[0]).toContain("boxSizing: 'border-box'")
  })

  test('header and every budgetTableRow row have 8 cells', () => {
    expect(cellsOfRow(block.indexOf('<div style={s.budgetTableHeader}>'))).toBe(8)
    const rowIdx = [...block.matchAll(/style=\{\{ \.\.\.s\.budgetTableRow/g)].map(x => x.index)
    expect(rowIdx).toHaveLength(3)
    for (const i of rowIdx) expect(cellsOfRow(i)).toBe(8)
  })

  test('both unassigned rows end with two empty cells', () => {
    const tails = block.match(/<div \/>\n\s*<div \/>\n\s*<\/div>\n\s*\)\}/g) || []
    expect(tails).toHaveLength(2)
  })

  test('jobdetail DOM-handler count is unchanged (810 after prompt153)', () => {
    const re = /\bon(Click|DoubleClick|ContextMenu|Change|Input|Submit|KeyDown|KeyUp|KeyPress|Focus|Blur|Mouse[A-Za-z]*|Drag[A-Za-z]*|Drop|Error|Load|Paste|Copy|Cut|Scroll|Touch[A-Za-z]*|Pointer[A-Za-z]*|Wheel)=/g
    expect((src.match(re) || []).length).toBe(810) // prompt153: +1 onChange (State of organization input)
  })
})
