import { NOVELAI_IMAGE, novelAiError, novelAiRequest } from '../../shared/ai/novelai.ts'
import { generationTask, type ImageGenerationSpec, type ImageModel, type ImageJob } from './image-generation-types.ts'
import { maySpendAnlas, novelAiDefaults, novelAiEstimate, novelAiSampling, novelAiFreeSteps, NOVELAI_USAGE_CHANGED, readNovelAiSubscription } from './novelai-usage.ts'

export const novelAiImageModels: ImageModel[] = ['4-5', '5'].flatMap(version =>
  ['full', 'curated'].map((variant): ImageModel => {
    const id = 'nai-diffusion-' + version + '-' + variant
    const { steps, scale, v5 } = novelAiDefaults(id)
    return {
      provider: 'novelai', id,
      name: 'NovelAI Diffusion V' + version.replace('-', '.') + (variant === 'full' ? ' Full' : ' Curated'),
      tasks: ['text-to-image'], supportsSeed: true,
      sizes: [[1024, 1024], [832, 1216], [1216, 832]].map(([width, height]) => ({
        value: width + 'x' + height, width, height,
      })),
      source: 'https://docs.novelai.net/en/image/models/',
      description: `Defaults to ${steps} steps and guidance ${scale}. ${v5 ? 'Uses the V5 allowance on Opus.' : 'Unlimited on Opus at these settings.'} Above ${novelAiFreeSteps} steps or on other plans, expect an Anlas charge.`,
    }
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
  return novelAiSampling(spec.model, spec.novelaiSampling)
}

export async function generateNovelAiImage(spec: ImageJob, key: string, signal: AbortSignal, fetcher: typeof fetch) {
  signal.throwIfAborted()
  const { steps, scale } = validateNovelAiImage(spec)
  const { params_version } = novelAiDefaults(spec.model)
  // The preview may be stale by the time this job reaches the front of the queue.
  // Paid requests require permission both at enqueue and at dispatch.
  if (spec.localAnlasAuthorization !== true || !maySpendAnlas(spec.localConnectionFingerprint)) {
    if (steps > novelAiFreeSteps) throw new Error(`Anlas protection requires ${novelAiFreeSteps} steps or fewer.`)
    const account = await readNovelAiSubscription(key, signal, fetcher)
    const estimate = novelAiEstimate(spec.model, spec.size, account, { steps, scale })
    if (estimate.cost !== 0) throw new Error('Anlas protection blocked this request. ' + estimate.reason)
  }
  signal.throwIfAborted()
  const seed = spec.imageSeed ?? crypto.getRandomValues(new Uint32Array(1))[0]
  const negative = spec.novelaiNegativePrompt ?? ''
  const caption = (text: string) => ({ caption: { base_caption: text, char_captions: [] }, use_coords: false, use_order: true })
  const body = {
    action: 'generate', model: spec.model, input: spec.prompt,
    parameters: {
      params_version, prompt: spec.prompt, n_samples: 1, width: spec.size.width, height: spec.size.height,
      seed, steps, sampler: 'k_euler_ancestral', noise_schedule: 'karras', scale,
      negative_prompt: negative, v4_prompt: caption(spec.prompt), v4_negative_prompt: caption(negative),
    },
  }
  // Request the JSON variant explicitly. A ZIP response must never trigger a second paid request.
  let response: Response
  try {
    response = await fetcher(NOVELAI_IMAGE, { ...novelAiRequest(key, 'application/json', body), signal })
  } finally {
    // Even a failed response may have consumed the allowance.
    if (typeof window !== 'undefined') window.dispatchEvent(new (window.Event ?? Event)(NOVELAI_USAGE_CHANGED))
  }
  if (!response.ok) throw novelAiError(response.status, 'image')
  const result = await response.json().catch(() => null)
  signal.throwIfAborted()
  const item = result?.images?.[0]
  if (!Array.isArray(result?.images) || result.images.length !== 1 || typeof item?.image !== 'string' || !item.image) {
    throw new Error('NovelAI returned no usable image. Check your usage before trying again.')
  }
  return { b64_json: item.image, seed: Number.isSafeInteger(item.seed) ? item.seed : seed }
}
