import { editablePrompt } from './prompt-boundaries.ts'
import type { GalleryImage, GenerationSource } from './image-generation-types'
import { assertImageFile, fitImage } from './illustration-image'

export async function sourceFromBlob(blob: Blob, id: string, name?: string): Promise<GenerationSource> {
  const mime = await assertImageFile(blob)
  const bitmap = await createImageBitmap(blob)
  try {
    fitImage(bitmap.width, bitmap.height)
    return { id, name, mime, data: blob.slice(0, blob.size, mime), width: bitmap.width, height: bitmap.height }
  } finally { bitmap.close() }
}

export async function selectedGallerySource(asset: GalleryImage, name?: string) {
  const source = await sourceFromGallery(asset)
  return { ...source, name: name || source.name, gallery: { owner: asset.bookId, createdAt: asset.createdAt } }
}

export function sourceFromGallery(asset: GalleryImage) {
  return sourceFromBlob(asset.image, asset.id, asset.prompt && editablePrompt(asset).trim().replace(/\s+/g, ' ').slice(0, 80) || asset.modelAlias || 'Gallery image')
}
