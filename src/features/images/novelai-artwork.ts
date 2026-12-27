import Dexie from 'dexie'
import { database } from '../../data/persistence.ts'
import { resolveLook, studioCharacter, type Look } from '../studio/character.ts'
import { readCast, studioData } from '../studio/studio-service.ts'
import { checkSelectedSources, entryArtwork, type CodexStill } from './codex-media.ts'
import { assertImageFile } from './illustration-image.ts'
import type { GalleryImage } from './image-generation-types'
import type { SceneTarget } from './media-catalog'
import { referenceDigest, type ReferenceSource } from './novelai-reference.ts'

type Still = CodexStill | (GalleryImage & { displayName?: string })
export type ArtworkChoice<T extends Still | File = Still | File> = { item: T; look?: ReferenceSource['look']; name?: string }

const unavailable = 'This illustration changed or is unavailable. Replace or remove the selected image.'

async function artworkDigest(image: Blob) {
  if (!(image instanceof Blob)) throw new Error(unavailable)
  const mime = await assertImageFile(image)
  if (image.type && image.type !== mime) throw new Error('The image format does not match its file type.')
  return referenceDigest(image)
}

function linkedToLook(look: Look, id: string, codex: boolean) {
  return look.preview === id || (codex ? look.references : look.artwork)?.includes(id)
}

// Show only artwork explicitly linked to an eligible Look, including saved
// Gallery stills. Never fill a missing link with a default or the entry cover.
export async function lookArtwork(bookId: string, entryId: string, target?: SceneTarget) {
  const { entry, wardrobe, scenes, limited } = await studioData(bookId, entryId, target)
  const { eligible } = resolveLook(wardrobe, scenes, target, undefined, limited)
  const codex = await entryArtwork(bookId, entry)
  const ids = new Set(eligible.flatMap(row => [...(row.artwork ?? []), ...(row.preview ? [row.preview] : [])]))
  const db: Dexie = await database()
  const gallery = await db.table<GalleryImage>('galleryImages').bulkGet([...ids])
  const images = new Map<string, Still>()
  for (const item of gallery) {
    if (item?.kept && item.bookId === bookId && item.kind !== 'video') images.set(item.id, item)
  }
  for (const item of codex) images.set(item.id, item)
  return { title: entry.title, looks: eligible.map(look => {
    const ids = new Set([...(look.preview ? [look.preview] : []), ...look.references, ...(look.artwork ?? [])])
    const choices: ArtworkChoice<Still>[] = []
    for (const id of ids) {
      const item = images.get(id)
      if (!item || !linkedToLook(look, id, 'owner' in item)) continue
      const label = 'owner' in item ? item.name.slice(entry.title.length + 3) : 'Gallery still ' + ((look.artwork?.indexOf(id) ?? 0) + 1 || 1)
      choices.push({ item, look: { entryId, lookId: look.id }, name: [entry.title, look.name, label].join(' · ') })
    }
    return { id: look.id, name: look.name, missing: choices.length < ids.size, choices }
  }) }
}

// Check the full original during selection, approval and the pre-POST commit.
export async function checkReferenceSource(db: Dexie, bookId: string | undefined, source: ReferenceSource, target?: SceneTarget, role: 'character' | 'vibe' | 'base' = 'character') {
  const { id, codex, gallery, look } = source
  if (!codex && !gallery) {
    if (!id.startsWith('upload:') || look) throw new Error(unavailable)
    return
  }
  if (codex && (gallery || (!codex.slot && !id.startsWith('codex:')))) throw new Error(unavailable)
  if (look) {
    if (!bookId || (codex ? codex.entryId !== look.entryId : gallery?.owner !== bookId)) throw new Error(unavailable)
    const [current] = await readCast(db, bookId, [{ ...look, guidance: {} }], target)
    if (current.issue || !current.look || !linkedToLook(current.look, id, !!codex)) throw new Error(unavailable)
  }
  await checkSelectedSources(db, bookId, [source], async (image, entry) => {
    if (entry && ((role === 'character' && !studioCharacter(entry)) || entry.bookId !== (codex ?? gallery)?.owner)) throw new Error(unavailable)
    if (await Dexie.waitFor(artworkDigest(image)) !== source.digest) throw new Error(unavailable)
  })
}

export async function selectArtwork({ item, name, look }: ArtworkChoice, bookId?: string, target?: SceneTarget, role: 'character' | 'vibe' = 'character') {
  const original = 'image' in item ? item.image : item
  const digest = await artworkDigest(original)
  const label = name || ('owner' in item ? item.name : 'image' in item
    ? item.displayName || 'Gallery · ' + new Date(item.createdAt).toLocaleDateString() : item.name || 'Local upload')
  const source: ReferenceSource = {
    name: label.trim().slice(0, 160) || 'Character reference', digest,
    id: 'image' in item ? item.id : 'upload:' + crypto.randomUUID(),
    ...(look && { look }),
  }
  if ('owner' in item) {
    const { entryId, owner, slot, updatedAt } = item
    source.codex = { entryId, owner, updatedAt, ...(slot && { slot }) }
  } else if ('image' in item) {
    source.gallery = { owner: item.bookId, createdAt: item.createdAt }
  }
  if ('image' in item) {
    const db = await database()
    await db.transaction('r', ['entities', 'meta', 'illustrations', 'visualReferences', 'galleryImages'],
      async () => await checkReferenceSource(db, bookId, source, target, role))
  }
  return { source, original }
}
