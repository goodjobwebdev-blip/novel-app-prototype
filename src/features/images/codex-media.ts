import { referenceDigest } from './novelai-fit.ts'
import type Dexie from 'dexie'
import { database, getIllustration, isCodexEntryArchived, listEntitiesByBook, type CodexEntryEntity } from '../../data/persistence.ts'
import { entityAvailableInBook } from '../worlds/world-service.ts'
import { readReferences } from '../codex/visual-reference-service.ts'
import { studioCharacter } from '../studio/character.ts'
import { assertImageFile, prepareIllustrationPixels } from './illustration-image.ts'
import type { GenerationSource } from './image-generation-types'

export type CodexStill = {
  id: string
  name: string
  entryId: string
  owner: string
  slot?: string
  preferred?: boolean
  updatedAt: number
  image: Blob
  thumbnail: Blob
  width: number
  height: number
}

export async function visibleEntries(bookId: string, withArt = true) {
  const db: Dexie = await database()
  const entries = (await listEntitiesByBook(bookId, 'codexEntry') as CodexEntryEntity[])
    .filter(row => !isCodexEntryArchived(row))
  const occupied = withArt ? new Set(await db.table('visualReferences').where('entryId').anyOf(entries.map(row => row.id)).uniqueKeys()) : undefined
  return entries.filter(row => !occupied || row.primaryImageId || occupied.has(row.id))
    .sort((a, b) => a.title.localeCompare(b.title))
}

export async function entryArtwork(bookId: string, entry: CodexEntryEntity) {
  const [state, cover] = await Promise.all([readReferences(bookId, entry.id), getIllustration(entry.id)])
  if (state.archived || state.bookId !== entry.bookId) throw new Error('This entry is no longer available.')
  const base = { owner: entry.bookId, entryId: entry.id }
  const choices: CodexStill[] = []
  if (cover && cover.id === entry.primaryImageId && cover.bookId === entry.bookId) {
    choices.push({ ...base, id: 'codex:' + cover.id, name: entry.title + ' · Cover',
      updatedAt: cover.updatedAt, image: cover.image, thumbnail: cover.thumbnail, width: cover.width, height: cover.height })
  }
  for (const slot of state.slots) {
    const rows = state.images.filter(item => item.slotId === slot.slotId && item.bookId === entry.bookId)
    for (const row of rows.sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.createdAt - b.createdAt)) {
      choices.push({ ...base, id: row.id, name: entry.title + ' · ' + slot.name + ' · ' + row.name,
        slot: slot.slotId, preferred: row.isDefault, updatedAt: row.updatedAt, image: row.image, thumbnail: row.thumbnail, width: row.width, height: row.height })
    }
  }
  return choices
}

export async function codexSource(item: CodexStill): Promise<GenerationSource> {
  // Same metadata-free rendering as Visual Novel, always from the original.
  const pixels = await prepareIllustrationPixels(item.image)
  const { entryId, owner, slot, updatedAt } = item
  const mime = await assertImageFile(pixels.image)
  return { id: item.id, name: item.name, mime, data: pixels.image, originalDigest: await referenceDigest(item.image),
    width: pixels.width, height: pixels.height, codex: { entryId, owner, slot, updatedAt } }
}

// Device-wide Gallery includes ordinary stills across Books. A live Codex
// cover still needs its entry, including the current Book's World visibility.
export async function eligibleCovers(ids: string[], bookId?: string, charactersOnly = false) {
  const db: Dexie = await database()
  const entities = db.table('entities')
  const book = bookId ? await entities.get(bookId) : undefined
  const entries = await entities.bulkGet(ids)
  return new Set(entries.filter(row => row?.type === 'codexEntry' && !isCodexEntryArchived(row) && (!charactersOnly || studioCharacter(row)) &&
    (!row.worldId || !bookId || entityAvailableInBook(row, book))).map(row => 'codex:' + row.primaryImageId))
}

// Run under the queue transaction. NovelAI also checks the original artwork
// before each paid submission, including an explicitly approved retry.
export async function checkSelectedSources(db: Dexie, bookId: string | undefined,
  sources: Pick<GenerationSource, 'id' | 'name' | 'codex' | 'gallery'>[],
  inspectOriginal?: (image: Blob, entry?: CodexEntryEntity) => Promise<void>) {
  const entities = db.table('entities')
  const book = bookId && await entities.get(bookId)
  for (const source of sources) {
    const stale = () => { throw new Error('“' + (source.name || 'Reference') + '” changed or is unavailable. Replace or remove it before generating.') }
    const identity = source.codex
    if (identity) {
      const entry = await entities.get(identity.entryId)
      if (!book || entry?.type !== 'codexEntry' || entry.bookId !== identity.owner || isCodexEntryArchived(entry) || !entityAvailableInBook(entry, book)) stale()
      const row = identity.slot ? await db.table('visualReferences').get(source.id) : await db.table('illustrations').get(source.id.slice(6))
      if (!row || row.bookId !== identity.owner || row.entryId !== identity.entryId || row.updatedAt !== identity.updatedAt ||
        (identity.slot ? row.slotId !== identity.slot : entry.primaryImageId !== row.id)) stale()
      await inspectOriginal?.(row.image, entry)
    } else if (source.gallery) {
      const cover = source.id.startsWith('codex:')
      const row = cover ? await db.table('illustrations').get(source.id.slice(6)) : await db.table('galleryImages').get(source.id)
      if (!row || row.bookId !== source.gallery.owner || row.createdAt !== source.gallery.createdAt ||
        (!cover && (!row.kept || row.kind === 'video'))) stale()
      const entry = cover ? await entities.get(row.entryId) : undefined
      if (cover) {
        if (!entry || entry.primaryImageId !== row.id || isCodexEntryArchived(entry) ||
          (entry.worldId && book && !entityAvailableInBook(entry, book))) stale()
      }
      await inspectOriginal?.(row.image, entry)
    }
  }
}
