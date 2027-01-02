import { defaultVariation, type PreparedBase, type Variation } from './novelai-base'
import { modelTasks, outputKind, type FavoriteImageModel, type GenerationSource, type GenerationTask, type ImageSettings, type MediaGenerationDraft, type MediaKind } from './image-generation-types'
import { imageRatio, resolveImageSpec } from './image-settings'
import { selectedMediaPrompt } from './media-prompt'
import { editedBoundaries } from './prompt-boundaries'

type Choices = Pick<MediaGenerationDraft, 'alias' | 'size' | 'resolution' | 'duration' | 'aspectRatio' | 'fps' | 'numFrames' | 'seed' | 'draftVideo'>
export type StandaloneDraft = MediaGenerationDraft & {
  novelaiVariation?: Variation
  novelaiVibe?: import('./novelai-vibe').VibeDraft
  novelaiReference?: import('./novelai-reference').PreparedReference
  // Provenance for text already in Prompt. Never activate these as composer inputs.
  recipe?: { model: string; vibe?: import('./novelai-vibe').Vibe; reference?: import('./novelai-recipe').RecipeReference; seed?: number; boundaries?: import('./prompt-boundaries').PromptBoundaries; preset?: import('./generation-presets').PresetInput }
  novelaiNegativePrompt?: string
  novelaiCharacters?: import('./novelai-characters').CharacterDraft
  studioSubject?: string
  cast?: import('../studio/character').CastMember[]
  choices?: Partial<Record<GenerationTask, Choices>>
  recent?: string[]
  count?: 1 | import('./media-batch').BatchSize
  seedOverride?: number | null
  preset?: import('./generation-presets').PresetInput
  reuseNotice?: string
  sceneTarget?: import('./media-catalog').SceneTarget
  sceneContext?: import('./scene-composer').SceneChoices
  direction?: import('./media-catalog').ArtDirection | 'skip'
  // The applied direction contains only permitted inputs, even for older readers.
  heldDirection?: import('./media-catalog').ArtDirection
  explicitFraming?: boolean
}

// Keep the active settings. Only recipe offsets and provenance tied to the
// previous text may become invalid when the prompt is replaced.
export function applyPromptEdit(draft: StandaloneDraft, next: MediaGenerationDraft): StandaloneDraft {
  const recipe = draft.recipe
  const boundaries = editedBoundaries(draft.prompt, next.prompt, recipe?.boundaries)
  return { ...next, task: draft.task, alias: draft.alias, recipe: recipe && { ...recipe, boundaries,
    preset: boundaries || draft.prompt === next.prompt ? recipe.preset : undefined } }
}

export function taskFor(kind: MediaKind, sources: GenerationSource[]): GenerationTask {
  if (kind === 'video') return sources.length ? 'image-to-video' : 'text-to-video'
  return sources.length ? 'image-to-image' : 'text-to-image'
}

export function compatibleModels(settings: ImageSettings, task: GenerationTask) {
  return settings.favorites.filter(model => modelTasks(model).includes(task) &&
    (!task.startsWith('image-') || Boolean(model.maxSourceImages)))
    .map(model => task === 'image-to-video' ? { ...model, maxSourceImages: 1 } : model)
}

function options({ alias, size, resolution, duration, aspectRatio, fps, numFrames, seed, draftVideo }: StandaloneDraft): Choices {
  return { alias, size, resolution, duration, aspectRatio, fps, numFrames, seed, draftVideo }
}

export function videoChoices(model: FavoriteImageModel, size: string) {
  const format = model.sizes.find(item => item.value === size)
  const ratio = format && imageRatio(format, model)
  return {
    durations: model.videoDurations?.length ? model.videoDurations : [5],
    resolutions: model.videoResolutions ?? [],
    formats: model.aspectRatios?.length ? model.aspectRatios : ratio ? [ratio] : [],
  }
}

export function withModel(draft: StandaloneDraft, model: FavoriteImageModel): StandaloneDraft {
  if (draft.recipe && model.provider === 'novelai' && model.id === draft.recipe.model) return { ...draft, alias: model.alias }
  const size = model.enabledSizes.includes(draft.size) ? draft.size : model.defaultSize
  const next = { ...draft, alias: model.alias, size,
    ...(draft.recipe && { recipe: undefined, reuseNotice: undefined, derive: undefined }),
    ...(model.alias !== draft.alias && { seedOverride: undefined, novelaiSampling: undefined }) }
  if (outputKind(draft) !== 'video') return next
  const { durations, resolutions, formats } = videoChoices(model, size)
  return {
    ...next,
    duration: durations.find(value => value === draft.duration) ?? durations[0],
    resolution: resolutions.find(value => value === draft.resolution) ?? resolutions[0],
    aspectRatio: formats.find(value => value === draft.aspectRatio) ?? formats[0],
  }
}

// Only explicit user actions choose a new model. A stale nonempty alias on
// restore stays visible and blocks submission until the writer resolves it.
export function changeInputs(draft: StandaloneDraft, settings: ImageSettings, kind: MediaKind, sources: GenerationSource[]): StandaloneDraft {
  const task = taskFor(kind, sources)
  const choices = { ...draft.choices, [draft.task ?? 'text-to-image']: options(draft) }
  const next = { ...draft, ...(choices[task] ?? {
    alias: '', duration: undefined, aspectRatio: undefined, resolution: undefined, fps: undefined,
    seed: undefined, numFrames: undefined, draftVideo: undefined,
  }),
    task, sources, choices,
    cast: draft.cast?.map(member => ({ ...member, linked: sources.filter(source =>
      source.codex?.entryId === member.entryId && member.linked?.includes(source.id)).map(source => source.id) })),
    seedOverride: draft.task === task ? draft.seedOverride : undefined,
    novelaiSampling: (draft.task ?? 'text-to-image') === task ? draft.novelaiSampling : undefined,
    ...(kind === 'video' && draft.recipe && { recipe: undefined, reuseNotice: undefined }),
    derive: draft.derive?.action === 'recipe' && kind === 'image' ? draft.derive
      : draft.derive && draft.task === task && sources[0]?.id === draft.derive.parent ? draft.derive : undefined }
  // Attaching a picture (including a Book style still) must not silently
  // transfer a NovelAI prompt to a different provider. Keep all inputs for review.
  if (kind === 'image' && outputKind(draft) === 'image' &&
      (draft.recipe || settings.favorites.some(item => item.alias === draft.alias && item.provider === 'novelai'))) {
    return { ...next, ...options(draft), seedOverride: draft.seedOverride, novelaiSampling: draft.novelaiSampling }
  }
  const models = compatibleModels(settings, task)
  const preferred = models.filter(item => sources.length <= (item.maxSourceImages ?? 0))
  const current = models.find(item => item.alias === draft.alias)
  const model = (draft.task === task ? current : undefined) ?? preferred.find(item => item.alias === next.alias)
    ?? preferred.find(item => item.alias === draft.alias)
    ?? preferred.find(item => item.alias === settings.defaultAliases?.[task])
    ?? preferred[0] ?? models[0]
  // Changing the reference list is not consent to move it to a different
  // provider. An incompatible or removed favorite needs an explicit choice.
  if (sources.length && kind === outputKind(draft) && draft.alias &&
      settings.favorites.find(item => item.alias === draft.alias)?.provider !== model?.provider) {
    return { ...next, ...options(draft) }
  }
  return model ? withModel(next, model) : { ...next, alias: '' }
}

export function resolveDraft(draft: StandaloneDraft, settings: ImageSettings, prepared?: PreparedBase) {
  let sources = draft.sources ?? []
  const task = taskFor(outputKind(draft), sources)
  const model = compatibleModels(settings, task).find(item => item.alias === draft.alias)
  if (draft.recipe && (model?.provider !== 'novelai' || model.id !== draft.recipe.model)) {
    throw new Error('Add ' + draft.recipe.model + ' to favorites or choose another model.')
  }
  if (!model) throw new Error(draft.alias ? `“${draft.alias}” is unavailable. Choose a compatible model.` : 'Choose a compatible model.')
  if (sources.length > (model.maxSourceImages ?? 0)) throw new Error(`${model.alias} accepts up to ${model.maxSourceImages} reference${model.maxSourceImages === 1 ? '' : 's'}. Remove extras or change model.`)
  if (sources.some(item => !item.data?.size)) throw new Error('A reference is missing. Remove it or choose it again.')
  if (!model.enabledSizes.includes(draft.size)) throw new Error('Saved size unavailable. Choose another size.')
  const { resolution, duration, aspectRatio, fps, numFrames, seed, draftVideo } = draft
  if (task.endsWith('video')) {
    const { durations, formats, resolutions } = videoChoices(model, draft.size)
    if ((duration != null && !durations.includes(duration)) || (aspectRatio && !formats.includes(aspectRatio)) || (resolution && !resolutions.includes(resolution))) {
      throw new Error('Saved video settings unavailable. Review output options.')
    }
  }
  let base
  if (model.provider === 'novelai') {
    if (draft.task === 'image-to-image' && !sources.length) throw new Error('Choose a base image or switch to text only.')
    if (sources.length) {
      if (!prepared || prepared.image.id !== sources[0].id) throw new Error('Base image unavailable. Review the prepared image.')
      sources = [prepared.image]
      const { strength, noise } = draft.novelaiVariation ?? defaultVariation
      base = { strength, noise, digest: prepared.digest, originalDigest: prepared.originalDigest }
    }
  }
  if (!selectedMediaPrompt(draft).trim()) throw new Error('Enter a prompt to generate.')
  return resolveImageSpec(selectedMediaPrompt(draft), model.alias, draft.size, undefined, settings, task, sources,
    { resolution, duration, aspectRatio, fps, numFrames, seed, draft: draftVideo }, draft.novelaiSampling, base)
}
