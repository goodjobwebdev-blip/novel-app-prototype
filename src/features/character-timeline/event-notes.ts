import type { Table } from 'dexie'
import { database, saveOutlinePlan, type ArcEntity, type BookEntity, type CodexEntryEntity, type StructuralEntity } from '../../data/persistence.ts'
import { buildBookPlan } from '../book-plan/book-plan.ts'
import { isPlannerCharacter } from '../book-plan/plan-character.ts'
import { entityAvailableInBook } from '../worlds/world-service.ts'
import { isEventNotes } from './event-note-data.ts'

export { readEventNote } from './event-note-data.ts'

// Recheck the event under the same lock as the write. Only the selected scene
// and its ancestors are needed for Book Plan to re-evaluate the association.
async function currentEvent(
  entities: Table<ArcEntity, string>, bookId: string, sceneId: string, entryId: string,
  checkpointId?: string, expectedSceneCreatedAt?: number,
) {
  const [book, scene, entry] = await entities.bulkGet([bookId, sceneId, entryId]) as [BookEntity, StructuralEntity, CodexEntryEntity]
  if (book?.type !== 'book' || scene?.type !== 'scene' || scene.bookId !== bookId || scene.worldId !== undefined
    || (expectedSceneCreatedAt !== undefined && scene.createdAt !== expectedSceneCreatedAt)
    || entry?.type !== 'codexEntry' || !isPlannerCharacter(entry) || !entityAvailableInBook(entry, book)
    || (entry.worldId && (await entities.get(entry.worldId))?.type !== 'world')) {
    throw new Error('This event is no longer available in this book.')
  }
  const chapter = await entities.get(scene.parentId) as StructuralEntity | undefined
  if (chapter?.type !== 'chapter' || chapter.worldId) throw new Error('The chapter is no longer available.')
  const outline = [chapter, scene]
  if (chapter.parentId !== bookId) {
    const act = await entities.get(chapter.parentId) as StructuralEntity | undefined
    if (act?.type !== 'act' || act.worldId) throw new Error('The act is no longer available.')
    outline.push(act)
  }
  // An active local entry of any type can reserve a World character's trigger.
  const entries = [entry]
  if (entry.worldId && checkpointId === undefined) {
    const locals = await entities.where('bookId').equals(bookId).filter(row => row.type === 'codexEntry').toArray() as CodexEntryEntity[]
    entries.push(...locals)
  }
  const planned = buildBookPlan(bookId, outline, entries, entryId)[0]?.scenes[0]
  const appearance = planned?.characters.find(link => link.entry.id === entryId)
  const checkpoint = entry.checkpoints?.find(point => point.id === checkpointId && point.sceneId === sceneId && point.anchorBookId === bookId)
  if (!planned || !(checkpointId === undefined ? appearance : checkpoint)) {
    throw new Error('This event changed. Reopen the timeline to review it.')
  }
  return { book, scene, appearance }
}

export async function hideAppearance(bookId: string, sceneId: string, entryId: string, expectedSceneCreatedAt?: number): Promise<StructuralEntity> {
  const db = await database()
  const entities = db.table('entities')
  return db.transaction('rw', entities, async () => {
    const { scene, appearance } = await currentEvent(entities, bookId, sceneId, entryId, undefined, expectedSceneCreatedAt)
    if (appearance?.source === 'manual') throw new Error('Remove manual character assignments in Book Plan.')
    return saveOutlinePlan(bookId, sceneId, { planDismissedCharacterIds: [...(scene.planDismissedCharacterIds ?? []), entryId] }, scene)
  })
}

export async function saveEventNote(
  bookId: string, sceneId: string, entryId: string, checkpointId: string | undefined,
  text: string, expected: string, expectedSceneCreatedAt?: number,
): Promise<StructuralEntity> {
  const db = await database()
  const entities = db.table('entities')
  return db.transaction('rw', entities, async () => {
    const { book, scene } = await currentEvent(entities, bookId, sceneId, entryId, checkpointId, expectedSceneCreatedAt)
    const { characterEventNotes: stored = [] } = scene
    if (!isEventNotes(stored)) throw new Error('Invalid event notes. The original notes were preserved.')
    const index = stored.findIndex(note => note.entryId === entryId && note.checkpointId === checkpointId)
    const previous = stored[index]?.text ?? ''
    if (previous === text) return scene
    if (previous !== expected) throw new Error('This note changed in another editor. Reopen the timeline to review it.')

    const characterEventNotes = [...stored]
    if (text.trim()) {
      const next = { entryId, ...(checkpointId === undefined ? {} : { checkpointId }), text }
      characterEventNotes[index < 0 ? stored.length : index] = next
    } else if (index >= 0) characterEventNotes.splice(index, 1)
    else return scene
    // As with Book Plan, only advance the book revision. Prose and summaries
    // keep the same source revision, including during simultaneous edits.
    await entities.update(sceneId, { characterEventNotes })
    await entities.update(bookId, { updatedAt: Math.max(Date.now(), book.updatedAt + 1) })
    return { ...scene, characterEventNotes }
  })
}
