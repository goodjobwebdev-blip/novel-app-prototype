import { imageRatio } from '../../images/image-settings'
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
