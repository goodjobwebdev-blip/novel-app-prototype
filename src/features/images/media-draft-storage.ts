import { database } from '../../data/persistence'
import { KeyedAsyncQueue } from '../../shared/utils/keyed-async-queue'
import type { ImageWorkspaceState } from './ImageWorkspace'
import { mediaDraftKeys } from './media-draft-keys'

const legacyKey = 'image-workspace-draft-v1'
const writes = new KeyedAsyncQueue()

// A visit shares one cursor across its serialized writes. The revision is
// metadata on the draft row, never part of a prompt or a Book archive.
export type DraftCursor = { revision?: string }
export class DraftConflict extends Error {}
const revisionOf = (row?: { revision?: string }) => row ? row.revision ?? 'legacy' : undefined

function validDraft(value: ImageWorkspaceState['draft'] | undefined) {
  return value && typeof value.prompt === 'string' && typeof value.alias === 'string' && typeof value.size === 'string'
}

export function loadMediaWorkspaceDraft(bookId?: string, cursor?: DraftCursor): Promise<ImageWorkspaceState | undefined> {
  const [key, sourcesKey, browserKey, parkedKey] = mediaDraftKeys(bookId)
  return writes.run(key, async () => {
    const db = await database()
    const meta = db.table('meta')
    return db.transaction('rw', meta, async () => {
      const [saved, sources, browser, parked] = await meta.bulkGet([key, sourcesKey, browserKey, parkedKey])
      if (cursor) cursor.revision = revisionOf(saved)
      // v1 had no trustworthy owner. Adopt it once, only in an empty Library.
      if (!bookId && !saved) {
        const legacy = (await meta.get(legacyKey))?.value
        if (validDraft(legacy?.draft)) {
          const { sources = [], ...draft } = legacy.draft
          const gallery = { query: '', limit: 40, ...legacy.gallery, scope: 'all' as const }
          await meta.bulkPut([{ key, value: draft }, { key: sourcesKey, value: sources }, { key: browserKey, value: gallery }])
          await meta.delete(legacyKey)
          if (cursor) cursor.revision = 'legacy'
          return { tab: 'gallery' as const, draft: legacy.draft, gallery }
        }
      }
      if (!saved) return
      if (!validDraft(saved.value) || !Array.isArray(sources?.value)) throw new Error('Incomplete media draft')
      return {
        tab: 'gallery' as const,
        draft: { ...saved.value, sources: sources.value,
          ...(saved.value.novelaiVibe && { novelaiVibe: { ...saved.value.novelaiVibe, data: sources.vibe } }),
          ...(saved.value.novelaiReference && { novelaiReference: { ...saved.value.novelaiReference, data: sources.reference } }) },
        ...(parked?.value?.length && { parked: parked.value }),
        gallery: { query: '', limit: 40, ...browser?.value,
          ...(bookId && browser?.value?.scope === 'all' && { collection: undefined }),
          scope: bookId ? 'book' : 'all' },
      }
    })
  })
}

// React updates are immutable. Capture the changed fields now, before waiting for
// earlier writes. Browsing and prompt edits must not rewrite multi-MB Blobs.
export function saveMediaWorkspaceDraft(value: ImageWorkspaceState, bookId?: string, previous?: ImageWorkspaceState, cursor?: DraftCursor) {
  const [key, sourcesKey, browserKey, parkedKey] = mediaDraftKeys(bookId)
  const { sources = [], novelaiReference, novelaiVibe, ...fields } = value.draft
  const draft = { ...fields, ...(novelaiVibe && { novelaiVibe: { ...novelaiVibe, data: undefined } }),
    ...(novelaiReference && { novelaiReference: { ...novelaiReference, data: undefined } }) }
  const rows = []
  if (value.parked !== previous?.parked) rows.push({ key: parkedKey, value: value.parked ?? [] })
  const changed = value.draft !== previous?.draft || value.parked !== previous?.parked
  const revision = changed ? crypto.randomUUID() : undefined
  if (changed) rows.push({ key, value: draft, revision })
  if (!previous || value.draft.sources !== previous.draft.sources ||
      novelaiVibe?.data !== previous.draft.novelaiVibe?.data || novelaiReference?.data !== previous.draft.novelaiReference?.data) {
    rows.push({ key: sourcesKey, value: sources, vibe: novelaiVibe?.data, reference: novelaiReference?.data })
  }
  if (value.gallery !== previous?.gallery) rows.push({ key: browserKey, value: value.gallery })
  const snapshot = structuredClone(rows)
  return writes.run(key, async () => {
    if (!snapshot.length) return
    const db = await database()
    await db.transaction('rw', db.table('meta'), db.table('entities'), async () => {
      if (bookId && !(await db.table('entities').get(bookId))) throw new Error('The book no longer exists.')
      const meta = db.table('meta')
      if (changed && cursor && revisionOf(await meta.get(key)) !== cursor.revision) {
        throw new DraftConflict('Another tab changed this draft.')
      }
      await meta.bulkPut(snapshot)
    })
    if (cursor && revision) cursor.revision = revision
  })
}
