import type Dexie from 'dexie'
import type { ArcEntity } from './persistence.ts'
import type { DraftKey, ShotBinding } from '../features/interactive-story/types.ts'
import type { GalleryImage, ImageJob } from '../features/images/image-generation-types.ts'
import type { DraftMetadata } from '../features/scene-drafts/drafts.ts'

const key = '[bookId+sceneId+draftId]'
const indexes = key + ',bookId,sceneId'

export const playSchema = {
  vnStates: indexes,
  vnFrames: 'id,' + indexes,
  vnTurns: 'id,' + indexes,
  vnResults: '[bookId+sceneId+draftId+headTurnId],' + indexes,
  vnShots: '[bookId+sceneId+draftId+turnId+elementIndex+requestId],' + indexes,
}

export function playTables(db: Dexie) {
  return Object.keys(playSchema).map(name => db.table(name))
}

export function playCleanupTables(db: Dexie) {
  return [...playTables(db), db.table('imageJobs'), db.table('galleryImages')]
}

// Run after deleting the bindings, under the same lock. Only generated private
// media owned by those requests is disposable. Keep shared or retained assets.
export async function clearShotJobs(db: Dexie, removed: ShotBinding[]) {
  const withJobs = removed.filter(shot => shot.jobId)
  if (!withJobs.length) return
  const queue = db.table<ImageJob>('imageJobs')
  const jobs = await queue.bulkGet(withJobs.map(shot => shot.jobId!))
  const assets = new Set<string>()
  const owned: string[] = []
  for (const [i, job] of jobs.entries()) {
    const shot = withJobs[i]
    if (!job?.vnShot || job.vnShot.requestId !== shot.requestId || job.bookId !== shot.bookId) continue
    owned.push(job.id)
    if (job.assetId && job.assetId === shot.assetId) assets.add(job.assetId)
  }
  await queue.bulkDelete(owned)
  if (!assets.size) return
  await db.table<ShotBinding>('vnShots').each(row => { if (row.assetId) assets.delete(row.assetId) })
  if (assets.size) await db.table<GalleryImage>('galleryImages').where('id').anyOf([...assets]).filter(asset => !asset.kept).delete()
}

export async function clearPlayDraft(db: Dexie, draft: DraftKey) {
  const identity = [draft.bookId, draft.sceneId, draft.draftId]
  const removed = await db.table<ShotBinding>('vnShots').where(key).equals(identity).toArray()
  for (const table of playTables(db)) await table.where(key).equals(identity).delete()
  await clearShotJobs(db, removed)
}

export async function clearPlayOwners(db: Dexie, root: ArcEntity | undefined, ids: string[]) {
  // Whole Book removal already clears every Book-owned image job.
  const removed = root?.type === 'book' ? [] : await db.table<ShotBinding>('vnShots').where('sceneId').anyOf(ids).toArray()
  for (const table of playTables(db)) {
    if (root?.type === 'book') await table.where('bookId').equals(root.id).delete()
    else await table.where('sceneId').anyOf(ids).delete()
  }
  await clearShotJobs(db, removed)
}

// Applies to local backups and the second snapshot taken under the sync
// replacement lock. Even an unplayed alternate would lose its setup on copy.
export function assertTransferSupported(entities: readonly ArcEntity[]) {
  for (const entity of entities) {
    if (entity.type !== 'scene') continue
    const drafts = entity.sceneDrafts as DraftMetadata | undefined
    if (drafts?.main?.format === 'visualNovel'
      || (Array.isArray(drafts?.alternatives) && drafts.alternatives.some(item => item?.format === 'visualNovel'))) {
      throw new Error('Book backup, import and sync cannot preserve Visual Novel drafts yet. Nothing was transferred.')
    }
  }
}
