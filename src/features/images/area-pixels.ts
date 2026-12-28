import { inpaintModel } from './novelai-capabilities.ts'
import type { GenerationSource, ImageGenerationSpec } from './image-generation-types'
import { assertAreaBaseline, MAX_IMAGE_PIXELS } from './illustration-image'

export type AreaSource = Pick<GenerationSource, 'id' | 'data' | 'width' | 'height' | 'name' | 'gallery'>

// Only models with the image-edits mask contract. Ordinary image-to-image
// support alone does not mean that a provider will respect a mask.
export function supportsInpainting(provider: string, model: string) {
  if (provider === 'novelai') return !!inpaintModel(model)
  return provider === 'openai' && /^gpt-image-(?:1(?:-mini|\.5)?|2(?:\.5-(?:sunburst|flare))?)(?:-\d{4}-\d{2}-\d{2})?$/.test(model)
}

async function checkPng(blob: Blob, width: number, height: number, mask: boolean) {
  const name = mask ? 'Edit mask' : 'Source image'
  const limit = mask ? 4 : 50
  if (!(blob instanceof Blob) || blob.type !== 'image/png' || blob.size < 33 || blob.size >= limit * 1024 * 1024) {
    throw new Error(name + ' must be a PNG smaller than ' + limit + ' MB.')
  }
  const header = new DataView(await blob.slice(0, 26).arrayBuffer())
  if (header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a ||
      header.getUint32(12) !== 0x49484452 || header.getUint32(16) !== width || header.getUint32(20) !== height ||
      (mask && ![4, 6].includes(header.getUint8(25)))) {
    throw new Error('Use a PNG mask with an alpha channel and the same dimensions as the source image.')
  }
}

export async function assertAreaEdit(spec: ImageGenerationSpec) {
  if (spec.editMask === undefined) return
  if (spec.provider !== 'openai' || spec.task !== 'image-to-image' || !supportsInpainting(spec.provider, spec.model)) {
    throw new Error('This model does not support inpainting with an edit mask.')
  }
  const source = spec.sources?.[0]
  if (!source || spec.sources?.length !== 1 || source.mime !== 'image/png' || source.width < 1 ||
      source.height < 1 || source.width * source.height > MAX_IMAGE_PIXELS) {
    throw new Error('Area editing requires one PNG source image up to 40 megapixels.')
  }
  await checkPng(source.data, source.width, source.height, false)
  assertAreaBaseline(source.data)
  await checkPng(spec.editMask, source.width, source.height, true)
}

// Brush paint is visible. The edits API instead modifies transparent pixels.
export function invertSelection(data: Uint8ClampedArray): boolean {
  let selected = false
  for (let i = 0; i < data.length; i += 4) {
    const painted = data[i + 3] >= 128
    selected ||= painted
    data[i] = data[i + 1] = data[i + 2] = 0
    data[i + 3] = painted ? 0 : 255
  }
  return selected
}

export function restoreOutside(original: Uint8ClampedArray, generated: Uint8ClampedArray, mask: Uint8ClampedArray) {
  for (let i = 0; i < original.length; i += 4) {
    if (!mask[i + 3]) continue
    generated[i] = original[i]
    generated[i + 1] = original[i + 1]
    generated[i + 2] = original[i + 2]
    generated[i + 3] = original[i + 3]
  }
}

function surface(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Image editing is unavailable in this browser.')
  return ctx
}

function png(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob
    ? resolve(blob) : reject(new Error('Could not encode the edited image.')), 'image/png'))
}

// Process narrow strips so large phone photos do not need three extra
// full-resolution RGBA buffers on top of the canvas and decoded images.
function strips(width: number, height: number, visit: (y: number, rows: number) => void) {
  const step = Math.max(1, Math.floor(262144 / width))
  for (let y = 0; y < height; y += step) visit(y, Math.min(step, height - y))
}

export async function areaInputs(source: AreaSource, selection: HTMLCanvasElement) {
  const { width, height, id } = source
  const paint = selection.getContext('2d')
  if (!paint || selection.width !== width || selection.height !== height) throw new Error('The image selection is unavailable.')
  const ctx = surface(width, height)
  try {
    let selected = false
    strips(width, height, (y, rows) => {
      const strip = paint.getImageData(0, y, width, rows)
      selected = invertSelection(strip.data) || selected
      ctx.putImageData(strip, 0, y)
    })
    if (!selected) throw new Error('Paint an area before generating.')
    const editMask = await png(ctx.canvas)
    // Normalize orientation and format so camera and Gallery images match the mask.
    const bitmap = await createImageBitmap(source.data)
    try {
      if (bitmap.width !== width || bitmap.height !== height) throw new Error('Image dimensions changed. Reopen the image.')
      ctx.clearRect(0, 0, width, height)
      ctx.drawImage(bitmap, 0, 0)
    } finally { bitmap.close() }
    const input: GenerationSource = { id, width, height, mime: 'image/png', data: await png(ctx.canvas) }
    return { input, editMask }
  } finally { ctx.canvas.width = 0 }
}

export async function compositeArea(source: GenerationSource, editMask: Blob, result: Blob): Promise<Blob> {
  const { width, height } = source
  const output = surface(width, height)
  const scratch = surface(width, Math.max(1, Math.min(height, Math.floor(262144 / width))))
  const images: ImageBitmap[] = []
  try {
    for (const blob of [result, source.data, editMask]) images.push(await createImageBitmap(blob))
    const [generated, original, mask] = images
    if (generated.width * generated.height > MAX_IMAGE_PIXELS) throw new Error('Generated image exceeds 40 megapixels.')
    output.drawImage(generated, 0, 0, width, height)
    strips(width, height, (y, rows) => {
      function read(image: ImageBitmap) {
        scratch.clearRect(0, 0, width, rows)
        scratch.drawImage(image, 0, -y)
        return scratch.getImageData(0, 0, width, rows).data
      }
      const edited = output.getImageData(0, y, width, rows)
      restoreOutside(read(original), edited.data, read(mask))
      output.putImageData(edited, 0, y)
    })
    return await png(output.canvas)
  } finally {
    images.forEach(image => image.close())
    output.canvas.width = scratch.canvas.width = 0
  }
}
