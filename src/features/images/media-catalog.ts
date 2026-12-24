import { portablePresets, type PresetLibrary } from './generation-presets.ts'
import type Dexie from 'dexie'
import { isImageRatio, type GalleryImage } from './image-generation-types.ts'

export type MediaLabel = { assetId: string; name?: string; favorite?: boolean; cover?: boolean }
export type MediaCollection = { id: string; name: string; members: string[] }
export type ArtDirection = { style: string; ratio?: string; stills: string[]; missing?: number }
export type SceneTarget = { sceneId: string; draftId: string }
export type SceneLink = SceneTarget & { assetId: string; primary?: boolean }
export type MediaCatalog = {
  wardrobes?: import('../studio/character').Wardrobe[]
  presets?: PresetLibrary
  labels: MediaLabel[]
  collections: MediaCollection[]
  artDirection?: ArtDirection
  sceneLinks?: SceneLink[]
}
export type Derivation = { action: 'variation' | 'area' | 'animate'; parent?: string; root: string }
export const catalogKey = (owner?: string) => 'media-catalog:' + (owner ? 'owner:' + owner : 'device')

export async function readCatalog(db: Dexie, owner?: string): Promise<MediaCatalog> {
  return (await db.table('meta').get(catalogKey(owner)))?.value ?? { labels: [], collections: [] }
}

export function hasCatalog(value: MediaCatalog) {
  return Boolean(value.wardrobes?.length || value.presets || value.labels.length || value.collections.length || value.artDirection || value.sceneLinks?.length)
}

export async function writeCatalog(db: Dexie, owner?: string, value?: MediaCatalog) {
  const key = catalogKey(owner)
  if (value && hasCatalog(value)) await db.table('meta').put({ key, value })
  else await db.table('meta').delete(key)
}

// Scene deletion is independent of Gallery ownership. Deleting a Book also
// removes its visual preferences but keeps labels for surviving Gallery items.
export async function pruneSceneLinks(db: Dexie, bookId: string, ids: string[], draftId?: string) {
  const removed = new Set(ids)
  const catalog = await readCatalog(db, bookId)
  if (removed.has(bookId)) {
    delete catalog.wardrobes
    delete catalog.presets
    delete catalog.artDirection
    delete catalog.sceneLinks
  } else {
    const kept = catalog.wardrobes?.filter(row => !removed.has(row.entryId))
    const changed = kept?.length !== catalog.wardrobes?.length
    if (changed) catalog.wardrobes = kept
    const links = catalog.sceneLinks?.filter(link => !removed.has(link.sceneId) || (draftId !== undefined && link.draftId !== draftId))
    if (!changed && links?.length === catalog.sceneLinks?.length) return
    catalog.sceneLinks = links
  }
  await writeCatalog(db, bookId, catalog)
}

export function projectArtDirection(value: ArtDirection, stills?: Set<string>, remap = (id: string) => id): ArtDirection | undefined {
  if (!value || typeof value.style !== 'string' || value.style.length > 1600 ||
      (value.ratio !== undefined && (typeof value.ratio !== 'string' || !isImageRatio(value.ratio))) ||
      !Array.isArray(value.stills) || value.stills.length > 4 || value.stills.some(id => typeof id !== 'string' || !id) ||
      new Set(value.stills).size !== value.stills.length || !Number.isSafeInteger(value.missing ?? 0) ||
      (value.missing ?? 0) < 0 || value.stills.length + (value.missing ?? 0) > 4) {
    throw new Error('Check the Book style, aspect ratio and up to four different style images.')
  }
  const style = value.style.trim()
  const selected = value.stills.filter(id => !stills || stills.has(id)).map(remap)
  // Keep the conflict visible without exporting dangling IDs or looking up a
  // similarly named replacement on the destination device.
  const missing = (value.missing ?? 0) + value.stills.length - selected.length
  if (style || value.ratio || selected.length || missing) {
    return { style, ...(value.ratio && { ratio: value.ratio }), stills: selected, ...(missing && { missing }) }
  }
}

type BookScope = { drafts: Map<string, Set<string>>; assets: Set<string>; stills: Set<string> }

// The same projection runs at export and decode. Copy only recognized fields,
// never arbitrary settings. Membership and labels follow immutable asset IDs.
export function portableCatalog(catalog: MediaCatalog | undefined, assets: Set<string>, ids?: Map<string, string>, newId?: () => string, scope?: BookScope): MediaCatalog | undefined {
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
  const result: MediaCatalog = { labels, collections }
  if (catalog.presets !== undefined) result.presets = portablePresets(catalog.presets, newId)
  if (scope && catalog.artDirection !== undefined) {
    const direction = projectArtDirection(catalog.artDirection, scope.stills, remap)
    if (direction) result.artDirection = direction
  }
  if (scope && catalog.sceneLinks !== undefined) {
    if (!Array.isArray(catalog.sceneLinks) || catalog.sceneLinks.length > 100000) return invalid()
    seen.clear()
    const primaries = new Set<string>()
    const links: SceneLink[] = []
    for (const link of catalog.sceneLinks) {
      if (!link || typeof link.sceneId !== 'string' || typeof link.draftId !== 'string' || typeof link.assetId !== 'string') return invalid()
      const { sceneId, draftId, assetId } = link
      if (!scope.drafts.get(sceneId)?.has(draftId) || !scope.assets.has(assetId)) continue
      const key = JSON.stringify([sceneId, draftId, assetId])
      const target = JSON.stringify([sceneId, draftId])
      if (seen.has(key) || (link.primary === true && primaries.has(target))) return invalid()
      seen.add(key)
      if (link.primary === true) primaries.add(target)
      // Draft IDs are local to the scene and do not enter the global ID map.
      links.push({ sceneId: ids?.get(sceneId) ?? sceneId, draftId, assetId: remap(assetId), ...(link.primary === true && { primary: true }) })
    }
    if (links.length) result.sceneLinks = links
  }
  if (hasCatalog(result)) return result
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
