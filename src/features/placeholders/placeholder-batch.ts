import { orderedBookOutline } from '../../data/outline-order.ts'
import { database, listEntitiesByBook, saveDocumentContent, type StructuralEntity } from '../../data/persistence.ts'
import { planPlaceholderReplacement, type PlaceholderPlan } from './placeholder-book.ts'

/** Recheck the confirmation and save every scene under the same entity-store lock. */
export async function commitPlaceholderPlan(
  plan: PlaceholderPlan,
  isCurrent: () => boolean,
  direction: 'apply' | 'undo' | 'redo' = 'apply',
): Promise<StructuralEntity[]> {
  const { bookId, description, replacement, count } = plan
  const changes = new Map(plan.changes.map(change => [change.sceneId, { ...change }]))
  const conflict = () => new Error('The manuscript changed. Review the placeholders and try again.')
  const checkScope = () => {
    if (!isCurrent()) throw new Error('The active book or editor changed. No placeholders were replaced.')
  }
  if (!changes.size || changes.size !== plan.changes.length) throw conflict()
  checkScope()
  const db = await database()
  return db.transaction('rw', db.table('entities'), async () => {
    checkScope()
    const owner = await db.table('entities').get(bookId)
    if (owner?.type !== 'book') throw conflict()
    const outline = orderedBookOutline(bookId, await listEntitiesByBook(bookId))
    const scenes = new Map(outline.filter(item => item.type === 'scene').map(scene => [scene.id, scene]))
    const writes = Array.from(changes.values(), ({ sceneId, before, after }) => {
      const scene = scenes.get(sceneId)
      const expected = direction === 'undo' ? after : before
      if (!scene || scene.content !== expected) throw conflict()
      return { scene, before, expected, content: direction === 'undo' ? before : after }
    })

    // History replays only the original edits, even if other scenes have since
    // gained matching placeholders. Reconstruct the original input to verify them.
    const source = direction === 'apply' ? outline : [
      ...outline.filter(item => item.type !== 'scene'),
      ...writes.map(({ scene, before }) => ({ ...scene, content: before })),
    ]
    const fresh = planPlaceholderReplacement(bookId, source, description, replacement)
    if (count !== fresh.count || changes.size !== fresh.changes.length || fresh.changes.some(change => {
      const approved = changes.get(change.sceneId)
      return !approved?.draftId || approved.createdAt !== change.createdAt || approved.draftId !== change.draftId ||
        approved.promotedAt !== change.promotedAt || approved.before !== change.before || approved.after !== change.after
    })) throw conflict()

    const saved: StructuralEntity[] = []
    for (const { scene, expected, content } of writes) {
      checkScope()
      const updated = await saveDocumentContent(scene.id, content, { bookId, updatedAt: scene.updatedAt, content: expected })
      saved.push(updated as StructuralEntity)
    }
    checkScope()
    return saved
  })
}
