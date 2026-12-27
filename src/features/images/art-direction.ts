import { seedFor, seedLimit, setSeed } from './media-batch'
import { resolveCharacters } from './novelai-characters'
import { validateNovelAiImage } from './novelai-image'
import { presetText } from './generation-presets'
import { eligibleCovers } from './codex-media'
import type { GalleryImage, GenerationSource, ImageGenerationSpec, ImageSettings } from './image-generation-types'
import { outputKind } from './image-generation-types'
import { imageRatio } from './image-settings'
import { savedStill } from './image-store'
import type { ArtDirection } from './media-catalog'
import { changeInputs, compatibleModels, resolveDraft, taskFor, videoChoices, type StandaloneDraft } from './media-composer'
import { selectedMediaPrompt } from './media-prompt'

export const blankDirection: ArtDirection = { style: '', stills: [] }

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

export function composePrompt(prompt: string, context: string[], style?: string) {
  const guidance = style?.trim()
  return [prompt, ...context, guidance && 'Art direction — ' + guidance].filter(Boolean).join('\n\n')
}

// Model and framing are resolved against the complete ordered input list.
// These derived choices never enter the editable wording or profile defaults.
export function presentation(draft: StandaloneDraft, settings: ImageSettings, extra: GenerationSource[], ratio?: string) {
  const sources = [...(draft.sources ?? []), ...extra]
  const kind = outputKind(draft)
  const task = taskFor(kind, sources)
  const resolved = task === draft.task ? { ...draft, sources } : changeInputs(draft, settings, kind, sources)
  const models = compatibleModels(settings, task)
  // Keep the text-only choice visible alongside models that accept the
  // selected pictures. Never drop references to make that choice valid.
  if (task === 'image-to-image') models.push(...settings.favorites.filter(item => item.provider === 'novelai'))
  const model = models.find(row => row.alias === resolved.alias)
  if (model?.provider === 'novelai' && sources.length) {
    return { resolved: { ...resolved, sources }, models, model, problem: 'NovelAI accepts text only. Remove references and style stills or choose another model.' }
  }
  let problem = ''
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

export function composeSpec(resolved: StandaloneDraft, settings: ImageSettings, context: string[], style: string | undefined, explicitCount: number, studioText: string[] = []): ImageGenerationSpec {
  const base = selectedMediaPrompt(resolved)
  const preset = resolved.preset && presetText(resolved.preset, outputKind(resolved), explicitCount,
    !resolved.cast?.length || resolved.studioSubject !== resolved.preset.subject)
  if (!preset && !base.trim()) throw new Error('Enter a prompt to generate.')
  const native = settings.favorites.some(item => item.alias === resolved.alias && item.provider === 'novelai')
  const prompt = composePrompt(base, [...(preset ? [preset] : []), ...(native ? [] : studioText), ...context], style)
  const spec = resolveDraft({ ...resolved, prompt, promptSelection: 'original' }, settings)
  if (spec.provider === 'novelai') {
    if (resolved.novelaiNegativePrompt?.trim()) spec.novelaiNegativePrompt = resolved.novelaiNegativePrompt.trim()
    const characters = resolveCharacters(resolved, studioText)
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
  if (base !== prompt) spec.basePromptLength = base.length
  if (explicitCount < (spec.sources?.length ?? 0)) spec.baseSourceCount = explicitCount
  return spec
}
