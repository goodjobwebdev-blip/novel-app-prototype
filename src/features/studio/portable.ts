import type { ArcEntity, BookArchiveData, CodexEntryEntity } from '../../data/persistence'
import { cleanIdentity, cleanWardrobe, type Wardrobe } from './character.ts'

export function validateIdentities(entities: ArcEntity[]) {
  for (const row of entities) {
    if (row.visualIdentity === undefined) continue
    const identity = (row as CodexEntryEntity).visualIdentity!
    const clean = cleanIdentity(identity)
    if (row.type !== 'codexEntry' || Object.keys(identity).length !== Object.keys(clean).length ||
      Object.entries(clean).some(([key, value]) => identity[key as keyof typeof identity] !== value)) {
      throw new Error('Invalid Codex visual identity.')
    }
  }
}

export function identityLoss(local: ArcEntity[], incoming: ArcEntity[]) {
  const next = new Map(incoming.map(row => [row.id, row]))
  return local.some(row => row.visualIdentity && next.has(row.id) && !next.get(row.id)?.visualIdentity)
}

type Data = Pick<BookArchiveData, 'entities' | 'illustrations' | 'visualReferences' | 'galleryImages'>
export type LookIds = Map<string, Map<string, string>>

// Keep IDs local to their namespace. In particular a draft ID is scoped to its
// scene, and a slot variation must belong to this character, even on restore.
export function portableLooks(rows: Wardrobe[], data: Data, drafts: Map<string, Set<string>>,
  ids?: Map<string,string>, referenceIds?: Map<string,string>, newId?: () => string, lookIds?: LookIds): Wardrobe[] {
  if (!Array.isArray(rows) || rows.length > 20000) throw new Error('Invalid Character Studio catalog.')
  const entries = new Map(data.entities.filter(row => row.type === 'codexEntry' && !row.hiddenInBook &&
    !row.vnDiscovery && !row.vnProgressed).map(row => [row.id, row]))
  const owner = new Map(data.visualReferences?.map(row => [row.id, row.entryId]))
  for (const row of data.illustrations) if (entries.get(row.entryId)?.primaryImageId === row.id) owner.set('codex:' + row.id, row.entryId)
  const bookId = data.entities.find(row => row.type === 'book')?.id
  const kept = new Set(data.galleryImages?.filter(row => row.bookId === bookId && row.kept && row.kind !== 'video').map(row => row.id))
  const remap = (id: string) => ids?.get(id) ?? id
  const ref = (id: string) => id.startsWith('codex:') ? 'codex:' + remap(id.slice(6)) : referenceIds?.get(id) ?? id
  const seen = new Set<string>()
  return rows.flatMap(input => {
    const row = cleanWardrobe(input)
    if (seen.has(row.entryId)) throw new Error('Duplicate Character Studio entry.')
    seen.add(row.entryId)
    if (!entries.has(row.entryId)) return []
    const result: Wardrobe = { entryId: remap(row.entryId), looks: [] }
    if (lookIds) lookIds.set(row.entryId, new Map())
    for (const look of row.looks) {
      const preferred = row.preferred === look.id
      if (newId) {
        const next = 'look-' + newId()
        lookIds?.get(row.entryId)?.set(look.id, next)
        look.id = next
      }
      if (preferred) result.preferred = look.id
      look.references = look.references.filter(id => owner.get(id) === row.entryId).map(ref)
      if (look.artwork) look.artwork = look.artwork.filter(id => kept.has(id)).map(remap)
      if (look.preview) {
        if (owner.get(look.preview) === row.entryId) look.preview = ref(look.preview)
        else if (kept.has(look.preview)) look.preview = remap(look.preview)
        else delete look.preview
      }
      const point = look.anchor
      if (point) {
        const choices = drafts.get(point.sceneId)
        if (!choices?.size || (point.draftId && !choices.has(point.draftId))) {
          // A lost boundary must never promote a future Look to a default.
          look.anchor = { scope: 'from', sceneId: 'unplaced' }
        } else point.sceneId = remap(point.sceneId)
      }
      result.looks.push(look)
    }
    return [result]
  })
}
