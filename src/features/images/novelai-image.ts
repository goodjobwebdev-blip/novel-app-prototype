import { checkedInpaint, inpaintParameters } from './novelai-inpaint.ts'
import { baseApproval, baseParameters, checkedBase } from './novelai-base.ts'
import { checkedVibe, vibeParameters } from './novelai-vibe.ts'
import { NOVELAI_IMAGE, novelAiError, novelAiRequest } from '../../shared/ai/novelai.ts'
import type { ImageGenerationSpec, ImageJob } from './image-generation-types'
import { maySpendAnlas, NOVELAI_USAGE_CHANGED, readNovelAiSubscription } from './novelai-usage.ts'
import { checkedReference, referenceApproval, referenceParameters } from './novelai-reference.ts'
import { recipeCharacters, recipeReference, recipeSource, validSeed } from './novelai-recipe.ts'
import { novelAiCaptions } from './novelai-characters.ts'
import { evaluateNovelAiRequest, inpaintApproval, novelAiBlocked, priceNovelAi } from './novelai-pricing.ts'
export { novelAiImageModels, novelAiMaxSeed } from './novelai-capabilities.ts'

export function validateNovelAiImage(spec: ImageGenerationSpec) {
  const estimate = evaluateNovelAiRequest(spec)
  if (estimate.kind === 'unsupported') throw new Error(estimate.reason)
  return estimate.settings.sampling
}

export async function generateNovelAiImage(spec: ImageJob, key: string, signal: AbortSignal, fetcher: typeof fetch) {
  signal.throwIfAborted()
  if (spec.novelaiBase || spec.novelaiInpaint) spec = structuredClone(spec)
  const estimate = evaluateNovelAiRequest(spec)
  if (estimate.kind === 'unsupported') throw new Error(estimate.reason)
  const { capabilities, size, sampling } = estimate.settings
  const { params_version, sampler, noise_schedule, samples } = capabilities
  const seed = spec.imageSeed ?? crypto.getRandomValues(new Uint32Array(1))[0]
  // Snapshot the validated payload before awaiting usage. Never reread mutable
  // job settings after checking a different size, model or set of prompts.
  const base = spec.novelaiBase && checkedBase(spec)
  const edit = spec.novelaiInpaint && checkedInpaint(spec)
  const body = {
    action: edit ? 'infill' : base ? 'img2img' : 'generate', model: edit?.model ?? spec.model, input: spec.prompt,
    parameters: {
      // The pinned bridge uses wire version 4 for both Image2Image families.
      params_version: base || edit ? 4 : params_version, prompt: spec.prompt, n_samples: samples, width: size.width, height: size.height,
      seed, ...sampling, sampler, noise_schedule,
      negative_prompt: spec.novelaiNegativePrompt ?? '', ...novelAiCaptions(spec),
    },
  }
  const characters = recipeCharacters(spec.novelaiCharacters ?? [])
  // A paid request requires opt-in at enqueue and at dispatch. Protected
  // requests use fresh usage only, and skip even the GET for known paid settings.
  const allowed = spec.localAnlasAuthorization === true && maySpendAnlas(spec.localConnectionFingerprint)
  const reference = spec.novelaiReference && checkedReference(body.model, spec.novelaiReference)
  if (edit) {
    if (!allowed) throw new Error('Anlas protection blocked this edit.')
    if (spec.imageSeed === undefined || !spec.localReferenceApproval || spec.localReferenceApproval !== await inpaintApproval(spec)) {
      throw new Error('Review and approve the inpainting charge again.')
    }
    Object.assign(body.parameters, await inpaintParameters(spec, seed),
      capabilities.allowance === 'opus-v5' ? { legacy_uc: false } : {})
    if (!maySpendAnlas(spec.localConnectionFingerprint)) throw new Error('Anlas spending permission changed.')
  } else if (base) {
    if (!allowed) throw new Error('Anlas protection blocked this base image.')
    if (!spec.localReferenceApproval || spec.localReferenceApproval !== await baseApproval(spec)) {
      throw new Error('Review and approve the base image charge again.')
    }
    Object.assign(body.parameters, await baseParameters(spec, seed),
      capabilities.allowance === 'opus-v5' ? { legacy_uc: false } : {})
    if (!maySpendAnlas(spec.localConnectionFingerprint)) throw new Error('Anlas spending permission changed.')
  } else if (reference) {
    if (!allowed) throw new Error('Anlas protection blocked the paid Character Reference.')
    if (!spec.localReferenceApproval || spec.localReferenceApproval !== await referenceApproval(spec)) {
      throw new Error('Review and approve the Character Reference charge again.')
    }
    Object.assign(body.parameters, await referenceParameters(body.model, reference))
    if (!maySpendAnlas(spec.localConnectionFingerprint)) throw new Error('Anlas spending permission changed.')
  } else if (spec.localReferenceApproval) throw new Error('The approved Character Reference is missing.')
  const vibe = spec.novelaiVibe && checkedVibe(body.model, spec.novelaiVibe)
  if (vibe) {
    const { database } = await import('../../data/persistence.ts')
    Object.assign(body.parameters, await vibeParameters(await database(), body.model, vibe, spec.localConnectionFingerprint))
  }
  const current = !allowed && estimate.kind === 'unknown'
    ? priceNovelAi(estimate.settings, await readNovelAiSubscription(key, signal, fetcher))
    : estimate
  signal.throwIfAborted()
  // Request the JSON variant explicitly. A ZIP response must never trigger a second paid request.
  let response: Response
  try {
    if (novelAiBlocked(current, allowed)) throw new Error('Anlas protection blocked this request. ' + current.reason)
    response = await fetcher(NOVELAI_IMAGE, { ...novelAiRequest(key, 'application/json', body), signal })
  } finally {
    // Refresh stale previews after a protection block too. Even a failed POST can consume allowance.
    if (typeof window !== 'undefined') window.dispatchEvent(new (window.Event ?? Event)(NOVELAI_USAGE_CHANGED))
  }
  if (!response.ok) throw novelAiError(response.status, 'image')
  const result = await response.json().catch(() => null)
  signal.throwIfAborted()
  const item = result?.images?.[0]
  if (!Array.isArray(result?.images) || result.images.length !== 1 || typeof item?.image !== 'string' || !item.image) {
    throw new Error('NovelAI returned no usable image. Check your usage before trying again.')
  }
  const seedReturned = validSeed(item.seed)
  return { b64_json: item.image, seed: seedReturned ? item.seed : seed,
    novelaiRecipe: { submittedSeed: seed, seedReturned, sampler, noiseSchedule: noise_schedule,
      sampling, negative: body.parameters.negative_prompt, characters,
      ...(edit && { inpaint: { model: edit.model, strength: edit.strength, noise: 0, extraNoiseSeed: seed,
        source: recipeSource(edit.source) } }),
      ...(base && { base: { ...base.settings, source: recipeSource(base.source), extraNoiseSeed: seed } }),
      ...(vibe && { vibe }),
      ...(reference && { reference: recipeReference(body.model, reference) }) } }
}
