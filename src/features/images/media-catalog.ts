import type Dexie from 'dexie'
import type { GalleryImage } from './image-generation-types'

export type MediaLabel = { assetId: string; name?: string; favorite?: boolean; cover?: boolean }
export type MediaCollection = { id: string; name: string; members: string[] }
export type MediaCatalog = { labels: MediaLabel[]; collections: MediaCollection[] }
export type Derivation = { action: 'variation' | 'area' | 'animate'; parent?: string; root: string }
export const catalogKey = (owner?: string) => 'media-catalog:' + (owner ? 'owner:' + owner : 'device')

export async function readCatalog(db: Dexie, owner?: string): Promise<MediaCatalog> {
  return (await db.table('meta').get(catalogKey(owner)))?.value ?? { labels: [], collections: [] }
}

export async function writeCatalog(db: Dexie, owner?: string, value?: MediaCatalog) {
  const key = catalogKey(owner)
  if (value && (value.labels.length || value.collections.length)) await db.table('meta').put({ key, value })
  else await db.table('meta').delete(key)
}

// The same projection runs at export and decode. Copy only recognized fields,
// never arbitrary settings. Membership and labels follow immutable asset IDs.
export function portableCatalog(catalog: MediaCatalog | undefined, assets: Set<string>, ids?: Map<string, string>, newId?: () => string): MediaCatalog | undefined {
  if (!catalog) return
  const remap = (id: string) => id.startsWith('codex:') ? 'codex:' + (ids?.get(id.slice(6)) ?? id.slice(6)) : ids?.get(id) ?? id
  const invalid = () => { throw new Error('Invalid Gallery organization in this backup.') }
  if (!Array.isArray(catalog.labels) || !Array.isArray(catalog.collections) || catalog.collections.length > 20000 || catalog.labels.length > 40000) return invalid()
  const seen = new Set<string>()
  const labels: MediaLabel[] = []
  for (const row of catalog.labels) {
    if (!row || typeof row.assetId !== 'string' || seen.has(row.assetId) ||
      (row.name !== undefined && (typeof row.name !== 'string' || row.name.length > 160))) return invalid()
    seen.add(row.assetId)
    if (assets.has(row.assetId)) labels.push({
      assetId: remap(row.assetId), ...(row.name && { name: row.name }),
      ...(row.favorite === true && { favorite: true }), ...(row.cover === true && { cover: true }),
    })
  }
  seen.clear()
  const collections = catalog.collections.map(row => {
    if (!row || typeof row.id !== 'string' || !row.id || row.id.length > 200 || seen.has(row.id) ||
      typeof row.name !== 'string' || !row.name.trim() || row.name.length > 100 || !Array.isArray(row.members)) return invalid()
    seen.add(row.id)
    return {
      id: newId ? 'collection-' + newId() : row.id, name: row.name,
      members: [...new Set(row.members.filter(id => assets.has(id)))].map(remap),
    }
  })
  if (labels.length || collections.length) return { labels, collections }
}

export function publicMediaIds(images: GalleryImage[], illustrations: { id: string }[]) {
  return new Set([...images.filter(row => row.kept).map(row => row.id), ...illustrations.map(row => 'codex:' + row.id)])
}

// No inference from sourceIds. Rebase an orphan group on its oldest surviving
// still so siblings stay together after export without retaining deleted IDs.
export function portableVersions(images: GalleryImage[], illustrations: { id: string }[], ids?: Map<string, string>) {
  const stills = publicMediaIds(images.filter(row => row.kind !== 'video'), illustrations)
  const roots = new Map<string, GalleryImage>()
  for (const row of images) {
    if (!row.kept || row.kind === 'video' || !row.lineage) continue
    const key = row.lineage.root
    const first = roots.get(key)
    if (!first || first.createdAt > row.createdAt) roots.set(key, row)
  }
  const remap = (id: string) => id.startsWith('codex:') ? 'codex:' + (ids?.get(id.slice(6)) ?? id.slice(6)) : ids?.get(id) ?? id
  return images.map(row => {
    if (row.lineage === undefined) return row
    const { lineage, ...standalone } = row
    if (!lineage || !row.kept || typeof lineage.root !== 'string' || !lineage.root ||
      !(row.kind === 'video' ? lineage.action === 'animate' : ['area', 'variation'].includes(lineage.action))) return standalone
    const root = stills.has(lineage.root) ? lineage.root : roots.get(lineage.root)?.id
    if (!root) return standalone
    const parent = lineage.parent && lineage.parent !== row.id && stills.has(lineage.parent) ? lineage.parent : undefined
    return { ...standalone, lineage: { action: lineage.action, root: remap(root), ...(parent && { parent: remap(parent) }) } }
  })
}
