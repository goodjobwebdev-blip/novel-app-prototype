import { inpaintStrength } from './novelai-inpaint.ts'
import { checkedVariation, type Variation } from './novelai-base.ts'
import { checkedVibe, type Vibe } from './novelai-vibe.ts'
import type { GalleryImage, ImageJob, ImageSettings, NovelAiCharacter, NovelAiSampling } from './image-generation-types'
import type { StandaloneDraft } from './media-composer'
import { inpaintModel, novelAiCapabilities, novelAiMaxSeed, novelAiSampling } from './novelai-capabilities.ts'
import { validateCharacters } from './novelai-characters.ts'
import { checkedSource, referenceRecord, type ReferenceRecord, type ReferenceSource } from './novelai-reference.ts'
import { validPromptBoundaries } from './prompt-boundaries.ts'

// Historical attribution only. No image, prepared payload or upload permission.
// Keep the artwork's bookId distinct from the queue worker's local owner field.
export type RecipeReference = Omit<ReferenceRecord, 'source'> & {
  source: Pick<ReferenceSource, 'id' | 'name' | 'digest' | 'look'> & {
    kind: 'gallery' | 'codex' | 'upload'
    bookId?: string
    entryId?: string
    slot?: string
    revision?: number
  }
}

export function recipeReference(model: string, input: ReferenceRecord): RecipeReference {
  const { source, ...settings } = referenceRecord(model, input)
  return { ...settings, source: recipeSource(source) }
}

export function recipeSource(source: ReferenceSource): RecipeReference['source'] {
  const { id, name, digest, codex, gallery, look } = checkedSource(source)
  return {
    id, name, digest, ...(look && { look }),
    kind: codex ? 'codex' : gallery ? 'gallery' : 'upload',
    ...(codex && { bookId: codex.owner, entryId: codex.entryId, slot: codex.slot, revision: codex.updatedAt }),
    ...(gallery && { bookId: gallery.owner, revision: gallery.createdAt }),
  }
}

// Validate imports against the same settings and identity rules as a new selection.
// This does not resolve an ID against today's artwork, which may no longer exist.
function restoredSource(saved: RecipeReference['source']) {
  if (!saved) throw new Error('Invalid image history.')
  const { id, name, digest, kind, bookId, entryId, slot, revision, look } = saved
  const source: ReferenceSource = { id, name, digest, ...(look && { look }) }
  if (kind === 'codex' && entryId && bookId && revision !== undefined) {
    source.codex = { entryId, owner: bookId, slot, updatedAt: revision }
  } else if (kind === 'gallery' && revision !== undefined) {
    source.gallery = { owner: bookId, createdAt: revision }
  } else if (kind !== 'upload') throw new Error('Invalid Character Reference history.')
  return checkedSource(source)
}

type RecipeBase = Variation & { source: RecipeReference['source']; extraNoiseSeed: number }

function checkedRecipeBase(base: RecipeBase, seed: number): RecipeBase {
  if (!base || base.extraNoiseSeed !== seed || base.source?.look) throw new Error('Invalid NovelAI base image history.')
  return { ...checkedVariation(base), source: recipeSource(restoredSource(base.source)), extraNoiseSeed: seed }
}

function checkedRecipeEdit(asset: GalleryImage, edit: RecipeBase & { model: string }, seed: number) {
  const model = inpaintModel(asset.model ?? '')
  if (!model || edit?.model !== model || edit.extraNoiseSeed !== seed || edit.noise !== 0 ||
      edit.source?.kind !== 'gallery' || edit.source.look || asset.novelaiRecipe?.characters.length) {
    throw new Error('Invalid NovelAI inpainting history.')
  }
  return { model, source: recipeSource(restoredSource(edit.source)), strength: inpaintStrength(edit.strength),
    noise: 0, extraNoiseSeed: seed }
}

// Only the fields missing from Gallery. A kept still can outlive its Book,
// Chat and retained request. The prompt, preset and dimensions stay on the still.
export type NovelAiRecipe = {
  submittedSeed: number
  seedReturned: boolean // Gallery's existing seed holds the reply, or the submitted seed.
  sampler: string
  noiseSchedule: string
  sampling: NovelAiSampling
  negative: string
  characters: NovelAiCharacter[]
  inpaint?: RecipeBase & { model: string }
  base?: RecipeBase
  vibe?: Vibe
  reference?: RecipeReference
}

export function validSeed(seed: unknown): seed is number {
  return typeof seed === 'number' && Number.isInteger(seed) && seed >= 0 && seed <= novelAiMaxSeed
}

export function recipeCharacters(rows: NovelAiCharacter[]) {
  return rows.map(({ positive, negative, center }) => ({
    positive, negative, ...(center && { center: { x: center.x, y: center.y } }),
  }))
}

// Project imported data onto a closed schema. Never replay a job or a provider response.
export function checkedRecipe(asset: GalleryImage) {
  const record = asset.novelaiRecipe
  if (record === undefined) return
  if (!record || asset.provider !== 'novelai' || !asset.model || asset.kind === 'video' ||
      !validSeed(record.submittedSeed) || typeof record.seedReturned !== 'boolean' ||
      !validSeed(asset.seed) || (!record.seedReturned && asset.seed !== record.submittedSeed) ||
      ![record.sampler, record.noiseSchedule].every(value => typeof value === 'string' && /^[a-z0-9_-]{1,64}$/i.test(value)) ||
      !record.sampling || typeof record.negative !== 'string' || record.negative.length > 32000 ||
      !Array.isArray(record.characters)) throw new Error('Invalid NovelAI recipe.')
  if ((record.base !== undefined || record.inpaint !== undefined) !== (asset.task === 'image-to-image')) throw new Error('Invalid NovelAI variation history.')
  if ([record.vibe, record.reference, record.base, record.inpaint].filter(item => item !== undefined).length > 1) throw new Error('Conflicting NovelAI references.')
  const { submittedSeed, seedReturned, sampler, noiseSchedule, negative, characters } = record
  if (characters.length) validateCharacters({ provider: 'novelai', model: asset.model, prompt: asset.prompt,
    novelaiNegativePrompt: negative, novelaiCharacters: characters })
  return { submittedSeed, seedReturned, sampler, noiseSchedule, negative, characters: recipeCharacters(characters),
    ...(record.inpaint !== undefined && { inpaint: checkedRecipeEdit(asset, record.inpaint, submittedSeed) }),
    ...(record.base !== undefined && { base: checkedRecipeBase(record.base, submittedSeed) }),
    ...(record.vibe !== undefined && { vibe: checkedVibe(asset.model, record.vibe) }),
    ...(record.reference !== undefined && { reference: recipeReference(asset.model, { ...record.reference, source: restoredSource(record.reference.source) }) }),
    sampling: novelAiSampling(asset.model, record.sampling) }
}

export function savedRecipe(asset: GalleryImage, retained?: ImageJob) {
  if (asset.provider !== 'novelai' || asset.kind === 'video' || !asset.kept || !validPromptBoundaries(asset)) {
    throw new Error('No saved NovelAI recipe for this item.')
  }
  const job = retained?.provider === 'novelai' && retained.status === 'completed' && retained.decision === 'kept' &&
    retained.assetId === asset.id && retained.bookId === asset.bookId && !retained.vnShot &&
    retained.size?.value && retained.prompt === asset.prompt && (!asset.model || retained.model === asset.model) &&
    (!asset.requestedSize || retained.size?.value === asset.requestedSize) ? retained : undefined
  const record = checkedRecipe(asset)
  const model = asset.model ?? job?.model
  const capabilities = model && novelAiCapabilities(model)
  const size = asset.requestedSize ?? job?.size.value
  const submitted = record?.submittedSeed ?? job?.imageSeed
  const seed = validSeed(submitted) ? submitted : validSeed(asset.seed) ? asset.seed : undefined
  const returned = record?.seedReturned ? asset.seed : undefined
  const sampling = record?.sampling ?? job?.novelaiSampling
  const negative = record?.negative ?? job?.novelaiNegativePrompt
  const characters = record?.characters ?? job?.novelaiCharacters
  if (job && !record && capabilities) {
    if (sampling !== undefined) novelAiSampling(job.model, sampling)
    if (typeof negative !== 'string' && negative !== undefined) throw new Error('Invalid negative prompt.')
    validateCharacters(job)
  }
  const preset = asset.preset ?? job?.preset
  const boundaries = asset.basePromptLength === undefined && job && validPromptBoundaries(job) ? job : asset
  const { basePromptLength, basePromptTail, novelaiStyle } = boundaries
  const style = novelaiStyle && asset.prompt.slice(novelaiStyle.offset, novelaiStyle.offset + novelaiStyle.length)
  const problem = !model || !size || !asset.prompt.trim() ? 'The original model, prompt or size is missing.'
    : asset.task && asset.task !== 'text-to-image' && !record?.base && !record?.inpaint ? 'The original image settings are unavailable.'
    : !capabilities || !capabilities.sizes.some(row => row.value === size) ? 'This model or size is no longer supported.'
    : record && (record.sampler !== capabilities.sampler || record.noiseSchedule !== capabilities.noise_schedule)
      ? 'The original sampler or noise schedule is no longer supported.' : ''
  return { model, size, seed, returned, sampling, negative, characters, preset, style, problem,
    inpaint: record?.inpaint, base: record?.base, vibe: record?.vibe, reference: record?.reference,
    sampler: record?.sampler, noiseSchedule: record?.noiseSchedule,
    boundaries: { basePromptLength, basePromptTail, novelaiStyle }, prompt: asset.prompt }
}

export type SavedRecipe = ReturnType<typeof savedRecipe>

export function restoreRecipe(recipe: SavedRecipe, settings: ImageSettings, parent?: string): StandaloneDraft {
  const { model, size, seed, prompt, characters, sampling, negative, problem } = recipe
  if (problem || !model || !size) throw new Error(problem)
  const matches = settings.favorites.filter(item => item.provider === 'novelai' && item.id === model)
  const favorite = matches.find(item => item.enabledSizes.includes(size)) ?? matches[0]
  const notes = ['Saved recipe · Edit the full prompt, including any style and context.']
  if (recipe.inpaint) notes.push('Restored as text only. To inpaint again, open the original and choose Edit area.')
  if (recipe.base) notes.push('Base image detached. Choose a still or switch to text only.')
  if (recipe.vibe) notes.push('Choose the original Vibe image to reuse its settings.')
  if (!sampling) notes.push('Steps and guidance were not recorded. Review model defaults.')
  if (seed === undefined) notes.push('Seed unavailable. Starting with random.')
  if (!characters || negative === undefined) notes.push('Only recorded captions and negatives were restored.')
  return {
    alias: favorite?.alias ?? model, task: recipe.base ? 'image-to-image' : 'text-to-image', size, sources: [], prompt,
    ...(recipe.base && { novelaiVariation: checkedVariation(recipe.base) }),
    recipe: { model, seed, boundaries: recipe.boundaries, preset: recipe.preset, vibe: recipe.vibe, reference: recipe.reference },
    direction: 'skip', explicitFraming: true, reuseNotice: notes.join(' '),
    novelaiSampling: sampling && novelAiSampling(model, sampling), seedOverride: seed ?? null,
    novelaiNegativePrompt: negative,
    ...(characters?.length && { novelaiCharacters: {
      custom: characters[0].center !== undefined,
      cards: recipeCharacters(characters).map(row => ({ ...row, id: crypto.randomUUID() })),
    } }),
    ...(parent && { derive: { action: 'recipe', parent } }),
  }
}
