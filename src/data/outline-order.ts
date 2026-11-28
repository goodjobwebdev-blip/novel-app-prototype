import type { StructuralEntity } from './persistence'

export function sceneDisplayTitle(scene: StructuralEntity): string {
  return scene.title === 'Untitled Scene' && scene.planDescription ? scene.planDescription : scene.title
}

/** The outline lists acts first, then chapters attached directly to the book. */
export function orderedBookChapters(bookId: string, entities: StructuralEntity[]): StructuralEntity[] {
  const acts: StructuralEntity[] = []
  const chaptersByParent = new Map<string, StructuralEntity[]>()
  for (const entity of entities) {
    if (entity.bookId !== bookId) continue
    if (entity.type === 'act' && entity.parentId === bookId) acts.push(entity)
    if (entity.type === 'chapter') {
      const siblings = chaptersByParent.get(entity.parentId)
      if (siblings) siblings.push(entity)
      else chaptersByParent.set(entity.parentId, [entity])
    }
  }
  const byOrder = (left: StructuralEntity, right: StructuralEntity) => left.order - right.order
  return [...acts.sort(byOrder).map(act => act.id), bookId]
    .flatMap(parentId => (chaptersByParent.get(parentId) ?? []).sort(byOrder))
}
