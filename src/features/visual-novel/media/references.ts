import type Dexie from 'dexie'
import { database, isCodexEntryArchived, type BookEntity, type CodexEntryEntity, type Illustration } from '../../../data/persistence'
import { BUILTIN_LORE_TYPES, resolveLoreType } from '../../codex/lore-types'
import type { VisualReference } from '../../codex/visual-references'
import type { GalleryImage, GenerationSource } from '../../images/image-generation-types'
import { prepareIllustrationPixels } from '../../images/illustration-image'
import { entityAvailableInBook } from '../../worlds/world-service'
import type { ShotPlan } from './shots'

type Candidate = ShotPlan['references'][number]
type EntryCandidate = Extract<Candidate, { kind: 'codex' }>
type Picture = Pick<Illustration, 'id' | 'image' | 'width' | 'height'>
type Input = { source: GenerationSource; version: number; label: string; instruction: string; dedicated?: EntryCandidate }

function subjectLabel(candidate: Candidate) {
  return candidate.subject || (candidate.role === 'location' ? 'the location' : 'the subject')
}

function input(picture: Picture, version: number, label: string, instruction: string, dedicated?: EntryCandidate): Input | undefined {
  const { id, image, width, height } = picture
  const mime = image.type
  if (!image.size || (mime !== 'image/png' && mime !== 'image/jpeg' && mime !== 'image/webp')) return
  return { source: { id, mime, width, height, data: image }, version, label, instruction, dedicated }
}

function ordinary(candidate: Candidate, row: Illustration | GalleryImage) {
  const version = 'updatedAt' in row ? row.updatedAt : row.createdAt
  if (candidate.role === 'previous') {
    return input(row, version, 'Previous illustration', 'Keep the earlier scene’s layout and props, allowing the new action and cast to change.')
  }
  const subject = subjectLabel(candidate)
  const kind = 'updatedAt' in row ? 'Cover' : 'Earlier picture'
  return input(row, version, kind + ' · ' + subject, candidate.role === 'location'
    ? 'Use the surroundings of ' + subject + ' for the setting.'
    : 'Match the appearance of ' + subject + '.')
}

// Check both the saved story type (in the planner) and today's entry type.
// Older entries can use a category name. A leftover slot on a retyped
// entry, or a custom slot with a matching display name, grants no access.
async function entryImages(db: Dexie, bookId: string, ref: EntryCandidate) {
  const entries = db.table('entities')
  const images = db.table<VisualReference>('visualReferences')
  return db.transaction('r', entries, images, db.table('illustrations'), async () => {
    const book: BookEntity | undefined = await entries.get(bookId)
    const entry: CodexEntryEntity | undefined = await entries.get(ref.entryId)
    if (!entry) return ref.entryId.startsWith('vn-') ? { discovery: true } : undefined
    if (entry.type !== 'codexEntry' || isCodexEntryArchived(entry) || !entityAvailableInBook(entry, book)) return
    const typeId = entry.typeId || resolveLoreType(BUILTIN_LORE_TYPES, entry.category)?.id
    const preferred = ref.slot && ref.slot.startsWith(typeId + ':')
      ? await images.where('entryId').equals(entry.id).filter(row =>
        row.bookId === entry.bookId && row.slotId === ref.slot && row.isDefault === true).first()
      : undefined
    const cover = entry.primaryImageId ? await db.table<Illustration>('illustrations').get(entry.primaryImageId) : undefined
    return {
      preferred,
      cover: cover?.entryId === entry.id && cover.bookId === entry.bookId ? cover : undefined,
      discovery: !entry.primaryImageId,
    }
  })
}

async function dedicatedInput(ref: EntryCandidate, row: VisualReference) {
  // The slot stores an original upload. Never forward its metadata or
  // substitute the small, potentially unreadable Codex thumbnail.
  const pixels = await prepareIllustrationPixels(row.image).catch(() => undefined)
  if (!pixels) return
  const subject = subjectLabel(ref)
  const sheet = ref.slot === 'lore-character:character-sheet'
  const label = (sheet ? 'Character sheet' : 'Environment') + ' · ' + subject
  const instruction = sheet
    ? 'Match the face, hair and proportions of ' + subject + '. Use the requested pose and expression. Omit sheet panels, labels and alternate views.'
    : 'Use the architecture and surroundings of ' + subject + '. Adapt the view and lighting to the scene.'
  return input({ id: row.id, ...pixels }, row.updatedAt, label, instruction, ref)
}

export async function resolveReferences(plan: ShotPlan, limit: number,
  privatePicture: (ref: Candidate) => Promise<GalleryImage | undefined>) {
  const selected: Input[] = []
  for (const candidate of plan.references) {
    if (selected.length >= limit) break
    let result: Input | undefined
    if (candidate.kind === 'codex') {
      const db = await database()
      const current = await entryImages(db, plan.bookId, candidate)
      if (!current) continue
      if (current.preferred) result = await dedicatedInput(candidate, current.preferred)
      if (!result && current.cover) result = ordinary(candidate, current.cover)
      if (!result && !current.discovery) continue
    }
    if (!result) {
      const picture = await privatePicture(candidate)
      // Both previous shots and published discoveries can point at a
      // private still whose bytes were later replaced in place.
      if (picture && picture.provider !== 'novelai') result = ordinary(candidate, picture)
    }
    if (result && !selected.some(item => item.source.id === result.source.id)) selected.push(result)
  }

  // Decoding a later image may have given another tab time to hide a
  // character or replace its sheet. Recheck after all encoding is complete.
  for (const item of selected) {
    if (!item.dedicated) continue
    const after = await entryImages(await database(), plan.bookId, item.dedicated)
    if (after?.preferred?.id !== item.source.id || after.preferred.updatedAt !== item.version) {
      throw new Error('The reference images changed during preparation. Review them before generating.')
    }
  }

  // Only after fallbacks, deduplication and capacity checks is the image
  // numbering known. Legacy requests keep their exact prompt.
  const instructions = selected.some(item => item.dedicated)
    ? selected.map((item, index) => 'Image ' + (index + 1) + ': ' + item.instruction)
    : []
  return {
    usesSlots: instructions.length > 0,
    prompt: [plan.prompt, ...instructions].join('\n'),
    sources: selected.map(({ source }, index) => ({ ...source, name: 'reference-' + (index + 1) })),
    labels: selected.map(item => item.label),
    version: JSON.stringify(selected.map(item => [item.source.id, item.version, item.label])),
  }
}
