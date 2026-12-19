import type Dexie from 'dexie'
import type { ImageJob } from '../features/images/image-generation-types.ts'
import type { ShotBinding } from '../features/interactive-story/types.ts'
import type { ArcEntity, BookArchiveData, StructuralEntity } from './persistence.ts'
import { readDrafts } from '../features/scene-drafts/drafts.ts'
import { portableShots } from './vn-archive-images.ts'
import type { VisualNovelArchive } from './vn-archive-types.ts'

// The caller holds all play tables in the same transaction as the scene rows.
export async function readVisualNovelArchive(db: Dexie, bookId: string, entities: ArcEntity[]): Promise<VisualNovelArchive | undefined> {
  const rows = (name: string) => db.table(name).where('bookId').equals(bookId).toArray()
  const [states, turns, frames, shots, results] = await Promise.all([
    rows('vnStates'), rows('vnTurns'), rows('vnFrames'), rows('vnShots'), rows('vnResults'),
  ])
  const playable = entities.some(row => row.type === 'scene'
    && readDrafts(row as StructuralEntity)?.some(draft => draft.format === 'visualNovel'))
  // Include orphan rows so validation rejects the snapshot instead of losing data.
  if (!playable && !states.length && !turns.length && !frames.length && !shots.length && !results.length) return
  // A stale local binding must not gain access to another job’s private image
  // by having its job ID stripped. Restored images already have no device job.
  const local = (shots as ShotBinding[]).filter(shot => shot.jobId !== undefined && shot.assetId !== undefined)
  if (local.length) {
    const jobs = await db.table<ImageJob>('imageJobs').bulkGet(local.map(shot => shot.jobId!))
    for (const [i, shot] of local.entries()) {
      const job = jobs[i]
      if (job?.status !== 'completed' || job.bookId !== bookId || job.vnShot?.requestId !== shot.requestId
        || job.assetId !== shot.assetId) throw new Error('The saved Visual Novel image does not match its job.')
    }
  }
  return { states, turns, frames, shots: portableShots(shots), results }
}

export async function installVisualNovelArchive(db: Dexie, data: BookArchiveData) {
  const vn = data.visualNovel
  if (!vn) return
  // Never upsert a colliding row from a different Book. A failed bulkAdd
  // aborts the caller’s entire import or replacement transaction.
  await db.table('vnStates').bulkAdd(vn.states)
  await db.table('vnFrames').bulkAdd(vn.frames)
  await db.table('vnTurns').bulkAdd(vn.turns)
  await db.table('vnShots').bulkAdd(vn.shots)
  await db.table('vnResults').bulkAdd(vn.results)
}
