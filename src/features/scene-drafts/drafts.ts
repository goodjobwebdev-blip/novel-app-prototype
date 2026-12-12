import { database, saveDocumentContent, type BookEntity, type StructuralEntity, type SummaryEntity } from '../../data/persistence.ts'

export type SceneDraft = { id: string; name: string; content: string; main: boolean }
export type DraftAction =
  | { type: 'create'; name: string; fromId?: string }
  | { type: 'rename'; id: string; name: string }
  | { type: 'delete' | 'promote'; id: string }

type DraftMutation = DraftAction | { type: 'save'; id: string; content: string }
export type DraftMetadata = {
  main: Pick<SceneDraft, 'id' | 'name'>
  alternatives: Omit<SceneDraft, 'main'>[]
  promotedAt?: number
}

const original = { id: 'original', name: 'Original' }

// Keep the main text in one place. Manuscript export, previous-scene context,
// summaries and ordinary document edits all continue to use scene.content.
function readDrafts(scene: StructuralEntity): SceneDraft[] | null {
  const metadata = scene.sceneDrafts as DraftMetadata | undefined
  if (metadata !== undefined && (!metadata?.main || !Array.isArray(metadata.alternatives))) return null
  const { id, name } = metadata?.main ?? original
  const drafts = [{ id, name, content: scene.content ?? '', main: true }]
  for (const draft of metadata?.alternatives ?? []) {
    if (!draft || typeof draft.content !== 'string') return null
    drafts.push({ id: draft.id, name: draft.name, content: draft.content, main: false })
  }
  const ids = new Set<string>()
  for (const draft of drafts) {
    if (typeof draft.id !== 'string' || !draft.id.trim() || ids.has(draft.id)
      || typeof draft.name !== 'string' || !draft.name.trim()) return null
    ids.add(draft.id)
  }
  return drafts
}

export function sceneDrafts(scene: StructuralEntity): SceneDraft[] {
  // A damaged backup must not make the manuscript inaccessible. Refuse to
  // overwrite unreadable draft metadata when a write is requested below.
  return readDrafts(scene) ?? [{ ...original, content: scene.content ?? '', main: true }]
}

export function sceneDraftPromotion(scene: StructuralEntity): number | undefined {
  const revision = (scene.sceneDrafts as DraftMetadata | undefined)?.promotedAt
  return Number.isSafeInteger(revision) ? revision : undefined
}

function conflict(): never {
  throw Object.assign(new Error('This scene or draft changed. Reopen it before saving.'), { code: 'DOCUMENT_CONFLICT' })
}

function draftName(name: string) {
  if (!name.trim()) throw new Error('Enter a draft name.')
  return name.trim()
}

async function writeDrafts(scene: StructuralEntity, action: DraftMutation): Promise<StructuralEntity> {
  const { id, bookId, createdAt } = scene
  const baseline = readDrafts(scene)
  const lastPromotion = sceneDraftPromotion(scene)
  if (scene.type !== 'scene' || !baseline) conflict()
  const db = await database()
  const entities = db.table('entities')
  return db.transaction('rw', entities, async () => {
    const owner = await entities.get(bookId) as BookEntity | undefined
    const current = await entities.get(id) as StructuralEntity | undefined
    if (owner?.type !== 'book' || current?.type !== 'scene' || current.bookId !== bookId
      || current.worldId !== undefined || current.hiddenInBook || current.createdAt !== createdAt) conflict()
    const drafts = readDrafts(current)
    if (!drafts || drafts[0].id !== baseline[0].id || sceneDraftPromotion(current) !== lastPromotion) conflict()

    // Compare the drafts this action uses. Other drafts may have been saved
    // independently since the sheet opened, so always merge into the live row.
    const checked = (draftId: string) => {
      const expected = baseline.find(draft => draft.id === draftId)
      const draft = drafts.find(item => item.id === draftId)
      if (!draft || !expected || draft.content !== expected.content || draft.name !== expected.name) conflict()
      return draft
    }

    let publish = false
    if (action.type === 'create') {
      const content = action.fromId === undefined ? '' : checked(action.fromId).content
      drafts.push({ id: crypto.randomUUID(), name: draftName(action.name), content, main: false })
    } else {
      const target = checked(action.id)
      if (action.type === 'save') {
        if (target.content === action.content) return current
        target.content = action.content
        publish = target.main
      } else if (action.type === 'rename') {
        const name = draftName(action.name)
        if (target.name === name) return current
        target.name = name
      } else if (action.type === 'delete') {
        if (target.main) throw new Error('Make another draft main before deleting this one.')
        drafts.splice(drafts.indexOf(target), 1)
      } else {
        if (target.main) return current
        checked(drafts[0].id).main = false
        drafts.splice(drafts.indexOf(target), 1)
        target.main = true
        drafts.unshift(target)
        publish = true
      }
    }

    const [main, ...others] = drafts
    let saved = current
    let promotedAt = lastPromotion
    if (publish) {
      let updatedAt = Math.max(current.updatedAt, lastPromotion ?? 0)
      if (action.type === 'promote') {
        // A sibling may have pushed an ancestor summary ahead of the clock.
        // Advance the document save's revision past every superseded summary.
        const chapter = await entities.get(current.parentId) as StructuralEntity | undefined
        const sources = [id, current.parentId]
        if (chapter?.parentId && chapter.parentId !== bookId) sources.push(chapter.parentId)
        const summaries = await entities.bulkGet(sources.map(source => `summary-${source}`)) as (SummaryEntity | undefined)[]
        for (const summary of summaries) {
          const revision = summary?.summarizedSourceRevision
          if (summary?.type === 'summary' && summary.bookId === bookId && typeof revision === 'number' && Number.isSafeInteger(revision)) {
            updatedAt = Math.max(updatedAt, revision)
          }
        }
      }
      if (updatedAt > current.updatedAt) await entities.update(id, { updatedAt })
      // The nested document save shares this transaction, including ancestor
      // updates. A failed promotion cannot leave a half-switched manuscript.
      saved = await saveDocumentContent(id, main.content, {
        bookId, updatedAt, content: baseline[0].content,
      }) as StructuralEntity
      if (action.type === 'promote') promotedAt = saved.updatedAt
    }
    if (!publish || saved.updatedAt <= owner.updatedAt) {
      await entities.update(bookId, { updatedAt: Math.max(Date.now(), owner.updatedAt + 1) })
    }
    if (publish && action.type === 'save') return saved
    const sceneDrafts: DraftMetadata = {
      main: { id: main.id, name: main.name },
      alternatives: others.map(({ id, name, content }) => ({ id, name, content })),
      ...(promotedAt === undefined ? {} : { promotedAt }),
    }
    await entities.update(id, { sceneDrafts })
    return { ...saved, sceneDrafts }
  })
}

export function changeSceneDrafts(scene: StructuralEntity, action: DraftAction): Promise<StructuralEntity> {
  return writeDrafts(scene, action)
}

export function saveSceneDraft(scene: StructuralEntity, draftId: string, content: string): Promise<StructuralEntity> {
  return writeDrafts(scene, { type: 'save', id: draftId, content })
}
