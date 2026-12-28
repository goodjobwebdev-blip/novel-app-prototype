import { assertKeepableMedia } from './illustration-image'
import { releaseBatch } from './media-batch'
import { database } from '../../data/persistence'
import type { GalleryImage, ImageJob } from './image-generation-types'
import { linkKeptMedia } from './scene-media'
import { notifyImageStore } from './image-store'

export type ReviewItem = { batch?: ImageJob['batch']; bookId?: string; jobId: string; assetId: string }
export type ReviewAction = 'keep' | 'discard' | 'later'
export type ReviewDecision = ReviewItem & { action: ReviewAction }

// Freeze only identities, in queue order. Don't retain a batch of video blobs.
export function reviewBatch(jobs: ImageJob[]): ReviewItem[] {
  return jobs.flatMap(job => job.status === 'completed' && !job.vnShot && !job.hiddenInQueue && !job.decision && job.assetId
    ? [{ jobId: job.id, assetId: job.assetId, ...(job.batch && { batch: job.batch, bookId: job.bookId }) }] : [])
}

export async function finishMediaReview(decisions: ReviewDecision[]) {
  const db = await database()
  const jobs = db.table('imageJobs')
  const assets = db.table('galleryImages')
  const kept: string[] = []
  await db.transaction('rw', jobs, assets, db.table('meta'), db.table('entities'), async () => {
    for (const { jobId, assetId, action } of decisions) {
      if (action === 'later') continue
      // Another tab can clear, replace or save a result during the review.
      const job: ImageJob | undefined = await jobs.get(jobId)
      if (job?.status !== 'completed' || job.vnShot || job.hiddenInQueue || job.decision || job.assetId !== assetId) continue
      const asset: GalleryImage | undefined = await assets.get(assetId)
      if (!asset || asset.kept) continue
      await releaseBatch(db, job)
      if (action === 'keep') {
        assertKeepableMedia(asset)
        await assets.update(assetId, { kept: true })
        await linkKeptMedia(db, job, asset)
        await jobs.update(jobId, { decision: 'kept', sceneTarget: undefined, sources: undefined })
        kept.push(assetId)
      } else {
        await assets.delete(assetId)
        // Keep the job metadata so chat can still show the discarded result.
        await jobs.update(jobId, { decision: 'discarded', sceneTarget: undefined, hiddenInQueue: true, assetId: undefined, sources: undefined })
      }
    }
  })
  notifyImageStore()
  return kept
}
