import { checkedInpaint, inpaintStrength } from './novelai-inpaint.ts'
import { referenceDigest } from './novelai-fit.ts'
import { checkedBase, checkedVariation, type Variation } from './novelai-base.ts'
import { checkedVibe } from './novelai-vibe.ts'
import type { GalleryImage, ImageGenerationSpec, ImageJob, ImageSize, NovelAiSampling } from './image-generation-types'
import { inpaintModel, matchesNovelAiSize, novelAiSampling, requireNovelAiModel, type NovelAiCapabilities } from './novelai-capabilities.ts'
import { checkedReference, type PreparedReference } from './novelai-reference.ts'
import { validateCharacters } from './novelai-characters.ts'
import type { NovelAiSubscription } from './novelai-usage'

// Derive counts from validated inputs. Never trust saved counts or prices.
// https://docs.novelai.net/en/image/precisereference/ and /image/vibetransfer/
// Encoding is a separate purchase. Reusing an encoding must not charge for it again.
export const characterReferenceCost = 5
type ReferenceCounts = { preciseReferences: number; vibes: number; newEncodings: number }

export function novelAiCharges(base: number | undefined, references: ReferenceCounts = {
  preciseReferences: 0, vibes: 0, newEncodings: 0,
}) {
  const { preciseReferences, vibes, newEncodings } = references
  if (![preciseReferences, vibes, newEncodings].every(count => Number.isSafeInteger(count) && count >= 0)) {
    throw new Error('Invalid NovelAI reference counts.')
  }
  const recurring = characterReferenceCost * preciseReferences + 2 * Math.max(0, vibes - 4)
  const encoding = 2 * newEncodings
  const generation = base === undefined ? undefined : base + recurring
  return { base, recurring, generation, encoding, total: generation === undefined ? undefined : generation + encoding }
}

export const vibeEncodingCost = novelAiCharges(0, { preciseReferences: 0, vibes: 1, newEncodings: 1 }).encoding

type CheckedSettings = {
  capabilities: NovelAiCapabilities
  size: { value: string; width: number; height: number }
  sampling: NovelAiSampling
  inpainting?: number
  variation?: Variation
  hasVibe?: boolean
  hasReference: boolean
}

// No provider parameters, references, OpenAI masks, batch controls or other providers'
// options may hitch a ride on an imported request. Keep local job metadata inert.
const allowedFields = new Set<string>([
  'provider', 'model', 'modelAlias', 'prompt', 'task', 'size', 'sources', 'imageSeed', 'seedOverride',
  'novelaiInpaint', 'novelaiBase', 'novelaiVibe', 'novelaiReference', 'localReferenceApproval', 'novelaiSampling', 'novelaiCharacters', 'novelaiNegativePrompt',
  'preset', 'fromStudio', 'basePromptLength', 'basePromptTail', 'novelaiStyle', 'baseSourceCount', 'lineage', 'sceneTarget',
  'id', 'bookId', 'bookTitle', 'chatId', 'messageId', 'directUserMessageId', 'proposalId', 'submissionId',
  'status', 'createdAt', 'startedAt', 'completedAt', 'error', 'assetId', 'decision', 'hiddenInChat', 'hiddenInQueue',
  'localConnectionFingerprint', 'localAnlasAuthorization', 'novelAiSubmitted', 'novelAiRetryId', 'owner', 'heartbeat',
] satisfies (keyof ImageJob)[])

function validateRequest(spec: ImageGenerationSpec, model: NovelAiCapabilities) {
  if (spec.provider !== 'novelai' || !model.tasks.includes(spec.task === undefined ? 'text-to-image' : spec.task) ||
      (spec.task !== 'image-to-image' && (spec.novelaiInpaint !== undefined || spec.novelaiBase !== undefined ||
        (spec.sources !== undefined && (!Array.isArray(spec.sources) || spec.sources.length)))) ||
      Object.entries(spec).some(([key, value]) => value !== undefined && !allowedFields.has(key))) {
    throw new Error('Use text only or one supported NovelAI image input. Remove unsupported options.')
  }
  for (const seed of [spec.imageSeed, spec.seedOverride ?? undefined]) {
    if (seed !== undefined && (!Number.isInteger(seed) || seed < 0 || seed > model.maxSeed)) {
      throw new Error('Invalid NovelAI seed.')
    }
  }
  if (typeof spec.prompt !== 'string' || !spec.prompt.trim() || spec.prompt.length > 32000) {
    throw new Error('Enter a generation prompt of 1–32,000 characters.')
  }
  const negative = spec.novelaiNegativePrompt
  if (negative !== undefined && (typeof negative !== 'string' || negative.length > 32000)) {
    throw new Error('Enter a NovelAI negative prompt of up to 32,000 characters.')
  }
  validateCharacters(spec)
}

// A kept portable job is history only. Its validated Gallery recipe supplies
// the variation settings. Never relax the live adapter's one-PNG requirement.
export function validateArchivedVariation(job: ImageJob, asset?: GalleryImage) {
  const model = requireNovelAiModel(job.model)
  validateRequest(job, model)
  const sampling = novelAiSampling(job.model, job.novelaiSampling)
  const recipe = asset?.novelaiRecipe
  if (job.status !== 'completed' || job.decision !== 'kept' || job.task !== 'image-to-image' ||
      job.sources !== undefined || job.novelaiInpaint || job.novelaiBase || job.novelaiReference || job.novelaiVibe ||
      job.localReferenceApproval || job.localAnlasAuthorization || (!recipe?.base && !recipe?.inpaint) ||
      (recipe.inpaint && (recipe.negative !== (job.novelaiNegativePrompt ?? '') || job.novelaiCharacters !== undefined)) ||
      asset?.model !== job.model || asset.requestedSize !== job.size.value || asset.prompt !== job.prompt ||
      !model.sizes.some(size => matchesNovelAiSize(size, job.size)) || recipe.submittedSeed !== job.imageSeed ||
      sampling.steps !== recipe.sampling.steps || sampling.scale !== recipe.sampling.scale) {
    throw new Error('Invalid saved NovelAI variation.')
  }
}

// Paid prices are local estimates, not quotes from the image API.
// https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/docs/anlas-pricing.md
// https://docs.novelai.net/en/image/stepsguidance/ and /en/faq/
export function priceNovelAi(settings: CheckedSettings, account?: NovelAiSubscription) {
  const { capabilities: model, size, sampling: { steps } } = settings
  const pixels = size.width * size.height
  const base = Math.ceil(pixels * (2.951823174884865e-6 + 5.753298233447344e-7 * steps))
  const paid = Math.max(2, Math.ceil(base * model.priceMultiplier * (settings.inpainting ?? settings.variation?.strength ?? 1)))
  let cost: number | undefined = 0
  let reason = ''
  // The bridge's general Opus discount conflicts with the official exclusion
  // for base images. Use only its paid formula. See /en/subscription/ (Opus).
  if (settings.inpainting !== undefined) {
    cost = paid
    reason = 'Inpainting may cost Anlas even on Opus. The estimate assumes no allowance.'
  } else if (settings.variation) {
    cost = paid
    reason = 'Base images are outside the Opus free benefit. The estimate depends on Strength.'
  } else if (steps > model.freeSteps) {
    cost = paid
    reason = `Above ${model.freeSteps} steps, expect an Anlas charge even on Opus.`
  } else if (pixels > model.freePixels) {
    cost = paid
    reason = 'This resolution is outside the Opus allowance.'
  } else if (typeof account?.opus !== 'boolean') {
    cost = undefined
    reason = 'Check your subscription to verify Opus eligibility.'
  } else if (!account.opus || account.active === false) {
    cost = paid
    reason = 'Generating without Anlas requires active Opus.'
  } else if (model.allowance === 'opus-v5') {
    const usage = account.usage
    if (!usage || typeof usage.exhausted !== 'boolean' ||
        !Number.isSafeInteger(usage.percent) || usage.percent < 0 ||
        !Number.isSafeInteger(usage.extra) || usage.extra < 0 || usage.extra > 400) {
      cost = undefined
      reason = 'V5 allowance unavailable. Refresh to check again.'
    } else if (usage.exhausted || (!usage.percent && !usage.extra)) {
      cost = paid
      reason = 'V5 allowance exhausted. Wait for a refill or choose another model.'
    }
  }
  const charges = novelAiCharges(cost, { preciseReferences: settings.hasReference ? 1 : 0, vibes: settings.hasVibe ? 1 : 0, newEncodings: 0 })
  const kind = charges.total === undefined ? 'unknown' : charges.total === 0 ? 'expected-zero' : 'estimated-paid'
  return { kind, cost: charges.total, paid: paid + charges.recurring, charges, reason,
    label: charges.total === undefined ? 'Cost unknown' : `Est. ${charges.total} Anlas` } as const
}

type Selection = { model: string; inpainting?: number; variation?: Variation; novelaiReference?: PreparedReference; size?: ImageSize; novelaiSampling?: NovelAiSampling }

function evaluate(selection: Selection, account?: NovelAiSubscription, spec?: ImageGenerationSpec) {
  try {
    const capabilities = requireNovelAiModel(selection.model)
    const size = capabilities.sizes.find(item => matchesNovelAiSize(item, selection.size))
    if (!size) throw new Error('Choose a supported NovelAI image size.')
    const sampling = novelAiSampling(selection.model, selection.novelaiSampling)
    if (spec) validateRequest(spec, capabilities)
    const hasReference = selection.novelaiReference !== undefined
    if (hasReference) checkedReference(selection.model, selection.novelaiReference!)
    if (spec?.novelaiVibe !== undefined) {
      if (hasReference) throw new Error('Choose Vibe Transfer or Precise Reference. They cannot be combined.')
      checkedVibe(selection.model, spec.novelaiVibe)
    }
    const inpainting = spec?.novelaiInpaint !== undefined ? checkedInpaint(spec).strength : selection.inpainting
    if (inpainting !== undefined) {
      if (!inpaintModel(selection.model) || hasReference || selection.variation) throw new Error('Choose a supported inpainting model without other references.')
      inpaintStrength(inpainting)
    }
    const variation = spec?.task === 'image-to-image' && inpainting === undefined ? checkedBase(spec).settings
      : selection.variation !== undefined ? checkedVariation(selection.variation) : undefined
    if (variation && hasReference) throw new Error('Choose a base image or a Character Reference.')
    const settings = { capabilities, size, sampling, hasReference, ...(inpainting !== undefined && { inpainting }), ...(variation && { variation }), ...(spec?.novelaiVibe && { hasVibe: true }) }
    return { ...priceNovelAi(settings, account), settings }
  } catch (error) {
    return { kind: 'unsupported', cost: undefined, paid: undefined, label: 'Check settings',
      reason: error instanceof Error ? error.message : 'Unsupported NovelAI request.' } as const
  }
}

export function novelAiEstimate(model: string, size: ImageSize | undefined, account?: NovelAiSubscription, sampling?: NovelAiSampling, novelaiReference?: PreparedReference, variation?: Variation, inpainting?: number) {
  return evaluate({ model, size, novelaiSampling: sampling, novelaiReference, variation, inpainting }, account)
}

export function evaluateNovelAiRequest(spec: ImageGenerationSpec, account?: NovelAiSubscription) {
  return evaluate(spec, account, spec)
}

export function novelAiBlocked(estimate: Pick<ReturnType<typeof evaluate>, 'kind'>, allowed: boolean) {
  return estimate.kind === 'unsupported' || (!allowed && estimate.kind !== 'expected-zero')
}

// Bind the displayed charge as well as both original-resolution byte digests.
// Regenerate and retry start a new review, even for the same frozen request.
export function inpaintSignature(spec: ImageGenerationSpec) {
  const { image, source, model, maskDigest, strength } = checkedInpaint(spec)
  const estimate = evaluate({ model: spec.model, size: spec.size, novelaiSampling: spec.novelaiSampling, inpainting: strength })
  if (estimate.kind !== 'estimated-paid') throw new Error('Review the inpainting estimate again.')
  const { size, sampling, capabilities } = estimate.settings
  return JSON.stringify(['infill', model, spec.modelAlias, size.value, spec.prompt, spec.novelaiNegativePrompt ?? '',
    sampling, capabilities.sampler, capabilities.noise_schedule, spec.imageSeed, strength, source,
    image.width, image.height, image.mime, maskDigest, estimate.cost])
}

export function inpaintApproval(spec: ImageGenerationSpec) {
  return referenceDigest(new Blob([inpaintSignature(spec)]))
}
