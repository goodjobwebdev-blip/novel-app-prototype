import type Dexie from 'dexie'
import { database, isCodexEntryArchived, type BookEntity, type CodexEntryEntity, type WorldEntity } from '../../data/persistence.ts'
import { entityAvailableInOwner } from '../worlds/world-service.ts'
import { resolveLoreType, storedLoreTypes } from './lore-types.ts'
import { assertImageFile, checkStorageHeadroom, type ImagePixels } from '../images/illustration-image.ts'
import {
  builtInSlots, referenceSlots, validateSlots, validateVisualReferences,
  type ReferenceDetails, type ReferenceSlot, type VisualReference,
} from './visual-references.ts'

const stale = 'These references changed. Close this dialog and reopen it to use the latest version.'
type Owner = BookEntity | WorldEntity
export type ReferenceState = Awaited<ReturnType<typeof readReferences>>
export type ReferenceChange =
  | { action: 'slots'; slots: ReferenceSlot[] }
  | { action: 'save'; id?: string; slotId: string; details: ReferenceDetails; pixels?: ImagePixels }
  | { action: 'prefer' | 'remove'; id: string }

async function readState(db: Dexie, workspaceId: string, entryId: string) {
  const entities = db.table('entities')
  const workspace = await entities.get(workspaceId) as Owner | undefined
  const entry = await entities.get(entryId) as CodexEntryEntity | undefined
  if (entry?.type !== 'codexEntry' || !entityAvailableInOwner(entry, workspace)) throw new Error('This entry is unavailable in this workspace.')
  const owner = await entities.get(entry.bookId) as Owner
  const world = owner.type === 'book' && owner.worldId ? await entities.get(owner.worldId) : undefined
  const own = storedLoreTypes(owner), shared = world ? storedLoreTypes(world) : []
  const type = resolveLoreType([...shared, ...own], entry.typeId ?? entry.category)
  if (!type) throw new Error('Choose an available lore type first.')
  const images = await db.table<VisualReference>('visualReferences').where('entryId').equals(entryId).toArray()
  const slots = referenceSlots(type, entry, images)
  const local = entry.referenceSlots ?? []
  const version = JSON.stringify([owner.id, type.id, slots, local, images.map(row => [row.id, row.updatedAt])])
  return { workspaceId, entryId, bookId: owner.id, slots, local, images, version, archived: isCodexEntryArchived(entry) }
}

export async function readReferences(workspaceId: string, entryId: string) {
  const db: Dexie = await database()
  return db.transaction('r', ['entities', 'visualReferences'], () => readState(db, workspaceId, entryId))
}

export async function changeReferences(before: ReferenceState, change: ReferenceChange) {
  // Decode, validate and estimate space before taking the write lock.
  if (change.action === 'save' && change.pixels) {
    const { image, thumbnail } = change.pixels
    await Promise.all([assertImageFile(image), assertImageFile(thumbnail)])
    await checkStorageHeadroom(image.size + thumbnail.size)
  }
  const db: Dexie = await database()
  return db.transaction('rw', ['entities', 'visualReferences'], async () => {
    const { workspaceId, entryId, bookId } = before
    const state = await readState(db, workspaceId, entryId)
    if (state.archived) throw new Error('Restore this entry before changing its visual references.')
    if (state.version !== before.version) throw new Error(stale)
    const table = db.table<VisualReference>('visualReferences')
    const rows = state.images
    const now = Math.max(Date.now(), ...rows.map(row => row.updatedAt + 1))
    const changed = new Set<VisualReference>()
    const mark = (row: VisualReference, isDefault: boolean) => {
      if (row.isDefault !== isDefault) { row.isDefault = isDefault; changed.add(row) }
    }
    if (change.action === 'slots') {
      const reserved = state.slots.filter(slot => !state.local.some(item => item.slotId === slot.slotId))
      validateSlots(change.slots, reserved)
      for (const row of rows) {
        const name = change.slots.find(slot => slot.slotId === row.slotId)?.name
        if (name && name !== row.slotName) { row.slotName = name; changed.add(row) }
      }
      await db.table('entities').update(entryId, { referenceSlots: change.slots.length ? change.slots : undefined })
    } else {
      const previous = rows.find(row => row.id === change.id)
      if (change.id && !previous) throw new Error(stale)
      if (change.action === 'save') {
        const slot = state.slots.find(slot => slot.slotId === change.slotId)
        if (!slot || (!previous && !change.pixels)) throw new Error('Choose a slot and an image.')
        const { image, thumbnail, width, height } = (change.pixels ?? previous)!
        const { name, description, tags } = change.details
        const row: VisualReference = {
          id: previous?.id ?? `reference-${crypto.randomUUID()}`, bookId, entryId, image, thumbnail, width, height,
          name: name.trim(), description: description.trim(), tags, slotId: slot.slotId, slotName: slot.name,
          isDefault: previous?.slotId === slot.slotId && previous.isDefault,
          createdAt: previous?.createdAt ?? now, updatedAt: now,
        }
        if (previous) rows.splice(rows.indexOf(previous), 1)
        rows.push(row)
        changed.add(row)
      } else if (previous && change.action === 'remove') {
        rows.splice(rows.indexOf(previous), 1)
        await table.delete(previous.id)
      } else if (previous) {
        for (const row of rows) if (row.slotId === previous.slotId) mark(row, row === previous)
      }
      // First upload, moving an image or removing the default can leave a slot without a choice.
      const preferred = new Set(rows.filter(row => row.isDefault).map(row => row.slotId))
      for (const row of rows.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))) {
        if (!preferred.has(row.slotId)) { mark(row, true); preferred.add(row.slotId) }
      }
    }
    for (const row of changed) row.updatedAt = now
    validateVisualReferences([await db.table('entities').get(entryId)], rows)
    if (changed.size) await table.bulkPut([...changed])
    await db.table('entities').update(bookId, { updatedAt: now })
  })
}

export async function saveTypeSlots(ownerId: string, typeId: string, before: ReferenceSlot[], slots: ReferenceSlot[]) {
  validateSlots(slots, builtInSlots(typeId))
  const db: Dexie = await database()
  await db.transaction('rw', ['entities', 'visualReferences'], async () => {
    const owner = await db.table('entities').get(ownerId) as Owner | undefined
    if (!owner || !['book', 'world'].includes(owner.type)) throw new Error('This workspace is no longer available.')
    const types = storedLoreTypes(owner)
    const type = types.find(item => item.id === typeId)
    if (!type || (type.builtin && owner.type === 'book' && owner.worldId)) throw new Error('Edit this type in its owning World.')
    if (JSON.stringify(type.referenceSlots ?? []) !== JSON.stringify(before)) throw new Error(stale)
    if (slots.length) type.referenceSlots = slots
    else delete type.referenceSlots
    const renamed = slots.filter(slot => before.some(old => old.slotId === slot.slotId && old.name !== slot.name))
    if (renamed.length) {
      const owners = [ownerId]
      if (owner.type === 'world') {
        const linked = await db.table('entities').where('worldId').equals(ownerId).filter(row => row.type === 'book').primaryKeys()
        owners.push(...linked as string[])
      }
      const entries = await db.table('entities').where('bookId').anyOf(owners)
        .filter(row => row.type === 'codexEntry' && row.typeId === typeId).primaryKeys()
      await db.table<VisualReference>('visualReferences').where('entryId').anyOf(entries).modify(row => {
        const slot = renamed.find(item => item.slotId === row.slotId)
        if (!slot) return false
        row.slotName = slot.name
        row.updatedAt = Math.max(row.updatedAt + 1, Date.now())
      })
    }
    await db.table('entities').update(ownerId, { loreTypes: types, updatedAt: Date.now() })
  })
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('arc-lore-types-changed'))
}
