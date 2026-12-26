import { NOVELAI_IMAGE, novelAiError, novelAiRequest } from '../../shared/ai/novelai.ts'
import { generationTask, type ImageGenerationSpec, type ImageModel } from './image-generation-types.ts'

export const novelAiImageModels: ImageModel[] = ['full', 'curated'].map(variant => ({
  provider: 'novelai',
  id: 'nai-diffusion-4-5-' + variant,
  name: 'NovelAI Diffusion V4.5 ' + (variant === 'full' ? 'Full' : 'Curated'),
  tasks: ['text-to-image'], supportsSeed: true,
  sizes: [[1024, 1024], [832, 1216], [1216, 832]].map(([width, height]) => ({
    value: width + 'x' + height, width, height,
  })),
  source: 'https://image.novelai.net/docs/index.html',
  description: 'One illustration at 28 steps. May use Anlas. No reference images or batches.',
}))

export const novelAiMaxSeed = 0xffffffff

export function validateNovelAiImage(spec: ImageGenerationSpec) {
  const model = novelAiImageModels.find(item => item.id === spec.model)
  if (!model || generationTask(spec) !== 'text-to-image' || spec.sources?.length || spec.video ||
      spec.editMask || spec.batch || spec.leonardoOptions || spec.quality || spec.moderation) {
    throw new Error('Choose a supported NovelAI model and generate one image from text only.')
  }
  if (!model.sizes.some(size => size.value === spec.size.value && size.width === spec.size.width && size.height === spec.size.height)) {
    throw new Error('Choose a supported NovelAI image size.')
  }
  const seed = spec.imageSeed
  if (seed !== undefined && (!Number.isInteger(seed) || seed < 0 || seed > novelAiMaxSeed)) {
    throw new Error('Invalid NovelAI seed.')
  }
  const negative = spec.novelaiNegativePrompt
  if (negative !== undefined && (typeof negative !== 'string' || negative.length > 32000)) {
    throw new Error('Enter a NovelAI negative prompt of up to 32,000 characters.')
  }
}

export async function generateNovelAiImage(spec: ImageGenerationSpec, key: string, signal: AbortSignal, fetcher: typeof fetch) {
  signal.throwIfAborted()
  validateNovelAiImage(spec)
  const seed = spec.imageSeed ?? crypto.getRandomValues(new Uint32Array(1))[0]
  const negative = spec.novelaiNegativePrompt ?? ''
  const caption = (text: string) => ({ caption: { base_caption: text, char_captions: [] }, use_coords: false, use_order: true })
  const body = {
    action: 'generate', model: spec.model, input: spec.prompt,
    parameters: {
      params_version: 3, n_samples: 1, width: spec.size.width, height: spec.size.height,
      seed, steps: 28, sampler: 'k_euler_ancestral', noise_schedule: 'karras', scale: 5,
      negative_prompt: negative, v4_prompt: caption(spec.prompt), v4_negative_prompt: caption(negative),
    },
  }
  // Request the JSON variant explicitly. A ZIP response must never trigger a second paid request.
  const response = await fetcher(NOVELAI_IMAGE, { ...novelAiRequest(key, 'application/json', body), signal })
  if (!response.ok) throw novelAiError(response.status, 'image')
  const result = await response.json().catch(() => null)
  signal.throwIfAborted()
  const item = result?.images?.[0]
  if (!Array.isArray(result?.images) || result.images.length !== 1 || typeof item?.image !== 'string' || !item.image) {
    throw new Error('NovelAI returned no usable image. Check your usage before trying again.')
  }
  return { b64_json: item.image, seed: Number.isSafeInteger(item.seed) ? item.seed : seed }
}
