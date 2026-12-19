import type { ArcEntity, CodexEntryEntity } from '../../data/persistence'
import { MAX_IMAGE_PIXELS, MAX_UPLOAD_BYTES, type ImagePixels } from '../images/illustration-image.ts'
import type { LoreType } from './lore-types.ts'

export type ReferenceSlot = { slotId: string; name: string }
export type ReferenceDetails = { name: string; description: string; tags: string[] }
export type VisualReference = ImagePixels & ReferenceDetails & {
  id: string
  entryId: string
  bookId: string
  slotId: string
  // Keep the last known label if the entry changes type or a definition goes away.
  slotName: string
  isDefault: boolean
  createdAt: number
  updatedAt: number
}

const defaults: Record<string, Record<string, string>> = {
  'lore-character': {
    'character-sheet': 'Character sheet', face: 'Face', 'full-body': 'Full body',
    expressions: 'Expressions', outfits: 'Outfits', accessories: 'Accessories',
  },
  'lore-place': {
    exterior: 'Exterior', interior: 'Interior', environment: 'Environment', map: 'Map',
    'floor-plan': 'Floor plan', architecture: 'Architectural details',
  },
  'lore-object': {
    'object-sheet': 'Object sheet', angles: 'Multiple angles', details: 'Close-up details',
    scale: 'Scale reference', active: 'Active state',
  },
  'lore-group': { emblem: 'Emblem', uniform: 'Uniform', member: 'Typical member', headquarters: 'Headquarters', equipment: 'Equipment' },
  'lore-event': { key: 'Key visual', before: 'Before', during: 'During', after: 'After' },
  'lore-other': { sheet: 'Reference sheet', general: 'General references' },
}

export function builtInSlots(typeId: string): ReferenceSlot[] {
  return Object.entries(defaults[typeId] ?? {}).map(([key, name]) => ({ slotId: `${typeId}:${key}`, name }))
}

export function referenceSlots(type: LoreType, entry: CodexEntryEntity, images: VisualReference[]) {
  const slots = [...builtInSlots(type.id), ...type.referenceSlots ?? [], ...entry.referenceSlots ?? []]
  const ids = new Set(slots.map(slot => slot.slotId))
  for (const image of images) {
    if (ids.has(image.slotId)) continue
    ids.add(image.slotId)
    slots.push({ slotId: image.slotId, name: image.slotName })
  }
  return slots
}

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid Codex visual reference data. Check image owners, sizes and defaults.')
}

function label(value: string, limit: number) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= limit
}

export function validateSlots(slots: ReferenceSlot[], reserved: ReferenceSlot[] = []) {
  if (!Array.isArray(slots) || slots.length > 100) throw new Error('Use up to 100 custom slots.')
  const names = new Set(reserved.map(slot => slot.name.trim().toLowerCase()))
  const ids = new Set(reserved.map(slot => slot.slotId))
  for (const slot of slots) {
    check(slot && typeof slot.slotId === 'string' && /^slot-[a-zA-Z0-9-]{1,80}$/.test(slot.slotId) && !ids.has(slot.slotId))
    if (!label(slot.name, 80)) throw new Error('Enter a slot name of 1–80 characters.')
    const key = slot.name.trim().toLowerCase()
    if (names.has(key)) throw new Error('Choose a different name for each slot.')
    names.add(key)
    ids.add(slot.slotId)
  }
}

export function hasVisualReferences(entities: ArcEntity[], rows?: VisualReference[]) {
  return Boolean(rows?.length || entities.some(entity => entity.referenceSlots !== undefined ||
    (Array.isArray(entity.loreTypes) && entity.loreTypes.some(type => type?.referenceSlots !== undefined))))
}

export function validateVisualReferences(entities: ArcEntity[], rows: VisualReference[] = []) {
  check(Array.isArray(rows) && rows.length <= 20_000)
  const owners = new Map<string, string>()
  for (const entity of entities) {
    if (entity.type === 'codexEntry' && entity.bookId) owners.set(entity.id, entity.bookId)
    if (entity.referenceSlots !== undefined) {
      check(entity.type === 'codexEntry')
      validateSlots(entity.referenceSlots as ReferenceSlot[])
    }
    if (Array.isArray(entity.loreTypes)) for (const type of entity.loreTypes) {
      if (type?.referenceSlots !== undefined) validateSlots(type.referenceSlots, builtInSlots(type.id))
    }
  }
  const ids = new Set<string>(), groups = new Set<string>(), preferred = new Set<string>()
  for (const row of rows) {
    check(row && label(row.id, 512) && !ids.has(row.id) && owners.has(row.entryId) && owners.get(row.entryId) === row.bookId)
    ids.add(row.id)
    check(label(row.slotId, 120) && label(row.slotName, 80) && typeof row.isDefault === 'boolean')
    check(Number.isFinite(row.createdAt) && Number.isFinite(row.updatedAt))
    check(label(row.name, 160) && typeof row.description === 'string' && row.description.length <= 2000)
    check(Array.isArray(row.tags) && row.tags.length <= 32 && row.tags.every(tag => label(tag, 64)))
    check(Number.isSafeInteger(row.width) && row.width > 0 && Number.isSafeInteger(row.height) &&
      row.height > 0 && row.width * row.height <= MAX_IMAGE_PIXELS)
    for (const blob of [row.image, row.thumbnail]) {
      check(blob instanceof Blob && blob.size > 0 && blob.size <= MAX_UPLOAD_BYTES && ['image/png', 'image/jpeg', 'image/webp'].includes(blob.type))
    }
    const group = JSON.stringify([row.entryId, row.slotId])
    groups.add(group)
    if (row.isDefault) {
      check(!preferred.has(group))
      preferred.add(group)
    }
  }
  check(preferred.size === groups.size)
}
