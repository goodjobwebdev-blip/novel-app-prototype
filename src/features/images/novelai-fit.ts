import { assertImageFile, MAX_IMAGE_PIXELS } from './illustration-image.ts'
import { novelAiCapabilities, requireNovelAiModel } from './novelai-capabilities.ts'

export async function referenceDigest(data: Blob) {
  const digest = await crypto.subtle.digest('SHA-256', await data.arrayBuffer())
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

// OpenAPI documents the padded V4.5 canvases. For V5 both novelai-bridge
// and Aaalice NAI Launcher use the same 97 ordered aspect ratios. For each
// long side in 64px steps, take the largest short side within 1024² pixels.
const padded = [[1024, 1536], [1536, 1024], [1472, 1472]]
const portraits = Array.from({ length: 48 }, (_, i) => {
  const long = 64 - i
  return [64 * Math.floor(256 / long), 64 * long]
})
const cropped = [...portraits, [1024, 1024], ...portraits.map(([w, h]) => [h, w]).reverse()]

export function isReferenceSize(model: string, width: number, height: number) {
  const fit = novelAiCapabilities(model)?.reference.fit
  return !!fit && (fit === 'pad' ? padded : cropped).some(([w, h]) => w === width && h === height)
}

function validateSize(width: number, height: number) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > MAX_IMAGE_PIXELS) {
    throw new Error('Choose an illustration up to 40 megapixels.')
  }
}

export function referenceLayout(model: string, w: number, h: number) {
  validateSize(w, h)
  const pad = requireNovelAiModel(model).reference.fit === 'pad'
  const ratio = Math.log(w / h)
  const round = pad ? Math.floor : Math.round
  function layout([width, height]: number[]) {
    const matchWidth = pad ? width * h <= height * w : width * h >= height * w
    const drawWidth = matchWidth ? width : Math.max(1, round(w * height / h))
    const drawHeight = matchWidth ? Math.max(1, round(h * width / w)) : height
    const distance = pad ? width * height - drawWidth * drawHeight : Math.abs(ratio - Math.log(width / height))
    return { width, height, drawWidth, drawHeight, distance }
  }
  const { width, height, drawWidth, drawHeight } = (pad ? padded : cropped).map(layout)
    .reduce((best, item) => item.distance < best.distance ? item : best)
  validateSize(drawWidth, drawHeight)
  return { width, height, drawWidth, drawHeight, pad,
    x: Math.trunc((width - drawWidth) / 2) || 0, y: Math.trunc((height - drawHeight) / 2) || 0 }
}

function invalid(): never {
  throw new Error('Choose a valid still PNG, JPEG or WebP illustration.')
}

// Reject oversized rasters before decoding and reject animated PNG/WebP
// by container chunks, not by searching arbitrary bytes in compressed pixels.
export async function inspectStill(data: Blob) {
  const dimensions = await stillDimensions(data)
  validateSize(dimensions.width, dimensions.height)
  return dimensions
}

async function stillDimensions(data: Blob) {
  if (!(data instanceof Blob)) invalid()
  const mime = await assertImageFile(data)
  if (data.type && data.type !== mime) invalid()
  const bytes = new DataView(await data.arrayBuffer())
  const end = bytes.byteLength
  const tag = (i: number) => String.fromCharCode(bytes.getUint8(i), bytes.getUint8(i + 1), bytes.getUint8(i + 2), bytes.getUint8(i + 3))
  if (mime === 'image/png') {
    if (end < 45 || bytes.getUint32(8) !== 13 || tag(12) !== 'IHDR') invalid()
    let pixels = false
    for (let i = 33; i + 12 <= end;) {
      const size = bytes.getUint32(i)
      const kind = tag(i + 4)
      if (kind === 'acTL' || kind === 'fcTL' || kind === 'fdAT' || kind === 'IHDR') invalid()
      if (kind === 'IDAT' && size) pixels = true
      if (kind === 'IEND') {
        if (!pixels || size || i + 12 !== end) invalid()
        return { width: bytes.getUint32(16), height: bytes.getUint32(20) }
      }
      i += 12 + size
    }
  } else if (mime === 'image/webp') {
    if (bytes.getUint32(4, true) + 8 !== end) invalid()
    const kind = end >= 30 && tag(12)
    if (kind === 'VP8X') {
      if (bytes.getUint8(20) & 2) invalid() // Animation flag.
      return { width: 1 + (bytes.getUint32(24, true) & 0xffffff), height: 1 + (bytes.getUint32(26, true) >>> 8) }
    }
    if (kind === 'VP8 ') return { width: bytes.getUint16(26, true) & 0x3fff, height: bytes.getUint16(28, true) & 0x3fff }
    if (kind === 'VP8L') {
      const dimensions = bytes.getUint32(21, true)
      return { width: 1 + (dimensions & 0x3fff), height: 1 + ((dimensions >>> 14) & 0x3fff) }
    }
  } else {
    // JPEG frame header, skipping length-prefixed metadata such as EXIF.
    for (let i = 2; i + 4 <= end;) {
      if (bytes.getUint8(i++) !== 0xff) invalid()
      while (i < end && bytes.getUint8(i) === 0xff) i++
      if (i + 3 > end) invalid()
      const marker = bytes.getUint8(i++)
      const size = bytes.getUint16(i)
      if (size < 2 || i + size > end || marker === 0xda) invalid()
      if (marker >= 0xc0 && marker <= 0xc2 && size >= 8) {
        return { width: bytes.getUint16(i + 5), height: bytes.getUint16(i + 3) }
      }
      i += size
    }
  }
  invalid()
}

export async function prepareReferenceImage(model: string, original: Blob) {
  requireNovelAiModel(model)
  return renderStill(original, (w, h) => referenceLayout(model, w, h))
}

// Both families use the selected output canvas for a base image. Keep the
// entire source, including its edges, centered on opaque black.
export function baseLayout(w: number, h: number, width: number, height: number) {
  validateSize(w, h)
  validateSize(width, height)
  const drawWidth = Math.min(width, Math.max(1, Math.floor(w * height / h)))
  const drawHeight = Math.min(height, Math.max(1, Math.floor(h * width / w)))
  return { width, height, drawWidth, drawHeight, pad: true,
    x: Math.floor((width - drawWidth) / 2), y: Math.floor((height - drawHeight) / 2) }
}

export async function renderStill(original: Blob, layout: (w: number, h: number) => ReturnType<typeof referenceLayout>) {
  const source = await inspectStill(original)
  let bitmap: ImageBitmap
  try { bitmap = await createImageBitmap(original, { imageOrientation: 'from-image' }) } catch { invalid() }
  const canvas = document.createElement('canvas')
  try {
    if (bitmap.width * bitmap.height !== source.width * source.height) invalid()
    const { width, height, drawWidth, drawHeight, x, y, pad } = layout(bitmap.width, bitmap.height)
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Image processing is unavailable in this browser.')
    if (pad) {
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, width, height)
    }
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, x, y, drawWidth, drawHeight)
    // Always encode a clean PNG, even when the dimensions already match.
    const data = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob
      ? resolve(blob) : reject(new Error('Could not prepare this illustration.')), 'image/png'))
    return { data, width, height, digest: await referenceDigest(data) }
  } finally {
    bitmap.close()
    canvas.width = 0
  }
}

export async function verifyReferenceImage(model: string, ref: { data: Blob; digest: string; width: number; height: number }) {
  const { data, digest, width, height } = ref
  if (!isReferenceSize(model, width, height) || data?.type !== 'image/png') invalid()
  const size = await inspectStill(data)
  if (size.width !== width || size.height !== height || digest !== await referenceDigest(data)) {
    throw new Error('The character reference changed. Select it again.')
  }
}
