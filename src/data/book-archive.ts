import { validateArchivedVariation } from '../features/images/novelai-pricing.ts'
import { checkedRecipe } from '../features/images/novelai-recipe.ts'
import { validPromptBoundaries } from '../features/images/prompt-boundaries.ts'
import { portableLooks, validateIdentities, type LookIds } from '../features/studio/portable.ts'
import { builtins, cleanPreset } from '../features/images/generation-presets.ts'
import { portableCatalog, portableVersions, publicMediaIds } from '../features/images/media-catalog.ts'
import { hasVisualReferences, validateVisualReferences, type VisualReference } from '../features/codex/visual-references.ts'
import { validateVisualNovelArchive } from './vn-archive-validation.ts'
import { galleryCopyId, validateShotAssets } from './vn-archive-images.ts'
import { remapVisualNovelArchive } from './vn-archive-remap.ts'
import { hasVisualNovelContinuity, rebaseVisualNovelArchive } from './vn-archive-continuity.ts'
import { arcPresets } from '../features/writing/arc-presets.ts'
import { ChangeSet } from '@codemirror/state'
import { validateAuthorPlanning, type AuthorPlanning } from '../features/author-planning/author-planning'
import { isThreadCatalog, isThreadLinks } from '../features/plot-threads/threads.ts'
import { isEventNotes } from '../features/character-timeline/event-note-data.ts'
import { BUILTIN_LORE_TYPES, storedLoreTypes } from '../features/codex/lore-types.ts'
import { remapArticleLinkDocument, remapArticleLinks } from '../features/codex/codex-article-links.ts'
import type { ChatMessageEntity, ChatToolExecution } from '../features/chat/chat-service'
import { activeMemory, createMemory, type ChatMemory } from '../features/chat/chat-memory.ts'
import { locateCitedSourceRange, type CitedSourcePassage } from '../features/chat/passage-location.ts'

import { locateDiscussionPassage, type DiscussionPassage } from '../features/chat/discussion-passage.ts'
import type { StoryCutoff } from '../features/codex/codex-timeline'
import type { CodexEntryEntity, StructuralEntity } from './persistence'
import { readDrafts, sceneDrafts, type DraftMetadata } from '../features/scene-drafts/drafts.ts'
import { documentBlocks, protectedRanges, remapDocumentBlocks } from '../features/editor/document-projection.ts'
import type { GalleryImage, ImageJob } from '../features/images/image-generation-types'
import { imageSize } from '../features/images/image-settings'
import { validateNovelAiImage } from '../features/images/novelai-image.ts'
import { buildLeonardoRequest } from '../features/images/leonardo-contracts'
import type { ArcEntity, BookArchiveData, Illustration } from './persistence'
import { assertImageFile, mediaSizeProblem } from '../features/images/illustration-image'
import { validateArchiveChats } from './archive-chat.ts'
import { independentEditorImage } from './archive-images.ts'
import { portableProfileKinds, sanitizeProfileSettings, sanitizeSettingsProfile, type BookProfileSelections, type SettingsProfile } from '../features/settings/settings-profiles'

export const CURRENT_BOOK_MEDIA_FORMAT = 3
const MAGIC = 'ARCBK001'
const MAX_MANIFEST = 64 * 1024 * 1024
const MAX_ARCHIVE = 2_000_000_000
const TYPES = new Set(['book', 'series', 'act', 'chapter', 'scene', 'note', 'codexEntry', 'summary', 'chat', 'chatMessage', 'settings'])
const REF_KEYS = new Set(['versionSetId', 'parkedUnder', 'chatPromptPresetId', 'characterPromptPresetId', 'goalId', 'linkedEntityId', 'jobId', 'directUserMessageId', 'sceneId', 'anchorBookId', 'typeId', 'ownerId', 'bookId', 'entryId', 'parentId', 'seriesId', 'sourceEntityId', 'entityId', 'sourceId', 'targetId', 'primaryImageId', 'assetId', 'messageId', 'chatId', 'lastOpenedSceneId', 'sourceParentId', 'targetParentId', 'beforeId'])
const REF_ARRAYS = new Set(['compatibleLoreTypeIds', 'skillNoteIds', 'structuralIds', 'noteIds', 'codexEntryIds', 'sourceIds', 'planCharacterIds', 'planDismissedCharacterIds'])

export function validateBookGameplay(data: BookArchiveData) {
  validateIdentities(data.entities)
  validateVisualReferences(data.entities, data.visualReferences)
  validateVisualNovelArchive(data)
  validateShotAssets(data)
}

// Navigation is device-local, not portable Book content or settings.
function portableBookData(data: BookArchiveData): BookArchiveData {
  validateBookGameplay(data)
  const navigationIds = new Set(data.entities.filter(entity => entity.type === 'settings' && entity.settingsType === 'workspace-owner').map(entity => entity.id))
  return { ...data, entities: data.entities.filter(entity => !navigationIds.has(entity.id)), snapshots: data.snapshots.filter(row => !navigationIds.has(row.entityId)) }
}

// Backup, the locked sync snapshot, and import must visit the same blocks.
// Alternate prose lives in the scene row, outside the main manuscript text.
function* archiveBlocks(entities: ArcEntity[], snapshots: BookArchiveData['snapshots']) {
  for (const entity of entities) {
    yield* documentBlocks(entity.content ?? '')
    if (Array.isArray(entity.checkpoints)) {
      for (const point of entity.checkpoints) yield* documentBlocks(point.content ?? '')
    }
    if (entity.type !== 'scene') continue
    const drafts = entity.sceneDrafts as { alternatives?: unknown } | undefined
    if (Array.isArray(drafts?.alternatives)) {
      for (const draft of drafts.alternatives) {
        if (typeof draft?.content === 'string') yield* documentBlocks(draft.content)
      }
    }
  }
  for (const snapshot of snapshots) yield* documentBlocks(snapshot.content)
}

export function referencedBookAssets(entities: ArcEntity[], snapshots: BookArchiveData['snapshots']) {
  const ids = new Set<string>()
  for (const { block } of archiveBlocks(entities, snapshots)) if (block.assetId) ids.add(block.assetId)
  return ids
}

// Do not treat every binary record as public. A Book snapshot can also
// contain private player art, shared World media and archived Codex entries.
function archiveCatalog(data: Pick<BookArchiveData, 'entities' | 'galleryImages' | 'illustrations' | 'visualReferences' | 'mediaCatalog'>, ids?: Map<string, string>, newId?: () => string, referenceIds?: Map<string,string>, lookIds?: LookIds) {
  const { mediaCatalog, entities, galleryImages = [], illustrations } = data
  if (!mediaCatalog) return
  const assets = publicMediaIds(galleryImages, illustrations)
  if (mediaCatalog.wardrobes === undefined && mediaCatalog.artDirection === undefined && mediaCatalog.sceneLinks === undefined) return portableCatalog(mediaCatalog, assets, ids, newId)
  const bookId = entities.find(row => row.type === 'book')?.id
  const drafts = new Map<string, Set<string>>()
  const covers = new Map<string, string>()
  for (const entity of entities) {
    if (!bookId || entity.bookId !== bookId || entity.hiddenInBook) continue
    if (entity.type === 'scene') {
      const rows = readDrafts(entity as StructuralEntity)
      if (rows) drafts.set(entity.id, new Set(rows.filter(row => row.format !== 'visualNovel').map(row => row.id)))
    }
    if (entity.type === 'codexEntry' && !entity.archivedAt && typeof entity.primaryImageId === 'string') {
      covers.set(entity.id, entity.primaryImageId)
    }
  }
  const eligible = illustrations.filter(row => row.bookId === bookId && covers.get(row.entryId) === row.id)
  const saved = galleryImages.filter(row => row.bookId === bookId && !row.id.startsWith('codex:'))
  const projected = portableCatalog(mediaCatalog, assets, ids, newId, {
    drafts, assets: publicMediaIds(saved, eligible), stills: publicMediaIds(saved.filter(row => row.kind !== 'video'), eligible),
  })
  if (mediaCatalog.wardrobes === undefined) return projected
  return { ...(projected ?? { labels: [], collections: [] }), wardrobes: portableLooks(mediaCatalog.wardrobes, data, drafts, ids, referenceIds, newId, lookIds) }
}

// Covers, slot variations and Looks have different ID namespaces. Rebase only
// the recorded identity. A missing source still has a name and original digest.
function remapGallery(row: GalleryImage, remap: (row: GalleryImage) => GalleryImage,
  ids: Map<string, string>, referenceIds: Map<string, string>, lookIds?: LookIds) {
  const copy = remap(row)
  if (row.novelaiRecipe?.vibe) {
    copy.novelaiRecipe = checkedRecipe(row)
    const source = copy.novelaiRecipe?.vibe?.source
    if (source?.gallery) {
      source.id = ids.get(source.id) ?? source.id
      if (source.gallery.owner) source.gallery.owner = ids.get(source.gallery.owner) ?? source.gallery.owner
    }
    return copy
  }
  if (row.novelaiRecipe?.reference === undefined && row.novelaiRecipe?.base === undefined && row.novelaiRecipe?.inpaint === undefined) return copy
  copy.novelaiRecipe = checkedRecipe(row)
  const source = copy.novelaiRecipe?.reference?.source ?? copy.novelaiRecipe?.base?.source ?? copy.novelaiRecipe?.inpaint?.source
  valid(source)
  const map = (id: string) => ids.get(id) ?? id
  if (source.kind !== 'upload') {
    if (source.slot) source.id = referenceIds.get(source.id) ?? source.id
    else if (source.id.startsWith('codex:')) source.id = 'codex:' + map(source.id.slice(6))
    else source.id = map(source.id)
  }
  if (source.bookId) source.bookId = map(source.bookId)
  if (source.entryId) source.entryId = map(source.entryId)
  if (source.look) {
    const { entryId, lookId } = source.look
    source.look = { entryId: map(entryId), lookId: lookIds?.get(entryId)?.get(lookId) ?? lookId }
  }
  return copy
}

// Draft IDs are local to each scene. A draft named "original" (or even one
// sharing a global article ID) retains its identity in discussions and play.
function remapDrafts(value: DraftMetadata, ids: Map<string, string>) {
  return {
    ...value, main: { ...value.main },
    alternatives: value.alternatives.map(draft => typeof draft.content === 'string'
      ? { ...draft, content: remapDocumentContent(draft.content, ids) } : { ...draft }),
  }
}

function remapDocumentContent(content: string, ids: Map<string, string>): string {
  return remapArticleLinks(remapDocumentBlocks(content, ids), ids)
}

function archiveScenePositions(source: string, ids: Map<string, string>) {
  const blocks = remapDocumentBlocks(source, ids)
  const links = remapArticleLinkDocument(blocks, ids)
  const positions = ChangeSet.of(links.changes, blocks.length)
  // Call with visible boundaries only. A complete block before the boundary
  // can change length, including when its ID is replaced during import.
  const offset = (pos: number) => blocks === source ? pos : remapDocumentBlocks(source.slice(0, pos), ids).length
  return { offset, positions, content: links.content }
}

function archiveScenePassages(source: string, ids: Map<string, string>) {
  const excluded = protectedRanges(source)
  const { offset, positions, content } = archiveScenePositions(source, ids)
  return (citation: CitedSourcePassage) => {
    const span = locateCitedSourceRange(source, citation, excluded)
    if (span === 'invalid') return
    if (typeof span === 'string') {
      // Keep the historical quote recoverable when this book's author restores it.
      const quote = remapArticleLinks(citation.quote, ids)
      return { from: 0, to: quote.length, quote, requireUniqueMatch: true }
    }
    // A visible citation never crosses a block, so block edits can only shift its start.
    const start = offset(span.from)
    const from = positions.mapPos(start, -1)
    const to = positions.mapPos(start + citation.quote.length, 1)
    return { from, to, quote: content.slice(from, to), requireUniqueMatch: undefined }
  }
}

function archiveCharacterPosition(source: string, ids: Map<string, string>) {
  const hidden = protectedRanges(source)
  const { offset, positions, content } = archiveScenePositions(source, ids)
  return (position: number) => {
    // A longer destination must never make an invalid old position valid.
    if (!Number.isSafeInteger(position) || position < 0 || position > source.length) return -1
    if (source === content) return position
    // A caret inside a protected range has seen only the prose preceding it.
    const block = hidden.find(range => range.from < position && position < range.to)
    return positions.mapPos(offset(block?.from ?? position), -1)
  }
}

function archiveChatPassages(entities: ArcEntity[], sourceBookId: string, ids: Map<string, string>) {
  const scenes = new Map(entities.filter(row => row.type === 'scene' && row.bookId === sourceBookId).map(row => [row.id, row]))
  const transforms = new Map<string, ReturnType<typeof archiveScenePassages>>()
  const copyExecution = (execution: ChatToolExecution) => {
    if (execution?.name !== 'search_passages' || typeof execution.result !== 'string') return execution
    let payload
    try { payload = JSON.parse(execution.result) } catch { return execution }
    if (payload?.ok !== true || !Array.isArray(payload.results)) return execution
    const results = payload.results.map((row: Record<string, unknown> | null) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return row
      const scene = row.bookId === sourceBookId && typeof row.sceneId === 'string' && scenes.get(row.sceneId)
      if (scene && typeof row.quote === 'string' && typeof row.from === 'number' && typeof row.to === 'number') {
        let transform = transforms.get(scene.id)
        if (!transform) {
          transform = archiveScenePassages(scene.content ?? '', ids)
          transforms.set(scene.id, transform)
        }
        const span = transform({ from: row.from, to: row.to, quote: row.quote, requireUniqueMatch: row.requireUniqueMatch === true })
        if (span) return { ...row, ...span, bookId: ids.get(sourceBookId) ?? sourceBookId, sceneId: ids.get(scene.id) ?? scene.id }
      }
      return { ...row, bookId: '', sceneId: '' }
    })
    return { ...execution, result: JSON.stringify({ ...payload, results }) }
  }

  const cutoffs = new Map<string, ReturnType<typeof archiveCharacterPosition>>()
  const cutoffOf = (row: ArcEntity) =>
    ((row.type === 'chat' ? row.character : row.characterBoundary) as { cutoff?: StoryCutoff } | undefined)?.cutoff
  const positions = new Map<string, ReturnType<typeof archiveScenePositions>>()
  return (original: ArcEntity, copy: ArcEntity) => {
    // Character Chat uses raw scene offsets. Retain the original fingerprint:
    // moving a position does not authorize history from different sources.
    const cutoff = cutoffOf(original)
    const targetCutoff = cutoffOf(copy)
    if (cutoff?.bookId === sourceBookId && typeof cutoff.position === 'number' && targetCutoff) {
      const scene = scenes.get(cutoff.sceneId)
      if (typeof scene?.content === 'string') {
        let map = cutoffs.get(scene.id)
        if (!map) {
          map = archiveCharacterPosition(scene.content, ids)
          cutoffs.set(scene.id, map)
        }
        targetCutoff.position = map(cutoff.position)
      }
    }
    if (copy.type !== 'chatMessage') return
    if (Array.isArray(copy.toolExecutions)) copy.toolExecutions = copy.toolExecutions.map(copyExecution)

    // Ask Chat selections use CodeMirror offsets, including when a selection
    // crosses private blocks. Never search for the quote at another occurrence.
    const passage = original.discussion as DiscussionPassage | undefined
    if (!passage || passage.bookId !== sourceBookId || typeof passage.text !== 'string') return
    const scene = scenes.get(passage.sceneId)
    if (typeof scene?.content !== 'string') return
    const target = copy.discussion as DiscussionPassage
    const body = passage.draftId === undefined ? scene.content
      : sceneDrafts(scene as StructuralEntity).find(draft => draft.id === passage.draftId)?.content
    if (body === undefined) return // A deleted draft keeps its historical quotation.
    const source = body.replace(/\r\n?/g, '\n')
    const key = JSON.stringify([scene.id, passage.draftId])
    let transform = positions.get(key)
    if (!transform) {
      transform = archiveScenePositions(source, ids)
      positions.set(key, transform)
    }
    if (source === transform.content) return
    const ranges = locateDiscussionPassage(source, passage)
    const moved = ranges.length ? {
      ...target,
      from: transform.positions.mapPos(transform.offset(ranges[0].from), -1),
      to: transform.positions.mapPos(transform.offset(ranges.at(-1)!.to), 1),
      text: remapArticleLinks(passage.text, ids),
    } : undefined
    // A stale selection could accidentally match different prose after a shift.
    copy.discussion = moved && locateDiscussionPassage(transform.content, moved).length
      ? moved : { ...target, from: 0, to: 0 }
  }
}

type StoredGalleryImage = Omit<GalleryImage, 'image' | 'thumbnail'> & { imageSize: number; imageType: string; thumbnailSize: number; thumbnailType: string }
type StoredImage = Omit<Illustration, 'image' | 'thumbnail'> & { imageSize: number; imageType: string; thumbnailSize: number; thumbnailType: string }

// Explicit connection schema plus credential aliases from historical adapters. Strip whole
// connection objects, not just secrets: endpoint/account/fingerprint data is local-only too.
const CONNECTION_FIELDS = new Set(['apikey', 'openaiapikey', 'baseurl', 'providerprofiles', 'keys', 'connections', 'connection', 'connectionid', 'connectionids', 'connectionconfig', 'endpoint', 'endpoints', 'account', 'accountid', 'accountname', 'accountfingerprint', 'connectionfingerprint', 'localconnectionfingerprint', 'credentialfingerprint', 'credentials', 'accesstoken', 'refreshtoken', 'apitoken', 'authtoken', 'bearertoken', 'sessiontoken', 'privatekey', 'clientid', 'authorization', 'password', 'secret', 'token', 'owner', 'heartbeat', 'providerjobid', 'novelaisubmitted', 'novelairetryid', 'novelaiinpaint', 'editmask', 'novelaibase', 'novelaivibe', 'novelaireference', 'localreferenceapproval'])
function withoutKeys(value: unknown, depth = 0, path: string[] = []): any {
  if (depth > 80) throw new Error('This backup contains excessively nested data.')
  if (value instanceof Blob) return value
  if (Array.isArray(value)) return value.map(item => withoutKeys(item, depth + 1, path))
  if (value && typeof value === 'object') {
    // Only the actual Character participant schema owns non-credential speaker tokens.
    // An unrelated object with entryId/label must not bypass credential stripping.
    const participant = path.at(-2) === 'character' && path.at(-1) === 'participants' && typeof (value as { entryId?: unknown }).entryId === 'string' && typeof (value as { label?: unknown }).label === 'string'
    return Object.fromEntries(Object.entries(value).filter(([key]) => (key === 'token' && participant) || (!CONNECTION_FIELDS.has(key.toLowerCase().replace(/[_-]/g, '')) && !/(apikey|credential|connection|endpoint|account|baseurl|secret|password|authorization)/i.test(key))).map(([key, item]) => [key, withoutKeys(item, depth + 1, [...path, key])]))
  }
  return value
}

function portableProfiles(entities: ArcEntity[], definitions?: SettingsProfile[]): SettingsProfile[] | undefined {
  const selections = entities.filter(entity => entity.type === 'settings' && entity.settingsType === 'profiles-book')
  if (!selections.length) return undefined
  valid(selections.length === 1)
  const metadata = selections[0].modelMetadata
  if (metadata !== undefined) valid(metadata && typeof metadata === 'object' && !Array.isArray(metadata) && Object.entries(metadata).every(([key, length]) => /^(openrouter|nanogpt|openai|litellm|compatible|novelai|fake):\S/.test(key) && Number.isSafeInteger(length) && Number(length) > 0))
  const profiles = definitions ?? selections[0].definitions as SettingsProfile[] | undefined
  valid(Array.isArray(profiles) && profiles.length <= 1000)
  const clean = profiles.map(sanitizeSettingsProfile), byId = new Map(clean.map(profile => [profile.id, profile]))
  valid(byId.size === clean.length)
  const value = selections[0].value as BookProfileSelections
  for (const kind of portableProfileKinds(value)) valid(typeof value?.[kind] === 'string' && byId.get(value[kind])?.kind === kind)
  for (const profile of clean.filter(profile => profile.kind === 'text')) {
    valid(byId.get(profile.settings.chatPromptPresetId ?? '')?.kind === 'chat')
    valid(byId.get(profile.settings.characterPromptPresetId ?? '')?.kind === 'character')
  }
  selections[0].definitions = clean
  return clean
}

/** Stable, book-specific identities make World snapshots safe for existing book sync.
 * The canonical World records are never modified or included in the payload. */
export function portableWorldBookSnapshot(data: BookArchiveData, bookId: string): BookArchiveData {
  data = portableBookData(data)
  const book = data.entities.find(entity => entity.type === 'book' && entity.id === bookId)
  if (!book) throw new Error('The snapshot is missing its Book.')
  const ids = new Map<string, string>()
  if (book.worldId) ids.set(book.worldId, bookId)
  const sharedIds = new Set(data.entities.filter(entity => entity.worldId && entity.type !== 'book').map(entity => entity.id))
  const entryIds = new Set(data.entities.filter(entity => entity.type === 'codexEntry').map(entity => entity.id))
  const snapshotId = (value: string) => `world-snapshot-${bookId}-${value}`
  for (const value of sharedIds) ids.set(value, snapshotId(value))
  for (const row of data.snapshots) if (sharedIds.has(row.entityId)) ids.set(row.id, snapshotId(row.id))
  for (const row of data.dependencies) if (row.bookId !== bookId) ids.set(row.id, snapshotId(row.id))
  for (const row of [...data.illustrations, ...(data.galleryImages ?? [])]) if (row.bookId !== bookId) ids.set(row.id, snapshotId(row.id))
  const visualReferences = data.visualReferences?.map(row => ({
    ...row, bookId, entryId: ids.get(row.entryId) ?? row.entryId,
    id: sharedIds.has(row.entryId) ? snapshotId(row.id) : row.id,
  }))
  const visualNovel = data.visualNovel && remapVisualNovelArchive(data.visualNovel, ids)
  const referenceIds = new Map(data.visualReferences?.map((row, i) => [row.id, visualReferences![i].id]))
  const mediaCatalog = archiveCatalog(data, ids, undefined, referenceIds)
  const { mediaCatalog: _rawCatalog, ...snapshot } = data
  const copyPassages = archiveChatPassages(data.entities, bookId, ids)
  const localTriggers = new Set(data.entities.filter(entity => entity.type === 'codexEntry' && !entity.worldId).flatMap(entity => (entity.autoIncludeTriggers as string[] ?? []).map(trigger => trigger.trim().replace(/\s+/g, ' ').toLocaleLowerCase())))
  const remap = (value: any, key = '', depth = 0): any => {
    if (depth > 80) throw new Error('This snapshot contains excessively nested data.')
    // Thread IDs are local to the book, even when they match a World ID.
    if (key === 'plotThreads') return structuredClone(value)
    if (key === 'sceneDrafts' && Array.isArray(value?.alternatives)) return remapDrafts(value, ids)
    // Hidden World entries are absent from this snapshot. Omit their private notes as well.
    if (key === 'characterEventNotes' && isEventNotes(value)) value = value.filter(note => entryIds.has(note.entryId))
    if (value instanceof Blob) return value
    if (Array.isArray(value)) return value.map(item => remap(item, key, depth + 1))
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([name]) => !['worldId', 'hiddenWorldEntryIds'].includes(name)).map(([name, item]) => [name, remap(item, name, depth + 1)]))
    if (typeof value === 'string') {
      if (key === 'content') return remapDocumentContent(value, ids)
      if (REF_KEYS.has(key) || REF_ARRAYS.has(key) || key === 'id') return ids.get(value) ?? value
      if (key === 'directImageReferenceIds' && value.startsWith('codex:')) return `codex:${ids.get(value.slice(6)) ?? value.slice(6)}`
    }
    return value
  }
  return {
    ...snapshot,
    ...(visualReferences && { visualReferences }),
    ...(visualNovel && { visualNovel }),
    entities: data.entities.filter(entity => entity.type !== 'world').map(entity => {
      const copy = remap(entity) as ArcEntity
      if (copy.type === 'chat' || copy.type === 'chatMessage') copyPassages(entity, copy)
      if (entity.worldId && entity.type === 'codexEntry') {
        copy.bookId = bookId; copy.parentId = bookId
        copy.autoIncludeTriggers = (entity.autoIncludeTriggers as string[] ?? []).filter(trigger => !localTriggers.has(trigger.trim().replace(/\s+/g, ' ').toLocaleLowerCase()))
      }
      return copy
    }),
    snapshots: data.snapshots.map(row => remap(row)),
    dependencies: data.dependencies.map(row => ({ ...remap(row), bookId })),
    illustrations: data.illustrations.map(row => ({ ...remap(row), bookId })),
    ...(mediaCatalog && { mediaCatalog }),
    galleryImages: data.galleryImages && portableVersions(data.galleryImages, data.illustrations, ids).map(row => ({
      ...remapGallery(independentEditorImage(row), remap, ids, referenceIds), bookId,
    })),
    imageJobs: data.imageJobs?.map(row => remap(row)),
  }
}

type BookEncoding = 'current' | 'legacy' | 'catalog' | 'presets'

function bookArchiveParts(data: BookArchiveData) {
  data = portableBookData(data)
  valid(data.entities.every(entity => entity.type !== 'world' && !entity.worldId))
  // Never write a Book (including a sync snapshot) that the reader
  // would reject. Keep every valid historical representation byte-exact.
  for (const row of [...data.illustrations, ...(data.galleryImages ?? []), ...(data.visualReferences ?? [])]) {
    const problem = mediaSizeProblem(row.image.size, row.thumbnail.size, 'kind' in row ? row.kind : undefined)
    if (problem) {
      const location = 'entryId' in row ? 'Codex' : 'Gallery'
      throw new Error(problem + ` Book backup stopped. Find the ${row.width} × ${row.height} artwork in ${location} and download it before removing it. Nothing was changed.`)
    }
  }
  const images: StoredImage[] = data.illustrations.map(({ image, thumbnail, ...rest }) => ({ ...rest, imageSize: image.size, imageType: image.type, thumbnailSize: thumbnail.size, thumbnailType: thumbnail.type }))
  const mediaCatalog = archiveCatalog(data)
  if ((data.galleryImages?.length ?? 0) > 20_000) throw new Error('This backup exceeds the 20,000 image Gallery limit.')
  const gallery: StoredGalleryImage[] = portableVersions(data.galleryImages ?? [], data.illustrations).map(row => {
    const { image, thumbnail, ...rest } = row
    if (rest.novelaiRecipe) rest.novelaiRecipe = checkedRecipe(row)
    return { ...rest, imageSize: image.size, imageType: image.type, thumbnailSize: thumbnail.size, thumbnailType: thumbnail.type }
  })
  const entities = data.entities.map((entity) => entity.type === 'settings' ? withoutKeys(entity.settingsType === 'ai' ? { ...entity, value: sanitizeProfileSettings(entity.value as Parameters<typeof sanitizeProfileSettings>[0]) } : entity) : entity.type === 'chatMessage' && Array.isArray(entity.imageGenerations) ? { ...entity, imageGenerations: entity.imageGenerations.map((proposal: any) => ({ ...proposal, ...(proposal.draft ? { draft: { ...proposal.draft, sources: [], promptHistory: undefined } } : {}) })) } : entity)
  const settingsProfiles = portableProfiles(entities, data.settingsProfiles)
  const references = hasVisualReferences(entities, data.visualReferences) ? (data.visualReferences ?? []).map(
    ({ image, thumbnail, ...rest }) => ({ ...rest, imageSize: image.size, imageType: image.type, thumbnailSize: thumbnail.size, thumbnailType: thumbnail.type }),
  ) : undefined
  const version = references ? 6 : data.visualNovel ? 5 : settingsProfiles ? 4 : (data.galleryImages ?? []).some((asset) => asset.kind === 'video') ? 3 : 2
  const jobs = (data.imageJobs ?? []).map(({ sceneTarget: _target, lineage: _lineage, sources: _sources, providerJobId: _providerJobId, owner: _owner, heartbeat: _heartbeat, ...job }) => job)
  // A validated alias map may have a story alias such as "secret". Its
  // typed values must survive the general settings credential filter.
  const metadata = withoutKeys({ format: 'arc-book', version, entities, settingsProfiles, snapshots: data.snapshots, dependencies: data.dependencies, illustrations: images, galleryImages: gallery, imageJobs: jobs, mediaCatalog, visualReferences: references })
  const blobs = [...data.illustrations, ...(data.galleryImages ?? []), ...(data.visualReferences ?? [])].flatMap(image => [image.image, image.thumbnail])
  return { metadata, blobs, visualNovel: data.visualNovel }
}

function packBookArchive({ metadata, blobs, visualNovel }: ReturnType<typeof bookArchiveParts>, format: BookEncoding): Blob {
  const { mediaCatalog, visualReferences, ...common } = metadata
  const manifest = new TextEncoder().encode(JSON.stringify({ ...common,
    ...(format === 'legacy' ? { mediaCatalog } : { mediaFormat: format === 'catalog' ? 1 : format === 'presets' ? 2 : CURRENT_BOOK_MEDIA_FORMAT, mediaCatalog: mediaCatalog ?? { labels: [], collections: [] } }),
    visualReferences, visualNovel }))
  if (manifest.length > MAX_MANIFEST) throw new Error('Book metadata is too large for this archive version.')
  const header = new Uint8Array(12)
  header.set(new TextEncoder().encode(MAGIC))
  new DataView(header.buffer).setUint32(8, manifest.length)
  const archive = new Blob([header, manifest, ...blobs], { type: 'application/octet-stream' })
  if (archive.size > MAX_ARCHIVE) throw new Error('This backup exceeds the current 2 GB archive limit.')
  return archive
}

/** A versioned binary archive: JSON metadata followed by image blobs (no base64 overhead). */
export function encodeBookArchive(data: BookArchiveData, format: BookEncoding = 'current'): Blob {
  return packBookArchive(bookArchiveParts(data), format)
}

/** Comparison only. Keep the full manuscript, media metadata and binary payload
 * in every candidate. Yield one at a time so sync can stop on an exact match. */
export function* previousBookArchives(data: BookArchiveData, marker?: number): Generator<Blob> {
  if (marker !== undefined && marker >= CURRENT_BOOK_MEDIA_FORMAT) return
  const parts = bookArchiveParts(data)
  const formats: BookEncoding[] = marker === 2 ? ['presets'] : ['presets', 'legacy', 'catalog']
  for (const format of formats) yield packBookArchive(parts, format)

  // #618 predates two defaults added by profile normalization. Early format
  // 3 writers also stored marker 2, first without either default, then with
  // the output budget. A non-default value rules out the older layout.
  type HistoricalProfile = { ui?: Partial<SettingsProfile['ui']>; settings: Partial<SettingsProfile['settings']> }
  const profiles: HistoricalProfile[] | undefined = parts.metadata.settingsProfiles
  if (!profiles?.length) return
  for (const { ui } of profiles) {
    if (!ui) continue
    const scene = ui.sceneGeneration
    if (!scene?.startOnNewLine || scene.trim !== 'off' || Object.keys(scene).length !== 2) return
  }

  // portableProfiles writes the same definitions twice. Work only on the
  // private, sanitized copies, never the snapshot used for a PUT or lock check.
  const selection = parts.metadata.entities.find((row: ArcEntity) => row.type === 'settings' && row.settingsType === 'profiles-book')
  selection.definitions = profiles
  for (const { ui } of profiles) if (ui) delete ui.sceneGeneration
  yield packBookArchive(parts, 'current')

  if (profiles.some(({ settings }) => settings.novelaiMaxTokens !== 1000)) return
  for (const { settings } of profiles) delete settings.novelaiMaxTokens
  for (const format of formats) yield packBookArchive(parts, format)
  yield packBookArchive(parts, 'current')
}

function valid(condition: unknown): asserts condition {
  if (!condition) throw new Error('This book backup is incomplete or invalid. Nothing was imported.')
}
function validateComposition(row: Pick<GalleryImage, 'basePromptLength' | 'basePromptTail' | 'novelaiStyle' | 'baseSourceCount' | 'prompt' | 'batch' | 'preset'>) {
  if (row.batch !== undefined) {
    valid(row.batch && typeof row.batch.id === 'string' && /^batch-[a-zA-Z0-9-]{1,100}$/.test(row.batch.id))
    const { id, position, count } = row.batch
    valid([2,4,8].includes(count) && Number.isInteger(position) && position >= 1 && position <= count)
    row.batch = { id, position, count }
  }
  if (row.preset !== undefined) {
    valid(row.preset?.definition && typeof row.preset.definition.id === 'string')
    const { definition, subject, lighting, composition } = row.preset
    valid(typeof subject === 'string' && !!subject.trim() && subject.length <= 500)
    for (const field of [lighting, composition]) valid(field === undefined || (typeof field === 'string' && field.length <= 500))
    const id = definition.id
    const builtin = builtins.some(item => item.id === id)
    const clean = cleanPreset({ ...definition, id: builtin ? 'custom-snapshot' : id })
    row.preset = { definition: { ...clean, id }, subject, lighting, composition }
  }
  valid(validPromptBoundaries(row))
  if (row.novelaiStyle) row.novelaiStyle = { offset: row.novelaiStyle.offset, length: row.novelaiStyle.length }
  if (row.basePromptTail) row.basePromptTail = { offset: row.basePromptTail.offset, length: row.basePromptTail.length }
  if (row.baseSourceCount !== undefined) valid(Number.isSafeInteger(row.baseSourceCount) && row.baseSourceCount >= 0 && row.baseSourceCount <= 10)
}

function checkArchivedSizes(image: number, thumbnail: number, kind = 'image') {
  valid(Number.isSafeInteger(image) && image > 0 && Number.isSafeInteger(thumbnail) && thumbnail > 0)
  const problem = mediaSizeProblem(image, thumbnail, kind)
  if (problem) throw new Error(problem + ' Nothing was imported. Keep the backup and recover the artwork on the original device.')
}

async function assertArchivedVideo(video: Blob) {
  const bytes = new Uint8Array(await video.slice(0, 12).arrayBuffer())
  const mp4 = bytes.length >= 8 && new TextDecoder().decode(bytes.slice(4, 8)) === 'ftyp'
  const webm = bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3
  valid(mp4 || webm)
}

export async function decodeBookArchive(file: Blob): Promise<BookArchiveData> {
  valid(file.size >= 12 && file.size <= MAX_ARCHIVE)
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  valid(new TextDecoder().decode(header.slice(0, 8)) === MAGIC)
  const length = new DataView(header.buffer).getUint32(8)
  valid(length > 0 && length <= MAX_MANIFEST && 12 + length <= file.size)
  let manifest: any
  try { manifest = JSON.parse(await file.slice(12, 12 + length).text()) } catch { throw new Error('This book backup could not be read. Nothing was imported.') }
  valid(manifest?.format === 'arc-book' && [1, 2, 3, 4, 5, 6].includes(manifest.version))
  const visualNovel = manifest.visualNovel
  if (manifest.version === 6) {
    valid(visualNovel === undefined || (visualNovel && typeof visualNovel === 'object'))
    valid(Array.isArray(manifest.visualReferences) && manifest.visualReferences.length <= 20_000)
  } else {
    valid(manifest.visualReferences === undefined)
    valid(manifest.version === 5 ? visualNovel && typeof visualNovel === 'object' : visualNovel === undefined)
  }
  delete manifest.visualNovel
  for (const key of ['entities', 'snapshots', 'dependencies', 'illustrations']) valid(Array.isArray(manifest[key]))
  valid(manifest.entities.length <= 100_000 && manifest.illustrations.length <= 20_000)
  manifest = withoutKeys(manifest)
  const entities: ArcEntity[] = manifest.entities
  valid(entities.every(entity => entity && typeof entity === 'object' && typeof entity.id === 'string' && entity.id.length > 0 && TYPES.has(entity.type) && Number.isFinite(entity.createdAt) && Number.isFinite(entity.updatedAt)))
  for (const entity of entities) if (entity.type === 'settings' && entity.settingsType === 'ai') entity.value = sanitizeProfileSettings(entity.value as Parameters<typeof sanitizeProfileSettings>[0])
  const settingsProfiles = portableProfiles(entities, manifest.settingsProfiles)

  const byId = new Map(entities.map((entity) => [entity.id, entity]))
  valid(byId.size === entities.length)
  const books = entities.filter((entity) => entity.type === 'book')
  valid(books.length === 1 && typeof books[0].title === 'string')
  const book = books[0]
  validateArchiveChats(byId, book)
  arcPresets(book.arcPresets)
  valid(!book.parentId && !book.bookId && !book.worldId)
  valid(entities.every(entity => !entity.worldId))
  for (const entity of entities) {
    if (entity.content !== undefined) valid(typeof entity.content === 'string')
    if (entity.plotThreads !== undefined) valid(entity.type === 'book' && isThreadCatalog(entity.plotThreads))
    if (entity.plotThreadLinks !== undefined) valid(entity.type === 'scene' && isThreadLinks(entity.plotThreadLinks))
    if (entity.characterEventNotes !== undefined) valid(entity.type === 'scene' && isEventNotes(entity.characterEventNotes))
    if (entity.type === 'series') { valid(!entity.parentId && !entity.bookId); continue }
    if (entity.type === 'book') continue
    if (['act', 'chapter', 'scene', 'note', 'codexEntry', 'summary', 'chat'].includes(entity.type)) valid(typeof entity.title === 'string')
    if (['note', 'codexEntry', 'summary', 'chatMessage'].includes(entity.type)) valid(typeof entity.content === 'string')
    if (entity.planDescription !== undefined) valid(['scene', 'chapter'].includes(entity.type) && typeof entity.planDescription === 'string')
    for (const key of ['planCharacterIds', 'planDismissedCharacterIds']) {
      const ids = entity[key]
      if (ids !== undefined) valid(entity.type === 'scene' && Array.isArray(ids) && ids.every(id => typeof id === 'string'))
    }
    if (entity.type === 'codexEntry') { valid(typeof entity.category === 'string'); if (entity.checkpoints !== undefined) { valid(Array.isArray(entity.checkpoints) && entity.checkpoints.length <= 500); const seen = new Set(); for (const point of entity.checkpoints) { valid(point && typeof point.id === 'string' && !seen.has(point.id) && typeof point.label === 'string' && typeof point.anchorBookId === 'string' && typeof point.sceneId === 'string' && typeof point.content === 'string' && Number.isFinite(point.revision)); seen.add(point.id) } } }
    if (entity.type === 'settings') valid(['ai', 'context-book', 'profiles-book'].includes(String(entity.settingsType)) && entity.value && typeof entity.value === 'object')
    if (entity.type === 'chat' && entity.parentId === undefined) entity.parentId = book.id
    valid(entity.bookId === book.id && typeof entity.parentId === 'string' && byId.has(entity.parentId))
    const visited = new Set([entity.id])
    let parent = byId.get(entity.parentId)
    while (parent && parent.id !== book.id) {
      valid(!visited.has(parent.id) && parent.type !== 'series')
      visited.add(parent.id)
      parent = byId.get(parent.parentId ?? '')
    }
    valid(parent?.id === book.id)
    if (entity.type === 'summary') valid(typeof entity.sourceEntityId === 'string' && ['act', 'chapter', 'scene', 'codexEntry'].includes(byId.get(entity.sourceEntityId)?.type ?? ''))
  }
  if (book.seriesId) valid(typeof book.seriesId === 'string' && byId.get(book.seriesId)?.type === 'series')
  const unique = (rows: any[]) => rows.every((row) => row && typeof row.id === 'string' && row.id.length > 0) && new Set(rows.map((row) => row.id)).size === rows.length
  valid(unique(manifest.snapshots) && unique(manifest.dependencies) && unique(manifest.illustrations))
  for (const snapshot of manifest.snapshots) valid(byId.has(snapshot.entityId) && typeof snapshot.content === 'string' && Number.isFinite(snapshot.createdAt))
  for (const edge of manifest.dependencies) {
    valid(edge.bookId === book.id && byId.get(edge.sourceId)?.type === 'codexEntry' && byId.get(edge.targetId)?.type === 'codexEntry' && edge.sourceId !== edge.targetId)
    valid(edge.includeWithSource === undefined || typeof edge.includeWithSource === 'boolean')
    valid(edge.relationLabel === undefined || typeof edge.relationLabel === 'string')
  }
  let offset = 12 + length
  const illustrations: Illustration[] = []
  const usedEntries = new Set<string>()
  for (const record of manifest.illustrations as StoredImage[]) {
    valid(record.bookId === book.id && byId.get(record.entryId)?.type === 'codexEntry' && !usedEntries.has(record.entryId))
    usedEntries.add(record.entryId)
    valid(byId.get(record.entryId)?.primaryImageId === record.id)
    valid(typeof record.caption === 'string' && typeof record.alt === 'string' && record.caption.length <= 2000 && record.alt.length <= 2000)
    valid(record.cropZoom === undefined || (Number.isFinite(record.cropZoom) && record.cropZoom >= 1 && record.cropZoom <= 4))
    valid([record.cropX, record.cropY].every((n) => Number.isFinite(n) && n >= 0 && n <= 100))
    valid(Number.isInteger(record.width) && Number.isInteger(record.height) && record.width > 0 && record.height > 0 && record.width <= 1600 && record.height <= 1600)
    checkArchivedSizes(record.imageSize, record.thumbnailSize)
    valid(offset + record.imageSize + record.thumbnailSize <= file.size)
    valid(['image/webp', 'image/png', 'image/jpeg'].includes(record.imageType) && ['image/webp', 'image/png', 'image/jpeg'].includes(record.thumbnailType))
    const image = file.slice(offset, offset += record.imageSize, record.imageType)
    const thumbnail = file.slice(offset, offset += record.thumbnailSize, record.thumbnailType)
    await assertImageFile(image)
    await assertImageFile(thumbnail)
    const { imageSize: _i, imageType: _it, thumbnailSize: _t, thumbnailType: _tt, ...details } = record
    illustrations.push({ ...details, image, thumbnail })
  }
  const galleryImages: GalleryImage[] = []
  const batchSlots = new Map<string, { count: number; kind: string; positions: Set<number> }>()
  const storedGallery = manifest.galleryImages ?? []
  valid(Array.isArray(storedGallery) && storedGallery.length <= 20000 && unique(storedGallery))
  for (const stored of storedGallery as StoredGalleryImage[]) {
    const record = independentEditorImage(stored)
    valid(record.entryId === undefined && record.illustrationId === undefined)
    valid(record.provider === undefined || ['openai', 'nanogpt', 'pruna', 'leonardo', 'novelai'].includes(record.provider))
    valid([record.model, record.modelAlias, record.bookTitle, record.requestedSize, record.revisedPrompt].every((value) => value === undefined || typeof value === 'string'))
    valid([record.seed, record.cost, record.durationMs].every((value) => value === undefined || Number.isFinite(value)))
    valid(record.bookId === book.id && (record.kept === true || (visualNovel && record.kept === false)) && typeof record.prompt === 'string' && record.prompt.length <= 32000 && Number.isFinite(record.createdAt))
    validateComposition(record)
    valid(Number.isInteger(record.width) && Number.isInteger(record.height) && record.width > 0 && record.height > 0 && record.width * record.height <= 40_000_000)
    const kind = record.kind ?? 'image'
    valid(kind === 'image' || (manifest.version >= 3 && kind === 'video'))
    if (record.batch) {
      const { id, position, count } = record.batch
      const group = batchSlots.get(id) ?? { count, kind, positions: new Set<number>() }
      valid(record.kept && group.kind === kind && group.count === count && !group.positions.has(position))
      group.positions.add(position)
      batchSlots.set(id, group)
    }
    checkArchivedSizes(record.imageSize, record.thumbnailSize, kind)
    valid(offset + record.imageSize + record.thumbnailSize <= file.size)
    valid((kind === 'video' ? ['video/mp4', 'video/webm'] : ['image/webp', 'image/png', 'image/jpeg']).includes(record.imageType) && ['image/webp', 'image/png', 'image/jpeg'].includes(record.thumbnailType))
    const image = file.slice(offset, offset += record.imageSize, record.imageType)
    const thumbnail = file.slice(offset, offset += record.thumbnailSize, record.thumbnailType)
    if (kind === 'video') await assertArchivedVideo(image); else await assertImageFile(image)
    await assertImageFile(thumbnail)
    const { imageSize: _i, imageType: _it, thumbnailSize: _t, thumbnailType: _tt, ...details } = record
    const asset = { ...details, image, thumbnail }
    if (asset.novelaiRecipe !== undefined) asset.novelaiRecipe = checkedRecipe(asset)
    galleryImages.push(asset)
  }
  const visualReferences: VisualReference[] = []
  for (const record of manifest.visualReferences ?? []) {
    const { imageSize, imageType, thumbnailSize, thumbnailType, ...details } = record
    checkArchivedSizes(imageSize, thumbnailSize)
    valid(offset + imageSize + thumbnailSize <= file.size)
    const image = file.slice(offset, offset += imageSize, imageType)
    const thumbnail = file.slice(offset, offset += thumbnailSize, thumbnailType)
    await assertImageFile(image)
    await assertImageFile(thumbnail)
    visualReferences.push({ ...details, image, thumbnail })
  }
  const keptAssets = new Map(galleryImages.filter(asset => asset.kept).map(asset => [asset.id, asset]))
  for (const id of referencedBookAssets(entities, manifest.snapshots)) {
    if (!keptAssets.has(id)) throw new Error('This book backup references unavailable media. Nothing was imported.')
  }
  const savedBatches = new Map(galleryImages.filter(row => row.batch).map(row => [row.id, row.batch]))
  const batchResults = new Set<string>()
  const imageJobs: ImageJob[] = manifest.imageJobs ?? []
  valid(Array.isArray(imageJobs) && imageJobs.length <= 100000 && unique(imageJobs))
  for (const job of imageJobs) {
    valid(job.bookId === book.id && job.status === 'completed' && job.decision === 'kept' && typeof job.assetId === 'string' && keptAssets.has(job.assetId))
    valid(typeof job.prompt === 'string' && typeof job.modelAlias === 'string' && typeof job.model === 'string' && ['openai', 'nanogpt', 'pruna', 'leonardo', 'novelai'].includes(job.provider) && typeof job.size?.value === 'string' && Number.isFinite(job.createdAt))
    validateComposition(job)
    if (job.batch) {
      const saved = savedBatches.get(job.assetId)
      valid(!job.vnShot && !job.chatId && !batchResults.has(job.assetId) && saved?.id === job.batch.id &&
        saved.count === job.batch.count && saved.position === job.batch.position)
      batchResults.add(job.assetId)
    }
    delete job.sceneTarget
    delete job.localConnectionFingerprint
    if (job.size.kind) {
      valid(job.provider === 'nanogpt' && !job.task?.endsWith('video') && imageSize(job.size.value, 'nanogpt')?.kind === job.size.kind)
    } else valid(Number.isFinite(job.size.width) && Number.isFinite(job.size.height))
    if (job.messageId) valid(byId.get(job.messageId)?.type === 'chatMessage' && byId.get(job.messageId)?.parentId === job.chatId)
    valid(job.task === undefined || ['text-to-image', 'image-to-image', 'text-to-video', 'image-to-video'].includes(job.task))
    valid(job.sources === undefined)
    if (job.provider === 'novelai') {
      if (job.task === 'image-to-image') validateArchivedVariation(job, keptAssets.get(job.assetId))
      else validateNovelAiImage(job)
    }
    if (job.provider === 'leonardo') buildLeonardoRequest(job)
    delete job.providerJobId; delete job.owner; delete job.heartbeat; delete job.sources
  }
  valid(offset === file.size)
  for (const entity of entities) if (entity.primaryImageId) valid(illustrations.some((image) => image.id === entity.primaryImageId && image.entryId === entity.id))
  for (const entity of entities) if (entity.type === 'book' && entity.authorPlanning) validateAuthorPlanning(entity.authorPlanning as AuthorPlanning, entity.id, entities, entity.authorPlanning as AuthorPlanning)
  const mediaCatalog = archiveCatalog({ mediaCatalog: manifest.mediaCatalog, entities, galleryImages, illustrations, visualReferences })
  const data = { entities, settingsProfiles, snapshots: manifest.snapshots, dependencies: manifest.dependencies, illustrations,
    ...([1, 2, 3].includes(manifest.mediaFormat) && manifest.mediaCatalog && { mediaFormat: manifest.mediaFormat as number }),
    ...(mediaCatalog && { mediaCatalog }), galleryImages: portableVersions(galleryImages, illustrations), imageJobs, ...(visualReferences.length && { visualReferences }), ...(visualNovel && { visualNovel }) }
  validateBookGameplay(data)
  return data
}

// A memory signs its original ordered prefix, including message IDs. Rebuild
// that signature only after checking the exact path it was approved against.
function copyChatMemories(source: ArcEntity[], copies: ArcEntity[]) {
  if (!source.some(row => row.chatMemory || row.parkedMemory)) return
  const bySourceId = new Map(source.map((row, i) => [row.id, copies[i]]))
  const paths = new Map<string, ChatMessageEntity[]>()
  const selected = new Map<string, ChatMessageEntity>()
  for (const row of source) {
    if (row.type !== 'chatMessage') continue
    const message = row as ChatMessageEntity
    const key = message.parkedUnder || message.parentId
    const path = paths.get(key) ?? []
    path.push(message)
    paths.set(key, path)
    if (message.versionSetId && message.parkedUnder !== message.id) selected.set(message.versionSetId, message)
  }
  for (const path of paths.values()) path.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)

  for (const owner of source) {
    const field = owner.type === 'chat' ? 'chatMemory' : 'parkedMemory'
    const memory = owner[field] as ChatMemory | undefined
    if (!memory) continue
    const copy = bySourceId.get(owner.id)!
    delete copy[field]
    const path = paths.get(owner.id)
    if (!path || (owner.type !== 'chat' && path[0] !== owner)) continue

    // A parked suffix shares everything before its selected sibling. That
    // sibling can itself be inside another parked suffix.
    const chatId = owner.type === 'chat' ? owner.id : owner.parentId
    const segments = [path]
    const seen = new Set<string>()
    let head = path[0]
    while (head.parkedUnder && !seen.has(head.id)) {
      seen.add(head.id)
      const sibling = head.versionSetId && selected.get(head.versionSetId)
      if (!sibling || sibling.parentId !== chatId) break
      const parent = paths.get(sibling.parkedUnder || sibling.parentId)!
      segments.push(parent.slice(0, parent.indexOf(sibling)))
      head = parent[0]
    }
    if (head.parkedUnder) continue
    const history = segments.reverse().flat()
    if (history.some(row => row.parentId !== chatId || row.bookId !== owner.bookId) || !activeMemory(history, memory)) continue
    const imported = history.map(row => bySourceId.get(row.id) as ChatMessageEntity)
    copy[field] = createMemory(imported, memory.count, memory.text)
  }
}

/** Import as a new book; preserve prose while remapping structural and article references. */
export async function prepareBookCopy(data: BookArchiveData, newId?: () => string) {
  const copy = remapBook(data, newId)
  await rebaseVisualNovelArchive(data, copy.data)
  validateBookGameplay(copy.data)
  return copy
}

// Synchronous API for existing manuscript callers. Live archives require the
// asynchronous revision check in prepareBookCopy before they can be installed.
export function copyBookArchive(data: BookArchiveData, newId?: () => string) {
  if (hasVisualNovelContinuity(data)) {
    throw new Error('Use prepareBookCopy to verify Visual Novel continuity on import.')
  }
  return remapBook(data, newId)
}

function remapBook(data: BookArchiveData, newId: () => string = () => crypto.randomUUID()): { data: BookArchiveData; bookId: string } {
  data = portableBookData(data)
  const ids = new Map<string, string>()
  const settingsProfiles = portableProfiles(data.entities.map(entity => ({ ...entity })), data.settingsProfiles)
  for (const profile of settingsProfiles ?? []) ids.set(profile.id, `profile-import-${newId()}`)
  const sourceBook = data.entities.find(entity => entity.type === 'book')!
  validateArchiveChats(new Map(data.entities.map(row => [row.id, row])), sourceBook)
  const sourceSeries = data.entities.find(entity => entity.type === 'series' && entity.id === sourceBook.seriesId)
  // Series are organizational metadata, never a Codex/type inheritance source.
  const importedTypes = storedLoreTypes(sourceBook)
  data = { ...data, entities: data.entities.map(entity => entity.id === sourceBook.id ? { ...entity, loreTypes: importedTypes.map(type => ({ ...type, ownerId: sourceBook.id })) } : entity.id === sourceSeries?.id ? { ...entity, loreTypes: storedLoreTypes(entity).filter(type => type.builtin) } : entity) }
  data = { ...data, entities: data.entities.filter(entity => entity.type !== 'world').map(entity => {
    const { worldId: _world, hiddenWorldEntryIds: _hidden, ...local } = entity
    if (local.type !== 'codexEntry') return local
    // Old backups can contain series proxy metadata; import it as ordinary lore.
    const { codexScope: _scope, seriesSourceId: _source, seriesSourceSeriesId: _series, seriesSnapshotSignature: _signature, hiddenInBook: hidden, ...entry } = local as CodexEntryEntity
    return { ...entry, ...(hidden ? { archivedAt: entry.archivedAt || Date.now() } : {}) }
  }) }
  for (const entity of data.entities) if (entity.type !== 'settings' && entity.type !== 'summary') ids.set(entity.id, `${entity.type}-${newId()}`)
  for (const entity of data.entities) {
    if (entity.type === 'settings') {
      const kind = entity.settingsType === 'ai' ? 'ai' : entity.settingsType === 'context-book' ? 'context-book' : String(entity.settingsType)
      ids.set(entity.id, `settings-${kind}-${ids.get(entity.bookId!)}`)
    }
    if (entity.type === 'summary') ids.set(entity.id, `summary-${ids.get(String(entity.sourceEntityId))}`)
  }
  for (const type of BUILTIN_LORE_TYPES) ids.set(type.id, type.id)
  for (const entity of data.entities) if (Array.isArray(entity.loreTypes)) for (const type of entity.loreTypes) if (type && typeof type.id === 'string' && !ids.has(type.id)) ids.set(type.id, `lore-${newId()}`)
  for (const entity of data.entities) if (entity.type === 'book' && entity.authorPlanning) { const planning = entity.authorPlanning as AuthorPlanning; for (const item of [...planning.goals, ...planning.tasks]) ids.set(item.id, `planning-${newId()}`) }
  for (const asset of data.galleryImages ?? []) ids.set(asset.id, `generated-${newId()}`)
  // Keep the Saved to Gallery indicator after importing a Book under new IDs.
  const keptIds = new Set(data.galleryImages?.filter(asset => asset.kept).map(asset => asset.id))
  // Both deliveries were saved from the same stable discovery ID.
  const current = new Map(data.visualNovel?.shots.map(shot => [shot.previousAssetId, shot.assetId]))
  for (const asset of data.galleryImages ?? []) {
    if (asset.kept) continue
    const line = current.get(asset.id) ?? asset.id
    const copy = galleryCopyId(line, asset.createdAt)
    if (keptIds.has(copy)) ids.set(copy, galleryCopyId(ids.get(line)!, asset.createdAt))
  }
  for (const job of data.imageJobs ?? []) ids.set(job.id, `image-job-${newId()}`)
  for (const image of data.illustrations) ids.set(image.id, `image-${newId()}`)
  for (const entity of data.entities) if (Array.isArray(entity.checkpoints)) {
    for (const point of entity.checkpoints) if (!ids.has(point.id)) ids.set(point.id, `checkpoint-${newId()}`)
  }
  for (const { block } of archiveBlocks(data.entities, data.snapshots)) {
    if (!ids.has(block.id)) ids.set(block.id, `block-${newId()}`)
  }
  const referenceIds = new Map(data.visualReferences?.map(row => [row.id, 'reference-' + newId()]))
  const batchIds = new Map<string, string>()
  for (const row of [...(data.galleryImages ?? []), ...(data.imageJobs ?? [])]) {
    if (row.batch && !batchIds.has(row.batch.id)) batchIds.set(row.batch.id, 'batch-' + newId())
  }
  const visualNovel = data.visualNovel && remapVisualNovelArchive(data.visualNovel, ids, newId)
  const copyPassages = archiveChatPassages(data.entities, sourceBook.id, ids)
  const remap = (value: any, key = '', depth = 0): any => {
    if (depth > 80) throw new Error('This backup contains excessively nested data.')
    // Preserve the same local IDs as the copied scene links.
    if (key === 'batch' && value?.id && batchIds.has(value.id)) return { ...value, id: batchIds.get(value.id) }
    if (key === 'plotThreads') return structuredClone(value)
    if (key === 'sceneDrafts' && Array.isArray(value?.alternatives)) return remapDrafts(value, ids)
    if (key === 'characterEventNotes' && isEventNotes(value)) return value.flatMap(note => {
      const entryId = ids.get(note.entryId)
      const checkpointId = note.checkpointId && ids.get(note.checkpointId)
      // A deleted checkpoint's note must never become an appearance note.
      if (!entryId || (note.checkpointId && !checkpointId)) return []
      return [{ ...note, entryId, checkpointId }]
    })
    if (Array.isArray(value) && key === 'compatibleLoreTypeIds') return value.map(id => ids.get(id) ?? `missing-type-${id}`)
    if (Array.isArray(value) && key === 'skillNoteIds') return value.map(id => ids.get(id) ?? `missing-skill-${id}`)
    if (Array.isArray(value) && key === 'directImageReferenceIds') return value.map(id => typeof id === 'string' && id.startsWith('codex:') ? (ids.has(id.slice(6)) ? `codex:${ids.get(id.slice(6))}` : '') : ids.get(id)).filter(Boolean)
    if (Array.isArray(value)) return REF_ARRAYS.has(key) ? value.map((id) => ids.get(id)).filter(Boolean) : value.map((item) => remap(item, '', depth + 1))
    if (value && typeof value === 'object') {
      if (value instanceof Blob) return value
      return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, remap(item, name, depth + 1)]))
    }
    if (typeof value === 'string' && (key === 'linkedEntityId' || key === 'goalId')) return ids.get(value) ?? (value ? `unavailable-${newId()}` : '')
    if (typeof value === 'string' && key === 'content') return remapDocumentContent(value, ids)
    if (typeof value === 'string' && (REF_KEYS.has(key) || key === 'id')) return ids.get(value) ?? (key === 'id' ? value : '')
    return value
  }
  const entities = data.entities.map((entity) => {
    const copy = remap(entity) as ArcEntity
    if (copy.type === 'settings' && copy.settingsType === 'profiles-book') copy.value = Object.fromEntries(portableProfileKinds(entity.value as BookProfileSelections).map(kind => [kind, ids.get((entity.value as BookProfileSelections)[kind])]))
    if (copy.type === 'codexEntry') { delete copy.timelineSummaries; if (Array.isArray(copy.checkpoints)) copy.checkpoints = copy.checkpoints.map(point => ({ ...point, sceneId: point.sceneId || 'missing-scene', anchorBookId: point.anchorBookId || 'missing-book' })) }
    if (copy.type === 'chat' || copy.type === 'chatMessage') copyPassages(entity, copy)
    if (copy.type === 'chatMessage') {
      delete copy.continuation; delete copy.continuedAt
    }
    return copy.type === 'settings' ? withoutKeys(copy) : copy
  })
  copyChatMemories(data.entities, entities)
  // Old proposals cannot apply to the imported book. Mark them stale after
  // rebinding so a changed outcome still invalidates any covering memory.
  for (const copy of entities) if (copy.type === 'chatMessage') {
    for (const key of ['documentEdits', 'codexCreations', 'outlineActions', 'entityActions', 'imageGenerations']) {
      if (Array.isArray(copy[key])) copy[key] = (copy[key] as any[]).map((proposal) => ({ ...proposal, status: 'stale' }))
    }
  }
  const book = entities.find((entity) => entity.type === 'book')!
  book.title = `${book.title} (imported)`
  book.updatedAt = Date.now()
  const lookIds: LookIds = new Map()
  const mediaCatalog = archiveCatalog(data, ids, newId, referenceIds, lookIds)
  return { bookId: book.id, data: {
    entities, ...(visualNovel && { visualNovel }),
    settingsProfiles: settingsProfiles?.map(profile => remap(profile)),
    snapshots: data.snapshots.map((row) => ({ ...remap(row), id: `snapshot-${newId()}` })),
    dependencies: data.dependencies.map((row) => ({ ...remap(row), id: `dependency-${newId()}` })),
    illustrations: data.illustrations.map((row) => remap(row)),
    ...(data.visualReferences && { visualReferences: data.visualReferences.map(row => ({
      ...row, id: referenceIds.get(row.id)!, entryId: ids.get(row.entryId)!, bookId: book.id,
    })) }),
    ...(data.mediaCatalog && { mediaCatalog }),
    galleryImages: data.galleryImages && portableVersions(data.galleryImages, data.illustrations, ids).map(row =>
      remapGallery(row, remap, ids, referenceIds, lookIds)),
    imageJobs: data.imageJobs?.map((row) => remap(row)),
  } }
}
