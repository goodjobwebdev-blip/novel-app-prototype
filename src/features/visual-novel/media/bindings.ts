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
    return sameVersion(shot, saved) && await activeShot(db, shot, 'display')
  }
  return saved?.jobId === job.id && await activeShot(db, shot, 'deliver')
}

export function shotJobMatches(job: ImageJob | undefined, shot: ShotBinding) {
  return !!job && job.bookId === shot.bookId && job.vnShot?.requestId === shot.requestId
    && job.submissionId === shot.requestId
}

export function sameVersion(a: ShotBinding, b: ShotBinding) {
  return a.assetId === b.assetId && a.jobId === b.jobId && a.previousAssetId === b.previousAssetId
}

export function privateStill(shot: ShotBinding, asset?: GalleryImage): asset is GalleryImage {
  return !!asset && asset.kept === false && asset.bookId === shot.bookId && asset.kind !== 'video'
}

// Compare the version the reader saw under the same lock as the write.
// The original binding can be a restored image with no local generation job.
export async function currentIllustration(db: Dexie, shot: ShotBinding) {
  const saved = await db.table<ShotBinding>('vnShots').get(shotKey(shot))
  if (!saved || saved.requestId !== shotRequestId(shot, shot.turnId, shot.elementIndex)
    || !sameVersion(saved, shot) || !await activeShot(db, saved, 'display')) {
    throw new Error('This illustration changed. Reopen the scene gallery.')
  }
  const images = db.table<GalleryImage>('galleryImages')
  const asset = saved.assetId ? await images.get(saved.assetId) : undefined
  const previous = saved.previousAssetId ? await images.get(saved.previousAssetId) : undefined
  if ((saved.assetId && !privateStill(saved, asset)) ||
    (saved.previousAssetId && (!privateStill(saved, previous) || previous.createdAt === asset?.createdAt))) {
    throw new Error('The original illustration is unavailable.')
  }
  if (saved.jobId) {
    const job = await db.table<ImageJob>('imageJobs').get(saved.jobId)
    if (!job || !shotJobMatches(job, saved) || job.assetId !== saved.assetId
      || (asset ? job.status !== 'completed' : !['failed', 'interrupted', 'cancelled'].includes(job.status))) {
      throw new Error('The original illustration is still pending or unavailable.')
    }
  }
  return { saved, asset, previous }
}

async function clearAttempt(db: Dexie, saved: ShotBinding, shot: ShotBinding) {
  if (saved.manual !== shot.manual || saved.replacementJobId !== shot.replacementJobId) throw new Error('This illustration has a newer request.')
  if (saved.replacementJobId) {
    const jobs = db.table<ImageJob>('imageJobs')
    const prior = await jobs.get(saved.replacementJobId)
    if (!prior || !shotJobMatches(prior, shot) || !['failed', 'interrupted', 'cancelled', 'awaiting-confirmation'].includes(prior.status)) {
      throw new Error('This illustration is already being generated.')
    }
    await jobs.delete(prior.id)
  }
}

export async function reserveReplacement(db: Dexie, shot: ShotBinding, id: string) {
  const { saved } = await currentIllustration(db, shot)
  await clearAttempt(db, saved, shot)
  await db.table('vnShots').update(shotKey(saved), { replacementJobId: id })
}

// Keep the line ID used by discoveries and Gallery copies. Move the outgoing
// still under a fresh key, so even two jobless tabs cannot swap the same pair.
// All changes share the caller's transaction, including quota failures.
async function rotate(db: Dexie, saved: ShotBinding, current: GalleryImage, next: GalleryImage, jobId?: string) {
  const images = db.table<GalleryImage>('galleryImages')
  const previousAssetId = next.id
  next.id = current.id
  if (saved.previousAssetId) await images.delete(saved.previousAssetId)
  await images.add({ ...current, id: previousAssetId })
  await images.put(next)
  if (saved.jobId) await db.table('imageJobs').delete(saved.jobId)
  await db.table('vnShots').update(shotKey(saved), {
    previousAssetId, manual: next.provider === 'novelai' ? true : undefined, jobId, replacementJobId: undefined,
  })
}

export async function swapIllustration(db: Dexie, shot: ShotBinding, freshId: string) {
  const { saved, asset, previous } = await currentIllustration(db, shot)
  if (!asset || !previous) throw new Error('The previous illustration is unavailable.')
  await clearAttempt(db, saved, shot)
  await rotate(db, saved, asset, { ...previous, id: freshId })
}

export async function deliverShot(db: Dexie, job: ImageJob, asset: GalleryImage) {
  const shot = job.vnShot!
  const shots = db.table<ShotBinding>('vnShots')
  const key = shotKey(shot)
  if ((await shots.get(key))?.replacementJobId === job.id) {
    const { saved, asset: original, previous } = await currentIllustration(db, shot)
    if (shot.manual && original?.createdAt !== shot.previousVersion) {
      throw new Error('This picture changed while generating. The new result was discarded.')
    }
    if (original) {
      // Creation time distinguishes saved copies even after switching back.
      asset.createdAt = Math.max(asset.createdAt, original.createdAt + 1, (previous?.createdAt ?? 0) + 1)
      return rotate(db, saved, original, asset, job.id)
    }
    if (saved.jobId) await db.table('imageJobs').delete(saved.jobId)
    await shots.update(key, { manual: shot.manual, jobId: job.id, replacementJobId: undefined, assetId: asset.id })
  } else {
    await shots.update(key, { assetId: asset.id })
  }
  return db.table('galleryImages').add(asset)
}
