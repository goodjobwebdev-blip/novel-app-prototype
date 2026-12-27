import type { GenerationSource, ImageGenerationSpec } from './image-generation-types'
import { MAX_UPLOAD_BYTES } from './illustration-image.ts'
import { novelAiSampling, requireNovelAiModel } from './novelai-capabilities.ts'
import { baseLayout, inspectStill, referenceDigest, renderStill } from './novelai-fit.ts'
import { checkedSource, pngBase64 } from './novelai-reference.ts'

export type Variation = { strength: number; noise: number }
export const defaultVariation: Variation = { strength: 0.5, noise: 0 }
// Only the request's single GenerationSource carries the prepared pixels.
// Drafts keep their original source so changing framing never resizes a resize.
export type NovelAiBase = Variation & { originalDigest: string; digest: string }
export type PreparedBase = { image: GenerationSource; originalDigest: string; digest: string }

export function checkedVariation(input: Variation): Variation {
  if (!input || !Number.isFinite(input.strength) || input.strength < 0.01 || input.strength > 0.99 ||
      !Number.isFinite(input.noise) || input.noise < 0 || input.noise > 0.99) {
    throw new Error('Choose Strength from 0.01 to 0.99 and Noise from 0 to 0.99.')
  }
  return { strength: input.strength, noise: input.noise }
}

export async function prepareBase(model: string, size: string, source: GenerationSource, original: Blob): Promise<PreparedBase> {
  const canvas = requireNovelAiModel(model).sizes.find(option => option.value === size)
  if (!canvas) throw new Error('Choose a supported NovelAI image size.')
  const originalDigest = await referenceDigest(original)
  if (source.codex && source.originalDigest !== originalDigest) throw new Error('Codex artwork changed. Choose it again.')
  const { id, codex, gallery } = source
  const name = source.name?.trim().slice(0, 160) || 'Base image'
  checkedSource({ id, name, codex, gallery, digest: originalDigest })
  const { data, width, height, digest } = await renderStill(original, (w, h) => baseLayout(w, h, canvas.width, canvas.height))
  return { originalDigest, digest, image: { id, name, codex, gallery, data, width, height, mime: 'image/png' } }
}

export function checkedBase(spec: ImageGenerationSpec) {
  const base = spec.novelaiBase
  const image = spec.sources?.[0]
  if (spec.task !== 'image-to-image' || !base || !Array.isArray(spec.sources) || spec.sources.length !== 1 ||
      !image || image.mime !== 'image/png' || !(image.data instanceof Blob) || image.data.type !== image.mime ||
      !image.data.size || image.data.size > MAX_UPLOAD_BYTES || image.width !== spec.size.width || image.height !== spec.size.height ||
      typeof base.digest !== 'string' || !/^[a-f0-9]{64}$/.test(base.digest) ||
      (spec.baseSourceCount !== undefined && spec.baseSourceCount !== 1)) {
    throw new Error('Choose one prepared NovelAI base image or use text only.')
  }
  if (spec.novelaiReference !== undefined || spec.novelaiVibe !== undefined) {
    throw new Error('Remove the base image or detach Character Reference and Vibe Transfer.')
  }
  const source = checkedSource({ id: image.id, name: image.name ?? '', codex: image.codex, gallery: image.gallery, digest: base.originalDigest })
  return { source, image, settings: checkedVariation(base), digest: base.digest }
}

export function baseSignature(spec: ImageGenerationSpec) {
  const { source, settings, digest, image } = checkedBase(spec)
  return JSON.stringify(['img2img', spec.model, spec.modelAlias, spec.size.value, spec.prompt,
    spec.novelaiNegativePrompt ?? '', spec.novelaiCharacters, novelAiSampling(spec.model, spec.novelaiSampling),
    spec.imageSeed, source, digest, image.data.size, settings])
}

export function baseApproval(spec: ImageGenerationSpec) {
  return referenceDigest(new Blob([baseSignature(spec)]))
}

export async function verifyBaseImage(spec: ImageGenerationSpec) {
  const { image, digest } = checkedBase(spec)
  const size = await inspectStill(image.data)
  if (size.width !== image.width || size.height !== image.height || digest !== await referenceDigest(image.data)) {
    throw new Error('The prepared base image changed. Choose it again.')
  }
}

export async function baseParameters(spec: ImageGenerationSpec, seed: number) {
  const { image, settings } = checkedBase(spec)
  await verifyBaseImage(spec)
  return { image: await pngBase64(image.data), ...settings, extra_noise_seed: seed,
    color_correct: true, add_original_image: true }
}
