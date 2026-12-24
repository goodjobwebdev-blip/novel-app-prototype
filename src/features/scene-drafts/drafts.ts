import { pruneSceneLinks } from '../images/media-catalog.ts'
import { clearPlayDraft, playCleanupTables } from '../../data/visual-novel-tables.ts'
import { database, saveDocumentContent, touchAncestors, type BookEntity, type StructuralEntity, type SummaryEntity } from '../../data/persistence.ts'

export type DraftKey = { bookId: string; sceneId: string; draftId: string }
export type DraftFormat = 'manuscript' | 'visualNovel'
export type DraftHeader = { id: string; name: string; format?: DraftFormat }
// Legacy text consumers expect a string. A playable draft has no editable text.
export type SceneDraft = DraftHeader & { main: boolean } & (
  | { format?: 'manuscript'; content: string }
  | { format: 'visualNovel'; content: '' }
)
export type DraftAction =
  | { type: 'create'; name: string; fromId?: string; format?: DraftFormat }
  | { type: 'rename'; id: string; name: string }
  | { type: 'promote'; id: string }
  | { type: 'delete'; id: string; expectedPlay?: PlayVersion }

type PlayVersion = { revision: number; headTurnId: string | null }

// A playable draft's content field stays empty even when another tab has
// replaced its ending. Capture just the versions when the draft sheet opens.
export async function capturePlayVersions(scene: StructuralEntity) {
  const versions = new Map<string, PlayVersion>()
  const ids = sceneDrafts(scene).filter(row => !row.main && row.format === 'visualNovel').map(row => row.id)
  if (!ids.length) return versions
  const db = await database()
  const rows = await db.table('vnStates').bulkGet(ids.map(id => [scene.bookId, scene.id, id])) as (PlayVersion | undefined)[]
  rows.forEach((row, i) => {
    if (row) versions.set(ids[i], { revision: row.revision, headTurnId: row.headTurnId })
  })
  return versions
}

type DraftMutation = DraftAction | { type: 'save'; id: string; content: string }
export type DraftMetadata = {
  main: DraftHeader
  alternatives: (DraftHeader & (
    | { format?: 'manuscript'; content: string }
    | { format: 'visualNovel'; content?: never }
  ))[]
  promotedAt?: number
}

const original = { id: 'original', name: 'Original' }

export function sceneDraftKey(scene: StructuralEntity, draftId: string): DraftKey {
  return { bookId: scene.bookId, sceneId: scene.id, draftId }
}

export function draftFormat(draft: DraftHeader): DraftFormat {
  return draft.format ?? 'manuscript'
}

// Keep untagged legacy descriptors intact, including their scene-local IDs.
function header({ id, name, format }: DraftHeader): DraftHeader {
  return format === undefined ? { id, name } : { id, name, format }
}

function readDraft({ id, name, format }: DraftHeader, content: unknown, main: boolean): SceneDraft | null {
  if (typeof id !== 'string' || !id.trim() || typeof name !== 'string' || !name.trim()) return null
  if (format === 'visualNovel') {
    // Never use a serialized playthrough as prose or silently overwrite it.
    if (content !== undefined && content !== '') return null
    return { id, name, format, main, content: '' }
  }
  if ((format !== undefined && format !== 'manuscript') || typeof content !== 'string') return null
  return format === undefined ? { id, name, main, content } : { id, name, format, main, content }
}

export function readDrafts(scene: StructuralEntity): SceneDraft[] | null {
  const metadata = scene.sceneDrafts as DraftMetadata | undefined
  if (metadata !== undefined && (!metadata?.main || !Array.isArray(metadata.alternatives))) return null
  const main = readDraft(metadata?.main ?? original, scene.content ?? '', true)
  if (!main) return null
  const drafts = [main]
  const ids = new Set([main.id])
  for (const alternate of metadata?.alternatives ?? []) {
    const draft = alternate && readDraft(alternate, alternate.content, false)
    if (!draft || ids.has(draft.id)) return null
    drafts.push(draft)
    ids.add(draft.id)
  }
  return drafts
}

export function sceneDrafts(scene: StructuralEntity): SceneDraft[] {
  // A damaged backup must not make the manuscript inaccessible. Refuse to
  // overwrite unreadable draft metadata when a write is requested below.
  const drafts = readDrafts(scene)
  if (drafts) return drafts
  const format = (scene.sceneDrafts as DraftMetadata | undefined)?.main?.format
  const prose = format === undefined || format === 'manuscript'
  return [{ ...original, content: prose && typeof scene.content === 'string' ? scene.content : '', main: true }]
}

// A storage adapter supplies only the selected public history, never raw turns.
export type TranscriptLine =
  | { kind: 'narration' | 'response'; text: string }
  | { kind: 'dialogue'; speakerLabel: string; text: string }
export type PublicTranscript = DraftKey & (
  | { status: 'ready'; lines: readonly TranscriptLine[] }
  | { status: 'unfinished' | 'unavailable' }
)
export type TranscriptReader = (key: DraftKey) => Promise<PublicTranscript>
export type SceneText =
  | { status: 'ready'; key: DraftKey; format: DraftFormat; text: string }
  | { status: 'unfinished'; key: DraftKey; format: 'visualNovel' }
  | { status: 'unavailable'; key?: DraftKey; format?: 'visualNovel' }

// Book consumers always read the main draft. An unavailable or unfinished
// playthrough is a gap in story context, not an empty manuscript.
export async function readSceneText(scene: StructuralEntity, readTranscript?: TranscriptReader): Promise<SceneText> {
  const main = readDrafts(scene)?.[0]
  if (scene.type !== 'scene' || !main) return { status: 'unavailable' }
  const key = sceneDraftKey(scene, main.id)
  if (main.format !== 'visualNovel') return { status: 'ready', key, format: 'manuscript', text: main.content }

  const format = main.format
  const unavailable = { status: 'unavailable', key, format } as const
  const transcript = await readTranscript?.({ ...key })
  if (!transcript || transcript.bookId !== key.bookId || transcript.sceneId !== key.sceneId
    || transcript.draftId !== key.draftId) return unavailable
  if (transcript.status === 'unfinished') return { status: 'unfinished', key, format }
  if (transcript.status !== 'ready' || !Array.isArray(transcript.lines) || !transcript.lines.length) return unavailable

  const lines: string[] = []
  for (const line of transcript.lines) {
    if (!line || typeof line.text !== 'string') return unavailable
    if (line.kind === 'narration') lines.push(line.text)
    else if (line.kind === 'response') lines.push(`Player: ${line.text}`)
    else if (line.kind === 'dialogue' && typeof line.speakerLabel === 'string') lines.push(`${line.speakerLabel}: ${line.text}`)
    else return unavailable
  }
  return { status: 'ready', key, format, text: lines.join('\n\n') }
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
  const cleanup = action.type === 'delete' ? [...playCleanupTables(db), db.table('meta')] : []
  return db.transaction('rw', entities, ...cleanup, async () => {
    const owner = await entities.get(bookId) as BookEntity | undefined
    const current = await entities.get(id) as StructuralEntity | undefined
    if (owner?.type !== 'book' || current?.type !== 'scene' || current.bookId !== bookId
      || current.worldId !== undefined || current.hiddenInBook || current.createdAt !== createdAt) conflict()
    const drafts = readDrafts(current)
    if (!drafts || drafts[0].id !== baseline[0].id || draftFormat(drafts[0]) !== draftFormat(baseline[0])
      || sceneDraftPromotion(current) !== lastPromotion) conflict()

    // Compare the drafts this action uses. Other drafts may have been saved
    // independently since the sheet opened, so always merge into the live row.
    const checked = (draftId: string) => {
      const expected = baseline.find(draft => draft.id === draftId)
      const draft = drafts.find(item => item.id === draftId)
      if (!draft || !expected || draftFormat(draft) !== draftFormat(expected)
        || draft.content !== expected.content || draft.name !== expected.name) conflict()
      return draft
    }

    let publish = false
    if (action.type === 'create') {
      const source = action.fromId === undefined ? undefined : checked(action.fromId)
      if (action.format !== 'visualNovel' && source?.format === 'visualNovel') {
        throw new Error('A Visual Novel cannot be copied into a manuscript. Create a fresh draft instead.')
      }
      const draft = readDraft({
        id: crypto.randomUUID(), name: draftName(action.name), format: action.format,
      }, action.format === 'visualNovel' ? '' : source?.content ?? '', false)
      if (!draft || drafts.some(existing => existing.id === draft.id)) conflict()
      drafts.push(draft)
    } else {
      const target = checked(action.id)
      if (action.type === 'save') {
        if (target.format === 'visualNovel' || typeof action.content !== 'string') conflict()
        if (target.content === action.content) return current
        target.content = action.content
        publish = target.main
      } else if (action.type === 'rename') {
        const name = draftName(action.name)
        if (target.name === name) return current
        target.name = name
      } else if (action.type === 'delete') {
        if (target.main) throw new Error('Make another draft main before deleting this one.')
        if (target.format === 'visualNovel') {
          const version = await db.table('vnStates').get([bookId, id, target.id]) as PlayVersion | undefined
          if (version?.revision !== action.expectedPlay?.revision || version?.headTurnId !== action.expectedPlay?.headTurnId
            || Boolean(version) !== Boolean(action.expectedPlay)) conflict()
          await clearPlayDraft(db, sceneDraftKey(current, target.id))
        } else await pruneSceneLinks(db, bookId, [id], target.id)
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
      if (action.type === 'promote') {
        // Only this transaction may replace a playable main with prose. Both
        // identities and the promotion revision were checked under its lock.
        promotedAt = Math.max(Date.now(), updatedAt + 1)
        saved = { ...current, updatedAt: promotedAt, content: main.content }
        await touchAncestors(db, current.parentId, promotedAt, true)
      } else {
        if (updatedAt > current.updatedAt) await entities.update(id, { updatedAt })
        return await saveDocumentContent(id, main.content, {
          bookId, updatedAt, content: baseline[0].content,
        }) as StructuralEntity
      }
    } else {
      await entities.update(bookId, { updatedAt: Math.max(Date.now(), owner.updatedAt + 1) })
    }
    const sceneDrafts: DraftMetadata = {
      main: header(main),
      alternatives: others.map(({ id, name, format, content }) => {
        if (format === 'visualNovel') return { id, name, format }
        return format === undefined ? { id, name, content } : { id, name, format, content }
      }),
      ...(promotedAt === undefined ? {} : { promotedAt }),
    }
    await entities.update(id, action.type === 'promote'
      ? { sceneDrafts, content: main.content, updatedAt: saved.updatedAt }
      : { sceneDrafts })
    return { ...saved, sceneDrafts }
  })
}

export function changeSceneDrafts(scene: StructuralEntity, action: DraftAction): Promise<StructuralEntity> {
  return writeDrafts(scene, action)
}

export function saveSceneDraft(scene: StructuralEntity, draftId: string, content: string): Promise<StructuralEntity> {
  return writeDrafts(scene, { type: 'save', id: draftId, content })
}
