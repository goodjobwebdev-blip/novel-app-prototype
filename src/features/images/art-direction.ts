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
  const model = models.find(row => row.alias === resolved.alias)
  let problem = ''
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

export function composeSpec(resolved: StandaloneDraft, settings: ImageSettings, context: string[], style: string | undefined, explicitCount: number): ImageGenerationSpec {
  const base = selectedMediaPrompt(resolved)
  if (!base.trim()) throw new Error('Enter a prompt to generate.')
  const prompt = composePrompt(base, context, style)
  const spec = resolveDraft({ ...resolved, prompt, promptSelection: 'original' }, settings)
  if (base !== prompt) spec.basePromptLength = base.length
  if (explicitCount < (spec.sources?.length ?? 0)) spec.baseSourceCount = explicitCount
  return spec
}
