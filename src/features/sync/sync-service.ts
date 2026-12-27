import { CURRENT_BOOK_MEDIA_FORMAT, decodeBookArchive, encodeBookArchive, previousBookArchives } from '../../data/book-archive'
import { importBookArchiveBlob } from '../../data/book-import'
import { readBookArchive, type BookArchiveData } from '../../data/persistence'
import { checkStorageHeadroom } from '../images/illustration-image'
import { SyncApiError, createRemoteBook, downloadRemoteBook, getRemoteBook, listRemoteBooks, uploadRemoteBook, type RemoteBook } from './sync-api'
import { archiveContentHash } from './sync-hash'
import {
  disconnectBookSync,
  getBookSyncConnection,
  getSyncLink,
  listSyncLinks,
  replaceConnectedBookArchive,
  saveSyncConnection,
  updateBookSyncState,
  writeConnectedBookArchive,
  type BookSyncState,
  type SyncLink,
} from './sync-persistence'
import { loadSyncSettings, normalizeSyncEndpoint, syncIsConfigured, type SyncSettings } from './sync-settings'

export type SyncResult = { kind: 'uploaded' | 'pulled' | 'unchanged' | 'conflict'; message: string }

function deviceId(): string {
  const key = 'arc.sync.device-id.v1'
  let value = localStorage.getItem(key)
  if (!value) { value = crypto.randomUUID(); localStorage.setItem(key, value) }
  return value
}

function configuredSettings() {
  const settings = loadSyncSettings()
  if (!syncIsConfigured(settings)) throw new Error('Configure and test the sync server in global Sync settings first.')
  return settings
}

function connectionState(bookId: string, etag: string, contentHash: string, localMediaFormat: number | undefined): BookSyncState {
  const now = Date.now()
  return { bookId, status: 'synced', remoteETag: etag, localContentHash: contentHash, localMediaFormat, mediaWarning: undefined, unresolvedConflict: false, lastCheckedAt: now, lastSyncedAt: now, updatedAt: now }
}

function assertEndpoint(link: SyncLink, endpoint: string) {
  if (link.endpoint !== endpoint) throw new Error('This book is connected to a different sync server. Restore that server URL or disconnect the book.')
}

function assertCurrentServer(settings: SyncSettings) {
  const current = configuredSettings()
  if (normalizeSyncEndpoint(settings.endpoint) !== normalizeSyncEndpoint(current.endpoint) ||
    settings.basicUsername !== current.basicUsername || settings.basicPassword !== current.basicPassword || settings.token !== current.token) {
    throw new Error('The sync server settings changed. Review the current connection before retrying.')
  }
}

function assertRemoteIdentity(book: RemoteBook, link: SyncLink) {
  if (book.clientBookId !== link.bookId || book.id !== link.remoteBookId) throw new Error('The cloud book identity does not match this connection.')
}

async function uploadBook(settings: SyncSettings, link: SyncLink, archive: Blob, etag: string, hash: string) {
  assertCurrentServer(settings)
  const uploaded = await uploadRemoteBook(settings, link.remoteBookId, archive, etag, deviceId())
  assertRemoteIdentity(uploaded.book, link)
  if (uploaded.book.currentContentHash && uploaded.book.currentContentHash !== hash) {
    throw new Error('The cloud response does not match the uploaded book. Review the cloud copy before retrying.')
  }
  return connectionState(link.bookId, uploaded.etag, hash, CURRENT_BOOK_MEDIA_FORMAT)
}

async function localArchive(bookId: string): Promise<Blob> {
  return encodeBookArchive(await readBookArchive(bookId))
}

async function findOrCreateRemoteBook(settings: SyncSettings, bookId: string, title: string): Promise<{ book: RemoteBook; etag: string; existing: boolean }> {
  try {
    return { ...await createRemoteBook(settings, bookId, title), existing: false }
  } catch (error) {
    if (!(error instanceof SyncApiError) || error.status !== 409) throw error
    const existing = (await listRemoteBooks(settings)).find(book => book.clientBookId === bookId)
    if (!existing) throw error
    return { ...await getRemoteBook(settings, existing.id), existing: true }
  }
}

export async function enableBookSync(bookId: string, title: string, beforeSync: () => Promise<void>): Promise<SyncResult> {
  const settings = configuredSettings()
  const endpoint = normalizeSyncEndpoint(settings.endpoint)
  const existing = await getSyncLink(bookId)
  if (existing) return syncBookNow(bookId, beforeSync)
  await beforeSync()
  assertCurrentServer(settings)
  const remote = await findOrCreateRemoteBook(settings, bookId, title)
  if (remote.book.clientBookId !== bookId) throw new Error('The cloud book identity does not match this book.')
  const archive = await localArchive(bookId)
  const hash = await archiveContentHash(archive)
  const link: SyncLink = { bookId, endpoint, remoteBookId: remote.book.id, createdAt: Date.now(), updatedAt: Date.now() }
  if ((remote.existing && !(remote.book.currentRevision === 0 && remote.book.currentSize === 0)) || remote.book.currentRevision > 0 || remote.book.currentSize > 0) {
    // A duplicate identity plus its latest ETag is not overwrite consent.
    // Compare the actual downloaded revision, including servers without hashes.
    const downloaded = await downloadRemoteBook(settings, remote.book.id)
    if (!downloaded.etag) throw new Error('The cloud revision is missing. Nothing was overwritten.')
    const decoded = await decodeBookArchive(downloaded.archive)
    if (decoded.entities.find(entity => entity.type === 'book')?.id !== bookId) throw new Error('The cloud archive belongs to a different book.')
    const remoteHash = await archiveContentHash(downloaded.archive)
    if (hash === remoteHash) {
      await saveSyncConnection(link, connectionState(bookId, downloaded.etag, hash, CURRENT_BOOK_MEDIA_FORMAT))
      return { kind: 'unchanged', message: 'Reconnected to the identical cloud version without uploading.' }
    }
    await saveSyncConnection(link, {
      bookId, status: 'conflict', unresolvedConflict: true, remoteETag: downloaded.etag,
      localContentHash: remoteHash, lastCheckedAt: Date.now(), updatedAt: Date.now(),
      message: 'This cloud book already exists with different content. Nothing was overwritten. Choose a recovery action.',
    })
    return { kind: 'conflict', message: 'The existing cloud version differs. Choose a recovery action before overwriting it.' }
  }
  await saveSyncConnection(link, await uploadBook(settings, link, archive, remote.etag, hash))
  return { kind: 'uploaded', message: 'Cloud sync enabled and the first version was uploaded.' }
}

// Marker 2 can describe either encoding. Keep the current hash for the
// write-locked comparison after download, even if an older encoding matches.
async function matchesLocalBaseline(snapshot: BookArchiveData, hash: string, state: BookSyncState) {
  if (hash === state.localContentHash) return true
  for (const candidate of previousBookArchives(snapshot, state.localMediaFormat)) {
    if (await archiveContentHash(candidate) === state.localContentHash) return true
  }
  return false
}

export async function syncBookNow(bookId: string, beforeSync: () => Promise<void>): Promise<SyncResult> {
  const settings = configuredSettings()
  const endpoint = normalizeSyncEndpoint(settings.endpoint)
  const connection = await getBookSyncConnection(bookId)
  if (!connection) throw new Error('Enable cloud sync for this book first.')
  const { link, state } = connection
  const update = (patch: Partial<BookSyncState>) => updateBookSyncState(bookId, patch, connection)
  assertEndpoint(link, endpoint)
  await beforeSync()
  if (state.unresolvedConflict || state.status === 'conflict') {
    await update({ status: 'conflict', unresolvedConflict: true, message: state.mediaWarning ?? 'Resolve the different local and cloud copies explicitly before syncing.' })
    return { kind: 'conflict', message: state.mediaWarning ?? 'Choose a recovery action before syncing these different versions.' }
  }
  assertCurrentServer(settings)
  await update({ status: 'syncing', message: undefined })
  try {
    const remote = await getRemoteBook(settings, link.remoteBookId)
    assertRemoteIdentity(remote.book, link)
    const snapshot = await readBookArchive(bookId)
    const archive = encodeBookArchive(snapshot)
    const hash = await archiveContentHash(archive)
    const unchanged = await matchesLocalBaseline(snapshot, hash, state)
    if (remote.etag !== state.remoteETag) {
      if (!unchanged) {
        await update({ status: 'conflict', unresolvedConflict: true, message: 'This device and the cloud both changed. Choose a recovery action.', lastCheckedAt: Date.now() })
        return { kind: 'conflict', message: 'This device and the cloud both changed.' }
      }
      const downloaded = await downloadRemoteBook(settings, link.remoteBookId)
      if (!downloaded.etag) throw new Error('The cloud revision is missing. Nothing was overwritten.')
      await checkStorageHeadroom(downloaded.archive.size)
      const decoded = await decodeBookArchive(downloaded.archive)
      const incoming = connectionState(bookId, downloaded.etag, await archiveContentHash(downloaded.archive), decoded.mediaFormat)
      const replacement = await replaceConnectedBookArchive(bookId, decoded, incoming, { expectedLocalHash: hash, expectedLink: link, expectedState: state })
      if (replacement === 'conflict') return { kind: 'conflict', message: (await getBookSyncConnection(bookId))?.state.mediaWarning ?? 'Local content changed while downloading. Nothing was overwritten. Choose a recovery action.' }
      return { kind: 'pulled', message: 'Downloaded the newer cloud version.' }
    }
    if (unchanged) {
      await update({ status: 'synced', localContentHash: hash, localMediaFormat: CURRENT_BOOK_MEDIA_FORMAT, message: undefined, lastCheckedAt: Date.now() })
      return { kind: 'unchanged', message: 'Already up to date.' }
    }
    await getBookSyncConnection(bookId, connection)
    await update(await uploadBook(settings, link, archive, state.remoteETag, hash))
    return { kind: 'uploaded', message: 'Uploaded local changes.' }
  } catch (error) {
    if (error instanceof SyncApiError && error.status === 412) {
      await update({ status: 'conflict', unresolvedConflict: true, message: 'The cloud changed during upload. Review the conflict.', lastCheckedAt: Date.now() })
      return { kind: 'conflict', message: 'The cloud changed during upload.' }
    }
    await update({ status: navigator.onLine ? 'error' : 'offline', message: error instanceof Error ? error.message : 'Sync failed.' })
    throw error
  }
}

export async function forceOverwriteRemote(bookId: string, beforeSync: () => Promise<void>): Promise<SyncResult> {
  const settings = configuredSettings()
  const connection = await getBookSyncConnection(bookId)
  if (!connection) throw new Error('This book is not connected to cloud sync.')
  const { link, state } = connection
  assertEndpoint(link, normalizeSyncEndpoint(settings.endpoint))
  if (!state.unresolvedConflict && state.status !== 'conflict') throw new Error('The sync conflict is no longer active. Review the current connection.')
  await beforeSync()
  assertCurrentServer(settings)
  const remote = await getRemoteBook(settings, link.remoteBookId)
  assertRemoteIdentity(remote.book, link)
  const archive = await localArchive(bookId)
  const hash = await archiveContentHash(archive)
  await getBookSyncConnection(bookId, connection)
  await updateBookSyncState(bookId, await uploadBook(settings, link, archive, remote.etag, hash), connection)
  return { kind: 'uploaded', message: 'The cloud version was replaced with this device’s copy.' }
}

export async function importRemoteRecoveryCopy(bookId: string): Promise<string> {
  const settings = configuredSettings()
  const link = await getSyncLink(bookId)
  if (!link) throw new Error('This book is not connected to cloud sync.')
  assertEndpoint(link, normalizeSyncEndpoint(settings.endpoint))
  const { archive } = await downloadRemoteBook(settings, link.remoteBookId)
  return importBookArchiveBlob(archive, bookId)
}

export async function downloadRemoteBackup(bookId: string): Promise<void> {
  const settings = configuredSettings()
  const link = await getSyncLink(bookId)
  if (!link) throw new Error('This book is not connected to cloud sync.')
  assertEndpoint(link, normalizeSyncEndpoint(settings.endpoint))
  const { archive } = await downloadRemoteBook(settings, link.remoteBookId)
  const url = URL.createObjectURL(archive)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `cloud-book-${bookId}-${new Date().toISOString().slice(0, 10)}.arcbook`
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export async function importCloudBook(remote: RemoteBook): Promise<string> {
  const settings = configuredSettings()
  const endpoint = normalizeSyncEndpoint(settings.endpoint)
  if ((await listSyncLinks()).some(link => link.endpoint === endpoint && link.remoteBookId === remote.id)) throw new Error('This cloud book is already connected on this device.')
  const downloaded = await downloadRemoteBook(settings, remote.id)
  await checkStorageHeadroom(downloaded.archive.size)
  const decoded = await decodeBookArchive(downloaded.archive)
  const book = decoded.entities.find(entity => entity.type === 'book')
  if (!book || book.id !== remote.clientBookId) throw new Error('The cloud book identity does not match the downloaded archive.')
  const now = Date.now()
  const link: SyncLink = { bookId: book.id, endpoint, remoteBookId: remote.id, createdAt: now, updatedAt: now }
  if (!downloaded.etag) throw new Error('The cloud revision is missing. Nothing was imported.')
  const state = connectionState(book.id, downloaded.etag, await archiveContentHash(downloaded.archive), decoded.mediaFormat)
  return writeConnectedBookArchive(decoded, link, state)
}

export async function checkRemoteBook(bookId: string): Promise<void> {
  const connection = await getBookSyncConnection(bookId)
  if (!connection || !navigator.onLine) return
  const { link, state } = connection
  const update = (patch: Partial<BookSyncState>) => updateBookSyncState(bookId, patch, connection)
  if (state.unresolvedConflict || state.status === 'conflict') {
    await update({ status: 'conflict', unresolvedConflict: true })
    return
  }
  await update({ status: 'checking', message: undefined })
  try {
    const settings = configuredSettings()
    assertEndpoint(link, normalizeSyncEndpoint(settings.endpoint))
    const remote = await getRemoteBook(settings, link.remoteBookId)
    assertRemoteIdentity(remote.book, link)
    await update(remote.etag === state.remoteETag
      ? { status: 'synced', message: undefined, lastCheckedAt: Date.now() }
      : { status: 'remote-changed', message: 'A newer cloud version is available. Use Sync now to review it.', lastCheckedAt: Date.now() })
  } catch (error) {
    await update({ status: navigator.onLine ? 'error' : 'offline', message: error instanceof Error ? error.message : 'Could not check the cloud version.' })
  }
}

export { disconnectBookSync }

// Explicit canonical World scope; Book functions above retain detached snapshots.
export {
  enableWorldSync, syncWorldNow, getWorldSyncState, listWorldSyncStates, listDeletedWorldSyncStates,
  listCloudWorlds, importCloudWorld, resolveWorldSyncConflict, disconnectWorldSync, checkRemoteWorld,
  listWorldArchiveConflicts, getWorldArchiveConflict, WORLD_SYNC_CHANGED,
} from './world-sync-service'
export type { WorldSyncResult, WorldSyncState } from './world-sync-service'
