import type Dexie from 'dexie'
import { galleryCopyId } from '../../../data/vn-archive-images'
import { database } from '../../../data/persistence'
import type { GalleryImage, ImageJob } from '../../images/image-generation-types'
import { notifyImageStore } from '../../images/image-store'
import { replay, type ShotBinding, type Story } from '../../interactive-story/index'
import { currentIllustration, shotJobMatches, shotTables } from './bindings'
import { boundMedia, readShotBindings } from './queue'
import { shotRequestId } from './shots'

export type ScenePicture = {
  shot: ShotBinding
  turn: number
  line: number
  asset?: GalleryImage
  saved: boolean
  pending: boolean
  error?: string
}

export async function saveToGallery(shot: ShotBinding) {
  const db: Dexie = await database()
  const images = db.table<GalleryImage>('galleryImages')
  const id = await db.transaction('rw', [images, db.table('imageJobs'), ...shotTables(db)], async () => {
    const { asset } = await currentIllustration(db, shot)
    if (!asset) throw new Error('There is no finished illustration to save yet.')
    const id = galleryCopyId(asset.id, asset.createdAt)
    const existing = await images.get(id)
    if (existing) {
      if (!existing.kept || existing.bookId !== shot.bookId) throw new Error('Could not save an independent copy.')
      return id
    }
    await images.add({ ...asset, id, kept: true, sourceIds: [], createdAt: Date.now() })
    return id
  })
  notifyImageStore()
  return id
}

export async function readSceneGallery(story: Story): Promise<ScenePicture[]> {
  const db: Dexie = await database()
  const images = db.table<GalleryImage>('galleryImages')
  const jobs = db.table<ImageJob>('imageJobs')
  return db.transaction('r', [jobs, images, ...shotTables(db)], async () => {
    // Limit both the saved cursor and this tab's revealed prefix. Database order
    // and job completion order can differ from the actual reading order.
    const rows = await readShotBindings(story)
    const shots = new Map(rows.map(row => [row.requestId, row]))
    const jobIds = rows.flatMap(row => [row.jobId, row.replacementJobId].filter((id): id is string => !!id))
    const byJob = new Map((await jobs.bulkGet(jobIds)).map(job => [job?.id, job]))
    const assets = await images.bulkGet(rows.flatMap(row => row.assetId ? [row.assetId] : []))
    const byId = new Map(assets.map(asset => [asset?.id, asset]))
    const copies = await images.bulkGet(assets.flatMap(asset => asset ? [galleryCopyId(asset.id, asset.createdAt)] : []))
    const kept = new Set(copies.filter(row => row?.kept && row.bookId === story.state.bookId).map(row => row!.id))
    const pictures: ScenePicture[] = []
    for (const [i, turn] of replay(story).history.entries()) {
      for (const [index, element] of turn.elements.entries()) {
        if (!element.shot) continue
        const shot = shots.get(shotRequestId(story.state, turn.id, index))
        if (!shot) continue
        const original = byJob.get(shot.jobId)
        const replacement = byJob.get(shot.replacementJobId)
        const { asset, status } = boundMedia(shot, original, byId.get(shot.assetId))
        const pending = status === 'pending' || replacement?.status === 'queued' || replacement?.status === 'running'
        const attempt = replacement ?? original
        const failed = !pending && (status === 'failed' || !!shot.replacementJobId)
        const error = failed ? (shotJobMatches(attempt, shot) && attempt?.error) || 'Illustration unavailable.' : undefined
        pictures.push({ shot, turn: i + 1, line: index + 1, asset, saved: !!asset && kept.has(galleryCopyId(asset.id, asset.createdAt)), pending, error })
      }
    }
    return pictures
  })
}
