import type Dexie from 'dexie'
import { database } from '../../data/persistence.ts'
import type { GalleryImage } from './image-generation-types'
import { catalogKey, readCatalog, writeCatalog, type MediaCatalog, type MediaLabel, type MediaCollection, type SceneLink } from './media-catalog.ts'

export type Collection = MediaCollection & { owner?: string; title?: string }
export type Organization = { sceneLinks?: SceneLink[]; labels: Map<string, MediaLabel>; collections: Collection[]; assigned: Set<string> }
export const emptyOrganization: Organization = { labels: new Map(), collections: [], assigned: new Set() }

export async function organization(bookId?: string): Promise<Organization> {
  const db: Dexie = await database()
  const rows: { key: string; value: MediaCatalog }[] = bookId ? [{ key: catalogKey(bookId), value: await readCatalog(db, bookId) }]
    : await db.table('meta').where('key').startsWith('media-catalog:').toArray()
  const labels = new Map<string, MediaLabel>()
  const collections: Collection[] = []
  const assigned = new Set<string>()
  const owners = rows.map(row => row.key.split(':').slice(2).join(':') || undefined)
  const books = await db.table('entities').bulkGet(owners.map(id => id ?? ''))
  rows.forEach(({ value }, i) => {
    for (const label of value.labels) labels.set(label.assetId, label)
    for (const list of value.collections) {
      collections.push({ ...list, owner: owners[i], title: books[i]?.title })
      for (const id of list.members) assigned.add(id)
    }
  })
  return { labels, collections, assigned, ...(bookId && { sceneLinks: rows[0].value.sceneLinks }) }
}

export type Change =
  | { action: 'create'; name: string }
  | { action: 'rename'; id: string; name: string }
  | { action: 'delete'; id: string }
  | { action: 'membership'; id: string; add: boolean; assets: GalleryImage[] }
  | { action: 'label'; asset: GalleryImage; patch: Partial<Pick<MediaLabel, 'name' | 'favorite'>> }
  | { action: 'cover'; asset: GalleryImage; group: GalleryImage[] }

// Re-read under the lock so adding a favorite cannot undo another tab's rename.
export async function organize(owner: string | undefined, change: Change) {
  const db: Dexie = await database()
  await db.transaction('rw', ['meta', 'entities', 'galleryImages', 'illustrations'], async () => {
    const catalog = await readCatalog(db, owner)
    const assets = 'assets' in change ? change.assets : 'asset' in change ? [change.asset] : []
    const pictures = assets.filter(item => item.illustrationId)
    const saved = assets.filter(item => !item.illustrationId)
    const uploads = await db.table('illustrations').bulkGet(pictures.map(row => row.illustrationId!))
    const media = await db.table('galleryImages').bulkGet(saved.map(row => row.id))
    if (uploads.some((row, i) => !row || row.bookId !== pictures[i].bookId) ||
      media.some((row, i) => !row?.kept || row.bookId !== saved[i].bookId) ||
      assets.some(row => row.bookId !== owner && (owner || change.action !== 'membership'))) {
      throw new Error('Selection changed. Choose the saved media again.')
    }
    const name = 'name' in change ? change.name.trim().slice(0, 100) : ''
    if ('name' in change && !name) throw new Error('Enter a collection name.')
    if (change.action === 'create') {
      catalog.collections.push({ id: 'collection-' + crypto.randomUUID(), name, members: [] })
    } else if ('id' in change) {
      const list = catalog.collections.find(item => item.id === change.id)
      if (!list) throw new Error('This collection no longer exists.')
      if (change.action === 'delete') catalog.collections.splice(catalog.collections.indexOf(list), 1)
      else if (change.action === 'rename') list.name = name
      else {
        const members = new Set(list.members)
        for (const asset of change.assets) change.add ? members.add(asset.id) : members.delete(asset.id)
        list.members = [...members]
      }
    } else {
      const assetId = change.asset.id
      const label = catalog.labels.find(row => row.assetId === assetId) ?? { assetId }
      if (change.action === 'cover') {
        const ids = new Set(change.group.map(asset => asset.id))
        for (const row of catalog.labels) if (ids.has(row.assetId)) delete row.cover
        label.cover = true
      } else {
        if (change.patch.favorite !== undefined) label.favorite = change.patch.favorite
        if (change.patch.name !== undefined) label.name = change.patch.name.trim().slice(0, 160)
      }
      if (!catalog.labels.includes(label)) catalog.labels.push(label)
      catalog.labels = catalog.labels.filter(row => row.name || row.favorite || row.cover)
    }
    await writeCatalog(db, owner, catalog)
    if (owner) await db.table('entities').update(owner, { updatedAt: Date.now() })
  })
}

export function matchMedia(assets: GalleryImage[], catalog: Organization, query: string, collection?: string, favorites?: boolean) {
  const needle = query.trim().toLowerCase()
  const members = collection && collection !== 'unassigned'
    ? new Set(catalog.collections.find(item => item.id === collection)?.members) : undefined
  return assets.filter(asset => {
    const label = catalog.labels.get(asset.id)
    if (favorites && !label?.favorite) return false
    if (members && !members.has(asset.id)) return false
    if (collection === 'unassigned' && catalog.assigned.has(asset.id)) return false
    return !needle || [label?.name, asset.preset?.definition.name, asset.prompt, asset.modelAlias, asset.model, asset.bookTitle].some(value => value?.toLowerCase().includes(needle))
  })
}

export const versionKey = (asset: GalleryImage) => JSON.stringify([asset.bookId, asset.lineage?.root ?? asset.id])

// Build once per query. Clips are discoverable from the strip and keep their
// own tiles even when stills are collapsed into groups.
export function versionGroups(assets: GalleryImage[]) {
  const groups = new Map<string, GalleryImage[]>()
  for (const asset of assets) {
    const key = versionKey(asset)
    const group = groups.get(key)
    if (group) group.push(asset)
    else groups.set(key, [asset])
  }
  for (const group of groups.values()) group.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  return groups
}

export function collapseVersions(matches: GalleryImage[], data: Organization) {
  const visible: GalleryImage[] = []
  const positions = new Map<string, number>()
  for (const item of matches) {
    if (item.kind === 'video') { visible.push(item); continue }
    const key = versionKey(item)
    const position = positions.get(key)
    if (position === undefined) {
      positions.set(key, visible.length)
      visible.push(item)
    } else if (data.labels.get(item.id)?.cover) visible[position] = item
  }
  return visible
}
