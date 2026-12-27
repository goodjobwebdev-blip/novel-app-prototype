import { writeCatalog } from '../images/media-catalog.ts'
import { playTables } from '../../data/visual-novel-tables.ts'
import { installVisualNovelArchive } from '../../data/vn-archive-storage.ts'
import type { ShotBinding } from '../interactive-story/types.ts'
import type { BookArchiveData, BookEntity, DocumentSnapshot, ArcEntity } from '../../data/persistence.ts'
import Dexie from 'dexie'
import { guardChatReplacement } from '../../data/chat-replacement'
import { database, finishBookSnapshot, listEntitiesByBook, listCodexDependencies, readBookArchive, readBookArchiveMedia } from '../../data/persistence.ts'
import { CURRENT_BOOK_MEDIA_FORMAT, encodeBookArchive, validateBookGameplay } from '../../data/book-archive.ts'
import { storedLoreTypes } from '../codex/lore-types'
import { importSettingsProfilesReceipt, notifySettingsProfilesChanged, sanitizeSettingsProfile, settingsProfilesForSelections, type SettingsProfile, type BookProfileSelections } from '../settings/settings-profiles'
import type { GalleryImage, ImageJob } from '../images/image-generation-types'
import { archiveContentHash } from './sync-hash'

export const SYNC_CHANGED = 'arc-sync-changed'

export type SyncStatus = 'idle' | 'checking' | 'syncing' | 'synced' | 'remote-changed' | 'conflict' | 'offline' | 'error'

export type SyncLink = {
  bookId: string
  endpoint: string
  remoteBookId: string
  createdAt: number
  updatedAt: number
}

export type BookSyncState = {
  bookId: string
  status: SyncStatus
  remoteETag: string
  localContentHash: string
  lastCheckedAt?: number
  lastSyncedAt?: number
  message?: string
  /** Encoding of localContentHash, which may differ from the remote archive. */
  localMediaFormat?: number
  mediaWarning?: string
  /** Retries and metadata checks cannot authorize resolving divergent copies. */
  unresolvedConflict?: boolean
  updatedAt: number
}

function notify(bookId: string) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SYNC_CHANGED, { detail: { bookId } }))
}

export async function getSyncLink(bookId: string): Promise<SyncLink | undefined> {
  return (await database()).table('syncLinks').get(bookId)
}

export async function getBookSyncState(bookId: string): Promise<BookSyncState | undefined> {
  return (await database()).table('syncState').get(bookId)
}

export async function listSyncLinks(): Promise<SyncLink[]> {
  return (await database()).table('syncLinks').toArray()
}

type BookConnection = { link: SyncLink; state: BookSyncState }

function sameLink(current: SyncLink, expected: SyncLink) {
  return current.endpoint === expected.endpoint && current.remoteBookId === expected.remoteBookId &&
    current.createdAt === expected.createdAt && current.updatedAt === expected.updatedAt
}

// The link and acknowledged baseline must come from the same transaction.
// Transient status updates (checking/syncing) do not change the baseline.
async function readConnection(db: Dexie, bookId: string, expected?: BookConnection): Promise<BookConnection | undefined> {
  const link = await db.table('syncLinks').get(bookId) as SyncLink | undefined
  const state = await db.table('syncState').get(bookId) as BookSyncState | undefined
  if (expected && (!link || !state || !sameLink(link, expected.link) ||
    state.remoteETag !== expected.state.remoteETag || state.localContentHash !== expected.state.localContentHash ||
    Boolean(state.unresolvedConflict || state.status === 'conflict') !== Boolean(expected.state.unresolvedConflict || expected.state.status === 'conflict'))) {
    throw new Error('The sync connection or baseline changed. Review the current connection before retrying.')
  }
  return link && state ? { link, state } : undefined
}

export async function getBookSyncConnection(bookId: string, expected?: BookConnection): Promise<BookConnection | undefined> {
  const db = await database()
  return db.transaction('r', db.table('syncLinks'), db.table('syncState'), () => readConnection(db, bookId, expected))
}

export async function saveSyncConnection(link: SyncLink, state: BookSyncState): Promise<void> {
  const db = await database()
  await db.transaction('rw', db.table('entities'), db.table('syncLinks'), db.table('syncState'), async () => {
    const book = await db.table('entities').get(link.bookId)
    if (book?.type !== 'book') throw new Error('The local book no longer exists.')
    if (await db.table('syncLinks').get(link.bookId)) throw new Error('The sync connection changed while connecting. Review the current connection.')
    await db.table('syncLinks').add(link)
    await db.table('syncState').put(state)
  })
  notify(link.bookId)
}

export async function updateBookSyncState(bookId: string, patch: Partial<BookSyncState>, expected?: BookConnection): Promise<BookSyncState> {
  const db = await database()
  const next = await db.transaction('rw', db.table('syncLinks'), db.table('syncState'), async () => {
    const current = (await readConnection(db, bookId, expected))?.state
    if (!current) throw new Error('This book is no longer connected to cloud sync.')
    const value: BookSyncState = { ...current, ...patch, updatedAt: Date.now() }
    if (value.unresolvedConflict && patch.unresolvedConflict !== false) {
      value.status = 'conflict'
      value.message = patch.message ?? current?.message ?? 'Choose a recovery action for the different local and cloud copies.'
    }
    await db.table('syncState').put(value)
    return value
  })
  notify(bookId)
  return next
}

export async function disconnectBookSync(bookId: string): Promise<void> {
  const db = await database()
  await db.transaction('rw', db.table('syncLinks'), db.table('syncState'), async () => {
    await db.table('syncLinks').delete(bookId)
    await db.table('syncState').delete(bookId)
  })
  notify(bookId)
}

function archiveBook(data: BookArchiveData): BookEntity {
  validateBookGameplay(data)
  const book = data.entities.find((entity): entity is BookEntity => entity.type === 'book')
  if (!book) throw new Error('The remote archive does not contain a book.')
  return book
}

async function assertNoTableCollisions(table: any, rows: Array<{ id: string }>, label: string) {
  if (!rows.length) return
  const existing = await table.bulkGet(rows.map(row => row.id))
  if (existing.some(Boolean)) throw new Error(`The remote ${label} conflicts with data already stored on this device.`)
}

function archiveTables(db: Dexie) {
  return [db.table('meta'), db.table('entities'), db.table('snapshots'), db.table('codexDependencies'), db.table('illustrations'), db.table('visualReferences'), db.table('galleryImages'), db.table('imageJobs'), ...playTables(db)]
}

async function addArchiveRows(db: Dexie, data: BookArchiveData, entities: ArcEntity[]) {
  // Turns and frames have global primary keys. An unrelated Book can own
  // those keys even when there are no colliding scene IDs.
  if (data.visualNovel) {
    await assertNoTableCollisions(db.table('vnTurns'), data.visualNovel.turns, 'Visual Novel turn history')
    await assertNoTableCollisions(db.table('vnFrames'), data.visualNovel.frames, 'Visual Novel context history')
  }
  await writeCatalog(db, archiveBook(data).id, data.mediaCatalog)
  await db.table('galleryImages').bulkAdd(data.galleryImages ?? [])
  await db.table('imageJobs').bulkAdd(data.imageJobs ?? [])
  await db.table('entities').bulkAdd(entities)
  await db.table('snapshots').bulkAdd(data.snapshots)
  await db.table('codexDependencies').bulkAdd(data.dependencies)
  await db.table('illustrations').bulkAdd(data.illustrations)
  if (data.visualReferences?.length) {
    await assertNoTableCollisions(db.table('visualReferences'), data.visualReferences, 'visual references')
    await db.table('visualReferences').bulkAdd(data.visualReferences)
  }
  await installVisualNovelArchive(db, data)
}

/** Install portable identities before accepting the local baseline, while the
 * manuscript lock still excludes later edits. Do not repair the hash lazily on
 * the next read: that could silently accept intervening user edits. Profile
 * clones remain in localStorage (as with ordinary import), never overwrite
 * a shared definition. Hash its immutable install receipt: the IDB lock does
 * not exclude edits to profiles in localStorage. Repeat pulls reuse clones.
 */
async function acceptedArchiveState(db: any, book: BookEntity, state: BookSyncState): Promise<BookSyncState> {
  const selection = await db.table('entities').get(`settings-profiles-book-${book.id}`) as ArcEntity | undefined
  if (selection?.definitions === undefined) return state
  const installed = importSettingsProfilesReceipt(selection.definitions as SettingsProfile[], selection.value as BookProfileSelections, Dexie.currentTransaction!.idbtrans)
  const { definitions: _portable, ...local } = selection
  await db.table('entities').put({ ...local, value: installed.selections })
  const localContentHash = await Dexie.waitFor(archiveContentHash(encodeBookArchive(await currentArchive(db, book, installed.definitions))))
  return { ...state, localContentHash, localMediaFormat: CURRENT_BOOK_MEDIA_FORMAT }
}

export async function writeConnectedBookArchive(data: BookArchiveData, link: SyncLink, state: BookSyncState): Promise<string> {
  const db: Dexie = await database()
  const book = archiveBook(data)
  if (book.id !== link.bookId) throw new Error('The remote book identity does not match its archive.')
  await db.transaction('rw', [...archiveTables(db), db.table('syncLinks'), db.table('syncState')], async () => {
    const existingLink = await db.table('syncLinks').where('[endpoint+remoteBookId]').equals([link.endpoint, link.remoteBookId]).first()
    if (existingLink) throw new Error('This cloud book is already connected on this device.')
    const incomingSeries = data.entities.find(entity => entity.type === 'series' && entity.id === book.seriesId)
    const ordinaryEntities = data.entities.filter(entity => entity.id !== incomingSeries?.id)
    await assertNoTableCollisions(db.table('entities'), ordinaryEntities, 'book')
    if (incomingSeries) {
      const existingSeries = await db.table('entities').get(incomingSeries.id)
      if (existingSeries && JSON.stringify(existingSeries) !== JSON.stringify(incomingSeries)) throw new Error('A different local series uses the same identity as this cloud book.')
    }
    await assertNoTableCollisions(db.table('snapshots'), data.snapshots, 'history')
    await assertNoTableCollisions(db.table('codexDependencies'), data.dependencies, 'Codex links')
    await assertNoTableCollisions(db.table('illustrations'), data.illustrations, 'illustrations')
    await assertNoTableCollisions(db.table('galleryImages'), data.galleryImages ?? [], 'gallery media')
    await assertNoTableCollisions(db.table('imageJobs'), data.imageJobs ?? [], 'media history')
    const shouldAddSeries = incomingSeries && !await db.table('entities').get(incomingSeries.id)
    await addArchiveRows(db, data, shouldAddSeries ? data.entities : ordinaryEntities)
    await db.table('syncLinks').add(link)
    await db.table('syncState').add(await acceptedArchiveState(db, book, state))
  })
  if (data.entities.some(entity => entity.settingsType === 'profiles-book' && entity.definitions !== undefined)) notifySettingsProfilesChanged(book.id)
  notify(book.id)
  return book.id
}

/** Read-only counterpart of readBookArchive after its migrations have run.
 * It must stay inside the replacement transaction: calling the migration queue
 * here would escape the lock or deadlock behind an unrelated queued writer. */
async function currentArchive(db: Dexie, book: BookEntity, installedDefinitions?: SettingsProfile[]): Promise<BookArchiveData> {
  const bookId = book.id
  const entries = await listEntitiesByBook(bookId)
  const selections = entries.find(entry => entry.type === 'settings' && entry.settingsType === 'profiles-book')
  if (!selections) throw new Error('Book profile selections changed. Retry sync.')
  const settingsProfiles = installedDefinitions ?? (selections.definitions !== undefined
    ? (selections.definitions as SettingsProfile[]).map(sanitizeSettingsProfile)
    : settingsProfilesForSelections(selections.value as BookProfileSelections))
  const series = book.seriesId ? await db.table('entities').get(book.seriesId) : undefined
  const world = book.worldId ? await db.table('entities').get(book.worldId) as ArcEntity | undefined : undefined
  const ownTypes = storedLoreTypes(book), inheritedTypes = world ? storedLoreTypes(world) : []
  const loreTypes = inheritedTypes.length ? [...inheritedTypes, ...ownTypes.filter(type => !type.builtin && !inheritedTypes.some(inherited => inherited.id === type.id))] : ownTypes
  const snapshots = await db.table('snapshots').where('entityId').anyOf([bookId, ...entries.map(entry => entry.id)]).toArray() as DocumentSnapshot[]
  const media = await readBookArchiveMedia(db, book, entries, snapshots)
  return finishBookSnapshot({
    entities: [{ ...book, loreTypes: loreTypes.map(type => ({ ...type, ownerId: bookId })) },
      ...entries.filter(entry => !(entry.type === 'settings' && entry.settingsType === 'ai')).map(entity => entity.settingsType === 'profiles-book' ? { ...entity, definitions: settingsProfiles } : entity), ...(series ? [series] : [])],
    settingsProfiles, snapshots, ...media,
    dependencies: await listCodexDependencies(bookId),
    illustrations: await db.table('illustrations').where('entryId').anyOf(entries.filter(entry => entry.type === 'codexEntry').map(entry => entry.id)).toArray(),
  }, bookId)
}

// A legacy writer can preserve an older subset of the catalog while dropping
// fields it never understood. Compare by identity, including individual flags.
export function mediaLossWarning(local: BookArchiveData, incoming: BookArchiveData) {
  const before = local.mediaCatalog
  const after = incoming.mediaCatalog
  const loss = new Set<string>()
  if (before && !incoming.mediaFormat) {
    const labels = new Map(after?.labels.map(row => [row.assetId, row]))
    for (const row of before.labels) {
      const next = labels.get(row.assetId)
      if (row.name && row.name !== next?.name) loss.add('display names')
      if (row.favorite && !next?.favorite) loss.add('favorites')
      if (row.cover && !next?.cover) loss.add('version covers')
    }
    const collections = new Map(after?.collections.map(row => [row.id, { name: row.name, members: new Set(row.members) }]))
    for (const group of before.collections) {
      const next = collections.get(group.id)
      if (!next || next.name !== group.name || group.members.some(id => !next.members.has(id))) loss.add('collections')
    }
    if (before.artDirection && JSON.stringify(before.artDirection) !== JSON.stringify(after?.artDirection)) loss.add('art direction')
    const key = (row: {sceneId: string; draftId: string; assetId: string}) => JSON.stringify([row.sceneId, row.draftId, row.assetId])
    const links = new Map(after?.sceneLinks?.map(row => [key(row), row]))
    for (const row of before.sceneLinks ?? []) {
      if (!links.has(key(row))) loss.add('scene artwork links')
      if (row.primary && !links.get(key(row))?.primary) loss.add('primary storyboard artwork')
    }
  }
  if ((incoming.mediaFormat ?? 0) < 3) {
    if (before?.wardrobes?.length && JSON.stringify(before.wardrobes) !== JSON.stringify(after?.wardrobes)) loss.add('Character Looks')
    const identities = new Map(incoming.entities?.filter(row => row.visualIdentity)
      .map(row => [row.id, row.visualIdentity as Record<string, string>]))
    for (const row of local.entities ?? []) {
      if (!row.visualIdentity) continue
      const next = identities.get(row.id)
      if (!next || Object.entries(row.visualIdentity).some(([key, value]) => next[key] !== value)) loss.add('visual identities')
    }
  }
  if (before?.presets && (incoming.mediaFormat ?? 0) < 2 && JSON.stringify(before.presets) !== JSON.stringify(after?.presets)) loss.add('Book presets')
  if ((incoming.mediaFormat ?? 0) < 2 && local.galleryImages?.some(item => item.batch || item.preset)) {
    const next = new Map(incoming.galleryImages?.map(item => [item.id, item]))
    for (const item of local.galleryImages) {
      const replacement = next.get(item.id)
      if (item.batch && (replacement?.batch?.id !== item.batch.id || replacement.batch.position !== item.batch.position ||
          replacement.batch.count !== item.batch.count)) loss.add('batch relationships')
      if (item.preset && JSON.stringify(replacement?.preset) !== JSON.stringify(item.preset)) loss.add('generation settings')
    }
  }
  if (loss.size) return 'This cloud copy may come from an older app. Replacing this Book could remove ' +
    [...loss].join(', ') + '. Nothing was overwritten. Import a separate cloud recovery copy to compare safely.'
}

export type BookReplacementGuard = { expectedLocalHash: string; expectedLink?: SyncLink; expectedState?: BookSyncState }

export async function replaceConnectedBookArchive(bookId: string, data: BookArchiveData, state: BookSyncState, guard?: BookReplacementGuard): Promise<'replaced' | 'conflict'> {
  // Legacy/direct restore callers also get a compare-and-swap, never an
  // unguarded force replacement. Service callers pass the pre-download hash.
  const expectedLink = guard?.expectedLink ?? await getSyncLink(bookId)
  const expectedState = guard?.expectedState ?? await getBookSyncState(bookId)
  const expectedLocalHash = guard?.expectedLocalHash ?? await archiveContentHash(encodeBookArchive(await readBookArchive(bookId)))
  if (!expectedLink || !expectedState) throw new Error('This book is no longer connected to cloud sync.')
  const db: Dexie = await database()
  const incomingBook = archiveBook(data)
  if (incomingBook.id !== bookId) throw new Error('The remote archive belongs to a different book.')
  const result = await db.transaction('rw', [...archiveTables(db), db.table('illustrationUndo'), db.table('syncLinks'), db.table('syncState')], async () => {
    const link = await db.table('syncLinks').get(bookId) as SyncLink | undefined
    if (!link) throw new Error('This book is no longer connected to cloud sync.')
    if (!sameLink(link, expectedLink)) throw new Error('The sync connection changed. Retry sync before applying a cloud archive.')
    const currentBook = await db.table('entities').get(bookId) as BookEntity | undefined
    if (currentBook?.type !== 'book') throw new Error('The local book no longer exists.')
    const currentState = await db.table('syncState').get(bookId) as BookSyncState | undefined
    // WebCrypto/Blob reads are not IDB requests. Keep the transaction alive
    // exactly as World archive replacement does, while holding every write lock.
    const local = await currentArchive(db, currentBook)
    const currentHash = await Dexie.waitFor(archiveContentHash(encodeBookArchive(local)))
    if (currentHash !== expectedLocalHash || currentState?.remoteETag !== expectedState.remoteETag ||
      currentState?.localContentHash !== expectedState.localContentHash || Boolean(currentState?.unresolvedConflict) !== Boolean(expectedState.unresolvedConflict)) {
      if (!currentState) throw new Error('The sync baseline disappeared. Nothing was overwritten.')
      await db.table('syncState').put({ ...currentState, status: 'conflict', unresolvedConflict: true, message: 'Local content or the sync baseline changed while downloading. Nothing was overwritten. Choose a recovery action.', lastCheckedAt: Date.now(), updatedAt: Date.now() })
      return 'conflict' as const
    }
    const warning = mediaLossWarning(local, data)
    if (warning) {
      await db.table('syncState').put({ ...currentState, status: 'conflict', unresolvedConflict: true,
        mediaWarning: warning, message: warning, lastCheckedAt: Date.now(), updatedAt: Date.now() })
      return 'conflict' as const
    }
    const localJobs = await db.table('imageJobs').where('bookId').equals(bookId).toArray() as ImageJob[]
    // A worker still owns the original device ticket. Neither dropping it
    // nor transferring its approval to an incoming turn is safe.
    if (localJobs.some(job => job.vnShot && (job.status === 'queued' || job.status === 'running'))) {
      throw new Error('A Visual Novel illustration is still in progress. Nothing was overwritten. Retry sync after it finishes.')
    }
    const preservedJobs = localJobs.filter(job => !job.vnShot && (job.status !== 'completed' || !job.decision))
    const incomingById = new Map(data.entities.map(entity => [entity.id, entity]))
    const originIds = [...new Set(preservedJobs.flatMap(job => [job.chatId, job.messageId, job.directUserMessageId].filter((value): value is string => Boolean(value))))]
    const originRows = await db.table('entities').bulkGet(originIds) as Array<ArcEntity | undefined>
    const originChanged = originRows.some((local, index) => {
      const incoming = incomingById.get(originIds[index])
      if (!local || !incoming || local.type !== incoming.type || local.bookId !== incoming.bookId || local.parentId !== incoming.parentId) return true
      if (local.type !== 'chatMessage') return false
      return local.content !== incoming.content || JSON.stringify(local.directImageClaim) !== JSON.stringify(incoming.directImageClaim) || JSON.stringify(local.directImageRequest) !== JSON.stringify(incoming.directImageRequest)
    })
    if (originChanged) {
      if (!currentState) throw new Error('The sync baseline disappeared. Nothing was overwritten.')
      await db.table('syncState').put({ ...currentState, status: 'conflict', unresolvedConflict: true, message: 'The cloud changed the Chat origin of local media work. Nothing was overwritten. Review the local generation and choose a recovery action.', lastCheckedAt: Date.now(), updatedAt: Date.now() })
      return 'conflict' as const
    }
    const incomingSeries = data.entities.find(entity => entity.type === 'series' && entity.id === incomingBook.seriesId)
    if (incomingSeries) {
      const existingSeries = await db.table('entities').get(incomingSeries.id)
      if (existingSeries && (existingSeries.type !== 'series' || existingSeries.bookId || existingSeries.parentId)) {
        throw new Error('The cloud series identity conflicts with a different local entity. Nothing was overwritten.')
      }
      if (incomingSeries.bookId || incomingSeries.parentId) throw new Error('The cloud series has an invalid owner identity.')
      if (existingSeries && JSON.stringify(existingSeries) !== JSON.stringify(incomingSeries)) {
        const otherBooks = (await db.table('entities').where('type').equals('book').toArray() as BookEntity[]).filter(book => book.id !== bookId && book.seriesId === incomingSeries.id)
        if (otherBooks.length) throw new Error('The cloud series changed, but another local book also uses that series. Import a recovery copy instead.')
      }
    }
    const currentEntities = await db.table('entities').where('bookId').equals(bookId).toArray() as ArcEntity[]
    const { checkDrafts, localRow } = await guardChatReplacement(db, currentEntities, incomingById)
    const ids = new Set([bookId, ...currentEntities.map(entity => entity.id)])
    await db.table('snapshots').where('entityId').anyOf([...ids]).delete()
    await db.table('codexDependencies').where('bookId').equals(bookId).delete()
    await db.table('visualReferences').where('bookId').equals(bookId).delete()
    await db.table('illustrations').where('bookId').equals(bookId).delete()
    await db.table('illustrationUndo').where('bookId').equals(bookId).delete()
    // Imported stills can be private assets without any queue record. Retire
    // those assets and every version of the replaced Book in the same lock.
    const shots = await db.table<ShotBinding>('vnShots').where('bookId').equals(bookId).toArray()
    const stillIds = new Set(shots.flatMap(shot => shot.assetId ? [shot.assetId] : []))
    for (const table of playTables(db)) await table.where('bookId').equals(bookId).delete()
    // Ordinary pending/retryable work and unreviewed gallery results remain
    // device-local. Leave their original IDs and worker ownership untouched.
    const preservedJobIds = new Set(preservedJobs.map(job => job.id))
    const preservedAssetIds = new Set(preservedJobs.flatMap(job => job.assetId ? [job.assetId] : []))
    const localAssets = await db.table('galleryImages').where('bookId').equals(bookId).toArray() as GalleryImage[]
    await db.table('galleryImages').bulkDelete(localAssets.filter(asset => (asset.kept || stillIds.has(asset.id)) && !preservedAssetIds.has(asset.id)).map(asset => asset.id))
    await db.table('imageJobs').bulkDelete(localJobs.filter(job => !preservedJobIds.has(job.id)).map(job => job.id))
    if ((data.galleryImages ?? []).some(asset => asset.bookId !== bookId) || (data.imageJobs ?? []).some(job => job.bookId !== bookId)) {
      throw new Error('The remote media belongs to a different book. Nothing was overwritten.')
    }
    // A cloud row cannot replace a preserved local job/result (even under the
    // same book ID), nor media owned by another book. Failure rolls back all
    // archive deletions and leaves the old sync baseline intact.
    await assertNoTableCollisions(db.table('galleryImages'), data.galleryImages ?? [], 'gallery media')
    await assertNoTableCollisions(db.table('imageJobs'), data.imageJobs ?? [], 'media history')
    await db.table('entities').bulkDelete([...ids])
    const ordinaryEntities = data.entities.filter(entity => entity.id !== incomingSeries?.id)
    if (incomingSeries) await db.table('entities').put(incomingSeries)
    await addArchiveRows(db, data, ordinaryEntities.map(localRow))
    await db.table('syncState').put(await acceptedArchiveState(db, incomingBook, state))
    checkDrafts()
    return 'replaced' as const
  })
  if (result === 'replaced' && data.entities.some(entity => entity.settingsType === 'profiles-book' && entity.definitions !== undefined)) notifySettingsProfilesChanged(bookId)
  notify(bookId)
  return result
}
