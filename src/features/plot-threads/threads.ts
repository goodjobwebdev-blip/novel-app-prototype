import type { BookEntity, StructuralEntity } from '../../data/persistence'
import type { PlanChapter } from '../book-plan/book-plan'

export const threadStatuses = ['Active', 'Unresolved', 'Resolved', 'Paused', 'Abandoned'] as const
export type ThreadStatus = typeof threadStatuses[number]
export type PlotThread = { id: string; name: string; color: string; description: string; status: ThreadStatus }
export type ThreadLink = { threadId: string; note: string }
export type ThreadEvent = { scene: StructuralEntity; chapterLabel: string; chapterNumber: number; note: string }
export type ThreadTimeline = { thread: PlotThread; events: ThreadEvent[]; gap: number; overdue: boolean }

export function isThreadColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
}

export function isThreadStatus(value: unknown): value is ThreadStatus {
  return threadStatuses.some(status => status === value)
}

function uniqueId(seen: Set<string>, value: unknown) {
  if (typeof value !== 'string') return false
  const id = value.trim()
  if (!id || seen.has(id)) return false
  seen.add(id)
  return true
}

// Check raw records before importing or writing. The tolerant readers below
// deliberately hide duplicates and provide defaults for damaged fields.
type StoredThread = Omit<PlotThread, 'description'> & { description?: string }
type StoredLink = { threadId: string; note?: string }

export function isThreadCatalog(value: unknown): value is StoredThread[] {
  if (!Array.isArray(value)) return false
  const seen = new Set<string>()
  for (const row of value) {
    if (!uniqueId(seen, row?.id) || typeof row.name !== 'string' || !row.name.trim()
      || !isThreadColor(row.color) || !isThreadStatus(row.status)
      || (row.description !== undefined && typeof row.description !== 'string')) return false
  }
  return true
}

export function isThreadLinks(value: unknown): value is StoredLink[] {
  if (!Array.isArray(value)) return false
  const seen = new Set<string>()
  // Keep missing references and their notes available for recovery in Book Plan.
  for (const row of value) {
    if (!uniqueId(seen, row?.threadId) || (row.note !== undefined && typeof row.note !== 'string')) return false
  }
  return true
}

export function readThreads(book: BookEntity): PlotThread[] {
  const result: PlotThread[] = []
  if (!Array.isArray(book.plotThreads)) return result
  const seen = new Set<string>()
  for (const row of book.plotThreads) {
    if (!row || typeof row.id !== 'string' || typeof row.name !== 'string') continue
    const id = row.id.trim(), name = row.name.trim()
    if (!id || !name || seen.has(id)) continue
    seen.add(id)
    result.push({
      id, name,
      color: isThreadColor(row.color) ? row.color : '#c6a86b',
      status: isThreadStatus(row.status) ? row.status : 'Active',
      description: typeof row.description === 'string' ? row.description : '',
    })
  }
  return result
}

export function readThreadLinks(scene: StructuralEntity): ThreadLink[] {
  const result: ThreadLink[] = []
  if (scene.type !== 'scene' || !Array.isArray(scene.plotThreadLinks)) return result
  const seen = new Set<string>()
  for (const row of scene.plotThreadLinks) {
    if (!row || typeof row.threadId !== 'string') continue
    const threadId = row.threadId.trim()
    if (!threadId || seen.has(threadId)) continue
    seen.add(threadId)
    result.push({ threadId, note: typeof row.note === 'string' ? row.note : '' })
  }
  return result
}

export function matchesThreads(scene: StructuralEntity, ids: readonly string[]): boolean {
  return !ids.length || readThreadLinks(scene).some(link => ids.includes(link.threadId))
}

// Use the full plan so filtering never changes chapter numbers or hides a gap.
// Links belong to scenes and follow them when a scene or its chapter moves.
export function buildThreadTimelines(threads: PlotThread[], chapters: PlanChapter[]): ThreadTimeline[] {
  const timelines: ThreadTimeline[] = threads.map(thread => ({ thread, events: [], gap: 0, overdue: false }))
  const byId = new Map(timelines.map(timeline => [timeline.thread.id, timeline]))
  for (const { chapterNumber, chapterLabel, scenes } of chapters) {
    for (const { scene } of scenes) {
      for (const { threadId, note } of readThreadLinks(scene)) {
        byId.get(threadId)?.events.push({ scene, chapterNumber, chapterLabel, note })
      }
    }
  }
  const lastChapter = chapters.at(-1)?.chapterNumber ?? 0
  for (const timeline of timelines) {
    const last = timeline.events.at(-1)
    if (!last) continue
    timeline.gap = lastChapter - last.chapterNumber
    timeline.overdue = timeline.thread.status === 'Unresolved' && timeline.gap >= 3
  }
  return timelines
}
