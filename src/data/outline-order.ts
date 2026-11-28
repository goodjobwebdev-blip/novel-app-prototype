import type { ArcEntity, StructuralEntity } from './persistence'

export function sceneDisplayTitle(scene: StructuralEntity): string {
  return scene.title === 'Untitled Scene' && scene.planDescription ? scene.planDescription : scene.title
}

/** Use the same reading order as the visible outline, with Acts before standalone Chapters. */
export function orderedBookOutline(bookId: string, entities: ArcEntity[]): StructuralEntity[] {
  const children = new Map<string, StructuralEntity[]>()
  for (const item of entities) {
    if (item.bookId !== bookId || item.hiddenInBook || !['act', 'chapter', 'scene'].includes(item.type)) continue
    const entity = item as StructuralEntity
    const siblings = children.get(entity.parentId)
    if (siblings) siblings.push(entity)
    else children.set(entity.parentId, [entity])
  }
  const outline: StructuralEntity[] = []
  const seen = new Set<string>()
  function visit(parentId: string) {
    if (seen.has(parentId)) return
    seen.add(parentId)
    const siblings = children.get(parentId) ?? []
    siblings.sort((a, b) => Number(b.type === 'act') - Number(a.type === 'act')
      || a.order - b.order || a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    for (const child of siblings) {
      outline.push(child)
      if (child.type !== 'scene') visit(child.id)
    }
  }
  visit(bookId)
  return outline
}

export function orderedBookChapters(bookId: string, entities: StructuralEntity[]): StructuralEntity[] {
  return orderedBookOutline(bookId, entities).filter(item => item.type === 'chapter')
}
