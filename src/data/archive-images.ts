import type { GalleryImage } from '../features/images/image-generation-types'

// Older EditorBlocks copied both Codex identifiers along with the pixels.
// These rows are independent even if the original illustration was deleted.
export function independentEditorImage<T extends Pick<GalleryImage, 'id' | 'entryId' | 'illustrationId'>>(row: T): T {
  // World transfers assign a new world-media ID even when copying back to a Book.
  const independent = row.id.startsWith('editor-image-') || row.id.startsWith('world-media-')
  if (!independent || typeof row.entryId !== 'string' || typeof row.illustrationId !== 'string') return row
  const copy = { ...row }
  delete copy.entryId
  delete copy.illustrationId
  return copy
}
