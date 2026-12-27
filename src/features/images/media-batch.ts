import { editablePrompt } from './prompt-boundaries.ts'
import type Dexie from 'dexie'
import { outputKind, type ImageJob, type ImageGenerationSpec, type GenerationSource } from './image-generation-types.ts'
import { novelAiMaxSeed } from './novelai-image.ts'
import { leonardoContracts } from './leonardo-contracts.ts'

export type BatchSize = 2 | 4 | 8
export type Batch = { id: string; count: BatchSize; position: number }
export type Approval = { count: BatchSize; id: string; cost?: number }
export const batchKey = (row: { bookId?: string; batch?: Batch }) => JSON.stringify([row.bookId, row.batch?.id])
const sourceKey = (job: ImageJob) => 'media-batch-sources:' + batchKey(job)

// Only expose seeds that the adapter actually sends.
export function seedLimit(provider: string, model: string, video: boolean) {
  if (provider === 'novelai' && !video) return novelAiMaxSeed
  if (provider === 'leonardo') return leonardoContracts[model]?.seedMax
  if (video && (provider === 'nanogpt' || provider === 'pruna')) return 2147483647
  if (provider === 'pruna' && ['p-image-edit', 'qwen-image-edit-plus'].includes(model)) return 2147483647
}

export function seedFor(spec: ImageGenerationSpec, offset = 0) {
  const seed = spec.leonardoOptions?.seed ?? spec.video?.seed ?? spec.imageSeed
  const max = seedLimit(spec.provider, spec.model, outputKind(spec) === 'video')
  if (seed === undefined || max === undefined) return
  if (!Number.isInteger(seed) || seed < 0 || seed > max) throw new Error('Choose a whole seed from 0 to ' + max + '.')
  return (seed + offset) % (max + 1)
}

export function setSeed(spec: ImageGenerationSpec, seed?: number) {
  if (spec.leonardoOptions) {
    if (seed === undefined) delete spec.leonardoOptions.seed
    else spec.leonardoOptions.seed = seed
  } else if (spec.video) {
    if (seed === undefined) delete spec.video.seed
    else spec.video.seed = seed
  } else if (seed !== undefined) spec.imageSeed = seed
}

// One durable source set shared by independent queue records. Only workers and
// the open comparison read these blobs. No object URLs or credentials persist.
type Shared = { key: string; value: { members: string[]; sources: GenerationSource[] } }
export async function insertBatch(db: Dexie, record: ImageJob, approval: Approval) {
  const { count, id } = approval
  const jobs = Array.from({ length: count }, (_, index): ImageJob => {
    const job = structuredClone({ ...record, sources: undefined, id: id + '-' + (index + 1),
      batch: { id, position: index + 1, count } })
    setSeed(job, seedFor(record, index))
    return job
  })
  if (record.sources?.length) {
    const shared: Shared = { key: sourceKey(jobs[0]), value: { members: jobs.map(job => job.id), sources: record.sources } }
    await db.table('meta').add(shared)
  }
  await db.table('imageJobs').bulkAdd(jobs)
  return jobs
}

export async function hydrateBatch(db: Dexie, job: ImageJob) {
  if (!job.batch || !job.task?.startsWith('image-') || job.decision || job.hiddenInQueue) return job
  const shared: Shared | undefined = await db.table('meta').get(sourceKey(job))
  if (!shared?.value.members.includes(job.id)) return { ...job, sources: undefined }
  return { ...job, sources: shared.value.sources }
}

export async function releaseBatch(db: Dexie, job: ImageJob) {
  if (!job.batch || !job.task?.startsWith('image-')) return
  const shared: Shared | undefined = await db.table('meta').get(sourceKey(job))
  if (!shared?.value.members.includes(job.id)) return
  // Inspect at most seven other slots instead of rewriting their blobs on
  // every decision. The caller holds the queue and meta locks together.
  const others = await db.table<ImageJob>('imageJobs').bulkGet(shared.value.members.filter(id => id !== job.id))
  if (!others.some(row => row && !row.decision && !row.hiddenInQueue)) await db.table('meta').delete(shared.key)
}

export function batchTitle(job: ImageJob) {
  const subject = (job.preset?.subject || editablePrompt(job)).trim().replace(/\s+/g, ' ')
  const excerpt = subject.length > 36 ? subject.slice(0, 35) + '…' : subject
  return [job.preset?.definition.name ?? job.modelAlias, excerpt, job.bookTitle || 'Library'].filter(Boolean).join(' · ')
}

export function groupBatches<T extends ImageJob>(jobs: T[]) {
  const groups = new Map<string, T[]>()
  for (const job of jobs) {
    if (!job.batch || job.vnShot || job.chatId) continue
    const key = batchKey(job)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(job)
  }
  for (const group of groups.values()) group.sort((a, b) => a.batch!.position - b.batch!.position)
  return groups
}
