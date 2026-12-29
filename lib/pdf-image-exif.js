// Upright photos in PDFs (prompt 155). Phones often store a photo sideways and add an EXIF
// Orientation tag; PDF viewers ignore that tag, so the rotation / mirroring is applied here with
// a transformation matrix when the image is drawn. Aspect ratio is always kept.
//
// Used by lib/daily-report-pdf.js, lib/subcontract-exhibits.js and
// app/api/maintenance-reports/send/route.js.

import { pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } from 'pdf-lib'

const isPng = b => !!b && b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47

const toBytes = v => {
  if (v instanceof Uint8Array) return v // Buffer included
  if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength)
  // The tag check also accepts an ArrayBuffer from another realm.
  if (v instanceof ArrayBuffer || Object.prototype.toString.call(v) === '[object ArrayBuffer]') return new Uint8Array(v)
  return null
}

// Orientation from the TIFF block at b[tiff..limit) of an APP1 Exif segment; 1 when absent / bad.
function tiffOrientation(b, tiff, limit) {
  if (tiff + 8 > limit) return 1
  const little = b[tiff] === 0x49 && b[tiff + 1] === 0x49
  if (!little && !(b[tiff] === 0x4d && b[tiff + 1] === 0x4d)) return 1
  const u16 = o => (little ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1])
  const u32 = o => (little ? u16(o) + u16(o + 2) * 65536 : u16(o) * 65536 + u16(o + 2))
  if (u16(tiff + 2) !== 42) return 1
  const ifd = tiff + u32(tiff + 4)
  if (ifd < tiff + 8 || ifd + 2 > limit) return 1
  const n = u16(ifd)
  for (let k = 0; k < n; k++) {
    const entry = ifd + 2 + 12 * k
    if (entry + 12 > limit) return 1
    if (u16(entry) !== 0x0112) continue
    const type = u16(entry + 2)
    if (u32(entry + 4) !== 1 || (type !== 3 && type !== 4)) return 1
    const value = type === 3 ? u16(entry + 8) : u32(entry + 8)
    return value >= 1 && value <= 8 ? value : 1
  }
  return 1
}

/**
 * EXIF Orientation (1..8) of a JPEG; 1 for anything else (PNG, no tag, damaged …). Never throws.
 * Stops at the first SOS / EOI, so later frames of an iPhone MPO file are never read.
 */
export function readJpegExifOrientation(bytes) {
  try {
    const b = toBytes(bytes)
    if (!b || b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return 1
    const length = b.length
    let i = 2
    while (i + 2 <= length) {
      if (b[i] !== 0xff) return 1
      while (i + 1 < length && b[i + 1] === 0xff) i++ // fill bytes
      if (i + 1 >= length) return 1
      const marker = b[i + 1]
      if (marker === 0xda || marker === 0xd9) return 1
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { i += 2; continue } // no length
      if (i + 4 > length) return 1
      const segLen = (b[i + 2] << 8) | b[i + 3]
      if (segLen < 2) return 1
      const segStart = i + 4
      const segEnd = i + 2 + segLen
      if (segEnd > length) return 1
      if (marker === 0xe1 && segEnd - segStart >= 6 &&
        b[segStart] === 0x45 && b[segStart + 1] === 0x78 && b[segStart + 2] === 0x69 && b[segStart + 3] === 0x66 &&
        b[segStart + 4] === 0 && b[segStart + 5] === 0) {
        return tiffOrientation(b, segStart + 6, segEnd)
      }
      i = segEnd
    }
    return 1
  } catch {
    return 1
  }
}

// Displayed size of a stored width × height: 5–8 are turned a quarter, so the sides swap.
export function orientedSize(width, height, orientation) {
  return orientation >= 5 && orientation <= 8 ? { width: height, height: width } : { width, height }
}

// Fit the upright image inside box ({ x, y, width, height }, bottom-left origin), centered.
export function fitOrientedImage(imgWidth, imgHeight, orientation, box, { allowUpscale = true } = {}) {
  const d = orientedSize(imgWidth, imgHeight, orientation)
  let scale = Math.min(box.width / d.width, box.height / d.height)
  if (!allowUpscale) scale = Math.min(scale, 1)
  const drawW = d.width * scale
  const drawH = d.height * scale
  return {
    orientation,
    drawX: box.x + (box.width - drawW) / 2,
    drawY: box.y + (box.height - drawH) / 2,
    drawW,
    drawH,
  }
}

/**
 * PDF cm matrix [a, b, c, d, e, f] placing the image's unit square (u right, v up) upright in the
 * displayed rect: x' = a*u + c*v + e, y' = b*u + d*v + f. drawW / drawH are the DISPLAYED size.
 */
export function orientationMatrix(orientation, drawX, drawY, drawW, drawH) {
  const X = drawX, Y = drawY, W = drawW, H = drawH
  switch (orientation) {
    case 2: return [-W, 0, 0, H, X + W, Y] // mirror horizontal
    case 3: return [-W, 0, 0, -H, X + W, Y + H] // rotate 180
    case 4: return [W, 0, 0, -H, X, Y + H] // mirror vertical
    case 5: return [0, -H, -W, 0, X + W, Y + H] // transpose
    case 6: return [0, -H, W, 0, X, Y + H] // rotate 90 clockwise
    case 7: return [0, H, W, 0, X, Y] // transverse
    case 8: return [0, H, -W, 0, X + W, Y] // rotate 90 counter-clockwise
    default: return [W, 0, 0, H, X, Y]
  }
}

/**
 * Draw an embedded image upright, fitted and centered in box. bytes: the image file (its EXIF
 * Orientation is read; PNG is always 1). opts: { orientation?, allowUpscale? = true }.
 * Returns { orientation, drawX, drawY, drawW, drawH }.
 */
export function drawImageOriented(page, image, bytes, box, opts = {}) {
  const orientation = opts.orientation ?? (isPng(bytes) ? 1 : readJpegExifOrientation(bytes))
  const fit = fitOrientedImage(image.width, image.height, orientation, box, { allowUpscale: opts.allowUpscale !== false })
  const { drawX, drawY, drawW, drawH } = fit
  if (orientation === 1) {
    page.drawImage(image, { x: drawX, y: drawY, width: drawW, height: drawH })
    return fit
  }
  // Same operators as pdf-lib's own drawImage, with one matrix for place + turn + mirror.
  const key = page.node.newXObject('Image', image.ref)
  const [a, b, c, d, e, f] = orientationMatrix(orientation, drawX, drawY, drawW, drawH)
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(a, b, c, d, e, f), drawObject(key), popGraphicsState())
  return fit
}
