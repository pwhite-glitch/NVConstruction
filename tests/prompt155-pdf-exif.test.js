/**
 * Prompt 155 — phone photos (EXIF Orientation) are drawn upright in portal PDFs, and the
 * maintenance report PDF no longer stretches photos to 4:3.
 * All DB / storage access is the in-memory mock; Resend and fetch are mocked; nothing live.
 */
const zlib = require('zlib')
const { PDFDocument } = require('pdf-lib')
const { mockState, resetMockState } = require('./helpers/mock-db')

const mockSend = jest.fn()
jest.mock('resend', () => ({ Resend: jest.fn().mockImplementation(() => ({ emails: { send: (...a) => mockSend(...a) } })) }))
jest.mock('@supabase/supabase-js', () => require('./helpers/mock-db').supabaseModule)
jest.mock('../lib/server-auth', () => ({ requireAuth: async () => require('./helpers/mock-db').mockState.auth }))

const E = require('../lib/pdf-image-exif')
const { buildDailyReportPdf } = require('../lib/daily-report-pdf')
const { buildExhibitsPdf, EXHIBIT_A } = require('../lib/subcontract-exhibits')
const maintenance = require('../app/api/maintenance-reports/send/route')

const ALL = [1, 2, 3, 4, 5, 6, 7, 8]

// ── Test images ──────────────────────────────────────────────────────────────
const own = b => new Uint8Array(b) // own buffer: pdf-lib reads a view's whole ArrayBuffer
const SOI = Buffer.from([0xff, 0xd8])
const EOI = Buffer.from([0xff, 0xd9])
const segment = (marker, payload) => {
  const head = Buffer.from([0xff, marker, 0, 0])
  head.writeUInt16BE(payload.length + 2, 2)
  return Buffer.concat([head, payload])
}
const sof = (w, h) => segment(0xc0, Buffer.from([8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]))
const sosAndData = Buffer.concat([segment(0xda, Buffer.from([3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0])), Buffer.from([0x12, 0x34, 0xff, 0x00, 0x56])])

function exif(value, { little = true, magic = 42, order, type = 3, count = 1, tag = 0x0112 } = {}) {
  const t = Buffer.alloc(26)
  const u16 = (v, o) => (little ? t.writeUInt16LE(v, o) : t.writeUInt16BE(v, o))
  const u32 = (v, o) => (little ? t.writeUInt32LE(v, o) : t.writeUInt32BE(v, o))
  t.write(order || (little ? 'II' : 'MM'), 0, 'latin1')
  u16(magic, 2); u32(8, 4); u16(1, 8)
  u16(tag, 10); u16(type, 12); u32(count, 14)
  if (type === 4) u32(value, 18); else u16(value, 18)
  return segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), t]))
}
// app1: an APP1 segment, or null for a JPEG without EXIF.
const jpegWith = (w, h, app1) => own(Buffer.concat([SOI, ...(app1 ? [app1] : []), sof(w, h), sosAndData, EOI]))
const jpeg = (w, h, orientation) => jpegWith(w, h, orientation ? exif(orientation) : null)
const mpo = (first, second) => own(Buffer.concat([
  SOI, ...(first ? [exif(first)] : []), segment(0xe2, Buffer.from('MPF\0II*\0', 'latin1')), sof(400, 300), sosAndData, EOI,
  SOI, ...(second ? [exif(second)] : []), sof(400, 300), sosAndData, EOI,
]))
function png(w, h) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0)
    return Buffer.concat([len, td, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  return own(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.alloc(h * (1 + w * 3)))), chunk('IEND', Buffer.alloc(0))]))
}

// ── Reading placements back out of a PDF ─────────────────────────────────────
function inflatedStreams(bytes) {
  const buf = Buffer.from(bytes)
  const s = buf.toString('latin1')
  const out = []
  const re = /stream\r?\n/g
  let m
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length
    const end = s.indexOf('endstream', start)
    if (end < 0) break
    try { out.push(zlib.inflateSync(buf.subarray(start, end), { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString('latin1')) } catch { /* image data */ }
    re.lastIndex = end + 'endstream'.length
  }
  return out
}
// PDF "M cm": the new matrix applies before the current one.
const concat = ([a, b, c, d, e, f], [A, B, C, D, G, H]) => [
  a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D, e * A + f * C + G, e * B + f * D + H,
]
const apply = ([a, b, c, d, e, f], u, v) => [a * u + c * v + e, b * u + d * v + f]
const bounds = pts => {
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1])
  const x = Math.min(...xs), y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}
/** Every image drawn: { matrix, cms (raw cm operands since its q), rect, cell (last filled path) }. */
function drawnImages(bytes) {
  const images = []
  for (const stream of inflatedStreams(bytes).filter(t => / Do\b/.test(t))) {
    let ctm = [1, 0, 0, 1, 0, 0], cms = [], points = [], cell = null
    const stack = []
    for (const line of stream.split('\n')) {
      const parts = line.trim().split(/\s+/)
      const op = parts.pop()
      const n = parts.map(Number)
      if (op === 'q') { stack.push(ctm); cms = [] }
      else if (op === 'Q') ctm = stack.pop()
      else if (op === 'cm') { cms.push(n); ctm = concat(n, ctm) }
      else if (op === 'm') points = [apply(ctm, ...n)]
      else if (op === 'l') points.push(apply(ctm, ...n))
      else if (op === 'f') cell = bounds(points)
      else if (op === 'Do') images.push({ matrix: ctm, cms, cell, rect: bounds([[0, 0], [1, 0], [0, 1], [1, 1]].map(p => apply(ctm, ...p))) })
    }
  }
  return images
}
const expectNumbers = (got, want, digits = 4) => {
  expect(got).toHaveLength(want.length)
  want.forEach((v, i) => expect(got[i]).toBeCloseTo(v, digits))
}
const expectCentered = (rect, cell) => {
  expect(rect.x + rect.width / 2).toBeCloseTo(cell.x + cell.width / 2, 4)
  expect(rect.y + rect.height / 2).toBeCloseTo(cell.y + cell.height / 2, 4)
}
const expectInside = (rect, box) => {
  expect(rect.x).toBeGreaterThanOrEqual(box.x - 1e-6)
  expect(rect.y).toBeGreaterThanOrEqual(box.y - 1e-6)
  expect(rect.x + rect.width).toBeLessThanOrEqual(box.x + box.width + 1e-6)
  expect(rect.y + rect.height).toBeLessThanOrEqual(box.y + box.height + 1e-6)
}
// The literal matrix for an upright rect, written out here (not taken from the helper).
const uprightCm = (o, { x: X, y: Y, width: W, height: H }) => ({
  3: [-W, 0, 0, -H, X + W, Y + H],
  5: [0, -H, -W, 0, X + W, Y + H],
  6: [0, -H, W, 0, X, Y + H],
  8: [0, H, -W, 0, X + W, Y],
}[o])

// ─────────────────────────────────────────────────────────────────────────────
describe('prompt 155 — readJpegExifOrientation', () => {
  test.each(ALL.flatMap(o => [[o, 'II', true], [o, 'MM', false]]))('orientation %i (%s)', (o, _order, little) => {
    expect(E.readJpegExifOrientation(jpegWith(40, 30, exif(o, { little })))).toBe(o)
  })

  test('a LONG value is accepted; another type or count is not', () => {
    for (const little of [true, false]) expect(E.readJpegExifOrientation(jpegWith(4, 3, exif(6, { little, type: 4 })))).toBe(6)
    expect(E.readJpegExifOrientation(jpegWith(4, 3, exif(6, { type: 1 })))).toBe(1)
    expect(E.readJpegExifOrientation(jpegWith(4, 3, exif(6, { count: 2 })))).toBe(1)
  })

  test('MPO: only the first image is read', () => {
    expect(E.readJpegExifOrientation(mpo(6, null))).toBe(6)
    expect(E.readJpegExifOrientation(mpo(6, 3))).toBe(6)
    expect(E.readJpegExifOrientation(mpo(null, 6))).toBe(1)
  })

  test('EXIF after other segments and fill bytes; a non-Exif APP1 is skipped', () => {
    const xmp = segment(0xe1, Buffer.from('http://ns.adobe.com/xap/1.0/\0<x/>', 'latin1'))
    const app0 = segment(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1'))
    expect(E.readJpegExifOrientation(Buffer.concat([SOI, app0, xmp, Buffer.from([0xff, 0xff]), exif(8), sof(4, 3), EOI]))).toBe(8)
  })

  test('views with a byteOffset, and an ArrayBuffer', () => {
    const junk = Buffer.from([1, 2, 3, 4, 5, 6, 7])
    const j = jpeg(40, 30, 6)
    const view = Buffer.concat([junk, j]).subarray(junk.length)
    expect(E.readJpegExifOrientation(view)).toBe(6)
    const u8 = own(Buffer.concat([junk, j]))
    expect(E.readJpegExifOrientation(new Uint8Array(u8.buffer, junk.length, j.length))).toBe(6)
    // The view's end is respected too: the rest of the buffer is not read.
    expect(E.readJpegExifOrientation(new Uint8Array(u8.buffer, junk.length, 20))).toBe(1)
    expect(E.readJpegExifOrientation(j.buffer)).toBe(6)
  })

  const lyingLength = Buffer.from(jpeg(40, 30, 6)); lyingLength.writeUInt16BE(0xfff0, 4)
  const badIfd = Buffer.from(jpeg(40, 30, 6)); badIfd.writeUInt32LE(0xfffffff0, 16)
  test.each([
    ['PNG', png(2, 2)],
    ['not a JPEG', Buffer.from('ftypheic-not-a-jpeg')],
    ['empty', Buffer.alloc(0)],
    ['null', null],
    ['undefined', undefined],
    ['a string', 'abc'],
    ['a number', 7],
    ['SOI only', SOI],
    ['truncated APP1', jpeg(40, 30, 6).slice(0, 24)],
    ['segment length beyond the buffer', lyingLength],
    ['segment length under 2', Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 1, 0, 0])],
    ['IFD offset outside the segment', badIfd],
    ['lost sync', Buffer.concat([SOI, Buffer.from([0x00, 0x11]), exif(6)])],
    ['only fill bytes', Buffer.from([0xff, 0xd8, 0xff, 0xff, 0xff, 0xff])],
    ['bad TIFF magic', jpegWith(40, 30, exif(6, { magic: 43 }))],
    ['bad byte order', jpegWith(40, 30, exif(6, { order: 'XX' }))],
    ['no Orientation tag', jpegWith(40, 30, exif(6, { tag: 0x010f }))],
    ['orientation 0', jpegWith(40, 30, exif(0))],
    ['orientation 9', jpegWith(40, 30, exif(9))],
    ['no EXIF', jpeg(40, 30)],
  ])('%s → 1', (_name, bytes) => {
    expect(E.readJpegExifOrientation(bytes)).toBe(1)
  })

  test('cut at any length it never throws', () => {
    const j = jpeg(40, 30, 6)
    for (let n = 0; n <= j.length; n++) expect([1, 6]).toContain(E.readJpegExifOrientation(j.slice(0, n)))
  })
})

describe('prompt 155 — geometry', () => {
  test('orientedSize swaps for 5–8 only', () => {
    for (const o of ALL) expect(E.orientedSize(300, 400, o)).toEqual(o >= 5 ? { width: 400, height: 300 } : { width: 300, height: 400 })
  })

  const X = 10, Y = 20, W = 300, H = 200
  const BL = [X, Y], BR = [X + W, Y], TL = [X, Y + H], TR = [X + W, Y + H]
  // Where the stored bottom-left, bottom-right, top-left, top-right corners are displayed.
  test.each([
    [1, [BL, BR, TL, TR]],
    [2, [BR, BL, TR, TL]],
    [3, [TR, TL, BR, BL]],
    [4, [TL, TR, BL, BR]],
    [5, [TR, BR, TL, BL]],
    [6, [TL, BL, TR, BR]],
    [7, [BL, TL, BR, TR]],
    [8, [BR, TR, BL, TL]],
  ])('orientationMatrix %i puts all four corners where expected', (o, want) => {
    const m = E.orientationMatrix(o, X, Y, W, H)
    const corners = [[0, 0], [1, 0], [0, 1], [1, 1]]
    corners.forEach(([u, v], i) => expectNumbers(apply(m, u, v), want[i], 6))
  })

  test('an unknown orientation is treated as 1', () => {
    for (const o of [0, 9, undefined, null]) expect(E.orientationMatrix(o, X, Y, W, H)).toEqual([W, 0, 0, H, X, Y])
  })

  test('fitOrientedImage: 300×400 with orientation 6 is fitted as 400×300, centered', () => {
    const box = { x: 10, y: 20, width: 200, height: 200 }
    const f = E.fitOrientedImage(300, 400, 6, box)
    expect(f).toEqual({ orientation: 6, drawX: 10, drawY: 45, drawW: 200, drawH: 150 })
  })

  test.each(ALL)('fitOrientedImage %i keeps the ratio and stays in the box', o => {
    for (const box of [{ x: 0, y: 0, width: 172, height: 129 }, { x: 5, y: 7, width: 50, height: 500 }]) {
      const f = E.fitOrientedImage(300, 500, o, box)
      expect(f.drawW / f.drawH).toBeCloseTo(o >= 5 ? 5 / 3 : 3 / 5, 6)
      const rect = { x: f.drawX, y: f.drawY, width: f.drawW, height: f.drawH }
      expectInside(rect, box)
      expectCentered(rect, box)
    }
  })

  test('allowUpscale false caps the scale at 1', () => {
    const box = { x: 0, y: 0, width: 1000, height: 1000 }
    expect(E.fitOrientedImage(30, 40, 6, box, { allowUpscale: false })).toMatchObject({ drawW: 40, drawH: 30 })
    expect(E.fitOrientedImage(30, 40, 6, box)).toMatchObject({ drawW: 1000, drawH: 750 })
  })
})

describe('prompt 155 — daily report PDF', () => {
  const report = { id: 'r1', report_date: '2026-11-10', status: 'final', work_performed: 'Work.', job: { project_name: 'Maple' }, author_name: 'Sam' }
  const build = images => buildDailyReportPdf([report], { r1: { images: images.map(bytes => ({ bytes, caption: 'c' })) } })

  test('orientations 1, 3, 6, 8 and mirrored 5: upright matrix, right ratio, centered in the frame', async () => {
    const orientations = [1, 3, 6, 8, 5]
    const bytes = await build(orientations.map(o => jpeg(500, 300, o)))
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThanOrEqual(1)
    const images = drawnImages(bytes)
    expect(images).toHaveLength(orientations.length)
    images.forEach((img, i) => {
      const o = orientations[i]
      expect(img.cell.width).toBeCloseTo(245, 4)
      expect(img.cell.height).toBeCloseTo(176, 4)
      expect(img.rect.width / img.rect.height).toBeCloseTo(o >= 5 ? 3 / 5 : 5 / 3, 4)
      expectInside(img.rect, img.cell)
      expectCentered(img.rect, img.cell)
      if (o === 1) return
      const scale = o >= 5 ? 176 / 500 : 245 / 500
      const width = (o >= 5 ? 300 : 500) * scale, height = (o >= 5 ? 500 : 300) * scale
      const upright = { x: img.cell.x + (245 - width) / 2, y: img.cell.y + (176 - height) / 2, width, height }
      expect(img.cms).toHaveLength(1)
      expectNumbers(img.cms[0], uprightCm(o, upright))
    })
  })

  test('orientation 1 is placed exactly like a JPEG without EXIF, and like before', async () => {
    const [plain] = drawnImages(await build([jpeg(500, 300)]))
    const [tagged] = drawnImages(await build([jpeg(500, 300, 1)]))
    expect(tagged.cms).toEqual(plain.cms)
    const scale = Math.min(245 / 500, 176 / 300)
    const w = 500 * scale, h = 300 * scale
    expectNumbers(plain.matrix, [w, 0, 0, h, plain.cell.x + (245 - w) / 2, plain.cell.y + (176 - h) / 2])
  })

  test('a photo given as a view into a larger buffer is still read and turned', async () => {
    const j = jpeg(500, 300, 6)
    const view = Buffer.concat([Buffer.alloc(9), j]).subarray(9)
    const [img] = drawnImages(await build([view]))
    expect(img.rect.height).toBeGreaterThan(img.rect.width)
  })
})

describe('prompt 155 — subcontract exhibits PDF', () => {
  const MARGINS = { x: 54, y: 54, width: 504, height: 684 }
  const PAGE = { x: 0, y: 0, width: 612, height: 792 }
  const build = async (name, bytes) => {
    const out = await buildExhibitsPdf([{ exhibit: EXHIBIT_A, file: { name, bytes } }])
    expect(out.notes).toEqual([])
    expect((await PDFDocument.load(out.bytes)).getPageCount()).toBe(1)
    const images = drawnImages(out.bytes)
    expect(images).toHaveLength(1)
    return images[0]
  }

  test.each([6, 8])('orientation %i: portrait stored, landscape on the page, inside the margins', async o => {
    const img = await build('a.jpg', jpeg(1500, 2000, o))
    const width = 504, height = 504 * 0.75
    expect(img.cms).toHaveLength(1)
    expectNumbers(img.cms[0], uprightCm(o, { x: 54, y: (792 - height) / 2, width, height }))
    expectInside(img.rect, MARGINS)
    expectCentered(img.rect, PAGE)
  })

  test('a small turned photo is not upscaled', async () => {
    const img = await build('a.jpg', jpeg(150, 200, 6))
    expectNumbers([img.rect.width, img.rect.height], [200, 150])
    expectCentered(img.rect, PAGE)
  })

  test('PNG and plain JPEG pages are unchanged', async () => {
    expectNumbers((await build('a.png', png(20, 10))).matrix, [20, 0, 0, 10, (612 - 20) / 2, (792 - 10) / 2])
    expectNumbers((await build('a.jpg', jpeg(1000, 500))).matrix, [504, 0, 0, 252, 54, (792 - 252) / 2])
  })
})

describe('prompt 155 — maintenance report PDF', () => {
  const realFetch = global.fetch
  let files
  beforeEach(() => {
    files = {}
    resetMockState({ maintenance_reports: [] })
    mockState.auth = { userId: 'tech1', role: 'super', error: null }
    mockSend.mockReset()
    mockSend.mockResolvedValue({ data: { id: 'em_1' }, error: null })
    global.fetch = jest.fn(async url => {
      const file = files[String(url).replace('https://signed/daily-report-photos/', '')]
      return file ? new Response(file.bytes, { headers: { 'content-type': file.type } }) : new Response('', { status: 404 })
    })
  })
  afterEach(() => { global.fetch = realFetch })

  const send = async photos => {
    photos.forEach(([bytes, type = 'image/jpeg'], i) => { if (bytes) files[`m/${i}`] = { bytes, type } })
    mockState.db.maintenance_reports = [{
      id: 'm1', performed_by: 'tech1', report_date: '2026-12-20', equipment_name: 'Skid Steer', current_hours: 120,
      description: 'Oil change.', photos: photos.map((_, i) => ({ path: `m/${i}` })),
    }]
    const res = await maintenance.POST(new Request('http://x/api/maintenance-reports/send', { method: 'POST', body: JSON.stringify({ report_id: 'm1' }) }))
    const body = await res.json()
    expect(body).toMatchObject({ ok: true })
    expect(mockSend).toHaveBeenCalledTimes(1) // the in-memory mock; no real email
    const pdf = mockSend.mock.calls[0][0].attachments[0].content
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1)
    return { body, images: drawnImages(pdf) }
  }
  // Grid cells are 172 × 129; with a one-line description the first row's bottom is at y = 439.
  const cell = col => ({ x: 40 + col * 180, y: 439, width: 172, height: 129 })

  test('portrait photos stay portrait and centered; orientation 6 is turned', async () => {
    const { body, images } = await send([[jpeg(300, 400, 1)], [jpeg(400, 300, 6)], [jpeg(300, 400)]])
    expect(body).toMatchObject({ photos_embedded: 3, photos_skipped: 0 })
    expect(images).toHaveLength(3)
    images.forEach((img, col) => {
      expect(img.rect.height).toBeGreaterThan(img.rect.width)
      expect(img.rect.width / img.rect.height).toBeCloseTo(3 / 4, 4)
      expect(img.rect.height).toBeCloseTo(129, 4)
      expectInside(img.rect, cell(col))
      expectCentered(img.rect, cell(col))
    })
    const width = 129 * 0.75
    expect(images[1].cms).toHaveLength(1)
    expectNumbers(images[1].cms[0], uprightCm(6, { x: 220 + (172 - width) / 2, y: 439, width, height: 129 }))
  })

  test('wide photos and PNGs keep their ratio; a 4:3 photo still fills the cell', async () => {
    const { images } = await send([[jpeg(1600, 900)], [png(20, 10), 'image/png'], [jpeg(400, 300)]])
    expect(images[0].rect.width / images[0].rect.height).toBeCloseTo(16 / 9, 4)
    expect(images[1].rect.width / images[1].rect.height).toBeCloseTo(2, 4)
    images.forEach((img, col) => { expectInside(img.rect, cell(col)); expectCentered(img.rect, cell(col)) })
    expectNumbers([images[2].rect.width, images[2].rect.height], [172, 129])
  })

  test('unreadable and failed photos are still counted as skipped', async () => {
    const { body, images } = await send([[Buffer.from('ftypheic')], [null], [jpeg(400, 300, 8)]])
    expect(body).toMatchObject({ photos_embedded: 1, photos_skipped: 2 })
    expect(images).toHaveLength(1)
    expect(images[0].rect.height).toBeGreaterThan(images[0].rect.width)
  })
})
