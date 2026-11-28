import type { GalleryImage, GenerationSource } from './image-generation-types'
import { assertImageFile } from './illustration-image'

export async function sourceFromBlob(blob: Blob, id: string, name?: string): Promise<GenerationSource> {
  await assertImageFile(blob)
  const bitmap = await createImageBitmap(blob)
  try {
    const mime = blob.type === 'image/jpeg' || blob.type === 'image/webp' ? blob.type : 'image/png'
    return { id, name, mime, data: blob.slice(0, blob.size, mime), width: bitmap.width, height: bitmap.height }
  } finally { bitmap.close() }
}

export function sourceFromGallery(asset: GalleryImage) {
  return sourceFromBlob(asset.image, asset.id, asset.prompt || asset.modelAlias || 'Gallery image')
}
