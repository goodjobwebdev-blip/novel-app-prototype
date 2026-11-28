import { database } from '../../data/persistence'
import type { ImageJob } from './image-generation-types'

const prefix = 'image-request-number:'
const counterKey = prefix + 'next'
const keyFor = (id: string) => prefix + 'job:' + id
export type QueueRequest = ImageJob & { requestNumber?: number }

// Keep display numbers local. Removing a book or restoring old history must
// neither renumber existing requests nor change the contents of a book backup.
export async function assignImageRequestNumbers(ids: string[]) {
  if (!ids.length) return
  const db = await database()
  await db.transaction('rw', db.table('meta'), db.table('imageJobs'), async () => {
    const meta = db.table('meta')
    const counter = await meta.get(counterKey)
    // On first use, number existing requests before the first new submission.
    const orderedIds: string[] = counter ? ids : await db.table('imageJobs').orderBy('createdAt').primaryKeys()
    const keys = orderedIds.map(keyFor)
    const existing = await meta.bulkGet(keys)
    let next: number = counter?.value ?? 0
    const additions = []
    for (const [i, key] of keys.entries()) {
      if (!existing[i]) additions.push({ key, value: next++ })
    }
    if (additions.length) await meta.bulkPut([...additions, { key: counterKey, value: next }])
  })
}

export async function listQueueRequests(): Promise<QueueRequest[]> {
  const db = await database()
  return db.transaction('r', db.table('imageJobs'), db.table('meta'), async () => {
    const jobs: ImageJob[] = await db.table('imageJobs').orderBy('createdAt').toArray()
    const numbers = await db.table('meta').bulkGet(jobs.map(job => keyFor(job.id)))
    return jobs.map((job, i) => ({ ...job, requestNumber: numbers[i]?.value as number | undefined }))
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  })
}
