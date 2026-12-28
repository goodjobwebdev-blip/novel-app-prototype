import type Dexie from 'dexie'
import { database, type ArcEntity, type CodexEntryEntity, type BookEntity } from '../../data/persistence.ts'
import { entityAvailableInBook } from '../worlds/world-service.ts'
import { visibleTimelineOutline } from '../codex/codex-timeline.ts'
import { draftFormat, readDrafts, type DraftFormat } from '../scene-drafts/drafts.ts'
import { readCatalog, writeCatalog, type SceneTarget } from '../images/media-catalog.ts'
import type { GalleryImage, GenerationSource } from '../images/image-generation-types'
import { characterPrompt, cleanIdentity, cleanWardrobe, resolveLook, role, studioCharacter,
  type CastMember, type Identity, type Position, type Wardrobe } from './character.ts'

export type StudioRecord = { bookId: string; entry: CodexEntryEntity; wardrobe: Wardrobe }
const missing = 'Character unavailable in this Book. Remove it or choose another character.'
const conflict = 'The character changed elsewhere. Reopen Studio to review the latest version.'

async function readRecords(db: Dexie, bookId: string, ids: string[]) {
  const entities = db.table('entities')
  const book: BookEntity = await entities.get(bookId)
  const entries = await entities.bulkGet(ids)
  const catalog = await readCatalog(db, bookId)
  const records = entries.map((entry, index): StudioRecord | undefined => {
    if (!studioCharacter(entry) || !entityAvailableInBook(entry, book) || entry.id !== ids[index]) return
    const wardrobe = catalog.wardrobes?.find(row => row.entryId === entry.id) ?? { entryId: entry.id, looks: [] }
    return { bookId, entry, wardrobe }
  })
  return { records, catalog }
}

async function positions(db: Dexie, bookId: string, target?: SceneTarget, format: DraftFormat = 'manuscript') {
  const rows: ArcEntity[] = await db.table('entities').where('bookId').equals(bookId)
    .filter(row => ['act','chapter','scene'].includes(row.type) || row.settingsType === 'context-book').toArray()
  const { outline, limited } = visibleTimelineOutline(bookId, rows, {
    currentSceneId: target?.sceneId, asOf: format === 'visualNovel',
  })
  const titles = new Map(outline.map(row => [row.id, row.title]))
  const scenes: Position[] = outline.flatMap(row => {
    if (row.type !== 'scene' || row.worldId) return []
    // Earlier scenes of either format can start a timeline Look. A reader
    // target itself must be a playable draft, never its manuscript sibling.
    const drafts = readDrafts(row)?.filter(draft =>
      (format === 'visualNovel' && row.id !== target?.sceneId) || draftFormat(draft) === format)
    if (!drafts?.length) return []
    return [{ id: row.id, title: [titles.get(row.parentId), row.title].filter(Boolean).join(' · '),
      drafts: drafts.map(({ id, name }) => ({ id, name })) }]
  })
  return { scenes, limited }
}

// A separate text projection keeps the manuscript and artwork pickers scoped
// as before. Neither other Looks nor any image links leave this read.
export async function readerAppearance(bookId: string, entryId: string, target: SceneTarget) {
  const db: Dexie = await database()
  return db.transaction('r', ['entities', 'meta'], async () => {
    const { records: [record] } = await readRecords(db, bookId, [entryId])
    if (!record) return
    const { scenes } = await positions(db, bookId, target, 'visualNovel')
    if (!scenes.some(scene => scene.id === target.sceneId && scene.drafts.some(d => d.id === target.draftId))) return
    const { look, issue } = resolveLook(record.wardrobe, scenes, target)
    if (issue) return { ambiguous: true } as const
    return {
      ambiguous: false, name: look?.name, description: look?.description,
      identity: { ...record.entry.visualIdentity, ...look?.changes },
    } as const
  })
}

export async function studioData(bookId: string, entryId: string, target?: SceneTarget) {
  const db: Dexie = await database()
  return db.transaction('r', ['entities', 'meta'], async () => {
    const { records: [record] } = await readRecords(db, bookId, [entryId])
    if (!record) throw new Error(missing)
    const { scenes, limited } = await positions(db, bookId, target)
    if (target && !scenes.some(row => row.id === target.sceneId && row.drafts.some(d => d.id === target.draftId))) {
      throw new Error('Review the manuscript position before choosing an appearance.')
    }
    return { ...record, scenes, limited }
  })
}

export async function updateStudio(before: StudioRecord, update: { identity: Identity } | { wardrobe: Wardrobe }) {
  const { bookId, entry } = before
  const db: Dexie = await database()
  await db.transaction('rw', ['entities', 'meta', 'visualReferences', 'illustrations', 'galleryImages'], async () => {
    const { records: [current], catalog } = await readRecords(db, bookId, [entry.id])
    if (!current || current.entry.bookId !== entry.bookId || current.entry.createdAt !== entry.createdAt) throw new Error(missing)
    const table = db.table('entities')
    const owner = 'identity' in update ? entry.bookId : bookId
    const now = Math.max(Date.now(), current.entry.updatedAt + 1, (await table.get(owner)).updatedAt + 1)
    if ('identity' in update) {
      if (JSON.stringify(current.entry.visualIdentity) !== JSON.stringify(entry.visualIdentity)) throw new Error(conflict)
      await table.update(entry.id, { visualIdentity: cleanIdentity(update.identity), updatedAt: now })
    } else {
      if (JSON.stringify(current.wardrobe) !== JSON.stringify(before.wardrobe) || update.wardrobe.entryId !== entry.id) throw new Error(conflict)
      const next = cleanWardrobe(update.wardrobe)
      const changed = next.looks.filter(item => !current.wardrobe.looks.some(old => old.id === item.id && JSON.stringify(old) === JSON.stringify(item)))
      const refs = new Set<string>(await db.table('visualReferences').where('entryId').equals(entry.id).primaryKeys() as string[])
      if (current.entry.primaryImageId) refs.add('codex:' + current.entry.primaryImageId)
      const scenes = changed.some(item => item.anchor) ? (await positions(db, bookId)).scenes : []
      for (const item of changed) {
        const point = item.anchor
        if (point && !scenes.some(scene => scene.id === point.sceneId && (!point.draftId || scene.drafts.some(d => d.id === point.draftId)))) {
          throw new Error('Choose a new timeline position or clear the missing anchor.')
        }
        if (item.references.some(id => !refs.has(id))) throw new Error('Remove missing references before saving.')
        const gallery = new Set(item.artwork)
        if (item.preview && !refs.has(item.preview)) gallery.add(item.preview)
        const rows: (GalleryImage | undefined)[] = await db.table('galleryImages').bulkGet([...gallery])
        if (rows.some(row => !row?.kept || row.bookId !== bookId || row.kind === 'video')) {
          throw new Error('A saved still is missing. Remove its link before saving.')
        }
      }
      catalog.wardrobes = [...(catalog.wardrobes ?? []).filter(row => row.entryId !== entry.id), ...(next.looks.length ? [next] : [])]
      await writeCatalog(db, bookId, catalog)
    }
    await table.update(owner, { updatedAt: now })
  })
}

export type CastCheck = { members: CastMember[]; text: string[] }
export async function readCast(db: Dexie, bookId: string, members: CastMember[], target?: SceneTarget) {
  const ids = members.map(row => row.entryId)
  if (new Set(ids).size !== ids.length) throw new Error('Choose each character once.')
  const { records } = await readRecords(db, bookId, ids)
  const anchored = records.some((record, i) => record?.wardrobe.looks.some(item => item.id === members[i].lookId && item.anchor))
  const { scenes, limited } = target || anchored ? await positions(db, bookId, target) : { scenes: [], limited: false }
  const placed = !target || scenes.some(row => row.id === target.sceneId && row.drafts.some(d => d.id === target.draftId))
  return members.map((member, index) => {
    const record = records[index]
    const resolved = record && placed && resolveLook(record.wardrobe, scenes, target, member.lookId, limited)
    const issue = !record ? missing : !resolved ? 'Review the selected scene.' : resolved.issue
    return { member, issue, entry: record?.entry, look: resolved && !issue ? resolved.look : undefined }
  })
}
export type Cast = Awaited<ReturnType<typeof readCast>>
export function castText(cast: Cast, sources: GenerationSource[]) {
  return cast.map(({ entry, member, look, issue }) => {
    if (!entry || issue) throw new Error(issue || missing)
    const inputs = sources.flatMap((source, i) => source.codex?.entryId === member.entryId
      ? [String(i + 1) + ' (' + role(source.codex.slot) + ')'] : [])
    return characterPrompt(entry, member, look, inputs)
  })
}

// Called inside the same transaction as the queue insert, never on a retry.
export async function verifyCast(db: Dexie, bookId: string, check: CastCheck, target: SceneTarget | undefined, sources: GenerationSource[]) {
  const cast = await readCast(db, bookId, check.members, target)
  if (JSON.stringify(castText(cast, sources)) !== JSON.stringify(check.text)) throw new Error(conflict)
}
