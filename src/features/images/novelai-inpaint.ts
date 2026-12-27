import { decode, encode } from 'fast-png'
import type { GenerationSource, ImageGenerationSpec } from './image-generation-types'
import { MAX_UPLOAD_BYTES } from './illustration-image.ts'
import { inpaintModel } from './novelai-capabilities.ts'
import { baseLayout, inspectStill, referenceDigest, renderStill } from './novelai-fit.ts'
import { checkedSource, pngBase64 } from './novelai-reference.ts'

// Keep the original bytes and full-resolution, oriented selection locally.
// Only a clean fitted pair ever leaves the browser.
export type NovelAiInpaint = {
  strength: number
  originalDigest: string
  mask: Blob
  maskDigest: string
}

type Pixels = Uint8Array | Uint8ClampedArray
type Size = { width: number; height: number }

function png(size: Size, data: Pixels, channels: number) {
  const bytes = encode({ width: size.width, height: size.height, data, channels }, { zlib: { level: 3 } })
  return new Blob([bytes.slice()], { type: 'image/png' })
}

export function inpaintStrength(value: number) {
  if (!Number.isFinite(value) || value < 0.01 || value > 1) throw new Error('Choose Inpainting Strength from 0.01 to 1.')
  return value
}

export function captureSelection(size: Size, canvas: HTMLCanvasElement) {
  const { width, height } = size
  const ctx = canvas.getContext('2d')
  if (!ctx || canvas.width !== width || canvas.height !== height) throw new Error('Selection dimensions changed. Reopen the image.')
  const data = new Uint8Array(width * height)
  const step = Math.max(1, Math.floor(262144 / width))
  for (let y = 0; y < height; y += step) {
    const strip = ctx.getImageData(0, y, width, Math.min(step, height - y)).data
    for (let i = 3, j = y * width; i < strip.length; i += 4) data[j++] = strip[i] >= 128 ? 255 : 0
  }
  if (!data.includes(255)) throw new Error('Paint an area before generating.')
  return png(size, data, 1)
}

export function checkedInpaint(spec: ImageGenerationSpec) {
  const edit = spec.novelaiInpaint
  const image = spec.sources?.[0]
  const model = inpaintModel(spec.model)
  if (!model || spec.provider !== 'novelai' || spec.task !== 'image-to-image' || !edit || spec.size.kind ||
      !Array.isArray(spec.sources) || spec.sources.length !== 1 || !image?.gallery || image.codex ||
      !(image.data instanceof Blob) || image.mime !== image.data.type || !image.data.size || image.data.size > MAX_UPLOAD_BYTES ||
      !(edit.mask instanceof Blob) || edit.mask.type !== 'image/png' || !edit.mask.size || edit.mask.size > MAX_UPLOAD_BYTES ||
      typeof edit.maskDigest !== 'string' || !/^[a-f0-9]{64}$/.test(edit.maskDigest) ||
      spec.novelaiBase !== undefined || spec.novelaiReference !== undefined || spec.novelaiVibe !== undefined ||
      spec.novelaiCharacters !== undefined || spec.editMask !== undefined || spec.baseSourceCount !== undefined) {
    throw new Error('Use Edit area with one saved still and a supported NovelAI inpainting model.')
  }
  const source = checkedSource({ id: image.id, name: image.name ?? '', digest: edit.originalDigest, gallery: image.gallery })
  const layout = baseLayout(image.width, image.height, spec.size.width, spec.size.height)
  return { source, image, model, layout, strength: inpaintStrength(edit.strength), mask: edit.mask, maskDigest: edit.maskDigest }
}

// Nearest-neighbor in pixel-center coordinates. The exact same integer
// rectangle is used by renderStill and the inverse mapping below.
function sample(i: number, from: number, to: number) {
  return Math.floor((i + 0.5) * to / from)
}

export function fitSelection(selection: Pixels, size: Size, layout: ReturnType<typeof baseLayout>) {
  const { x, y, width, height, drawWidth, drawHeight } = layout
  if (selection.length !== size.width * size.height || selection.some(pixel => pixel !== 0 && pixel !== 255)) {
    throw new Error('Invalid inpainting selection.')
  }
  const data = new Uint8Array(width * height)
  for (let row = 0; row < drawHeight; row++) {
    const offset = sample(row, drawHeight, size.height) * size.width
    for (let col = 0; col < drawWidth; col++) {
      data[(row + y) * width + col + x] = selection[offset + sample(col, drawWidth, size.width)]
    }
  }
  if (!data.includes(255)) throw new Error('Paint a larger area. The fitted selection is empty.')
  return data
}

export async function verifyInpaintBytes(spec: ImageGenerationSpec) {
  const { image, source, mask, maskDigest } = checkedInpaint(spec)
  if (await referenceDigest(image.data) !== source.digest || await referenceDigest(mask) !== maskDigest) {
    throw new Error('The image or selection changed. Review the edit again.')
  }
}

async function readSelection(mask: Blob, size: Size) {
  const header = await inspectStill(mask)
  if (header.width !== size.width || header.height !== size.height) throw new Error('The mask must match the original dimensions.')
  const pixels = decode(await mask.arrayBuffer(), { checkCrc: true })
  if (pixels.channels !== 1 || pixels.depth !== 8 || pixels.palette || pixels.transparency || pixels.data instanceof Uint16Array) {
    throw new Error('Choose a binary black and white inpainting mask.')
  }
  return pixels.data
}

export async function prepareInpaint(spec: ImageGenerationSpec) {
  const { image, mask, layout } = checkedInpaint(spec)
  await verifyInpaintBytes(spec)
  const fitted = fitSelection(await readSelection(mask, image), image, layout)
  const result = await renderStill(image.data, (w, h) => {
    if (w !== image.width || h !== image.height) throw new Error('The oriented image and selection no longer match.')
    return layout
  })
  return { image: result.data, mask: png(layout, fitted, 1) }
}

export async function inpaintParameters(spec: ImageGenerationSpec, seed: number) {
  const { strength } = checkedInpaint(spec)
  const pair = await prepareInpaint(spec)
  return {
    image: await pngBase64(pair.image), mask: await pngBase64(pair.mask),
    request_type: 'NativeInfillingRequest', add_original_image: true,
    img2img: { strength, noise: 0, color_correct: true, extra_noise_seed: seed },
  }
}

// Decode straight-alpha RGBA PNGs without drawing them through a premultiplied
// canvas. Even RGB under zero alpha must survive outside the painted region.
async function rgba(blob: Blob, size: Size): Promise<Pixels> {
  const header = await inspectStill(blob)
  if (header.width * header.height !== size.width * size.height) throw new Error('Unexpected inpainting image dimensions.')
  if (blob.type === 'image/png' && header.width === size.width) {
    const bytes = new DataView(await blob.arrayBuffer())
    let oriented = false
    for (let i = 33; i + 12 <= bytes.byteLength; i += 12 + bytes.getUint32(i)) {
      if (bytes.getUint32(i + 4) === 0x65584966) oriented = true // eXIf
    }
    if (!oriented && bytes.getUint8(24) === 8 && bytes.getUint8(25) === 6) {
      return decode(bytes, { checkCrc: true }).data as Uint8Array
    }
  }
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' })
  const canvas = document.createElement('canvas')
  try {
    if (bitmap.width !== size.width || bitmap.height !== size.height) throw new Error('Unexpected inpainting orientation.')
    canvas.width = size.width
    canvas.height = size.height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Image editing is unavailable in this browser.')
    ctx.drawImage(bitmap, 0, 0)
    return ctx.getImageData(0, 0, size.width, size.height).data
  } finally {
    canvas.width = 0
    bitmap.close()
  }
}

export async function compositeInpaint(spec: ImageGenerationSpec, result: Blob) {
  const { image, mask, layout } = checkedInpaint(spec)
  const selection = await readSelection(mask, image)
  const generated = await rgba(result, layout)
  const original = await rgba(image.data, image)
  const { x, y, width, drawWidth, drawHeight } = layout
  // Never resize the original or round-trip the selection through the smaller
  // provider canvas. Copy only painted pixels, skipping all padding.
  for (let row = 0; row < image.height; row++) {
    const offset = (y + sample(row, image.height, drawHeight)) * width + x
    for (let col = 0; col < image.width; col++) {
      const pixel = row * image.width + col
      if (selection[pixel] !== 255) continue
      const index = (offset + sample(col, image.width, drawWidth)) * 4
      for (let c = 0; c < 4; c++) original[pixel * 4 + c] = generated[index + c]
    }
  }
  const output = png(image, original, 4)
  if (output.size > MAX_UPLOAD_BYTES) throw new Error('The edited PNG exceeds 20 MB.')
  return output
}
