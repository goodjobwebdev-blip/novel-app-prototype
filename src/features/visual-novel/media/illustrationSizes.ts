import { captureImageCredentials } from '../../images/image-connection'
import { imageProviderNames, imageRatio } from '../../images/image-settings'
import { modelTasks, type FavoriteImageModel, type ImageSettings, type ImageSize } from '../../images/image-generation-types'

export function referenceLimit(model: FavoriteImageModel) {
  return modelTasks(model).includes('image-to-image') ? model.maxSourceImages ?? 0 : 0
}

export function referenceCapacity(limit: number) {
  if (!limit) return 'This model cannot use reference images.'
  return limit === 1 ? 'Up to 1 reference image' : 'Up to ' + limit + ' reference images'
}

export function illustrationModel(settings: Omit<ImageSettings, 'keys'>, override: string) {
  const alias = override || settings.defaultAliases?.['text-to-image'] || settings.defaultAliases?.['image-to-image'] || settings.defaultAlias
  return settings.favorites.find(item => item.alias === alias)
}

// Some catalogs list rounded pixel sizes (e.g. 768 × 1376 for 9:16).
// Group close sizes for the selector only. Always submit an actual enabled size.
const ratios = ['9:21', '9:16', '2:3', '3:4', '4:5', '5:4', '4:3', '3:2', '16:9', '21:9']

function illustrationRatio(size: ImageSize, model: FavoriteImageModel) {
  const exact = imageRatio(size, model)
  if (size.kind || !exact || ratios.includes(exact)) return exact
  return ratios.find(ratio => {
    const [width, height] = ratio.split(':').map(Number)
    return Math.abs(size.width * height / (size.height * width) - 1) <= 0.02
  }) ?? exact
}

export function illustrationSizes(model: FavoriteImageModel) {
  const options = new Map<string, ImageSize>()
  for (const size of model.sizes) {
    if (!model.enabledSizes.includes(size.value)) continue
    const ratio = illustrationRatio(size, model)
    if (!ratio) continue
    // Keep the model's preferred resolution when several sizes share a ratio.
    if (!options.has(ratio) || size.value === model.defaultSize) options.set(ratio, size)
  }
  return options
}

export type IllustrationChoice = {
  sizes?: Map<string, ImageSize>
  needsReference?: boolean
} & (
  | { error: string; model?: FavoriteImageModel; size?: never }
  | { error?: never; model: FavoriteImageModel; size: string; label: string }
)

// Inspect saved capabilities and local connection presence only. Actual reference
// availability is shot-specific and must still be checked when preparing the shot.
export function illustrationChoice(settings: Omit<ImageSettings, 'keys'>, override: string, ratio?: string): IllustrationChoice {
  const model = illustrationModel(settings, override)
  if (!model) return { error: override
    ? `“${override}” is missing. Add this favorite in Images or choose another illustration model.`
    : 'Choose a default model in Images or a favorite in the Visual Novel profile.' }
  const tasks = modelTasks(model)
  if (!tasks.includes('text-to-image') && !tasks.includes('image-to-image')) {
    return { model, error: `“${model.alias}” is video-only. Choose an image favorite in Images.` }
  }
  if (model.provider === 'novelai') {
    return { model, error: 'NovelAI is manual-only in Media. Choose another model for automatic illustrations.' }
  }
  const limit = referenceLimit(model)
  const needsReference = !tasks.includes('text-to-image')
  if (needsReference && !limit) {
    return { model, error: 'This model requires a reference image but accepts none. Choose a text-to-image model.' }
  }
  const sizes = illustrationSizes(model)
  const size = ratio ? sizes.get(ratio)?.value
    : model.enabledSizes.includes(model.defaultSize) && model.sizes.find(item => item.value === model.defaultSize)?.value
  if (!size) return { model, sizes, error: `No enabled ${ratio || 'default'} size for ${model.alias}. Change the Visual Novel aspect ratio or enable a matching size in Images.` }
  const credentials = captureImageCredentials(model.provider)
  if (!(typeof credentials === 'string' ? credentials : credentials.key && credentials.gatewayUrl)) {
    const provider = model.provider === 'pruna' ? 'Pruna / LiteLLM' : imageProviderNames[model.provider]
    return { model, sizes, error: `Set up ${provider} in Settings → AI → Connections to enable illustrations.` }
  }
  const options = [model.provider, model.id, ratio === size ? undefined : ratio, size, model.quality].filter(Boolean).join(' · ')
  const references = referenceCapacity(limit) + (needsReference ? ' · Requires a reference image for each shot' : '')
  return { model, size, sizes, needsReference, label: model.alias + ' (' + options + ') · ' + references }
}
