import { checkedRecipe } from '../features/images/novelai-recipe.ts'
import { lastShotIndex } from '../features/interactive-story/illustrations.ts'
import { shotRequestId } from '../features/interactive-story/result.ts'
import type { ShotBinding } from '../features/interactive-story/types.ts'
import { check, fields } from '../features/interactive-story/validation.ts'
import type { BookArchiveData } from './persistence.ts'

// A private image keeps its ID when regenerated. Identify the independent
// Gallery copy of this delivery so repeated saves in two tabs create one copy.
export function galleryCopyId(id: string, createdAt: number) {
  return `generated-copy-${id}-${createdAt}`
}

// A binding without a completed image remains unavailable on the destination.
// Keep its request key so opening the archive can never retry a paid request.
export function portableShots(shots: ShotBinding[]): ShotBinding[] {
  return shots.map(({ bookId, sceneId, draftId, turnId, elementIndex, requestId, manual, assetId, previousAssetId }) => ({
    bookId, sceneId, draftId, turnId, elementIndex, requestId,
    ...(manual && { manual }), ...(assetId !== undefined && { assetId }),
    ...(previousAssetId !== undefined && { previousAssetId }),
  }))
}

// The story validator checks draft/turn membership, the reading path and
// discovery origins. Check the edges to the binary gallery separately.
export function validateShotAssets(data: BookArchiveData): void {
  const turns = new Map(data.visualNovel?.turns.map(turn => [turn.id, turn]))
  const gallery = new Map(data.galleryImages?.map(asset => [asset.id, asset]))
  const bound = new Set<string>()
  for (const shot of data.visualNovel?.shots ?? []) {
    fields(shot, 'bookId', 'sceneId', 'draftId', 'turnId', 'elementIndex', 'requestId', 'assetId', 'manual', 'previousAssetId')
    const turn = turns.get(shot.turnId)
    const line = turn?.elements[shot.elementIndex]
    check(shot.requestId === shotRequestId(shot, shot.turnId, shot.elementIndex)
      && line && (shot.manual === undefined ? line.shot : shot.manual === true), 'Invalid Visual Novel shot request.')
    if (shot.previousAssetId !== undefined) {
      check(shot.assetId && gallery.get(shot.assetId)?.createdAt !== gallery.get(shot.previousAssetId)?.createdAt,
        'Invalid previous illustration.')
    }
    for (const id of [shot.assetId, shot.previousAssetId]) {
      if (id === undefined) continue
      const asset = gallery.get(id)
      check(asset && asset.bookId === shot.bookId && asset.kept === false && !bound.has(asset.id)
        && (asset.kind ?? 'image') === 'image' && asset.image?.size && asset.thumbnail?.size
        && (asset.sourceIds === undefined || (Array.isArray(asset.sourceIds) && !asset.sourceIds.length)),
      'Missing or invalid private Visual Novel image.')
      fields(asset, 'id', 'bookId', 'bookTitle', 'prompt', 'provider', 'model', 'modelAlias', 'requestedSize',
        'width', 'height', 'createdAt', 'durationMs', 'seed', 'cost', 'revisedPrompt', 'kept',
        'image', 'thumbnail', 'kind', 'task', 'mediaDurationMs', 'sourceIds', 'novelaiRecipe')
      if (id === shot.assetId ? shot.manual : asset.provider === 'novelai') {
        const recipe = checkedRecipe(asset)
        check(asset.task === 'text-to-image' && recipe && recipe.characters.length <= 1
          && !recipe.vibe && !recipe.reference && !recipe.base && !recipe.inpaint, 'Invalid manual illustration.')
      } else check(asset.provider !== 'novelai' && asset.novelaiRecipe === undefined
        && turn && line.shot && line.shot.reuse === undefined && shot.elementIndex <= lastShotIndex(turn),
      'Invalid automatic illustration.')
      bound.add(asset.id)
    }
  }
  for (const asset of gallery.values()) {
    check(asset.kept || bound.has(asset.id), 'Unbound private Visual Novel image.')
  }
  for (const job of data.imageJobs ?? []) {
    check(job.vnShot === undefined && !(job.assetId && bound.has(job.assetId)), 'A Visual Novel job cannot be transferred.')
  }
}
