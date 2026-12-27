import type { GenerationTask, ImageModel, ImageSize, NovelAiSampling } from './image-generation-types'

// Arc's allowlist, independent of saved favorites and upstream model additions.
// https://docs.novelai.net/en/image/models/ and /image/multiplecharacters/
// https://image.novelai.net/docs/openapi.json (image.RequestParameters)
export type NovelAiModelId = `nai-diffusion-${'4-5' | '5'}-${'full' | 'curated'}`
export const novelAiFreeSteps = 28
export const novelAiMaxSteps = 50
export const novelAiMaxScale = 10
export const novelAiMaxSeed = 0xffffffff

const sizes = Object.freeze([[1024, 1024], [832, 1216], [1216, 832]].map(([width, height]) =>
  Object.freeze({ value: width + 'x' + height, width, height })))
// Only operations explicitly enabled here are available in Arc. Precise Character
// Reference conditions text-to-image. It never enables image-to-image.
const tasks: readonly GenerationTask[] = Object.freeze(['text-to-image', 'image-to-image'])
const common = {
  tasks, sizes, maxSourceImages: 1, samples: 1, sampler: 'k_euler_ancestral', noise_schedule: 'karras',
  maxSeed: novelAiMaxSeed, freeSteps: novelAiFreeSteps, freePixels: 1024 * 1024,
} as const
const v45 = {
  ...common, steps: 28, scale: 5, params_version: 3, characterLimit: 6, positioning: 'grid-5x5',
  reference: Object.freeze({ fit: 'pad', maxStrength: 1 } as const),
  allowance: 'opus', priceMultiplier: 1,
} as const
const v5 = {
  ...common, steps: 23, scale: 7, params_version: 4, characterLimit: 22, positioning: 'free',
  reference: Object.freeze({ fit: 'crop', maxStrength: 5 } as const),
  allowance: 'opus-v5', priceMultiplier: 1.5,
} as const

const models = {
  'nai-diffusion-4-5-full': Object.freeze({ ...v45, name: 'NovelAI Diffusion V4.5 Full' }),
  'nai-diffusion-4-5-curated': Object.freeze({ ...v45, name: 'NovelAI Diffusion V4.5 Curated' }),
  'nai-diffusion-5-full': Object.freeze({ ...v5, name: 'NovelAI Diffusion V5 Full' }),
  'nai-diffusion-5-curated': Object.freeze({ ...v5, name: 'NovelAI Diffusion V5 Curated' }),
} satisfies Record<NovelAiModelId, (typeof v45 | typeof v5) & { name: string }>

export type NovelAiCapabilities = typeof models[NovelAiModelId]

export function novelAiCapabilities(id: string): NovelAiCapabilities | undefined {
  return typeof id === 'string' && Object.hasOwn(models, id) ? models[id as NovelAiModelId] : undefined
}

export function requireNovelAiModel(id: string) {
  const model = novelAiCapabilities(id)
  if (!model) throw new Error('Choose a supported NovelAI model.')
  return model
}

// Keep catalog and profile objects separate from the trusted rules.
export function novelAiCatalogModel(id: string) {
  const model = requireNovelAiModel(id)
  const allowance = model.allowance === 'opus-v5' ? 'Uses the V5 allowance on Opus.' : 'Eligible for unlimited images on Opus.'
  return {
    provider: 'novelai', id, name: model.name, tasks: [...model.tasks], maxSourceImages: model.maxSourceImages, supportsSeed: true,
    sizes: model.sizes.map(size => ({ ...size })),
    source: 'https://docs.novelai.net/en/image/models/',
    description: `Defaults to ${model.steps} steps and guidance ${model.scale}. Text only · ${allowance} Base images cost Anlas. Above ${model.freeSteps} steps or on other plans, expect an Anlas charge.`,
  } satisfies ImageModel
}

export function matchesNovelAiSize(option: ImageSize, selected?: ImageSize) {
  return selected?.value === option.value && selected.kind === undefined &&
    selected.width === option.width && selected.height === option.height
}

export const novelAiImageModels = Object.keys(models).map(novelAiCatalogModel)

export function novelAiDefaults(id: string) {
  const { allowance, steps, scale, params_version } = requireNovelAiModel(id)
  return { v5: allowance === 'opus-v5', steps, scale, params_version }
}

export function novelAiSampling(id: string, input?: NovelAiSampling): NovelAiSampling {
  const model = requireNovelAiModel(id)
  if (input === undefined) return { steps: model.steps, scale: model.scale }
  if (!Number.isInteger(input?.steps) || input.steps < 1 || input.steps > novelAiMaxSteps) {
    throw new Error(`Steps must be a whole number from 1 to ${novelAiMaxSteps}.`)
  }
  if (!Number.isFinite(input.scale) || input.scale < 0 || input.scale > novelAiMaxScale || !Number.isInteger(input.scale * 10)) {
    throw new Error(`Prompt guidance must be between 0 and ${novelAiMaxScale} in increments of 0.1.`)
  }
  if (Object.keys(input).some(key => key !== 'steps' && key !== 'scale')) {
    throw new Error('Only steps and prompt guidance can be adjusted for NovelAI.')
  }
  return { steps: input.steps, scale: input.scale }
}

// The bridge routes V5 Curated through V4.5 Curated. Never change a favorite
// implicitly, including on retry or when reading a portable recipe.
export function inpaintModel(id: string) {
  switch (id) {
    case 'nai-diffusion-4-5-full': return 'nai-diffusion-4-5-full-inpainting'
    case 'nai-diffusion-4-5-curated': return 'nai-diffusion-4-5-curated-inpainting'
    case 'nai-diffusion-5-full': return 'nai-diffusion-5-full-inpainting'
  }
}
