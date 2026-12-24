import type Dexie from 'dexie'
import { database, isCodexEntryArchived, type StructuralEntity } from '../../data/persistence.ts'
import { readDrafts } from '../scene-drafts/drafts.ts'
import { projectArtDirection, readCatalog, writeCatalog, type ArtDirection, type MediaCatalog, type SceneTarget } from './media-catalog.ts'
import type { GalleryImage, ImageJob } from './image-generation-types.ts'

export async function hasManuscriptTarget(db: Dexie, bookId: string, { sceneId, draftId }: SceneTarget) {
  const scene: StructuralEntity | undefined = await db.table('entities').get(sceneId)
  return scene?.type === 'scene' && scene.bookId === bookId && !scene.hiddenInBook && !scene.worldId &&
    !!readDrafts(scene)?.some(draft => draft.id === draftId && draft.format !== 'visualNovel')
}

// Only ordinary kept assets and current, visible covers from this Book.
// An explicitly saved copy of player art has its own kept Gallery identity.
async function available(db: Dexie, bookId: string, id: string, stillOnly: boolean) {
  if (id.startsWith('codex:')) {
    const cover = await db.table('illustrations').get(id.slice(6))
    if (cover?.bookId !== bookId) return false
    const entry = await db.table('entities').get(cover.entryId)
    return entry?.type === 'codexEntry' && entry.bookId === bookId && entry.primaryImageId === cover.id && !isCodexEntryArchived(entry)
  }
  const asset: GalleryImage | undefined = await db.table('galleryImages').get(id)
  return asset?.kept === true && asset.bookId === bookId && (!stillOnly || asset.kind !== 'video')
}

const tables = ['meta', 'entities', 'galleryImages', 'illustrations']

async function activeDirection(db: Dexie, bookId: string, direction: ArtDirection) {
  const ids = new Set<string>()
  for (const id of direction.stills) if (await available(db, bookId, id, true)) ids.add(id)
  return projectArtDirection(direction, ids)
}

export async function loadBookCatalog(bookId: string): Promise<MediaCatalog> {
  const db: Dexie = await database()
  return db.transaction('r', tables, async () => {
    const catalog = await readCatalog(db, bookId)
    // Project on read. Undoing a cover replacement can restore the original.
    if (catalog.artDirection) catalog.artDirection = await activeDirection(db, bookId, catalog.artDirection)
    return catalog
  })
}

async function commitCatalog(db: Dexie, bookId: string, catalog: MediaCatalog) {
  const book = await db.table('entities').get(bookId)
  if (book?.type !== 'book') throw new Error('This Book no longer exists.')
  await writeCatalog(db, bookId, catalog)
  await db.table('entities').update(bookId, { updatedAt: Math.max(Date.now(), book.updatedAt + 1) })
}

export async function saveArtDirection(bookId: string, direction?: ArtDirection) {
  const value = direction && projectArtDirection(direction)
  const db: Dexie = await database()
  await db.transaction('rw', tables, async () => {
    const catalog = await readCatalog(db, bookId)
    if (value) {
      if ((await activeDirection(db, bookId, value))?.missing) throw new Error('A style image is unavailable. Remove it or choose a saved still from this Book.')
      catalog.artDirection = value
    } else delete catalog.artDirection
    await commitCatalog(db, bookId, catalog)
  })
}

type LinkAction = 'link' | 'primary' | 'unlink'

async function editLink(db: Dexie, bookId: string, { sceneId, draftId }: SceneTarget, assetId: string, action: LinkAction) {
  const catalog = await readCatalog(db, bookId)
  const links = catalog.sceneLinks ?? []
  const group = links.filter(link => link.sceneId === sceneId && link.draftId === draftId)
  const selected = group.find(link => link.assetId === assetId)
  if (action === 'link') {
    if (selected) return
    if (links.length >= 100000) throw new Error('This Book has reached the scene artwork link limit.')
    links.push({ sceneId, draftId, assetId, ...(!group.length && { primary: true }) })
  } else {
    if (!selected) throw new Error('The scene artwork changed. Choose a linked item again.')
    if (action === 'primary') {
      for (const link of group) delete link.primary
      selected.primary = true
    } else {
      links.splice(links.indexOf(selected), 1)
      const next = group.find(link => link !== selected)
      if (next && selected.primary) next.primary = true
    }
  }
  catalog.sceneLinks = links
  await commitCatalog(db, bookId, catalog)
}

export async function changeSceneMedia(bookId: string, target: SceneTarget, assetId: string, action: LinkAction) {
  const db: Dexie = await database()
  await db.transaction('rw', tables, async () => {
    if (!await hasManuscriptTarget(db, bookId, target)) throw new Error('This manuscript scene or draft is no longer available.')
    if (action !== 'unlink' && !await available(db, bookId, assetId, false)) throw new Error('Choose an available Gallery item from this Book.')
    await editLink(db, bookId, target, assetId, action)
  })
}

// Called inside the same transaction as the individual or batch Keep.
// Losing the source while the job runs must never redirect or lose the result.
export async function linkKeptMedia(db: Dexie, job: ImageJob, asset: GalleryImage) {
  const { bookId, sceneTarget } = job
  if (!bookId || !sceneTarget || job.vnShot || asset.bookId !== bookId || asset.id !== job.assetId) return
  if (await hasManuscriptTarget(db, bookId, sceneTarget)) await editLink(db, bookId, sceneTarget, asset.id, 'link')
}
