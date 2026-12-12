import { database, updateEntityAtomically, type BookEntity, type StructuralEntity } from '../../data/persistence.ts'
import {
  isThreadCatalog, isThreadColor, isThreadLinks, isThreadStatus, readThreadLinks, readThreads, type PlotThread, type ThreadLink,
} from './threads.ts'

function checkedThread(thread: PlotThread): PlotThread {
  if (typeof thread?.id !== 'string' || !thread.id.trim()) throw new Error('Invalid plot thread ID.')
  if (typeof thread.name !== 'string' || !thread.name.trim()) throw new Error('Enter a thread name.')
  if (!isThreadColor(thread.color)) throw new Error('Choose a valid thread color.')
  if (!isThreadStatus(thread.status)) throw new Error('Choose a valid thread status.')
  if (typeof thread.description !== 'string') throw new Error('Invalid thread description.')
  return {
    id: thread.id.trim(), name: thread.name.trim(), color: thread.color,
    description: thread.description, status: thread.status,
  }
}

function sameThread(a: PlotThread, b: PlotThread) {
  return a.id === b.id && a.name === b.name && a.description === b.description && a.color === b.color && a.status === b.status
}

function catalog(book: BookEntity) {
  const { plotThreads: stored = [] } = book
  // Display tolerates damaged imports. Writes need unambiguous IDs to avoid
  // dropping records or attaching a scene to the wrong thread.
  if (!isThreadCatalog(stored)) throw new Error('Invalid stored plot threads. The original data was preserved.')
  return { threads: readThreads(book), stored }
}

export async function savePlotThread(bookId: string, thread: PlotThread, previous?: PlotThread): Promise<BookEntity> {
  const next = checkedThread(thread)
  const expected = previous && checkedThread(previous)
  return updateEntityAtomically<BookEntity>(bookId, book => {
    if (book.type !== 'book') throw new Error('This book is no longer available.')
    const { threads, stored } = catalog(book)
    const index = threads.findIndex(item => item.id === next.id)
    if (expected ? index < 0 || !sameThread(threads[index], expected) : index >= 0) {
      throw new Error('This thread changed in another editor. Reopen Threads to review the latest version.')
    }
    if (expected && sameThread(expected, next)) return book
    const plotThreads = [...stored]
    if (index < 0) plotThreads.push(next)
    else plotThreads[index] = next
    return { ...book, plotThreads, updatedAt: Math.max(Date.now(), book.updatedAt + 1) }
  })
}

function checkedLinks(links: ThreadLink[]) {
  if (!Array.isArray(links)) throw new Error('Invalid scene thread links.')
  const seen = new Set<string>()
  return Array.from(links, link => {
    if (typeof link?.threadId !== 'string' || !link.threadId.trim() || typeof link.note !== 'string') {
      throw new Error('Invalid scene thread link.')
    }
    const threadId = link.threadId.trim()
    if (seen.has(threadId)) throw new Error('A thread can only be linked once per scene.')
    seen.add(threadId)
    return { threadId, note: link.note }
  })
}

function sameLinks(a: ThreadLink[], b: ThreadLink[]) {
  return a.length === b.length && a.every((link, index) => link.threadId === b[index].threadId && link.note === b[index].note)
}

export async function saveThreadLinks(scene: StructuralEntity, links: ThreadLink[]): Promise<StructuralEntity> {
  if (scene.type !== 'scene') throw new Error('Threads can only be linked to scenes.')
  const { id, bookId, createdAt } = scene
  const baseline = readThreadLinks(scene)
  const plotThreadLinks = checkedLinks(links)
  const db = await database()
  const entities = db.table('entities')
  return db.transaction('rw', entities, async () => {
    const owner = await entities.get(bookId) as BookEntity | undefined
    const current = await entities.get(id) as StructuralEntity | undefined
    if (owner?.type !== 'book' || current?.type !== 'scene' || current.bookId !== bookId
      || current.worldId !== undefined || current.hiddenInBook || current.createdAt !== createdAt) {
      throw new Error('This scene is no longer available in this book.')
    }
    const ids = new Set(catalog(owner).threads.map(thread => thread.id))
    const { plotThreadLinks: stored = [] } = current
    if (!isThreadLinks(stored)) throw new Error('Invalid stored scene thread links. The original notes were preserved.')
    const latest = readThreadLinks(current)
    if (sameLinks(latest, plotThreadLinks)) return current
    if (!sameLinks(latest, baseline)) {
      throw new Error('Scene threads changed in another editor. Reopen the scene plan to review the latest version.')
    }
    // Keep imported links to missing threads intact until explicitly removed.
    // Never create a dangling link or overwrite a missing thread's note.
    const byId = new Map(latest.map((link, index) => [link.threadId, index]))
    const saved = plotThreadLinks.map(link => {
      const index = byId.get(link.threadId)
      if (index !== undefined && latest[index].note === link.note) return stored[index]
      if (!ids.has(link.threadId)) throw new Error('A selected thread is no longer available in this book.')
      return link
    })
    // A planning edit changes neither the manuscript revision nor its summary.
    await entities.update(id, { plotThreadLinks: saved })
    await entities.update(bookId, { updatedAt: Math.max(Date.now(), owner.updatedAt + 1) })
    return { ...current, plotThreadLinks: saved }
  })
}
