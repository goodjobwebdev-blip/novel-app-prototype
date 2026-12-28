import type Dexie from 'dexie'
import { database, ownerWorkspaceStateId, type OwnerWorkspaceState, type CodexEntryEntity } from '../../data/persistence.ts'
import { listWorlds } from './world-service.ts'

type WorldNavigation = {
  settingsType: 'workspace-owner'
  bookId: string
  worldId: string
  value: OwnerWorkspaceState
  articleLabel?: Pick<CodexEntryEntity, 'id' | 'title' | 'updatedAt'>
}

type WorldLibraryItem = {
  id: string
  title: string
  articleCount: number
  bookCount: number
  resume?: { title?: string }
}

// IndexedDB stores article titles and bodies together. Intersect index keys
// instead of materializing Codex entries, Notes, Chat or deletion previews.
export async function listWorldLibrary(): Promise<WorldLibraryItem[]> {
  const worlds = await listWorlds()
  if (!worlds.length) return []
  const db: Dexie = await database()
  const entities = db.table<WorldNavigation, string>('entities')
  return db.transaction('r', entities, async () => {
    const [articleIds, bookIds, navigation] = await Promise.all([
      entities.where('type').equals('codexEntry').primaryKeys().then(ids => new Set(ids)),
      entities.where('type').equals('book').primaryKeys().then(ids => new Set(ids)),
      entities.bulkGet(worlds.map(world => ownerWorkspaceStateId(world.id))),
    ])
    return Promise.all(worlds.map(async ({ id, title }, index) => {
      const [linked, owned] = await Promise.all([
        entities.where('worldId').equals(id).primaryKeys(),
        entities.where('bookId').equals(id).primaryKeys().then(ids => new Set(ids)),
      ])
      const articles = linked.filter(key => articleIds.has(key) && owned.has(key))
      const bookCount = linked.filter(key => bookIds.has(key)).length
      const row = navigation[index]
      const last = row?.value?.lastOpenedCodexEntryId
      const item: WorldLibraryItem = { id, title, articleCount: articles.length, bookCount }
      if (last && row?.settingsType === 'workspace-owner' && row.bookId === id && row.worldId === id && articles.includes(last)) {
        // Old preferences and edited articles still resume by ID. Never show
        // an outdated name or use a cached label as a navigation target.
        const label = row.articleLabel
        item.resume = {}
        if (label?.id === last && typeof label.title === 'string' && Number.isFinite(label.updatedAt)
          && (await entities.where('updatedAt').equals(label.updatedAt).primaryKeys()).includes(last)) {
          item.resume.title = label.title
        }
      }
      return item
    }))
  })
}
