import { checkedVibe } from './novelai-vibe.ts'
import { seedFor, seedLimit, setSeed } from './media-batch'
import { resolveCharacters } from './novelai-characters'
import { validateNovelAiImage } from './novelai-image'
import { composeNovelAi } from './novelai-composition'
import { presetParts, presetText } from './generation-presets'
import { eligibleCovers } from './codex-media'
import type { GalleryImage, GenerationSource, ImageGenerationSpec, ImageSettings } from './image-generation-types'
import { outputKind } from './image-generation-types'
import { imageRatio } from './image-settings'
import { savedStill } from './image-store'
import type { ArtDirection } from './media-catalog'
import { changeInputs, compatibleModels, resolveDraft, taskFor, videoChoices, type StandaloneDraft } from './media-composer'
import { selectedMediaPrompt } from './media-prompt'

export const blankDirection: ArtDirection = { style: '', stills: [] }

export function requestStyle(draft: StandaloneDraft, defaults?: ArtDirection) {
  const skipped = draft.direction === 'skip'
  const direction = draft.direction === 'skip' ? undefined : draft.direction ?? defaults
  const original = draft.heldDirection ?? direction ?? defaults
  return { direction, original, skipped, textOnly: !skipped && !!draft.heldDirection }
}

export function chooseStyle(draft: StandaloneDraft, original: ArtDirection, mode: 'text' | 'skip'): StandaloneDraft {
  return { ...draft, heldDirection: original, direction: mode === 'text' ? { style: original.style, stills: [] } : 'skip' }
}

export async function styleStills(bookId: string, ids: string[]) {
  const assets = await Promise.all(ids.map(savedStill))
  const covers = await eligibleCovers(assets.flatMap(item => item?.entryId ? [item.entryId] : []), bookId)
  return assets.map(item => item?.bookId === bookId && (!item.entryId || covers.has(item.id)) ? item : undefined)
}

export function directionSources(assets: (GalleryImage | undefined)[], explicit: GenerationSource[]): GenerationSource[] {
  return assets.flatMap((item, index) => {
    if (!item || explicit.some(source => source.id === item.id)) return []
    return [{ id: item.id, name: 'Style still ' + (index + 1), data: item.image,
      mime: item.image.type as GenerationSource['mime'], width: item.width, height: item.height,
      gallery: { owner: item.bookId, createdAt: item.createdAt } }]
  })
}

export type NovelAiPicture =
  | { base: GenerationSource }
  | { reference: NonNullable<StandaloneDraft['novelaiReference']> }
  | { vibe: NonNullable<StandaloneDraft['novelaiVibe']> }

// Keep the old draft authoritative while a picker is open. Only commit a
// prepared selection, including the task and source lineage, in one edit.
export function withNovelAiPicture(draft: StandaloneDraft, settings: ImageSettings, picture?: NovelAiPicture): StandaloneDraft {
  const sources = picture && 'base' in picture ? [picture.base] : []
  const next = !sources.length && !draft.sources?.length && draft.task !== 'image-to-image'
    ? draft : changeInputs(draft, settings, 'image', sources)
  return { ...next,
    novelaiReference: picture && 'reference' in picture ? picture.reference : undefined,
    novelaiVibe: picture && 'vibe' in picture ? picture.vibe : undefined }
}

export function pictureInputs(draft: StandaloneDraft) {
  const inputs: ('Base image' | 'Character Reference' | 'Vibe Transfer')[] = []
  if (draft.sources?.length) inputs.push('Base image')
  if (draft.novelaiReference) inputs.push('Character Reference')
  if (draft.novelaiVibe) inputs.push('Vibe Transfer')
  return inputs
}

export function composePrompt(prompt: string, context: string[], style?: string) {
  const guidance = style?.trim()
  return [prompt, ...context, guidance && 'Art direction — ' + guidance].filter(Boolean).join('\n\n')
}

// Model and framing are resolved against the complete ordered input list.
// These derived choices never enter the editable wording or profile defaults.
export function presentation(draft: StandaloneDraft, settings: ImageSettings, extra: GenerationSource[], ratio?: string) {
  const sources = [...(draft.sources ?? []), ...extra]
  const kind = outputKind(draft)
  const detached = draft.task === 'image-to-image' && !sources.length &&
    (draft.recipe || settings.favorites.some(row => row.alias === draft.alias && row.provider === 'novelai'))
  const task = detached ? 'image-to-image' : taskFor(kind, sources)
  // Resolving Book stills (including after a one-off override expires)
  // must never pick another favorite behind the writer's back.
  const resolved = draft.alias ? { ...draft, task, sources } : changeInputs(draft, settings, kind, sources)
  const models = compatibleModels(settings, task)
  const exact = draft.recipe && models.filter(row => row.provider === 'novelai' && row.id === draft.recipe?.model)
  const model = (exact ?? models).find(row => row.alias === resolved.alias)
    ?? exact?.find(row => row.enabledSizes.includes(draft.size)) ?? exact?.[0]
  if (exact) resolved.alias = model?.alias ?? ''
  let problem = ''
  if (model?.provider === 'novelai') {
    if (extra.length) problem = 'Choose Book style text only or skip the Book style to use NovelAI.'
    else if (sources.length > 1) problem = 'NovelAI accepts one base image. Remove extra pictures.'
    else if (pictureInputs(draft).length > 1) problem = 'Remove extra picture inputs. Choose which one to keep.'
    else if (!sources.length && draft.preset?.definition.reference === 'required') problem = 'This preset needs a base image.'
    else if (detached) problem = 'Choose a base image or switch to text only.'
  }
  const suggestion = draft.preset?.definition.ratio
  if (!ratio && model && suggestion && !draft.explicitFraming) {
    const available = kind === 'video' && model.aspectRatios?.length
      ? model.aspectRatios.includes(suggestion)
      : model.sizes.some(size => model.enabledSizes.includes(size.value) && imageRatio(size, model) === suggestion)
    if (available) ratio = suggestion
  }
  if (model && ratio && !draft.explicitFraming) {
    const sizes = model.sizes.filter(size => model.enabledSizes.includes(size.value) && imageRatio(size, model) === ratio)
    const size = sizes.find(row => row.value === resolved.size) ?? sizes[0]
    if (kind === 'video' && model.aspectRatios?.length && videoChoices(model, resolved.size).formats.includes(ratio)) {
      resolved.aspectRatio = ratio
    } else if (size && !(kind === 'video' && model.aspectRatios?.length)) {
      resolved.size = size.value
      if (kind === 'video') resolved.aspectRatio = ratio
    } else problem = ratio + ' is unavailable. Choose a size in Model and output or adjust art direction.'
  }
  return { resolved: { ...resolved, sources }, models, model, problem }
}

export function composeRequest(resolved: StandaloneDraft, settings: ImageSettings, context: string[], style: string | undefined, explicitCount: number, studioText: string[] = [], prepared?: import('./novelai-base').PreparedBase) {
  const base = selectedMediaPrompt(resolved)
  if (!resolved.preset && !base.trim()) throw new Error('Enter a prompt to generate.')
  const native = settings.favorites.some(item => item.alias === resolved.alias && item.provider === 'novelai')
  if (native && (resolved.sources?.length ?? 0) !== explicitCount) throw new Error('Book style pictures cannot be used as a base image.')
  const characters = native ? resolveCharacters(resolved, studioText) : []
  const args: Parameters<typeof presetParts> | undefined = resolved.preset && [
    resolved.preset, outputKind(resolved), explicitCount, !resolved.cast?.length || resolved.studioSubject !== resolved.preset.subject,
  ]
  const composition = native ? composeNovelAi(base, args ? presetParts(...args) : [], context, style, characters) : undefined
  const prompt = composition?.prompt ?? composePrompt(base, [...(args ? [presetText(...args)] : []), ...studioText, ...context], style)
  const spec = resolveDraft({ ...resolved, prompt, promptSelection: 'original' }, settings, prepared)
  if (spec.provider === 'novelai') {
    if (resolved.novelaiVibe) spec.novelaiVibe = checkedVibe(spec.model, resolved.novelaiVibe)
    if (resolved.novelaiReference !== undefined) spec.novelaiReference = resolved.novelaiReference
    const negative = resolved.recipe ? resolved.novelaiNegativePrompt : resolved.novelaiNegativePrompt?.trim()
    if (negative) spec.novelaiNegativePrompt = negative
    if (characters.length) spec.novelaiCharacters = characters
    validateNovelAiImage(spec)
  }
  if (resolved.seedOverride !== undefined && seedLimit(spec.provider, spec.model, !!spec.video) !== undefined) {
    spec.seedOverride = resolved.seedOverride
    setSeed(spec, resolved.seedOverride ?? undefined)
    seedFor(spec)
  }
  if (resolved.cast?.length) spec.fromStudio = true
  if (resolved.preset) spec.preset = structuredClone(resolved.preset)
  if (composition && resolved.recipe && prompt === base && !resolved.preset) {
    // The restored text already contains all approved contributions. Keep the
    // author's original prefix and lettering for later prompt-only reuse.
    const { basePromptLength, basePromptTail, novelaiStyle } = resolved.recipe.boundaries ?? {}
    Object.assign(spec, { basePromptLength, basePromptTail, novelaiStyle })
    if (resolved.recipe.preset) spec.preset = structuredClone(resolved.recipe.preset)
  } else if (composition) Object.assign(spec, composition.boundaries)
  else if (base !== prompt) spec.basePromptLength = base.length
  if (explicitCount < (spec.sources?.length ?? 0)) spec.baseSourceCount = explicitCount
  return { spec, composition }
}

export function composeSpec(...args: Parameters<typeof composeRequest>): ImageGenerationSpec {
  return composeRequest(...args).spec
}
