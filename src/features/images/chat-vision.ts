import type { AiSettings } from '../../shared/ai/ai-settings'
import { getCachedModelCatalog, type ProviderModel } from '../../shared/ai/model-catalog'
import type { GenerationSource } from './image-generation-types'
import { dataUrl } from './image-providers'

function acceptsImages(model: string, entry?: ProviderModel) {
  if (entry?.supports_vision !== undefined) return entry.supports_vision
  const inputs = entry?.architecture?.input_modalities
  if (inputs?.length) return inputs.some(input => input.toLowerCase() === 'image')
  const modality = entry?.architecture?.modality?.split('->')[0]
  if (modality) return /\bimage\b/i.test(modality)
  if (entry?.max_images !== undefined) return entry.max_images > 0
  // Older caches and manually entered IDs may lack metadata. Never use a
  // family fallback to override an explicit text-only provider declaration.
  return /(?:^|[/:._-])(?:vision|vl|gpt-4o|gpt-4\.1|gpt-5|gemini-[23]|claude-(?:3|(?:opus|sonnet|haiku)-4))(?:$|[/:._-])/i.test(model)
}

export async function prepareChatVision(
  settings: Pick<AiSettings, 'provider' | 'baseUrl' | 'apiKey'>,
  model: string,
  sources: readonly GenerationSource[],
): Promise<string[] | undefined> {
  if (!sources.length) return
  const entry = getCachedModelCatalog(settings)?.models.find(item => item.id === model)
  if (settings.provider === 'fake' || settings.provider === 'novelai' || entry?.max_images === 0 || !acceptsImages(model, entry)) {
    throw new Error('Choose a vision-capable Chat model to discuss images, or remove the attached images.')
  }
  const limit = entry?.max_images
  if (limit !== undefined && limit > 0 && sources.length > limit) {
    throw new Error(`This Chat model accepts up to ${limit} ${limit === 1 ? 'image' : 'images'} per message. Remove an image or choose another model.`)
  }
  // Encode sequentially so only one extra source buffer is needed at a time.
  const urls: string[] = []
  for (const source of sources) {
    if (!(source.data instanceof Blob) || !source.data.size || source.data.type !== source.mime || !['image/png', 'image/jpeg', 'image/webp'].includes(source.mime)) {
      throw new Error('An attached image is unavailable. Remove it and attach a PNG, JPEG, or WebP image.')
    }
    urls.push(await dataUrl(source))
  }
  return urls
}
