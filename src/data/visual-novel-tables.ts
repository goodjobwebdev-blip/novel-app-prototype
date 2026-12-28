import type Dexie from 'dexie'
import type { ArcEntity } from './persistence.ts'
import type { DraftKey, ShotBinding } from '../features/interactive-story/types.ts'
import type { GalleryImage, ImageJob } from '../features/images/image-generation-types.ts'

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

export function shotAssetIds(shot: ShotBinding) {
  return [shot.assetId, shot.previousAssetId].filter((id): id is string => !!id)
}

// Run after deleting the bindings, under the same lock. Only generated private
// media owned by those requests is disposable. Keep shared or retained assets.
export async function clearShotJobs(db: Dexie, removed: ShotBinding[]) {
  if (!removed.length) return
  const withJobs = removed.flatMap(shot => [
    ...(shot.jobId ? [shot] : []),
    ...(shot.replacementJobId ? [{ ...shot, jobId: shot.replacementJobId, assetId: undefined }] : []),
  ])
  const queue = db.table<ImageJob>('imageJobs')
  const jobs = await queue.bulkGet(withJobs.map(shot => shot.jobId!))
  // Imported stills have a durable binding but no device job. Track ownership
  // for both origins so a damaged row cannot remove another Book’s image.
  const assets = new Map<string, string>()
  for (const shot of removed) {
    if (shot.jobId === undefined && shot.assetId) assets.set(shot.assetId, shot.bookId)
    if (shot.previousAssetId) assets.set(shot.previousAssetId, shot.bookId)
  }
  const owned: string[] = []
  for (const [i, job] of jobs.entries()) {
    const shot = withJobs[i]
    if (!job?.vnShot || job.vnShot.requestId !== shot.requestId || job.bookId !== shot.bookId) continue
    owned.push(job.id)
    if (job.assetId && job.assetId === shot.assetId) assets.set(job.assetId, shot.bookId)
  }
  await queue.bulkDelete(owned)
  if (!assets.size) return
  await db.table<ShotBinding>('vnShots').each(row => { for (const id of shotAssetIds(row)) assets.delete(id) })
  if (assets.size) await db.table<GalleryImage>('galleryImages').where('id').anyOf([...assets.keys()])
    .filter(asset => !asset.kept && asset.bookId === assets.get(asset.id)).delete()
}

export async function clearPlayDraft(db: Dexie, draft: DraftKey) {
  const identity = [draft.bookId, draft.sceneId, draft.draftId]
  const removed = await db.table<ShotBinding>('vnShots').where(key).equals(identity).toArray()
  for (const table of playTables(db)) await table.where(key).equals(identity).delete()
  await clearShotJobs(db, removed)
}

export async function clearPlayOwners(db: Dexie, root: ArcEntity | undefined, ids: string[]) {
  // Whole Book removal also needs imported stills with no matching job.
  const shots = db.table<ShotBinding>('vnShots')
  const removed = root?.type === 'book'
    ? await shots.where('bookId').equals(root.id).toArray()
    : await shots.where('sceneId').anyOf(ids).toArray()
  for (const table of playTables(db)) {
    if (root?.type === 'book') await table.where('bookId').equals(root.id).delete()
    else await table.where('sceneId').anyOf(ids).delete()
  }
  await clearShotJobs(db, removed)
}
