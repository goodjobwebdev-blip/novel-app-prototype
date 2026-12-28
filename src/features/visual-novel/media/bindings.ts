import type Dexie from 'dexie'
import type { GalleryImage, ImageJob } from '../../images/image-generation-types'
import { lastShotIndex } from '../../interactive-story/illustrations.ts'
import { shotRequestId } from '../../interactive-story/result.ts'
import type { DraftKey, PlayState, ShotBinding, TurnRecord } from '../../interactive-story/types'

// The image queue calls these inside its existing IndexedDB transactions.
// No providers, subscriptions or timers run while a write lock is held.
export function shotTables(db: Dexie) {
  return ['vnStates', 'vnTurns', 'vnShots'].map(name => db.table(name))
}

export function shotKey(shot: ShotBinding) {
  return [shot.bookId, shot.sceneId, shot.draftId, shot.turnId, shot.elementIndex, shot.requestId]
}

function sameDraft(a: DraftKey, b: DraftKey) {
  return a.bookId === b.bookId && a.sceneId === b.sceneId && a.draftId === b.draftId
}

// A later player action can extend the path while generation runs. A replacement,
// unlike an extension, removes its predecessor from this chain.
export async function activeShot(db: Dexie, shot: ShotBinding, mode: 'enqueue' | 'deliver' | 'display') {
  const state = await db.table<PlayState>('vnStates').get([shot.bookId, shot.sceneId, shot.draftId])
  if (!state?.cursor || (mode === 'enqueue' && (state.phase !== 'playing' || state.headTurnId !== shot.turnId))) return false
  if (mode === 'display' && state.cursor.turnId === shot.turnId && state.cursor.elementIndex < shot.elementIndex) return false
  const seen = new Set<string>()
  let id = state.headTurnId
  while (id && !seen.has(id)) {
    seen.add(id)
    const turn: TurnRecord | undefined = await db.table<TurnRecord>('vnTurns').get(id)
    if (!turn || !sameDraft(turn, shot)) return false
    if (turn.id === shot.turnId) {
      if (shot.manual) return mode !== 'enqueue' && !!turn.elements[shot.elementIndex]
      const direction = turn.elements[shot.elementIndex]?.shot
      return !!direction && direction.reuse === undefined && shot.elementIndex <= lastShotIndex(turn)
    }
    id = turn.parentTurnId
  }
  return false
}

export async function ownsShot(db: Dexie, job: ImageJob) {
  const shot = job.vnShot
  if (!shot || shot.bookId !== job.bookId || shot.requestId !== job.submissionId) return false
  const saved = await db.table<ShotBinding>('vnShots').get(shotKey(shot))
  if (saved?.replacementJobId === job.id) {
    return shot.assetId === saved.assetId && shot.jobId === saved.jobId && await activeShot(db, shot, 'display')
  }
  return saved?.jobId === job.id && await activeShot(db, shot, 'deliver')
}

export function shotJobMatches(job: ImageJob | undefined, shot: ShotBinding) {
  return !!job && job.bookId === shot.bookId && job.vnShot?.requestId === shot.requestId
    && job.submissionId === shot.requestId
}

// Compare the version the reader saw under the same lock as the write.
// The original binding can be a restored image with no local generation job.
export async function currentIllustration(db: Dexie, shot: ShotBinding) {
  const saved = await db.table<ShotBinding>('vnShots').get(shotKey(shot))
  if (!saved || saved.requestId !== shotRequestId(shot, shot.turnId, shot.elementIndex)
    || saved.assetId !== shot.assetId || saved.jobId !== shot.jobId || !await activeShot(db, saved, 'display')) {
    throw new Error('This illustration changed. Reopen the scene gallery.')
  }
  const asset = saved.assetId ? await db.table<GalleryImage>('galleryImages').get(saved.assetId) : undefined
  if (saved.assetId && (!asset || asset.kept !== false || asset.bookId !== saved.bookId || asset.kind === 'video')) {
    throw new Error('The original illustration is unavailable.')
  }
  if (saved.jobId) {
    const job = await db.table<ImageJob>('imageJobs').get(saved.jobId)
    if (!job || !shotJobMatches(job, saved) || job.assetId !== saved.assetId
      || (asset ? job.status !== 'completed' : !['failed', 'interrupted', 'cancelled'].includes(job.status))) {
      throw new Error('The original illustration is still pending or unavailable.')
    }
  }
  return { saved, asset }
}

export async function reserveReplacement(db: Dexie, shot: ShotBinding, id: string) {
  const { saved } = await currentIllustration(db, shot)
  if (saved.manual !== shot.manual || saved.replacementJobId !== shot.replacementJobId) throw new Error('This illustration has a newer request.')
  if (saved.replacementJobId) {
    const jobs = db.table<ImageJob>('imageJobs')
    const prior = await jobs.get(saved.replacementJobId)
    if (!prior || !shotJobMatches(prior, shot) || !['failed', 'interrupted', 'cancelled', 'awaiting-confirmation'].includes(prior.status)) {
      throw new Error('This illustration is already being generated.')
    }
    await jobs.delete(prior.id)
  }
  await db.table('vnShots').update(shotKey(saved), { replacementJobId: id })
}

export async function deliverShot(db: Dexie, job: ImageJob, asset: GalleryImage) {
  const shot = job.vnShot!
  const shots = db.table<ShotBinding>('vnShots')
  const key = shotKey(shot)
  if ((await shots.get(key))?.replacementJobId === job.id) {
    const { saved, asset: original } = await currentIllustration(db, shot)
    if (shot.manual && original?.createdAt !== shot.previousVersion) {
      throw new Error('This picture changed while generating. The new result was discarded.')
    }
    // Finished-scene discoveries point at this ID. Replace only the private
    // bytes and metadata, never a saved Gallery copy or the scene result.
    if (original) {
      asset.id = original.id
      asset.createdAt = Math.max(asset.createdAt, original.createdAt + 1)
    }
    if (saved.jobId) await db.table('imageJobs').delete(saved.jobId)
    await shots.update(key, { ...(shot.manual && { manual: true }), jobId: job.id, replacementJobId: undefined, assetId: asset.id })
    if (original) return db.table('galleryImages').put(asset)
  } else {
    await shots.update(key, { assetId: asset.id })
  }
  return db.table('galleryImages').add(asset)
}
