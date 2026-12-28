import { roleProvider } from '../features/settings/provider-profiles.ts'
import { hasCatalog, pruneSceneLinks, readCatalog, writeCatalog, type MediaCatalog } from '../features/images/media-catalog.ts'
import { releaseBatch } from '../features/images/media-batch.ts'
import { mediaDraftKeys } from '../features/images/media-draft-keys'
import type { ReferenceSlot, VisualReference } from '../features/codex/visual-references.ts'
import type { IllustrationTiming } from '../features/settings/visual-novel-profile-schema.ts'
import type { IllustrationReferences } from '../features/settings/illustration-references.ts'
import { playSchema, playTables, clearPlayOwners, shotAssetIds } from './visual-novel-tables.ts'
import { forgetBookActivity } from '../features/chat/chat-activity.ts'
import { clearChatRecovery } from '../features/chat/chat-recovery.ts'
import { clearDraft, draftKey } from '../features/chat/chat-drafts.ts'
import { recentMentionKey } from '../features/chat/chat-mentions.ts'
import { clearTtsCache, deleteTtsCacheOwners } from '../features/speech/tts-cache.ts'
import { applyAuthorPlanOperation, authorPlanning } from '../features/author-planning/author-planning'
import type { VoiceProfile } from '../features/character-voice/voice-profile'
import type { CodexCheckpoint, TimelineSummary } from '../features/codex/codex-timeline'
import { ensureLoreTypesWithDb, resolveLoreType, type LoreType } from '../features/codex/lore-types.ts'
import { buildSummarySource } from '../features/writing/summary-service.ts'
import { compareOutlineSiblings } from './outline-order.ts'
import { isPlannerCharacter } from '../features/book-plan/plan-character.ts'
import { installVisualNovelArchive, readVisualNovelArchive } from './vn-archive-storage.ts'
import type { VisualNovelArchive } from './vn-archive-types.ts'
import { hasVisualNovelContinuity, rebaseVisualNovelArchive } from './vn-archive-continuity.ts'
import { readBookContinuity } from '../features/scene-drafts/continuity.ts'
import { portableWorldBookSnapshot, referencedBookAssets, validateBookGameplay } from './book-archive.ts'
import { codexTriggerConflicts, entityAvailableInBook, entityAvailableInOwner } from '../features/worlds/world-service.ts'
import { documentBlocks, encodeDocumentBlock } from '../features/editor/document-projection.ts'
import { PROSE_PROJECTION_VERSION } from '../features/editor/document-projection.ts'
import { sceneWritingValues, validateSceneWritingPatch, type SceneWritingOverrides, type SceneWritingField } from '../features/writing/scene-writing'
import type { GalleryImage, ImageJob } from '../features/images/image-generation-types'
import { metadataValues, validateMetadataPatch, type ChatManagementOperation } from '../features/chat/chat-management-schema'
import {
  copyAiSettings,
  toBookAiSettings,
  loadAiSettings,
  type AiSettings,
  type BookAiSettings,
} from '../shared/ai/ai-settings'
import { normalizeCodexTriggerList } from '../features/codex/codex-trigger-service'
import type { ImageDetails, ImagePixels } from '../features/images/illustration-image'

import { defaultBookProfileSelections, importSettingsProfiles, initializeLegacyCharacterRole, loadSettingsProfiles, notifySettingsProfilesChanged, profileConfiguration, resolveProfileSettings, sanitizeSettingsProfile, saveSettingsProfile, settingsProfilesForSelections, validateBookProfileSelections, withProfileReferenceLock, type BookProfileSelections, type ProfileKind, type SettingsProfile } from '../features/settings/settings-profiles'
import { KeyedAsyncQueue } from '../shared/utils/keyed-async-queue'

import Dexie from 'dexie'

// Bundle the database runtime so saved illustrations can open offline.

export type EntityType = 'book' | 'world' | 'series' | 'act' | 'chapter' | 'scene' | 'note' | 'codexEntry' | 'summary' | 'chat' | 'chatMessage' | 'settings'
export type SnapshotReason = 'autosave' | 'generation' | 'manual' | 'navigation' | 'lifecycle'

export type ArcEntity = {
  id: string
  type: EntityType
  bookId?: string
  worldId?: string
  parentId?: string
  order?: number
  title?: string
  content?: string
  createdAt: number
  updatedAt: number
  [key: string]: unknown
}

export type CodexDependencyEdge = {
  id: string
  bookId: string
  sourceId: string
  targetId: string
  relationLabel: string
  color?: string
  includeWithSource: boolean
  createdAt: number
  updatedAt: number
}

export type DocumentSnapshot = {
  id: string
  entityId: string
  entityType: EntityType
  createdAt: number
  content: string
  reason: SnapshotReason
}

export type StructuralEntityType = 'act' | 'chapter' | 'scene'
export type SummarySourceType = StructuralEntityType | 'codexEntry'
export type OutlinePlanFields = {
  planDescription?: string
  planCharacterIds?: string[]
  planDismissedCharacterIds?: string[]
}
export type StructuralEntity = ArcEntity & SceneWritingOverrides & OutlinePlanFields & { type: StructuralEntityType; bookId: string; parentId: string; order: number; title: string }
export type BookMetadata = {
  title: string
  seriesId: string
  seriesOrder: string
  overview: string
  genre: string
  writingStyle: string
  pointOfView: string
  tense: string
  language: string
}
export type WorkspaceOwner = { type: 'book' | 'world'; id: string }
export type OwnerWorkspaceState = { lastOpenedCodexEntryId: string }
export type WorldEntity = ArcEntity & { type: 'world'; title: string }
export type BookEntity = ArcEntity & { type: 'book'; title: string; worldId?: string; hiddenWorldEntryIds?: string[] } & Partial<Omit<BookMetadata, 'title'>>
export type SeriesEntity = ArcEntity & { type: 'series'; title: string }
export type NoteEntity = ArcEntity & {
  type: 'note'
  bookId: string
  parentId: string
  title: string
  content: string
  useAsChatSkill?: boolean
  useAsCodexTemplate?: boolean
  compatibleLoreTypeIds?: string[]
  sourceChat?: { chatId: string; messageId: string }
}
export type CodexEntryEntity = ArcEntity & {
  visualIdentity?: import('../features/studio/character').Identity
  referenceSlots?: ReferenceSlot[]
  // Read-only projections of a selected playable ending. Never saved to entities.
  vnDiscovery?: { sceneId: string; draftId: string; sourceTurnId: string; localId: string; assetId?: string }
  vnProgressed?: boolean
  type: 'codexEntry'; voiceProfile?: VoiceProfile; checkpoints?: CodexCheckpoint[]; timelineSummaries?: TimelineSummary[]; bookId: string; parentId: string; title: string; category: string; typeId?: string; content: string; primaryImageId?: string; worldId?: string; codexStatus?: 'draft' | 'active'; archivedAt?: number; preferSummaryForContext?: boolean; sourceRevision?: number; autoIncludeTriggers?: string[]; codexScope?: 'series' | 'inherited' | 'override'; seriesSourceId?: string; seriesSourceSeriesId?: string; seriesSnapshotSignature?: string; hiddenInBook?: boolean }
export type SummaryEntity = ArcEntity & {
  type: 'summary'
  bookId: string
  parentId: string
  sourceEntityId: string
  sourceType: SummarySourceType
  title: string
  content: string
  summarizedSourceRevision?: number
}
export type EditableEntity = StructuralEntity | NoteEntity | CodexEntryEntity | SummaryEntity
export type GenerationContextType = 'scene' | 'codex' | 'note' | 'chat'
export type SummaryRange = 'none' | 'all' | 'before' | 'after'
export type GenerationContextProfile = {
  loreAtCurrentScene?: boolean
  includeLastScene: boolean
  includePreviousSceneWhenEmpty: boolean
  structuralIds: string[]
  noteIds: string[]
  codexEntryIds: string[]
  summaryRange: SummaryRange
}
export type BookContextSettings = {
  lastOpenedSceneId: string
  previousScenesForCodexTriggers: number
  profiles: Record<GenerationContextType, GenerationContextProfile>
}
export type BookAiSettingsEntity = ArcEntity & {
  type: 'settings'
  bookId: string
  parentId: string
  settingsType: 'ai'
  value: BookAiSettings
}
export type BookContextSettingsEntity = ArcEntity & {
  type: 'settings'
  bookId: string
  parentId: string
  settingsType: 'context-book'
  value: BookContextSettings
}

export const defaultGenerationContextProfile: GenerationContextProfile = {
  includeLastScene: false,
  includePreviousSceneWhenEmpty: false,
  structuralIds: [],
  noteIds: [],
  codexEntryIds: [],
  summaryRange: 'none',
}

export const defaultBookContextSettings: BookContextSettings = {
  lastOpenedSceneId: '',
  previousScenesForCodexTriggers: 2,
  profiles: {
    scene: { ...defaultGenerationContextProfile, includePreviousSceneWhenEmpty: true },
    codex: { ...defaultGenerationContextProfile, includeLastScene: true, includePreviousSceneWhenEmpty: true },
    note: { ...defaultGenerationContextProfile },
    chat: { ...defaultGenerationContextProfile, includeLastScene: true, includePreviousSceneWhenEmpty: true },
  },
}

function normalizeContextProfile(value?: Partial<GenerationContextProfile>, defaults: Partial<GenerationContextProfile> = {}): GenerationContextProfile {
  return {
    includeLastScene: value?.includeLastScene ?? defaults.includeLastScene ?? false,
    includePreviousSceneWhenEmpty: value?.includePreviousSceneWhenEmpty ?? defaults.includePreviousSceneWhenEmpty ?? false,
    structuralIds: uniqueIds(value?.structuralIds ?? []),
    noteIds: uniqueIds(value?.noteIds ?? []),
    codexEntryIds: uniqueIds(value?.codexEntryIds ?? []),
    loreAtCurrentScene: value?.loreAtCurrentScene === true,
    summaryRange: ['all', 'before', 'after'].includes(String(value?.summaryRange)) ? value!.summaryRange! : 'none',
  }
}

function normalizeBookContextSettings(value?: Partial<BookContextSettings>): BookContextSettings {
  const profiles = value?.profiles ?? {} as BookContextSettings['profiles']
  const previousScenes = Number(value?.previousScenesForCodexTriggers)
  return {
    lastOpenedSceneId: typeof value?.lastOpenedSceneId === 'string' ? value.lastOpenedSceneId : '',
    previousScenesForCodexTriggers: Number.isSafeInteger(previousScenes) && previousScenes >= 0 ? previousScenes : 2,
    profiles: {
      scene: normalizeContextProfile(profiles.scene, { includePreviousSceneWhenEmpty: true }),
      codex: normalizeContextProfile(profiles.codex, { includeLastScene: true, includePreviousSceneWhenEmpty: true }),
      note: normalizeContextProfile(profiles.note),
      chat: normalizeContextProfile(profiles.chat, { includeLastScene: true, includePreviousSceneWhenEmpty: true }),
    },
  }
}

export const CONTEXT_DEFAULTS_STORAGE_KEY = 'arc-context-defaults-v1'

export function loadDefaultBookContextSettings(): BookContextSettings {
  if (typeof localStorage === 'undefined') return normalizeBookContextSettings(defaultBookContextSettings)
  try {
    const stored = localStorage.getItem(CONTEXT_DEFAULTS_STORAGE_KEY)
    return stored ? normalizeBookContextSettings(JSON.parse(stored)) : normalizeBookContextSettings(defaultBookContextSettings)
  } catch {
    return normalizeBookContextSettings(defaultBookContextSettings)
  }
}

export function saveDefaultBookContextSettings(value: BookContextSettings): BookContextSettings {
  const normalized = normalizeBookContextSettings(value)
  if (typeof localStorage !== 'undefined') localStorage.setItem(CONTEXT_DEFAULTS_STORAGE_KEY, JSON.stringify(normalized))
  return normalized
}

export const PROTOTYPE_BOOK_ID = 'book-city-beneath-tide'
export const PROTOTYPE_SCENE_ID = 'scene-ch7-2'

let databasePromise: Promise<any> | null = null

/** Validate every entity mutation, including table.update/modify and sync bulk writes.
 * DBCore reads use the very same IndexedDB write transaction, so two tabs cannot
 * both claim a trigger based on a stale preflight check. */
function installWorldPersistenceValidation(db: Dexie) {
  const notifications = new WeakMap<object, { books: Set<string>; worlds: boolean }>()
  const mutations = new WeakMap<object, Promise<unknown>>()
  db.use({ stack: 'dbcore', name: 'world-owner-validation', create(core) {
    return { ...core, transaction(stores, mode, options) {
      // Raw edge writes must read owners/endpoints inside the same locked transaction.
      const validatedStores = mode === 'readwrite' && stores.includes('codexDependencies') && !stores.includes('entities') ? [...stores, 'entities'] : stores
      return core.transaction(validatedStores, mode, options)
    }, table(name) {
      const table = core.table(name)
      if (name === 'codexDependencies') return { ...table, async mutate(request) {
        if (request.type !== 'add' && request.type !== 'put') return table.mutate(request)
        const execute = async () => {
          const entities = core.table('entities')
          for (const edge of request.values as CodexDependencyEdge[]) {
            const [source, target, owner] = await Promise.all([
              entities.get({ trans: request.trans, key: edge.sourceId }) as Promise<CodexEntryEntity | undefined>,
              entities.get({ trans: request.trans, key: edge.targetId }) as Promise<CodexEntryEntity | undefined>,
              entities.get({ trans: request.trans, key: edge.bookId }) as Promise<BookEntity | WorldEntity | undefined>,
            ])
            if (!owner || !['book', 'world'].includes(owner.type) || source?.type !== 'codexEntry' || source.bookId !== edge.bookId || !entityAvailableInOwner(source, owner)) throw new Error('The dependency source must have its canonical owner.')
            if (target?.type !== 'codexEntry' || source.id === target.id || !entityAvailableInOwner(target, owner) || (owner.type === 'world' && target.worldId !== owner.id)) throw new Error('The dependency target is not available in this Book or World.')
            // Archive/sync restores may legitimately contain archived endpoints.
            // Interactive creation rejects archived targets at its service boundary.
          }
          return table.mutate(request)
        }
        const pending = mutations.get(request.trans) ?? Dexie.Promise.resolve()
        const operation = pending.then(execute).catch(error => {
          try { request.trans.abort() } catch { /* A sibling mutation may already have aborted it. */ }
          throw error
        })
        mutations.set(request.trans, operation)
        return operation
      } }
      if (name !== 'entities') return table
      return { ...table, async mutate(request) {
        if (request.type !== 'add' && request.type !== 'put') return table.mutate(request)
        const execute = async () => {
          // Dexie's update/modify middleware materializes full records before this layer.
          // A single Book chat or message needs only its old value, owner and
          // parent. World context and notifications can depend on other books.
          const item = request.values.length === 1 ? request.values[0] as ArcEntity : undefined
          let rows: ArcEntity[] | undefined
          if (item && item.worldId === undefined && typeof item.id === 'string' && typeof item.bookId === 'string' &&
              (item.type === 'chat' || (item.type === 'chatMessage' && typeof item.parentId === 'string'))) {
            const read = (key: string) => table.get({ trans: request.trans, key }) as Promise<ArcEntity | undefined>
            const [previous, owner, parent] = await Promise.all([
              read(item.id), read(item.bookId), item.type === 'chatMessage' ? read(item.parentId!) : undefined,
            ])
            if (owner?.type === 'book' && previous?.worldId === undefined) {
              rows = [previous, owner, parent].filter((row): row is ArcEntity => row !== undefined)
            }
          }
          rows ??= (await table.query({ trans: request.trans, values: true, query: { index: table.schema.primaryKey, range: { type: 3, lower: undefined, upper: undefined } } })).result as ArcEntity[]
          const next = new Map(rows.map(row => [row.id, row]))
          for (const row of request.values as ArcEntity[]) {
            if (row.type === 'codexEntry') {
              row.autoIncludeTriggers = [...new Map((row.autoIncludeTriggers as string[] ?? []).map(trigger => { const clean = trigger.trim().replace(/\s+/g, ' '); return [clean.toLocaleLowerCase(), clean] })).values()].filter(Boolean)
              row.codexStatus ??= 'active'
              if (!['active', 'draft'].includes(String(row.codexStatus))) throw new Error('Choose an active or draft Codex status.')
            }
            next.set(row.id, row)
          }
          const entries = [...next.values()].filter(row => row.type === 'codexEntry') as CodexEntryEntity[]
          for (const row of request.values as ArcEntity[]) {
            if (row.type === 'book' && row.worldId && next.get(row.worldId)?.type !== 'world') throw new Error('This World no longer exists.')
            if (row.bookId && ['codexEntry', 'summary', 'note', 'chat', 'chatMessage', 'settings'].includes(row.type)) {
              const owner = next.get(row.bookId)
              if (!owner || !['book', 'world'].includes(owner.type) || (owner.type === 'world' ? row.worldId !== owner.id : row.worldId !== undefined)) throw new Error('The workspace resource must have a canonical Book or World owner.')
            }
            if (['note', 'chat', 'chatMessage'].includes(row.type)) {
              const owner = next.get(String(row.bookId))
              if (!owner || !['book', 'world'].includes(owner.type)) throw new Error('This workspace owner no longer exists.')
              const previous = rows.find(item => item.id === row.id)
              if (previous && (previous.bookId !== row.bookId || previous.type !== row.type)) throw new Error('Notes and Chat cannot change owner.')
              if (row.type === 'chat' && row.parentId !== undefined && row.parentId !== owner.id) throw new Error('The Chat parent must be its workspace owner.')
              if (row.type === 'chatMessage') {
                const parent = next.get(String(row.parentId))
                if (parent?.type !== 'chat' || parent.bookId !== owner.id || parent.worldId !== row.worldId) throw new Error('The Chat belongs to another owner or no longer exists.')
              }
              if (owner.type === 'world') {
                if (row.type !== 'chatMessage' && row.parentId !== owner.id) throw new Error('The resource parent must be its workspace owner.')
                if (row.type === 'chat') {
                  if (row.character) throw new Error('Character Chat requires a Book story position.')
                  row.contextProfile = worldContextProfile(row.contextProfile as GenerationContextProfile, [...next.values()], owner.id)
                  row.skillNoteIds = uniqueIds(row.skillNoteIds as string[] ?? []).filter(id => next.get(id)?.type === 'note' && next.get(id)?.bookId === owner.id)
                }
              }
            }
            if (row.type === 'codexEntry') {
              const owner = next.get(String(row.bookId))
              if (!owner || !['book', 'world'].includes(owner.type) || (owner.type === 'world' ? row.worldId !== owner.id : row.worldId !== undefined)) throw new Error('The Codex entry must have a canonical book or World owner.')
              const conflicts = codexTriggerConflicts(row as CodexEntryEntity, row.autoIncludeTriggers as string[] ?? [], entries)
              if (conflicts.length) throw Object.assign(new Error(`Automatic trigger “${conflicts[0].trigger}” is already reserved by “${conflicts[0].title}” in this owner.`), { conflicts })
            }
          }
          const result = await table.mutate(request)
          let notification = notifications.get(request.trans)
          if (!notification) {
            notification = { books: new Set(), worlds: false }; notifications.set(request.trans, notification)
            const captured = notification
            const transaction = request.trans as unknown as IDBTransaction
            transaction.addEventListener('complete', () => {
              if (typeof window === 'undefined') return
              if (captured.worlds) window.dispatchEvent(new Event('arc-worlds-changed'))
              for (const bookId of captured.books) window.dispatchEvent(new CustomEvent('arc-entity-changed', { detail: { bookId } }))
            })
          }
          for (const row of request.values as ArcEntity[]) {
            const previous = rows.find(item => item.id === row.id)
            if (previous && JSON.stringify(previous) === JSON.stringify(row)) continue
            const worldIds = new Set([row.worldId, previous?.worldId, row.type === 'world' ? row.id : undefined].filter(Boolean))
            if (worldIds.size) notification.worlds = true
            if (row.type === 'book') notification.books.add(row.id)
            else if (row.bookId && !row.worldId) notification.books.add(row.bookId)
            for (const book of [...rows, ...next.values()]) if (book.type === 'book' && worldIds.has(book.worldId)) notification.books.add(book.id)
          }
          return result
        }
        // Also serialize concurrent writes within one transaction (e.g. Promise.all).
        const pending = mutations.get(request.trans) ?? Dexie.Promise.resolve()
        const operation = pending.then(execute).catch(error => {
          try { request.trans.abort() } catch { /* A sibling mutation may already have aborted it. */ }
          throw error
        })
        mutations.set(request.trans, operation)
        return operation
      } }
    } }
  } })
}

export async function database() {
  if (!databasePromise) {
    databasePromise = Promise.resolve().then(() => {
      const db = new Dexie('arc-novel-local-v1')
      db.version(1).stores({
        entities: 'id,type,bookId,parentId,[parentId+order],updatedAt',
        snapshots: 'id,entityId,entityType,createdAt,[entityId+createdAt],reason',
        meta: 'key',
      })
      db.version(2).stores({
        entities: 'id,type,bookId,parentId,[parentId+order],updatedAt',
        snapshots: 'id,entityId,entityType,createdAt,[entityId+createdAt],reason',
        codexDependencies: 'id,bookId,sourceId,targetId,[bookId+sourceId],[bookId+targetId],[sourceId+targetId],updatedAt',
        meta: 'key',
      })
      db.version(3).stores({
        entities: 'id,type,bookId,parentId,[parentId+order],updatedAt',
        snapshots: 'id,entityId,entityType,createdAt,[entityId+createdAt],reason',
        codexDependencies: 'id,bookId,sourceId,targetId,[bookId+sourceId],[bookId+targetId],[sourceId+targetId],updatedAt',
        meta: 'key',
      }).upgrade((transaction: any) => transaction.table('entities').filter((entity: ArcEntity) => entity.type === 'chat' || entity.type === 'chatMessage').delete())
      db.version(4).stores({
        illustrations: 'id,bookId,&entryId,updatedAt',
      })
      db.version(5).stores({ illustrationUndo: 'entryId,bookId' })
      db.version(6).stores({ imageJobs: 'id,bookId,chatId,messageId,status,provider,createdAt', galleryImages: 'id,bookId,createdAt' })
      db.version(7).stores({ syncLinks: '&bookId,&[endpoint+remoteBookId],endpoint,remoteBookId,updatedAt', syncState: '&bookId,status,updatedAt' })
      db.version(8).stores({ entities: 'id,type,bookId,worldId,parentId,[parentId+order],updatedAt' })
      db.version(9).stores(playSchema)
      db.version(10).stores({ visualReferences: 'id,bookId,entryId' })
      installWorldPersistenceValidation(db)
      return db.open().then(() => db)
    }).catch((error) => {
      // A temporary open failure must not poison every later read and write.
      databasePromise = null
      throw error
    })
  }
  return databasePromise
}

function makeId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

function aiSettingsId(bookId: string) {
  return `settings-ai-${bookId}`
}

function summaryId(sourceEntityId: string) {
  return `summary-${sourceEntityId}`
}

function bookContextSettingsId(bookId: string) {
  return `settings-context-book-${bookId}`
}

function uniqueIds(ids: string[]) {
  return [...new Set(ids.filter((id) => typeof id === 'string' && id.trim()))]
}

// Moving or removing a scene must not make its former chapter's or act's
// pre-promotion summary visible again after the scene leaves that subtree.
async function needsDraftSummaryGuard(db: any, root: ArcEntity | undefined) {
  function hasDraftHistory(item: ArcEntity) {
    const drafts = item.sceneDrafts as { main?: { format?: string }; promotedAt?: number } | undefined
    return item.type === 'scene' && (drafts?.main?.format === 'visualNovel' || drafts?.promotedAt !== undefined)
  }
  if (!root) return false
  if (root.type !== 'chapter') return hasDraftHistory(root)
  if (typeof root.draftSummaryFloor === 'number') return true
  const children = await db.table('entities').where('parentId').equals(root.id).toArray() as ArcEntity[]
  return children.some(hasDraftHistory)
}

export async function touchAncestors(db: any, parentId: string | undefined, now: number, invalidateSummaries = false, draftRemoved = false) {
  let nextId = parentId
  while (nextId) {
    const parent = await db.table('entities').get(nextId) as ArcEntity | undefined
    if (!parent) return
    if (invalidateSummaries) {
      // A child (or a restored book) can have a revision ahead of this
      // device's clock. Affected summaries must never become current again.
      const summary = parent.type === 'chapter' || parent.type === 'act'
        ? await db.table('entities').get(summaryId(parent.id)) as SummaryEntity | undefined
        : undefined
      now = Math.max(now, parent.updatedAt + 1, (summary?.summarizedSourceRevision ?? 0) + 1)
    }
    if (draftRemoved && (parent.type === 'chapter' || parent.type === 'act')) parent.draftSummaryFloor = now
    await db.table('entities').put({ ...parent, updatedAt: now })
    nextId = parent.parentId
  }
}

function makeBookAiSettingsEntity(bookId: string, settings: AiSettings, now = Date.now()): BookAiSettingsEntity {
  return {
    id: aiSettingsId(bookId),
    type: 'settings',
    bookId,
    parentId: bookId,
    settingsType: 'ai',
    value: toBookAiSettings(settings),
    createdAt: now,
    updatedAt: now,
  }
}

function makeBookContextSettingsEntity(bookId: string, value: BookContextSettings = defaultBookContextSettings, now = Date.now()): BookContextSettingsEntity {
  return {
    id: bookContextSettingsId(bookId),
    type: 'settings',
    bookId,
    parentId: bookId,
    settingsType: 'context-book',
    value: normalizeBookContextSettings(value),
    createdAt: now,
    updatedAt: now,
  }
}

export async function ensurePrototypeSeed(initialStoryMarkdown: string) {
  const db = await database()
  // The reset marker and both seed markers commit with the demo in one transaction.
  // Global profiles and connections live outside this per-book database.
  let reset = false
  await db.transaction('rw', db.tables, async () => {
    if (!await db.table('meta').get('world-model-reset-v1')) {
      reset = true
      for (const table of db.tables) await table.clear()
      await db.table('meta').put({ key: 'world-model-reset-v1', value: true, createdAt: Date.now() })
    }
    const seeded = await db.table('meta').get('prototype-seeded-v1')
    if (!seeded) {
      const now = Date.now()
      const entities: ArcEntity[] = [
        {
          id: PROTOTYPE_BOOK_ID,
          type: 'book',
          title: 'The City Beneath the Tide',
          series: 'Atlas of Lost Coasts',
          seriesOrder: '2',
          overview: 'A cartographer discovers that the drowned parts of her city still exist behind doors that remember them.',
          genre: 'Fantasy',
          writingStyle: 'Lyrical tension',
          pointOfView: 'Third person limited',
          tense: 'Past',
          language: 'English',
          createdAt: now,
          updatedAt: now,
        },
        { id: 'act-1', type: 'act', bookId: PROTOTYPE_BOOK_ID, parentId: PROTOTYPE_BOOK_ID, order: 0, title: 'The doors remember', createdAt: now, updatedAt: now },
        { id: 'chapter-7', type: 'chapter', bookId: PROTOTYPE_BOOK_ID, parentId: 'act-1', order: 0, title: 'The Cartographer’s Door', createdAt: now, updatedAt: now },
        { id: PROTOTYPE_SCENE_ID, type: 'scene', bookId: PROTOTYPE_BOOK_ID, parentId: 'chapter-7', order: 0, title: 'The voice beyond', content: initialStoryMarkdown, createdAt: now, updatedAt: now },
        { id: 'scene-ch7-3', type: 'scene', bookId: PROTOTYPE_BOOK_ID, parentId: 'chapter-7', order: 1, title: 'Crossing', content: '', createdAt: now, updatedAt: now },
        { id: 'chapter-8', type: 'chapter', bookId: PROTOTYPE_BOOK_ID, parentId: 'act-1', order: 1, title: 'What the sea kept', createdAt: now, updatedAt: now },
        { id: 'act-2', type: 'act', bookId: PROTOTYPE_BOOK_ID, parentId: PROTOTYPE_BOOK_ID, order: 1, title: 'The map without coastlines', createdAt: now, updatedAt: now },
      ]

      await db.transaction('rw', db.table('entities'), db.table('meta'), async () => {
        await db.table('entities').bulkPut(entities)
        await db.table('meta').put({ key: 'prototype-seeded-v1', value: true, createdAt: now })
      })
    }

    const contentSeeded = await db.table('meta').get('prototype-content-seeded-v1')
    const prototypeBook = await db.table('entities').get(PROTOTYPE_BOOK_ID)
    if (!contentSeeded && prototypeBook) {
      const now = Date.now()
      const contentEntities: ArcEntity[] = [
        { id: 'note-remembered-doors', type: 'note', bookId: PROTOTYPE_BOOK_ID, parentId: PROTOTYPE_BOOK_ID, title: 'Rules of the remembered doors', content: '# Rules of the remembered doors\n\nA door that remembers a name should never be answered alone.', createdAt: now, updatedAt: now },
        { id: 'note-act-two-questions', type: 'note', bookId: PROTOTYPE_BOOK_ID, parentId: PROTOTYPE_BOOK_ID, title: 'Questions for Act II', content: '- What does crossing cost Mara?\n- Why did her father hide the map?', createdAt: now, updatedAt: now },
        { id: 'codex-mara-vale', type: 'codexEntry', bookId: PROTOTYPE_BOOK_ID, parentId: PROTOTYPE_BOOK_ID, title: 'Mara Vale', category: 'Character', content: 'A cartographer who inherited her father’s rules and his unfinished map.', autoIncludeTriggers: ['Mara Vale'], createdAt: now, updatedAt: now },
        { id: 'codex-drowned-quarter', type: 'codexEntry', bookId: PROTOTYPE_BOOK_ID, parentId: PROTOTYPE_BOOK_ID, title: 'The Drowned Quarter', category: 'Place', content: 'A district exposed only at low tide.', autoIncludeTriggers: ['The Drowned Quarter'], createdAt: now, updatedAt: now },
        { id: 'codex-brass-compass', type: 'codexEntry', bookId: PROTOTYPE_BOOK_ID, parentId: PROTOTYPE_BOOK_ID, title: 'Brass Compass', category: 'Object', content: 'One of several compasses that point toward remembered doors.', autoIncludeTriggers: ['Brass Compass'], createdAt: now, updatedAt: now },
      ]
      await db.transaction('rw', db.table('entities'), db.table('meta'), async () => {
        for (const entity of contentEntities) {
          if (!await db.table('entities').get(entity.id)) await db.table('entities').put(entity)
        }
        await db.table('meta').put({ key: 'prototype-content-seeded-v1', value: true, createdAt: now })
      })
    }
  })
  if (reset) await clearTtsCache().catch(() => undefined)
}

export async function getEntity<T extends ArcEntity = ArcEntity>(id: string): Promise<T | undefined> {
  const db = await database()
  const entity = await db.table('entities').get(id) as T | undefined
  // Never upgrade or escape a caller's read-only snapshot to perform migration writes.
  if (entity?.type !== 'codexEntry' || !entity.bookId || Dexie.currentTransaction?.mode === 'readonly') return entity
  const normalize = async (): Promise<T | undefined> => {
    // Re-read under the write lock: the entry may have moved to a World since the first read.
    const current = await db.table('entities').get(id) as T | undefined
    if (current?.type !== 'codexEntry' || !current.bookId) return current
    const owner = await db.table('entities').get(current.bookId) as ArcEntity | undefined
    if (!owner || !['book', 'world'].includes(owner.type)) return current
    await ensureLoreTypesWithDb(db, owner.id)
    return db.table('entities').get(id) as Promise<T | undefined>
  }
  return Dexie.currentTransaction ? normalize() : db.transaction('rw', db.table('entities'), normalize)
}

export async function putEntity(entity: ArcEntity) {
  const db = await database()
  await db.transaction('rw', db.table('entities'), () => db.table('entities').put(entity))
  return entity
}

export async function updateEntityAtomically<T extends ArcEntity = ArcEntity>(id: string, update: (current: T) => T): Promise<T> {
  const db = await database()
  return db.transaction('rw', db.table('entities'), async () => {
    const current = await db.table('entities').get(id) as T | undefined
    if (!current) throw new Error(`Cannot update missing entity ${id}`)
    const next = update(current)
    if (next.id !== current.id || next.type !== current.type) throw new Error('An atomic update cannot change entity identity or type.')
    await db.table('entities').put(next)
    return next
  })
}

export async function listCodexDependencies(bookId: string): Promise<CodexDependencyEdge[]> {
  const db = await database()
  return db.transaction('r', db.table('entities'), db.table('codexDependencies'), async () => {
    const book = await db.table('entities').get(bookId) as BookEntity | undefined
    const ownerIds = book?.type === 'book' && book.worldId ? [bookId, book.worldId] : [bookId]
    const edges = await db.table('codexDependencies').where('bookId').anyOf(ownerIds).toArray() as CodexDependencyEdge[]
    const available = new Set((await listEntitiesByBook(bookId, 'codexEntry')).map(entry => entry.id))
    return edges.filter(edge => available.has(edge.sourceId) && available.has(edge.targetId)).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  })
}

export async function listOutgoingCodexDependencies(bookId: string, sourceId: string): Promise<CodexDependencyEdge[]> {
  const edges = (await listCodexDependencies(bookId)).filter(edge => edge.sourceId === sourceId)
  return edges.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
}

export async function listIncomingCodexDependencies(bookId: string, targetId: string): Promise<CodexDependencyEdge[]> {
  const edges = (await listCodexDependencies(bookId)).filter(edge => edge.targetId === targetId)
  return edges.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
}

type CodexDependencyOptions = { includeWithSource?: boolean; color?: string | null }
type DependencyReview = { workspaceId: string; expected: CodexDependencyEdge; from: 'article' | 'map' }
const defaultDependencyOptions = { includeWithSource: true }

function dependencyColor(value: string | null | undefined) {
  if (value == null) return undefined
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error('Choose a valid relationship color.')
  return value
}

export async function createCodexDependency(bookId: string, sourceId: string, targetId: string, relationLabel = '', options: CodexDependencyOptions & { expectedSourceOwnerId?: string } = {}): Promise<CodexDependencyEdge> {
  const color = dependencyColor(options.color)
  await getEntity(sourceId)
  if (sourceId === targetId) throw new Error('A Codex entry cannot depend on itself.')
  const db = await database()
  return db.transaction('rw', db.table('entities'), db.table('codexDependencies'), async () => {
    const [source, target] = await Promise.all([
      db.table('entities').get(sourceId) as Promise<CodexEntryEntity | undefined>,
      db.table('entities').get(targetId) as Promise<CodexEntryEntity | undefined>,
    ])
    const context = await db.table('entities').get(bookId) as BookEntity | WorldEntity | undefined
    if (!context || !['book', 'world'].includes(context.type)) throw new Error('The dependency owner is unavailable.')
    if (!source || source.type !== 'codexEntry' || (context.type === 'book' ? !entityAvailableInBook(source, context) : source.worldId !== context.id || source.bookId !== context.id)) throw new Error('The dependency source is not available in this Book or World.')
    // Moving a local source to its World keeps the ID but changes who can see the relationship.
    if (options.expectedSourceOwnerId !== undefined && source.bookId !== options.expectedSourceOwnerId) throw new Error('The relationship source changed owner. Reopen it before sharing changes.')
    if (!target || target.type !== 'codexEntry' || (context.type === 'book' && !entityAvailableInBook(target, context)) || (source.worldId && (target.worldId !== source.worldId || target.bookId !== source.bookId))) throw new Error('The dependency target is not available in this Book or World.')
    if (isCodexEntryArchived(source)) throw new Error('Restore the source Codex entry before adding a dependency.')
    if (isCodexEntryArchived(target)) throw new Error('Restore the target Codex entry before adding it as a dependency.')
    const duplicate = await db.table('codexDependencies').where('[sourceId+targetId]').equals([sourceId, targetId]).first() as CodexDependencyEdge | undefined
    if (duplicate) throw new Error('This dependency already exists.')
    await db.table('entities').update(sourceId, { updatedAt: Math.max(Date.now(), source.updatedAt + 1), sourceRevision: Math.max(Date.now(), Number(source.sourceRevision ?? 0) + 1) })
    const now = Date.now()
    const edge: CodexDependencyEdge = {
      id: makeId('codex-dependency'),
      bookId: source.bookId,
      sourceId,
      targetId,
      relationLabel: relationLabel.trim(),
      ...(color ? { color } : {}),
      includeWithSource: options.includeWithSource ?? defaultDependencyOptions.includeWithSource,
      createdAt: now,
      updatedAt: now,
    }
    await db.table('codexDependencies').put(edge)
    return edge
  })
}

async function requireCodexDependencySource(db: Dexie, edge: CodexDependencyEdge): Promise<{ source: CodexEntryEntity; owner: BookEntity | WorldEntity }> {
  const source = await db.table('entities').get(edge.sourceId) as CodexEntryEntity | undefined
  const owner = source ? await db.table('entities').get(source.bookId) as BookEntity | WorldEntity | undefined : undefined
  if (!source || source.type !== 'codexEntry' || source.bookId !== edge.bookId || !owner || (source.worldId ? owner.type !== 'world' || source.worldId !== owner.id : owner.type !== 'book')) throw new Error('The dependency source or its canonical owner changed. Read the entry again.')
  return { source, owner }
}

type DependencyPatch = CodexDependencyOptions & { relationLabel?: string }

async function checkDependencyReview(db: Dexie, current: CodexDependencyEdge, source: CodexEntryEntity, target: CodexEntryEntity | undefined, review: string | DependencyReview, patch?: DependencyPatch) {
  const workspaceId = typeof review === 'string' ? review : review.workspaceId
  const workspace = await db.table('entities').get(workspaceId) as BookEntity | WorldEntity | undefined
  const article = typeof review !== 'string' && review.from === 'article'
  // The article can still remove a dangling link. A hidden target exists
  // and must pass the same workspace check as any other live target.
  const targetAvailable = target ? entityAvailableInOwner(target, workspace) : article && !patch
  if (!workspace || !['book', 'world'].includes(workspace.type) || !entityAvailableInOwner(source, workspace) || !targetAvailable) throw new Error('This relationship is no longer available in this Book or World.')
  if (isCodexEntryArchived(source) || (isCodexEntryArchived(target) && (!article || patch?.includeWithSource !== undefined))) throw new Error('Restore the archived Codex entry before editing this relationship.')
  if (typeof review === 'string') return
  const { expected } = review
  // Compare only the fields being written. Removal affects every field.
  if (current.id !== expected.id || current.bookId !== expected.bookId || current.sourceId !== expected.sourceId || current.targetId !== expected.targetId ||
      ((!patch || patch.relationLabel !== undefined) && current.relationLabel !== expected.relationLabel) ||
      ((!patch || patch.color !== undefined) && current.color !== expected.color) ||
      ((!patch || patch.includeWithSource !== undefined) && current.includeWithSource !== expected.includeWithSource)) {
    throw new Error('This relationship changed. Reopen it to review the latest version.')
  }
}

export async function updateCodexDependency(id: string, patch: DependencyPatch, review?: string | DependencyReview): Promise<CodexDependencyEdge> {
  const db = await database()
  return db.transaction('rw', db.table('entities'), db.table('codexDependencies'), async () => {
    const current = await db.table('codexDependencies').get(id) as CodexDependencyEdge | undefined
    if (!current) throw new Error('This dependency no longer exists.')
    const { source, owner } = await requireCodexDependencySource(db, current)
    const target = await db.table('entities').get(current.targetId) as CodexEntryEntity | undefined
    if (!target || target.type !== 'codexEntry' || (source.worldId ? target.worldId !== source.worldId || target.bookId !== source.bookId : !entityAvailableInBook(target, owner.type === 'book' ? owner : undefined))) throw new Error('The dependency target is not available in this Book or World.')
    if (review !== undefined) await checkDependencyReview(db, current, source, target, review, patch)
    const color = patch.color === undefined ? current.color : dependencyColor(patch.color)
    const labelChanged = patch.relationLabel !== undefined && patch.relationLabel.trim() !== current.relationLabel
    const inclusionChanged = patch.includeWithSource !== undefined && patch.includeWithSource !== current.includeWithSource
    if (color === current.color && !labelChanged && !inclusionChanged) return current
    const now = Date.now()
    // Keep change detection for relationship edits while preserving the summary
    // baseline for styling. Legacy articles use updatedAt as their revision.
    const sourceRevision = typeof source.sourceRevision === 'number' ? source.sourceRevision : source.updatedAt
    await db.table('entities').update(source.id, {
      updatedAt: Math.max(now, source.updatedAt + 1),
      sourceRevision: labelChanged || inclusionChanged ? Math.max(now, sourceRevision + 1) : sourceRevision,
    })
    const next = {
      ...(patch.relationLabel !== undefined ? { relationLabel: patch.relationLabel.trim() } : {}),
      ...(patch.color !== undefined ? { color } : {}),
      ...(patch.includeWithSource !== undefined ? { includeWithSource: patch.includeWithSource } : {}),
      updatedAt: now,
    }
    await db.table('codexDependencies').update(id, next)
    const updated = await db.table('codexDependencies').get(id) as CodexDependencyEdge | undefined
    if (!updated) throw new Error('This dependency no longer exists.')
    return updated
  })
}

export async function removeCodexDependency(id: string, review?: DependencyReview): Promise<void> {
  const db = await database()
  await db.transaction('rw', db.table('entities'), db.table('codexDependencies'), async () => {
    const edge = await db.table('codexDependencies').get(id) as CodexDependencyEdge | undefined
    if (!edge) return
    // Orphaned edges can still be removed; live sources must retain canonical ownership.
    if (review || await db.table('entities').get(edge.sourceId)) {
      const { source } = await requireCodexDependencySource(db, edge)
      if (review) {
        const target = await db.table('entities').get(edge.targetId) as CodexEntryEntity | undefined
        if (target && target.type !== 'codexEntry') throw new Error('This relationship target is no longer available.')
        await checkDependencyReview(db, edge, source, target, review)
      }
      await db.table('entities').update(source.id, { updatedAt: Math.max(Date.now(), source.updatedAt + 1), sourceRevision: Math.max(Date.now(), Number(source.sourceRevision ?? 0) + 1) })
    }
    await db.table('codexDependencies').delete(id)
  })
}

export async function listEntitiesByParent(parentId: string): Promise<ArcEntity[]> {
  const db = await database()
  const children: ArcEntity[] = await db.table('entities').where('parentId').equals(parentId).toArray()
  return children.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
}

export async function listEntitiesByBook(bookId: string, type?: EntityType): Promise<ArcEntity[]> {
  const db = await database()
  return db.transaction('r', db.table('entities'), async () => {
    const owner = await db.table('entities').get(bookId) as BookEntity | WorldEntity | undefined
    const locals: ArcEntity[] = await db.table('entities').where('bookId').equals(bookId).toArray()
    const shared: ArcEntity[] = owner?.type === 'book' && owner.worldId ? await db.table('entities').where('bookId').equals(owner.worldId).toArray() : []
    return [...locals, ...shared].filter(entity => (owner && ['book', 'world'].includes(owner.type) ? entityAvailableInOwner(entity, owner) : entity.bookId === bookId) && (!type || entity.type === type))
  })
}

export async function listBooks(): Promise<BookEntity[]> {
  const db = await database()
  const books: BookEntity[] = await db.table('entities').where('type').equals('book').toArray()
  return books.sort((a, b) => b.updatedAt - a.updatedAt)
}

function normalizedSeriesTitle(title: string) {
  return title.trim().replace(/\s+/g, ' ').toLocaleLowerCase()
}

export async function ensureSeriesLibrary(): Promise<SeriesEntity[]> {
  const db = await database()
  const [books, storedSeries] = await Promise.all([
    db.table('entities').where('type').equals('book').toArray() as Promise<BookEntity[]>,
    db.table('entities').where('type').equals('series').toArray() as Promise<SeriesEntity[]>,
  ])
  const byTitle = new Map(storedSeries.map((series) => [normalizedSeriesTitle(series.title), series]))
  const created: SeriesEntity[] = []
  const migrated: BookEntity[] = []
  const now = Date.now()

  for (const book of books) {
    if (typeof book.seriesId === 'string' && book.seriesId) continue
    const legacyValue = typeof book.series === 'string' ? book.series.trim() : ''
    if (!legacyValue || legacyValue.toLocaleLowerCase() === 'standalone') {
      if (book.seriesOrder) migrated.push({ ...book, seriesId: '', seriesOrder: '' })
      continue
    }
    const legacy = legacyValue.match(/^(.*?)\s*·\s*Book\s+(.+)$/i)
    const title = legacy?.[1]?.trim() || legacyValue
    const key = normalizedSeriesTitle(title)
    let series = byTitle.get(key)
    if (!series) {
      series = { id: makeId('series'), type: 'series', title, createdAt: now, updatedAt: now }
      byTitle.set(key, series)
      created.push(series)
    }
    migrated.push({
      ...book,
      seriesId: series.id,
      seriesOrder: typeof book.seriesOrder === 'string' && book.seriesOrder ? book.seriesOrder : legacy?.[2]?.trim() || '',
    })
  }

  if (created.length || migrated.length) {
    await db.transaction('rw', db.table('entities'), async () => {
      if (created.length) await db.table('entities').bulkPut(created)
      if (migrated.length) await db.table('entities').bulkPut(migrated)
    })
  }
  return [...storedSeries, ...created].sort((a, b) => a.title.localeCompare(b.title))
}

export async function listSeries(): Promise<SeriesEntity[]> {
  const db = await database()
  const series: SeriesEntity[] = await db.table('entities').where('type').equals('series').toArray()
  return series.sort((a, b) => a.title.localeCompare(b.title))
}

export async function createSeries(title: string): Promise<SeriesEntity> {
  const cleanTitle = title.trim().replace(/\s+/g, ' ')
  if (!cleanTitle) throw new Error('Enter a series name.')
  const db = await database()
  const series: SeriesEntity[] = await db.table('entities').where('type').equals('series').toArray()
  const existing = series.find((candidate) => normalizedSeriesTitle(candidate.title) === normalizedSeriesTitle(cleanTitle))
  if (existing) return existing
  const now = Date.now()
  const created: SeriesEntity = { id: makeId('series'), type: 'series', title: cleanTitle, createdAt: now, updatedAt: now }
  await db.table('entities').put(created)
  return created
}

export async function renameSeries(id: string, title: string): Promise<SeriesEntity> {
  const cleanTitle = title.trim().replace(/\s+/g, ' ')
  if (!cleanTitle) throw new Error('Enter a series name.')
  const db = await database()
  const series: SeriesEntity[] = await db.table('entities').where('type').equals('series').toArray()
  const current = series.find((candidate) => candidate.id === id)
  if (!current) throw new Error('That series is no longer available.')
  const duplicate = series.find((candidate) => candidate.id !== id && normalizedSeriesTitle(candidate.title) === normalizedSeriesTitle(cleanTitle))
  if (duplicate) throw new Error('A series with that name already exists.')
  const updated = { ...current, title: cleanTitle, updatedAt: Date.now() }
  await db.table('entities').put(updated)
  return updated
}

export async function createBook(_defaultAiSettings: AiSettings, title = 'Untitled Book'): Promise<{ book: BookEntity; chapter: StructuralEntity; scene: StructuralEntity }> {
  const db = await database()
  const now = Date.now()
  const bookId = makeId('book')
  const chapterId = makeId('chapter')
  const book: BookEntity = {
    id: bookId,
    type: 'book',
    title,
    seriesId: '',
    seriesOrder: '',
    overview: '',
    genre: '',
    writingStyle: '',
    pointOfView: '',
    tense: 'Past',
    language: 'English',
    createdAt: now,
    updatedAt: now,
  }
  const chapter: StructuralEntity = { id: chapterId, type: 'chapter', bookId, parentId: bookId, order: 0, title: 'Chapter 1', createdAt: now, updatedAt: now }
  const scene: StructuralEntity = { id: makeId('scene'), type: 'scene', bookId, parentId: chapterId, order: 0, title: 'Scene 1', content: '', createdAt: now, updatedAt: now }
  const contextSettings = makeBookContextSettingsEntity(bookId, loadDefaultBookContextSettings(), now)
  // Share the same entity-store write lock as reference saves/deletion. Defaults cannot be
  // deleted between validation and insertion, including by another browser tab.
  await db.transaction('rw', db.table('entities'), async () => {
    const profiles = makeBookProfileSelectionsEntity(bookId, defaultBookProfileSelections(), now)
    await db.table('entities').bulkPut([book, chapter, scene, profiles, contextSettings])
  })
  return { book, chapter, scene }
}

export async function ensureBookAiSettings(bookId: string, _defaults: AiSettings): Promise<BookAiSettingsEntity> {
  return makeBookAiSettingsEntity(bookId, await getBookAiSettings(bookId, loadAiSettings().favorites))
}

type BookProfileSelectionsEntity = ArcEntity & { settingsType: 'profiles-book' | 'profiles-world'; value: BookProfileSelections; definitions?: SettingsProfile[]; modelMetadata?: Record<string, number> }
const profileMigrationQueue = new KeyedAsyncQueue()
function validatedBookModelMetadata(value: unknown): Record<string, number> {
  if (value === undefined) return {}
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.entries(value).every(([key, length]) => /^(openrouter|nanogpt|openai|litellm|compatible|novelai|fake):\S/.test(key) && Number.isSafeInteger(length) && Number(length) > 0)) throw new Error('Invalid saved model metadata. Original data was preserved.')
  return { ...value } as Record<string, number>
}
function bookProfilesId(bookId: string) { return `settings-profiles-book-${bookId}` }
function preservedAiId(bookId: string) { return `legacy-ai-settings-${bookId}` }
/** Local-only recovery data: never included in readBookArchive, even after a sync replacement. */
export async function readPreservedBookAiSettings(bookId: string): Promise<BookAiSettings | undefined> {
  const db = await database()
  return db.transaction('r', db.table('entities'), db.table('meta'), async () => {
    if ((await db.table('entities').get(bookId))?.type !== 'book') return undefined
    const preserved = await db.table('meta').get(preservedAiId(bookId))
    if (preserved) return preserved.value as BookAiSettings
    // Recovery must also work before migration succeeds (for example, after quota or
    // library-validation failure), without trying to migrate or normalizing away data.
    const legacy = await db.table('entities').get(aiSettingsId(bookId)) as BookAiSettingsEntity | undefined
    return legacy?.type === 'settings' && legacy.settingsType === 'ai' && legacy.bookId === bookId ? legacy.value : undefined
  })
}
function makeBookProfileSelectionsEntity(bookId: string, value: BookProfileSelections, now = Date.now()): BookProfileSelectionsEntity {
  return { id: bookProfilesId(bookId), type: 'settings', settingsType: 'profiles-book', bookId, parentId: bookId, value, createdAt: now, updatedAt: now }
}

// Read already installed selections under the caller's entities lock.
// A provider dispatch must never migrate or install a profile.
export async function installedBookProfiles(db: Dexie, bookId: string) {
  const row = await db.table<BookProfileSelectionsEntity>('entities').get(bookProfilesId(bookId))
  if (row?.settingsType !== 'profiles-book' || row.bookId !== bookId || row.definitions !== undefined) {
    throw new Error('Reopen the Book to review its profile selections.')
  }
  return row.value
}

async function readBookProfileSelectionsEntity(bookId: string): Promise<BookProfileSelectionsEntity> {
  return profileMigrationQueue.run(bookId, async () => {
    const db = await database()
    let changed = false
    // Re-read under the same write lock as delete, sync replacement and selection saves.
    // Installing a stale portable record must never resurrect deleted settings or overwrite
    // a newer selection/model-metadata record from another tab.
    const result = await db.transaction('rw', db.table('entities'), db.table('meta'), async () => {
      const book = await db.table('entities').get(bookId) as BookEntity | undefined
      if (book?.type !== 'book') throw new Error('This book no longer exists.')
      const existing = await db.table('entities').get(bookProfilesId(bookId)) as BookProfileSelectionsEntity | undefined
      if (existing) {
        if (existing.type !== 'settings' || existing.settingsType !== 'profiles-book' || existing.bookId !== bookId || existing.parentId !== bookId) throw new Error('Invalid book profile selections. Original data was preserved.')
        validatedBookModelMetadata(existing.modelMetadata)
        if (existing.definitions !== undefined) {
          if (!Array.isArray(existing.definitions)) throw new Error('Invalid portable profile definitions. Original data was preserved.')
          const value = importSettingsProfiles(existing.definitions, existing.value, Dexie.currentTransaction!.idbtrans)
          const { definitions: _portable, ...local } = existing
          const installed = { ...local, value }
          await db.table('entities').put(installed)
          changed = true
          return installed
        }
        const upgraded = { ...existing, value: validateBookProfileSelections(existing.value) }
        if (!existing.value.visualNovel) {
          await db.table('entities').put(upgraded)
          changed = true
        }
        return upgraded
      }
      const legacy = await db.table('entities').get(aiSettingsId(bookId)) as BookAiSettingsEntity | undefined
      const value = defaultBookProfileSelections()
      if (legacy) {
        if (legacy.type !== 'settings' || legacy.settingsType !== 'ai' || legacy.bookId !== bookId || !legacy.value || typeof legacy.value !== 'object') throw new Error('Invalid legacy book settings. Original data was preserved.')
        const settings = initializeLegacyCharacterRole(copyAiSettings({ ...legacy.value, favorites: [] } as AiSettings))
        const choose = (kind: ProfileKind, configured = settings): string => {
          const library = loadSettingsProfiles(), source = library.profiles.find(profile => profile.id === library.defaults[kind])!
          const candidate = sanitizeSettingsProfile({ ...source, id: `profile-migrated-${bookId}-${kind}`, name: `Migrated · ${book.title} · ${kind}`, settings: configured })
          const identical = library.profiles.find(profile => profile.kind === kind && JSON.stringify(profileConfiguration(profile)) === JSON.stringify(profileConfiguration(candidate)))
          if (identical) return identical.id
          // Retry IDs are stable unless an intervening explicit edit/import claimed one.
          // Never overwrite a shared profile just because a migration was interrupted.
          if (library.profiles.some(profile => profile.id === candidate.id)) candidate.id = `profile-${crypto.randomUUID()}`
          return saveSettingsProfile(candidate).id
        }
        const chatPromptPresetId = choose('chat')
        const characterPromptPresetId = settings.characterPromptPresetId ?? loadSettingsProfiles().defaults.character
        for (const kind of ['story', 'codex', 'summary', 'tts', 'stt', 'ui'] as const) value[kind] = choose(kind)
        value.text = choose('text', { ...settings, chatPromptPresetId, characterPromptPresetId })
      }
      validateBookProfileSelections(value)
      // Recovery data is local-only and commits with references; no legacy key is chosen
      // to overwrite the global active connection, even after a later sync replacement.
      if (legacy && !await db.table('meta').get(preservedAiId(bookId))) await db.table('meta').put({ key: preservedAiId(bookId), value: legacy.value, createdAt: Date.now() })
      const created = makeBookProfileSelectionsEntity(bookId, value)
      await db.table('entities').put(created)
      changed = true
      return created
    })
    if (changed) notifySettingsProfilesChanged(bookId)
    return result
  })
}

export async function getBookProfileSelections(bookId: string): Promise<BookProfileSelections> {
  if (await getWorld(bookId)) return getWorldProfileSelections(bookId)
  return { ...(await readBookProfileSelectionsEntity(bookId)).value }
}

type ProfileSelectionChange = { kind: keyof BookProfileSelections; previous: string }

// A dropdown changes one role. Read the other roles under the write lock so
// a delayed Settings panel cannot put an older assignment back in another tab.
function updatedSelections(current: BookProfileSelections, draft: BookProfileSelections, change?: ProfileSelectionChange) {
  if (!change) return validateBookProfileSelections(draft)
  const { kind, previous } = change
  if (current[kind] !== previous && current[kind] !== draft[kind]) {
    throw new Error('This profile selection changed in another editor. Reload the selections before choosing again.')
  }
  return validateBookProfileSelections({ ...current, [kind]: draft[kind] })
}

export async function saveBookProfileSelections(bookId: string, value: BookProfileSelections, change?: ProfileSelectionChange): Promise<BookProfileSelections> {
  const snapshot = structuredClone(value)
  const edit = change && { ...change }
  if (await getWorld(bookId)) return saveWorldProfileSelections(bookId, snapshot, edit)
  return withProfileReferenceLock(async () => {
    await getBookProfileSelections(bookId)
    const db = await database()
    const clean = await db.transaction('rw', db.table('entities'), async () => {
      if ((await db.table('entities').get(bookId))?.type !== 'book') throw new Error('This book no longer exists.')
      const existing = await db.table('entities').get(bookProfilesId(bookId)) as BookProfileSelectionsEntity | undefined
      if (!existing || existing.settingsType !== 'profiles-book') throw new Error('Book profile selections changed. Reopen Settings before saving.')
      const clean = updatedSelections(existing.value, snapshot, edit)
      const { definitions: _portable, ...local } = existing
      await db.table('entities').put({ ...local, value: clean, updatedAt: Date.now() })
      return clean
    })
    notifySettingsProfilesChanged(bookId)
    return clean
  })
}

export type SettingsProfileUsage = {
  id: string
  title: string
  media?: Pick<BookProfileSelections, 'image' | 'video'>
}

export async function listSettingsProfileUsage(profileId: string): Promise<SettingsProfileUsage[]> {
  const db = await database()
  const books: Array<BookEntity | WorldEntity> = [...await listBooks(), ...await db.table('entities').where('type').equals('world').toArray()]
  const used: SettingsProfileUsage[] = []
  for (const book of books) {
    let selections: BookProfileSelections
    try { selections = await getBookProfileSelections(book.id) } catch (error) {
      if (!(await getEntity(book.id))) continue
      throw error
    }
    const library = loadSettingsProfiles(), text = library.profiles.find(profile => profile.id === selections.text)!
    if (!text) throw new Error('The selected text profile is unavailable.')
    if (Object.values(selections).includes(profileId) || [text.settings.chatPromptPresetId ?? library.defaults.chat, text.settings.characterPromptPresetId ?? library.defaults.character].includes(profileId)) {
      // Reuse this read for the illustration preview. Worlds count for deletion,
      // but only Books can play a scene.
      const { image, video } = selections
      used.push({ id: book.id, title: book.title,
        ...(book.type === 'book' && selections.visualNovel === profileId && { media: { image, video } }) })
    }
  }
  return used
}

// Visual Novel roles are direct assignments. Read just the owners and their
// settings together, without migrating every other Book when opening the sheet.
async function novelAssignments(db: Dexie, profile: SettingsProfile) {
  const { kind, id } = profile
  if (kind !== 'visualNovel' && kind !== 'vnPrompt' && kind !== 'vnImagePrompt') throw new Error('Choose a Visual Novel profile.')
  const owners: (BookEntity | WorldEntity)[] = await db.table('entities').where('type').anyOf(['book', 'world']).toArray()
  const rows = await db.table<BookProfileSelectionsEntity>('entities').bulkGet(owners.map(owner => bookProfilesId(owner.id)))
  const library = loadSettingsProfiles()
  const isDefault = library.defaults[kind] === id
  const books: string[] = [], worlds: string[] = []
  owners.forEach((owner, index) => {
    // Older Books without Visual Novel assignments inherit the current defaults.
    if ((rows[index]?.value?.[kind] ?? library.defaults[kind]) === id) {
      if (owner.type === 'book') books.push(owner.id)
      else worlds.push(owner.id)
    }
  })
  return { kind, owners, rows, library, links: { id, isDefault, books, worlds } }
}

export async function novelProfileLinks(profile: SettingsProfile) {
  const db = await database()
  return db.transaction('r', db.table('entities'), async () => (await novelAssignments(db, profile)).links)
}
export type NovelProfileLinks = Awaited<ReturnType<typeof novelProfileLinks>>

// A shared edit must match the exact set the player reviewed. Book-only
// changes fork shared/default profiles once, then edit the private copy.
export async function saveBookNovelProfile(bookId: string, baseline: SettingsProfile,
  value: string | boolean | IllustrationReferences | IllustrationTiming | { showTurnDetails: boolean }, shared?: NovelProfileLinks) {
  const { id } = baseline
  return withProfileReferenceLock(async () => {
    const db = await database()
    const assigned = await db.transaction('rw', db.table('entities'), async () => {
      const { kind, owners, rows, library, links } = await novelAssignments(db, baseline)
      if ((kind === 'visualNovel') !== (typeof value !== 'string')) throw new Error('Choose the matching Visual Novel profile.')
      const index = owners.findIndex(owner => owner.type === 'book' && owner.id === bookId)
      const row = rows[index]
      const current = library.profiles.find(item => item.kind === kind && item.id === id)
      if (!current || row?.settingsType !== 'profiles-book' || row.bookId !== bookId || row.parentId !== bookId
        || row.definitions || row.value[kind] !== id || JSON.stringify(profileConfiguration(current)) !== JSON.stringify(profileConfiguration(baseline))) {
        throw new Error('The active profile changed in another editor. Copy any edits and reopen the controls.')
      }
      if (shared && JSON.stringify(links) !== JSON.stringify(shared)) {
        throw new Error('The linked Books changed. Review them before choosing a shared edit again.')
      }
      const patch = typeof value === 'string' ? { template: value } : {
        visualNovel: { ...current.visualNovel!, ...(typeof value === 'boolean'
          ? { automaticIllustrations: value }
          : 'showTurnDetails' in value ? { showTurnDetails: value.showTurnDetails }
          : 'illustrationFrequency' in value
            ? { illustrationMode: value.illustrationMode, illustrationFrequency: value.illustrationFrequency }
            : { illustrationReferences: value }) },
      }
      if (JSON.stringify(profileConfiguration({ ...current, ...patch })) === JSON.stringify(profileConfiguration(current))) return false
      const copy = !shared && (links.isDefault || links.books.length > 1 || links.worlds.length > 0)
      const profile = copy ? { ...current, id: `profile-${crypto.randomUUID()}`, name: `${current.name} · ${owners[index].title}` } : current
      // Reuse the archive rollback path if assigning the new ID fails to commit.
      const saved = saveSettingsProfile({ ...profile, ...patch }, Dexie.currentTransaction!.idbtrans)
      if (copy) {
        const selections = validateBookProfileSelections({ ...row.value, [kind]: saved.id })
        await db.table('entities').put({ ...row, value: selections, updatedAt: Math.max(Date.now(), row.updatedAt + 1) })
      }
      return copy
    })
    if (assigned) notifySettingsProfilesChanged(bookId)
  })
}

const modelRoles = ['main', 'support', 'codex', 'chat', 'character'] as const
function withBookModelMetadata(settings: AiSettings, metadata: Record<string, number> = {}): AiSettings {
  for (const role of modelRoles) {
    const length = metadata[`${roleProvider(settings, role)}:${settings[`${role}Model`]}`]
    if (Number.isSafeInteger(length) && length > 0) settings[`${role}ModelContextLength`] = length
  }
  return settings
}
export async function getBookAiSettings(bookId: string, globalFavorites: string[]): Promise<AiSettings> {
  if (await getWorld(bookId)) {
    const value = await getWorldProfileSelections(bookId)
    const entity = await getEntity<ArcEntity>(bookProfilesId(bookId))
    return withBookModelMetadata(resolveProfileSettings(value, globalFavorites), validatedBookModelMetadata(entity?.modelMetadata))
  }
  const entity = await readBookProfileSelectionsEntity(bookId)
  return withBookModelMetadata(resolveProfileSettings(entity.value, globalFavorites), validatedBookModelMetadata(entity.modelMetadata))
}

/** Compatibility for catalog metadata writers, not a back door to edit a shared profile. */
export async function saveBookAiSettings(bookId: string, settings: AiSettings): Promise<AiSettings> {
  if (await getWorld(bookId)) return saveWorldAiSettings(bookId, settings)
  const snapshot = copyAiSettings(settings)
  await getBookProfileSelections(bookId)
  const db = await database()
  await db.transaction('rw', db.table('entities'), async () => {
    const entity = await db.table('entities').get(bookProfilesId(bookId)) as BookProfileSelectionsEntity | undefined
    if (!entity || (await db.table('entities').get(bookId))?.type !== 'book') throw new Error('This book no longer exists.')
    // Selection changes and portable replacement share this lock. Never compare a late
    // catalog result with a role snapshot read before a newer selection was committed.
    const current = resolveProfileSettings(entity.value, snapshot.favorites)
    const modelMetadata = validatedBookModelMetadata(entity.modelMetadata)
    for (const role of modelRoles) {
      const model = snapshot[`${role}Model`], length = snapshot[`${role}ModelContextLength`]
      if (model.trim() && roleProvider(snapshot, role) === roleProvider(current, role) && model === current[`${role}Model`] && typeof length === 'number' && Number.isSafeInteger(length) && length > 0) modelMetadata[`${roleProvider(snapshot, role)}:${model}`] = length
    }
    await db.table('entities').put({ ...entity, modelMetadata })
  })
  return getBookAiSettings(bookId, snapshot.favorites)
}

export async function copyDefaultAiSettingsToBook(bookId: string, _defaults: AiSettings): Promise<AiSettings> {
  await saveBookProfileSelections(bookId, defaultBookProfileSelections())
  return getBookAiSettings(bookId, loadAiSettings().favorites)
}

export async function getBookContextSettings(bookId: string): Promise<BookContextSettings> {
  if (await getWorld(bookId)) return getWorldContextSettings(bookId)
  const db = await database()
  return db.transaction('rw', db.table('entities'), async () => {
    if ((await db.table('entities').get(bookId))?.type !== 'book') throw new Error('This book no longer exists.')
    const existing = await db.table('entities').get(bookContextSettingsId(bookId)) as BookContextSettingsEntity | undefined
    if (existing) {
      if (existing.type !== 'settings' || existing.settingsType !== 'context-book') throw new Error('Invalid book context settings. Original data was preserved.')
      return normalizeBookContextSettings(existing.value)
    }
    const created = makeBookContextSettingsEntity(bookId)
    await db.table('entities').put(created)
    return normalizeBookContextSettings(created.value)
  })
}

export async function saveBookContextSettings(bookId: string, value: BookContextSettings, options: { preserveSceneAnchor?: boolean } = {}): Promise<BookContextSettings> {
  if (await getWorld(bookId)) return saveWorldContextSettings(bookId, value)
  const normalized = normalizeBookContextSettings(value), db = await database()
  return db.transaction('rw', db.table('entities'), async () => {
    if ((await db.table('entities').get(bookId))?.type !== 'book') throw new Error('This book no longer exists.')
    const existing = await db.table('entities').get(bookContextSettingsId(bookId)) as BookContextSettingsEntity | undefined
    if (options.preserveSceneAnchor) normalized.lastOpenedSceneId = normalizeBookContextSettings(existing?.value).lastOpenedSceneId
    const now = Date.now()
    await db.table('entities').put({ ...makeBookContextSettingsEntity(bookId, normalized, existing?.createdAt ?? now), updatedAt: now })
    return normalized
  })
}

export async function getGenerationContextProfile(bookId: string, type: GenerationContextType): Promise<GenerationContextProfile> {
  return (await getBookContextSettings(bookId)).profiles[type]
}

/** Read the library's writing destination without creating settings or scanning the book. */
export async function getLastWritingScene(bookId: string, lastDocumentId?: string): Promise<Pick<StructuralEntity, 'id' | 'title'> | undefined> {
  const db = await database()
  return db.transaction('r', db.table('entities'), async () => {
    const entities = db.table('entities')
    if ((await entities.get(bookId))?.type !== 'book') return undefined
    const document = lastDocumentId ? await entities.get(lastDocumentId) : undefined
    if (document?.type === 'scene' && document.bookId === bookId) return { id: document.id, title: document.title }
    const context = await entities.get(bookContextSettingsId(bookId)) as BookContextSettingsEntity | undefined
    const sceneId = context?.settingsType === 'context-book' && context.value?.lastOpenedSceneId
    const scene = sceneId ? await entities.get(sceneId) : undefined
    return scene?.type === 'scene' && scene.bookId === bookId ? { id: scene.id, title: scene.title } : undefined
  })
}

export async function rememberLastOpenedScene(bookId: string, sceneId: string): Promise<BookContextSettings> {
  if (await getWorld(bookId)) return getWorldContextSettings(bookId)
  const db = await database()
  return db.transaction('rw', db.table('entities'), async () => {
    if ((await db.table('entities').get(bookId))?.type !== 'book') throw new Error('This book no longer exists.')
    const existing = await db.table('entities').get(bookContextSettingsId(bookId)) as BookContextSettingsEntity | undefined
    if (existing && (existing.type !== 'settings' || existing.settingsType !== 'context-book')) throw new Error('Invalid book context settings. Original data was preserved.')
    const settings = normalizeBookContextSettings(existing?.value)
    if (existing && settings.lastOpenedSceneId === sceneId) return settings
    settings.lastOpenedSceneId = sceneId
    const now = Date.now()
    await db.table('entities').put({ ...makeBookContextSettingsEntity(bookId, settings, existing?.createdAt ?? now), updatedAt: now })
    return settings
  })
}

/** Owner-general access keeps getBook strictly Book-only. Legacy bookId fields are canonical owner IDs. */
export async function getOwner(ownerId: string): Promise<BookEntity | WorldEntity | undefined> {
  const row = await getEntity(ownerId)
  return row && (row.type === 'book' || row.type === 'world') ? row as BookEntity | WorldEntity : undefined
}
export async function getBook(ownerId: string): Promise<BookEntity | undefined> {
  const owner = await getOwner(ownerId)
  return owner?.type === 'book' ? owner : undefined
}
export async function getWorld(ownerId: string): Promise<WorldEntity | undefined> {
  const owner = await getOwner(ownerId)
  return owner?.type === 'world' ? owner : undefined
}
export async function listEntitiesByOwner(ownerId: string, type?: EntityType): Promise<ArcEntity[]> {
  if (!await getOwner(ownerId)) throw new Error('This workspace owner no longer exists.')
  return listEntitiesByBook(ownerId, type)
}
function worldContextProfile(value: Partial<GenerationContextProfile> | undefined, rows: ArcEntity[], ownerId: string): GenerationContextProfile {
  const profile = normalizeContextProfile(value)
  const available = (id: string, type: EntityType) => rows.some(row => row.id === id && row.type === type && row.bookId === ownerId && row.worldId === ownerId)
  return { ...profile, includeLastScene: false, includePreviousSceneWhenEmpty: false, loreAtCurrentScene: false, structuralIds: [], summaryRange: 'none', noteIds: profile.noteIds.filter(id => available(id, 'note')), codexEntryIds: profile.codexEntryIds.filter(id => available(id, 'codexEntry')) }
}
async function requireWorldOwner(db: any, ownerId: string): Promise<WorldEntity> {
  const owner = await db.table('entities').get(ownerId) as WorldEntity | undefined
  if (owner?.type !== 'world') throw new Error('This World no longer exists.')
  return owner
}
export async function getWorldContextSettings(ownerId: string): Promise<BookContextSettings> {
  const db = await database()
  return db.transaction('rw', db.table('entities'), async () => {
    await requireWorldOwner(db, ownerId)
    const existing = await db.table('entities').get(bookContextSettingsId(ownerId))
    return saveWorldContextSettings(ownerId, existing?.value ?? loadDefaultBookContextSettings())
  })
}
export async function saveWorldContextSettings(ownerId: string, value: BookContextSettings): Promise<BookContextSettings> {
  const snapshot = structuredClone(value), db = await database()
  return db.transaction('rw', db.table('entities'), async () => {
    await requireWorldOwner(db, ownerId)
    const rows = await db.table('entities').where('bookId').equals(ownerId).toArray() as ArcEntity[]
    const normalized = normalizeBookContextSettings(snapshot)
    normalized.lastOpenedSceneId = ''
    normalized.previousScenesForCodexTriggers = 0
    for (const type of ['scene', 'codex', 'note', 'chat'] as const) normalized.profiles[type] = worldContextProfile(normalized.profiles[type], rows, ownerId)
    const existing = await db.table('entities').get(bookContextSettingsId(ownerId))
    const next = { ...makeBookContextSettingsEntity(ownerId, normalized, existing?.createdAt), worldId: ownerId, settingsType: 'context-world', updatedAt: Math.max(Date.now(), Number(existing?.updatedAt ?? 0) + 1) }
    if (!existing || JSON.stringify(existing.value) !== JSON.stringify(normalized)) await db.table('entities').put(next)
    return normalized
  })
}
export async function getWorldProfileSelections(ownerId: string): Promise<BookProfileSelections> {
  const db = await database()
  return db.transaction('rw', db.table('entities'), async () => {
    await requireWorldOwner(db, ownerId)
    const existing = await db.table('entities').get(bookProfilesId(ownerId)) as BookProfileSelectionsEntity | undefined
    if (existing) {
      if (existing.settingsType !== 'profiles-world' || existing.bookId !== ownerId || existing.worldId !== ownerId) throw new Error('Invalid World profile selections. Original data was preserved.')
      if (existing.definitions) {
        const value = importSettingsProfiles(existing.definitions, existing.value, Dexie.currentTransaction!.idbtrans)
        const { definitions: _portable, ...local } = existing
        await db.table('entities').put({ ...local, value })
        return value
      }
      const value = validateBookProfileSelections(existing.value)
      if (!existing.value.visualNovel) await db.table('entities').put({ ...existing, value })
      return value
    }
    const value = defaultBookProfileSelections()
    await db.table('entities').put({ ...makeBookProfileSelectionsEntity(ownerId, value), worldId: ownerId, settingsType: 'profiles-world' })
    return { ...value }
  })
}
export async function saveWorldProfileSelections(ownerId: string, value: BookProfileSelections, change?: ProfileSelectionChange): Promise<BookProfileSelections> {
  const snapshot = structuredClone(value)
  const edit = change && { ...change }
  return withProfileReferenceLock(async () => {
    await getWorldProfileSelections(ownerId)
    const db = await database()
    const clean = await db.transaction('rw', db.table('entities'), async () => {
      await requireWorldOwner(db, ownerId)
      const existing = await db.table('entities').get(bookProfilesId(ownerId))
      if (!existing || existing.settingsType !== 'profiles-world' || existing.bookId !== ownerId || existing.worldId !== ownerId) throw new Error('World profiles changed. Reopen Settings.')
      const clean = updatedSelections(existing.value, snapshot, edit)
      await db.table('entities').put({ ...existing, value: clean, updatedAt: Math.max(Date.now(), existing.updatedAt + 1) })
      return clean
    })
    notifySettingsProfilesChanged(ownerId)
    return clean
  })
}
async function saveWorldAiSettings(ownerId: string, settings: AiSettings): Promise<AiSettings> {
  const snapshot = copyAiSettings(settings)
  await getWorldProfileSelections(ownerId)
  const db = await database()
  await db.transaction('rw', db.table('entities'), async () => {
    await requireWorldOwner(db, ownerId)
    const entity = await db.table('entities').get(bookProfilesId(ownerId))
    const current = resolveProfileSettings(entity.value, snapshot.favorites)
    const modelMetadata = validatedBookModelMetadata(entity.modelMetadata)
    for (const role of modelRoles) {
      const model = snapshot[`${role}Model`], length = snapshot[`${role}ModelContextLength`]
      if (model.trim() && roleProvider(snapshot, role) === roleProvider(current, role) && model === current[`${role}Model`] && typeof length === 'number' && Number.isSafeInteger(length) && length > 0) modelMetadata[`${roleProvider(snapshot, role)}:${model}`] = length
    }
    await db.table('entities').put({ ...entity, modelMetadata })
  })
  return getBookAiSettings(ownerId, snapshot.favorites)
}
export const ownerWorkspaceStateId = (ownerId: string) => `settings-workspace-${ownerId}`

export async function getOwnerWorkspaceState(ownerId: string): Promise<OwnerWorkspaceState> {
  const db = await database()
  return db.transaction('r', db.table('entities'), async () => {
    const owner = await db.table('entities').get(ownerId) as BookEntity | WorldEntity | undefined
    if (!owner || !['book', 'world'].includes(owner.type)) throw new Error('This workspace owner no longer exists.')
    const row = await db.table('entities').get(ownerWorkspaceStateId(ownerId))
    const entryId = String(row?.value?.lastOpenedCodexEntryId ?? '')
    const entry = entryId ? await db.table('entities').get(entryId) : undefined
    const available = entry?.type === 'codexEntry' && (owner.type === 'world' ? entry.bookId === ownerId && entry.worldId === ownerId : entityAvailableInBook(entry, owner))
    return { lastOpenedCodexEntryId: available ? entryId : '' }
  })
}
export async function saveOwnerWorkspaceState(ownerId: string, value: Partial<OwnerWorkspaceState>): Promise<OwnerWorkspaceState> {
  const snapshot = structuredClone(value), db = await database()
  return db.transaction('rw', db.table('entities'), async () => {
    const owner = await db.table('entities').get(ownerId) as BookEntity | WorldEntity | undefined
    if (!owner || !['book', 'world'].includes(owner.type)) throw new Error('This workspace owner no longer exists.')
    const current = await getOwnerWorkspaceState(ownerId)
    const next = { ...current, ...snapshot }
    // A title is not indexed separately from its Markdown. Keep an optional,
    // revision-bound label alongside the existing World navigation preference.
    let articleLabel: Pick<CodexEntryEntity, 'id' | 'title' | 'updatedAt'> | undefined
    if (next.lastOpenedCodexEntryId) {
      const entry = await db.table('entities').get(next.lastOpenedCodexEntryId)
      if (entry?.type !== 'codexEntry' || (owner.type === 'world' ? entry.bookId !== ownerId || entry.worldId !== ownerId : !entityAvailableInBook(entry, owner))) throw new Error('This article is not available in the current owner.')
      if (owner.type === 'world') articleLabel = { id: entry.id, title: entry.title, updatedAt: entry.updatedAt }
    }
    const id = ownerWorkspaceStateId(ownerId), previous = await db.table('entities').get(id), now = Date.now()
    await db.table('entities').put({
      id, type: 'settings', settingsType: 'workspace-owner', bookId: ownerId, parentId: ownerId, value: next,
      ...(owner.type === 'world' && { worldId: ownerId }), ...(articleLabel && { articleLabel }),
      createdAt: previous?.createdAt ?? now, updatedAt: Math.max(now, Number(previous?.updatedAt ?? 0) + 1),
    })
    return next
  })
}
export const getOwnerContextSettings = getBookContextSettings
export const saveOwnerContextSettings = saveBookContextSettings
export const getOwnerProfileSelections = getBookProfileSelections
export const saveOwnerProfileSelections = saveBookProfileSelections
export const getOwnerAiSettings = getBookAiSettings
export const saveOwnerAiSettings = saveBookAiSettings

export function createStructuralEntity(
  type: StructuralEntityType,
  bookId: string,
  parentId: string,
  title = `Untitled ${type[0].toUpperCase()}${type.slice(1)}`,
  format: 'manuscript' | 'visualNovel' = 'manuscript',
): Promise<StructuralEntity> {
  return insertStructuralEntity(type, bookId, parentId, title, undefined, format)
}

export function createPlannedScene(bookId: string, chapterId: string, description: string, afterSceneId?: string): Promise<StructuralEntity> {
  return insertStructuralEntity('scene', bookId, chapterId, 'Untitled Scene', { description, afterSceneId })
}

async function insertStructuralEntity(
  type: StructuralEntityType, bookId: string, parentId: string, title: string,
  plan?: { description: string; afterSceneId?: string },
  format: 'manuscript' | 'visualNovel' = 'manuscript',
): Promise<StructuralEntity> {
  if (format === 'visualNovel' && type !== 'scene') throw new Error('Only a scene can have a playable draft.')
  const db = await database()
  const entities = db.table('entities')
  return db.transaction('rw', entities, async () => {
    const parent = await entities.get(parentId) as ArcEntity | undefined
    const inBook = parent?.type === 'book' ? parent.id === bookId : parent?.bookId === bookId
    const validParent = type === 'scene' ? parent?.type === 'chapter'
      : parent?.type === 'book' || (type === 'chapter' && parent?.type === 'act')
    if (!inBook || !validParent) throw new Error(`Cannot create ${type} under ${parent?.type ?? 'missing parent'} in this book.`)

    const children: ArcEntity[] = await entities.where('parentId').equals(parentId).toArray()
    const siblings = children.filter((item): item is StructuralEntity => item.type === type && item.bookId === bookId).sort(compareOutlineSiblings)
    const now = Date.now()
    let order = (siblings.at(-1)?.order ?? -1) + 1
    if (plan?.afterSceneId !== undefined) {
      const anchor = siblings.findIndex(item => item.id === plan.afterSceneId)
      if (anchor < 0) throw new Error('The scene you wanted to insert after is no longer in this chapter.')
      order = anchor + 1
      await updateOutlinePositions(db, siblings.map((item, index) => ({ item, parentId, order: index < order ? index : index + 1 })), now)
    }
    const entity: StructuralEntity = {
      id: makeId(type), type, bookId, parentId, order, title,
      ...(type === 'scene' ? { content: '' } : {}),
      ...(format === 'visualNovel' ? {
        sceneDrafts: { main: { id: 'original', name: 'Original', format }, alternatives: [] },
      } : {}),
      ...(plan ? { planDescription: plan.description.trim() } : {}),
      createdAt: now, updatedAt: now,
    }
    await entities.add(entity)
    await touchAncestors(db, parentId, now, true)
    return entity
  })
}

export async function saveOutlinePlan(
  bookId: string, id: string, changes: OutlinePlanFields,
  expected?: OutlinePlanFields & Partial<Pick<StructuralEntity, 'type' | 'createdAt'>>,
): Promise<StructuralEntity> {
  const patch: OutlinePlanFields = {}
  if (changes.planDescription !== undefined) patch.planDescription = changes.planDescription.trim()
  if (changes.planCharacterIds !== undefined) patch.planCharacterIds = uniqueIds(changes.planCharacterIds)
  if (changes.planDismissedCharacterIds !== undefined) patch.planDismissedCharacterIds = uniqueIds(changes.planDismissedCharacterIds)
  const keys = Object.keys(patch) as Array<keyof OutlinePlanFields>
  const baseline = expected && {
    type: expected.type,
    createdAt: expected.createdAt,
    planDescription: expected.planDescription ?? '',
    planCharacterIds: [...(expected.planCharacterIds ?? [])],
    planDismissedCharacterIds: [...(expected.planDismissedCharacterIds ?? [])],
  }
  const db = await database()
  const entities = db.table('entities')
  return db.transaction('rw', entities, async () => {
    const book = await entities.get(bookId) as BookEntity | undefined
    const current = await entities.get(id) as StructuralEntity | undefined
    if (book?.type !== 'book' || current?.bookId !== bookId || (current.type !== 'scene' && current.type !== 'chapter')
      || current.hiddenInBook || current.worldId !== undefined
      || (baseline?.type !== undefined && baseline.type !== current.type)
      || (baseline?.createdAt !== undefined && baseline.createdAt !== current.createdAt)) {
      throw new Error('This scene or chapter is no longer available in this book.')
    }
    const characterKeys = (['planCharacterIds', 'planDismissedCharacterIds'] as const).filter(key => patch[key] !== undefined)
    if (current.type !== 'scene' && characterKeys.length) throw new Error('Characters can only be attached to scenes.')
    let changed = false
    for (const key of keys) {
      const previous = current[key] ?? (key === 'planDescription' ? '' : [])
      if (JSON.stringify(previous) === JSON.stringify(patch[key])) continue
      if (baseline && JSON.stringify(previous) !== JSON.stringify(baseline[key])) {
        throw new Error('This plan changed in another editor. Reopen it to review the latest version.')
      }
      changed = true
    }
    if (!changed) return current
    const newIds = characterKeys.flatMap(key => (patch[key] ?? []).filter(entryId => !current[key]?.includes(entryId)))
    if (newIds.length) {
      const characters = await entities.bulkGet([...new Set(newIds)]) as Array<CodexEntryEntity | undefined>
      if (characters.some(entry => !entry || entry.type !== 'codexEntry' || !isPlannerCharacter(entry) || !entityAvailableInBook(entry, book))) {
        throw new Error('A selected character is no longer available in this book.')
      }
    }
    // The manuscript revision belongs to the prose, titles and sequence used
    // by summaries and editor conflicts. Plan metadata updates the Book only.
    await entities.update(id, patch)
    await entities.update(bookId, { updatedAt: Math.max(Date.now(), book.updatedAt + 1) })
    return { ...current, ...patch }
  })
}

export async function createNote(bookId: string, title = 'Untitled Note', content = ''): Promise<NoteEntity> {
  return insertNote(bookId, title, content)
}

export async function createReplyNote(bookId: string, chatId: string, messageId: string, title: string, content: string): Promise<NoteEntity> {
  if (!content.trim()) throw new Error('This reply has no text to save.')
  return insertNote(bookId, title, content, { chatId, messageId })
}

async function insertNote(bookId: string, title: string, content: string, sourceChat?: NoteEntity['sourceChat']): Promise<NoteEntity> {
  const db = await database()
  const entities = db.table('entities')
  return db.transaction('rw', entities, async () => {
    const owner = await entities.get(bookId) as ArcEntity | undefined
    if (!owner || !['book', 'world'].includes(owner.type)) throw new Error('This workspace owner no longer exists.')
    const now = Date.now()
    const note: NoteEntity = { id: makeId('note'), type: 'note', bookId, parentId: bookId, title, content, createdAt: now, updatedAt: now }
    if (owner.type === 'world') note.worldId = bookId
    if (sourceChat) {
      // Check the source under the write lock, but keep the workspace as the
      // parent so deleting the conversation never cascades to its saved Notes.
      const [chat, message] = await entities.bulkGet([sourceChat.chatId, sourceChat.messageId]) as (ArcEntity | undefined)[]
      if (chat?.type !== 'chat' || chat.bookId !== bookId || chat.worldId !== note.worldId ||
          message?.type !== 'chatMessage' || message.parentId !== chat.id || message.role !== 'assistant' ||
          message.bookId !== bookId || message.worldId !== note.worldId) {
        throw new Error('This reply is no longer available in this workspace.')
      }
      note.sourceChat = sourceChat
    }
    await entities.add(note)
    await touchAncestors(db, bookId, now)
    return note
  })
}

export async function createCodexEntry(bookId: string, title = 'Untitled Entry', category = 'Character'): Promise<CodexEntryEntity> {
  const db = await database()
  return db.transaction('rw', db.table('entities'), db.table('codexDependencies'), async () => {
    const loreType = resolveLoreType(await ensureLoreTypesWithDb(db, bookId), category)
    if (!loreType) throw new Error('Choose a current lore type.')
    const now = Date.now()
    const owner = await db.table('entities').get(bookId) as ArcEntity | undefined
    if (!owner || !['book', 'world'].includes(owner.type)) throw new Error('This Codex owner is unavailable.')
    const entry: CodexEntryEntity = { id: makeId('codex'), type: 'codexEntry', bookId, ...(owner.type === 'world' ? { worldId: bookId } : {}), codexStatus: 'active', parentId: bookId, title, category: loreType.name, typeId: loreType.id, content: '', autoIncludeTriggers: [], preferSummaryForContext: false, sourceRevision: now, createdAt: now, updatedAt: now }
    await db.table('entities').put(entry)
    await touchAncestors(db, bookId, now)
    return entry
  })
}

async function storedSourceSummary(db: Dexie, source: ArcEntity): Promise<SummaryEntity | undefined> {
  const entities = db.table('entities')
  let row = await entities.get(summaryId(source.id)) as SummaryEntity | undefined
  if (source.type === 'codexEntry') {
    // A connected Book preserves a detached World summary's portable ID.
    // Follow the indexed source link without renaming it or losing its history.
    const linked = await entities.where('parentId').equals(source.id)
      .filter(item => item.type === 'summary').limit(2).toArray() as SummaryEntity[]
    if (linked.length > 1 || (row && linked.length && linked[0].id !== row.id)) {
      throw new Error('This article has conflicting summaries. Both versions were preserved.')
    }
    row ??= linked[0]
  }
  if (row && (row.type !== 'summary' || row.bookId !== source.bookId || row.worldId !== source.worldId
    || row.parentId !== source.id || row.sourceEntityId !== source.id || row.sourceType !== source.type)) {
    throw new Error('The summary identity belongs to a different document. Nothing was changed.')
  }
  return row
}

export async function getOrCreateSummary(source: StructuralEntity | CodexEntryEntity): Promise<SummaryEntity> {
  const db = await database()
  return db.transaction('rw', db.table('entities'), async () => {
    const current = await db.table('entities').get(source.id) as StructuralEntity | CodexEntryEntity | undefined
    if (!current || !['act', 'chapter', 'scene', 'codexEntry'].includes(current.type)) throw new Error('The summary source no longer exists.')
    source = current
    const id = summaryId(source.id)
    const existing = await storedSourceSummary(db, source)
    if (existing) return existing
    const now = Date.now()
    const summary: SummaryEntity = {
      id,
      type: 'summary',
      bookId: source.bookId,
      ...(source.worldId ? { worldId: source.worldId } : {}),
      parentId: source.id,
      sourceEntityId: source.id,
      sourceType: source.type,
      title: `${source.title} summary`,
      content: '',
      createdAt: now,
      updatedAt: now,
    }
    await db.table('entities').add(summary)
    return summary
  })
}

export async function saveSummaryContent(summaryIdValue: string, content: string, sourceRevision: number, expected?: Pick<SummaryEntity, 'updatedAt' | 'content'>, approval?: { messageId: string; proposalId: string }, requestingBookId?: string): Promise<SummaryEntity> {
  const db = await database()
  const sources = requestingBookId === undefined ? [] : playTables(db)
  return db.transaction('rw', db.table('entities'), ...sources, async () => {
    const current = await db.table('entities').get(summaryIdValue) as SummaryEntity | undefined
    if (!current || current.type !== 'summary') throw new Error(`Cannot save missing summary ${summaryIdValue}`)
    if (requestingBookId !== undefined) {
      const book = await db.table('entities').get(requestingBookId) as BookEntity | WorldEntity | undefined
      const source = await db.table('entities').get(current.sourceEntityId) as StructuralEntity | CodexEntryEntity | undefined
      if (!entityAvailableInOwner(current, book) || !source || !['act', 'chapter', 'scene', 'codexEntry'].includes(source.type) || !entityAvailableInOwner(source, book) || isCodexEntryArchived(source) || current.sourceType !== source.type || current.parentId !== source.id || current.bookId !== source.bookId || current.worldId !== source.worldId) throw new Error('The summary source is unavailable or archived in this owner. The previous summary was kept.')
      const latest = await buildSummarySource(source.id, requestingBookId)
      if (latest.sourceRevision !== sourceRevision) throw new Error('The source changed during generation. Regenerate its summary again.')
    }
    if (approval) {
      const message = await db.table('entities').get(approval.messageId) as ArcEntity | undefined
      const proposals = message?.entityActions as Array<{ id: string; status: string }> | undefined
      if (message?.type !== 'chatMessage' || message.bookId !== (requestingBookId ?? current.bookId) || !proposals?.some((item) => item.id === approval.proposalId && item.status === 'applying')) throw new Error('The summary approval is no longer active. The previous summary was kept.')
    }
    if (expected && (current.updatedAt !== expected.updatedAt || current.content !== expected.content)) throw Object.assign(new Error('The summary changed during generation. Its newer content was kept.'), { code: 'DOCUMENT_CONFLICT' })
    const updated: SummaryEntity = { ...current, content, proseProjectionVersion: PROSE_PROJECTION_VERSION, summarizedSourceRevision: sourceRevision, updatedAt: Math.max(Date.now(), current.updatedAt + 1) }
    await db.table('entities').put(updated)
    // An edited or cleared child summary changes the input for its ancestors,
    // but does not change the manuscript revision of the child itself.
    const child = current.sourceType === 'scene' || current.sourceType === 'chapter'
      ? await db.table('entities').get(current.sourceEntityId) as StructuralEntity | undefined
      : undefined
    if (child && child.type === current.sourceType && child.bookId === current.bookId) {
      await touchAncestors(db, child.parentId, updated.updatedAt, true)
    } else await touchAncestors(db, current.bookId, updated.updatedAt)
    return updated
  })
}

export function isCodexEntryArchived(entity: ArcEntity | CodexEntryEntity | undefined): boolean {
  return entity?.type === 'codexEntry' && (entity.hiddenInBook === true || (typeof entity.archivedAt === 'number' && entity.archivedAt > 0))
}

export async function setCodexEntryStatus(id: string, status: 'draft' | 'active'): Promise<CodexEntryEntity> {
  if (!['draft', 'active'].includes(status)) throw new Error('Choose an active or draft Codex status.')
  return updateEntityAtomically<CodexEntryEntity>(id, current => {
    if (current.type !== 'codexEntry') throw new Error('This Codex entry no longer exists.')
    return { ...current, codexStatus: status, updatedAt: Math.max(Date.now(), current.updatedAt + 1) }
  })
}

export async function archiveCodexEntry(id: string): Promise<CodexEntryEntity> {
  const db = await database()
  return db.transaction('rw', db.table('entities'), async () => {
    const current = await db.table('entities').get(id) as CodexEntryEntity | undefined
    if (!current || current.type !== 'codexEntry') throw new Error(`Cannot archive missing Codex entry ${id}`)
    if (isCodexEntryArchived(current)) return current
    const now = Date.now()
    const sourceRevision = typeof current.sourceRevision === 'number' ? current.sourceRevision : current.updatedAt
    await db.table('entities').update(id, { sourceRevision, archivedAt: now, updatedAt: now })
    await touchAncestors(db, current.bookId, now)
    const updated = await db.table('entities').get(id) as CodexEntryEntity | undefined
    if (!updated || updated.type !== 'codexEntry') throw new Error(`Cannot archive missing Codex entry ${id}`)
    return updated
  })
}

export async function restoreCodexEntry(id: string): Promise<CodexEntryEntity> {
  const db = await database()
  return db.transaction('rw', db.table('entities'), async () => {
    const current = await db.table('entities').get(id) as CodexEntryEntity | undefined
    if (!current || current.type !== 'codexEntry') throw new Error(`Cannot restore missing Codex entry ${id}`)
    if (!isCodexEntryArchived(current)) return current
    const now = Date.now()
    const sourceRevision = typeof current.sourceRevision === 'number' ? current.sourceRevision : current.updatedAt
    await db.table('entities').where('id').equals(id).modify((entity: CodexEntryEntity) => {
      delete entity.archivedAt
      entity.sourceRevision = sourceRevision
      entity.updatedAt = now
    })
    await touchAncestors(db, current.bookId, now)
    const updated = await db.table('entities').get(id) as CodexEntryEntity | undefined
    if (!updated || updated.type !== 'codexEntry') throw new Error(`Cannot restore missing Codex entry ${id}`)
    return updated
  })
}

// Metadata-only edits can leave updatedAt behind a restored sourceRevision.
// A title, category or body edit must advance beyond both before AI can reuse a summary.
export function nextSummarySourceRevision(entry: ArcEntity) {
  const revision = typeof entry.sourceRevision === 'number' ? entry.sourceRevision : 0
  return Math.max(Date.now(), entry.updatedAt + 1, revision + 1)
}

export async function updateCodexCategory(id: string, category: string): Promise<CodexEntryEntity> {
  const db = await database()
  return db.transaction('rw', db.table('entities'), async () => {
    const current = await db.table('entities').get(id) as CodexEntryEntity | undefined
    if (!current || current.type !== 'codexEntry') throw new Error(`Cannot update missing Codex entry ${id}`)
    const loreType = resolveLoreType(await ensureLoreTypesWithDb(db, current.bookId), category)
    if (!loreType) throw new Error('This lore type is unavailable in this scope.')
    const now = nextSummarySourceRevision(current)
    await db.table('entities').update(id, { category: loreType.name, typeId: loreType.id, sourceRevision: now, updatedAt: now })
    await touchAncestors(db, current.bookId, now)
    const updated = await db.table('entities').get(id) as CodexEntryEntity | undefined
    if (!updated || updated.type !== 'codexEntry') throw new Error(`Cannot update missing Codex entry ${id}`)
    return updated
  })
}

export async function updateCodexSummaryPreference(id: string, preferSummaryForContext: boolean): Promise<CodexEntryEntity> {
  const db = await database()
  return db.transaction('rw', db.table('entities'), async () => {
    const current = await db.table('entities').get(id) as CodexEntryEntity | undefined
    if (!current || current.type !== 'codexEntry') throw new Error(`Cannot update missing Codex entry ${id}`)
    const now = Date.now()
    const sourceRevision = typeof current.sourceRevision === 'number' ? current.sourceRevision : current.updatedAt
    await db.table('entities').update(id, { sourceRevision, preferSummaryForContext, updatedAt: now })
    await touchAncestors(db, current.bookId, now)
    const updated = await db.table('entities').get(id) as CodexEntryEntity | undefined
    if (!updated || updated.type !== 'codexEntry') throw new Error(`Cannot update missing Codex entry ${id}`)
    return updated
  })
}

export async function updateCodexAutoIncludeTriggers(id: string, triggers: string[]): Promise<CodexEntryEntity> {
  const db = await database()
  return db.transaction('rw', db.table('entities'), async () => {
    const current = await db.table('entities').get(id) as CodexEntryEntity | undefined
    if (!current || current.type !== 'codexEntry') throw new Error(`Cannot update missing Codex entry ${id}`)
    if (isCodexEntryArchived(current)) throw new Error('Restore this archived Codex entry before editing automatic triggers.')
    const now = Date.now()
    const sourceRevision = typeof current.sourceRevision === 'number' ? current.sourceRevision : current.updatedAt
    await db.table('entities').update(id, { sourceRevision, autoIncludeTriggers: normalizeCodexTriggerList(triggers), updatedAt: now })
    await touchAncestors(db, current.bookId, now)
    const updated = await db.table('entities').get(id) as CodexEntryEntity | undefined
    if (!updated || updated.type !== 'codexEntry') throw new Error(`Cannot update missing Codex entry ${id}`)
    return updated
  })
}

export async function renameEntity(id: string, title: string): Promise<ArcEntity> {
  const db = await database()
  return db.transaction('rw', db.table('entities'), async () => {
    const entity = await db.table('entities').get(id) as ArcEntity | undefined
    if (!entity) throw new Error(`Cannot rename missing entity ${id}`)
    const structural = ['act', 'chapter', 'scene'].includes(entity.type)
    const summary = structural || entity.type === 'codexEntry'
      ? await storedSourceSummary(db, entity)
      : undefined
    const now = structural || entity.type === 'codexEntry'
      ? Math.max(nextSummarySourceRevision(entity), (summary?.summarizedSourceRevision ?? 0) + 1)
      : Date.now()
    const nextTitle = title.trim() || entity.title || 'Untitled'
    const patch: Record<string, unknown> = { title: nextTitle, updatedAt: now }
    if (entity.type === 'codexEntry') patch.sourceRevision = now
    await db.table('entities').update(id, patch)
    if (summary?.type === 'summary') await db.table('entities').update(summary.id, { title: `${nextTitle} summary`, updatedAt: now })
    if (structural) await touchAncestors(db, entity.parentId, now, true)
    else if (entity.bookId) await touchAncestors(db, entity.bookId, now)
    const updated = await db.table('entities').get(id) as ArcEntity | undefined
    if (!updated) throw new Error(`Cannot rename missing entity ${id}`)
    return updated
  })
}

export async function updateBookMetadata(id: string, metadata: BookMetadata, _seriesLorePolicy: 'keep' | 'remove' = 'keep'): Promise<BookEntity> {
  const db = await database()
  return db.transaction('rw', db.table('entities'), db.table('codexDependencies'), async () => {
    const entity = await db.table('entities').get(id) as BookEntity | undefined
    if (!entity || entity.type !== 'book') throw new Error(`Cannot update missing book ${id}`)
    if (metadata.seriesId && (await db.table('entities').get(metadata.seriesId))?.type !== 'series') throw new Error('This series no longer exists.')
    const patch = {
      ...metadata,
      title: metadata.title.trim() || entity.title || 'Untitled Book',
      seriesId: metadata.seriesId,
      seriesOrder: metadata.seriesId ? metadata.seriesOrder.trim() : '',
      updatedAt: Date.now(),
    }
    await db.table('entities').update(id, patch)
    const updated = await db.table('entities').get(id) as BookEntity | undefined
    if (!updated || updated.type !== 'book') throw new Error(`Cannot update missing book ${id}`)
    return updated
  })
}

type OutlinePosition = { item: StructuralEntity; parentId: string; order: number }

async function updateOutlinePositions(db: Dexie, positions: OutlinePosition[], time: number) {
  const entities = db.table('entities')
  const updates: ArcEntity[] = []
  const sceneRevisions: { summaryId: string; previous: number; next: number }[] = []
  for (const { item, parentId, order } of positions) {
    if (item.parentId === parentId && item.order === order) continue
    const updatedAt = Math.max(time, item.updatedAt + 1)
    updates.push({ ...item, parentId, order, updatedAt })
    if (item.type === 'scene') sceneRevisions.push({ summaryId: summaryId(item.id), previous: item.updatedAt, next: updatedAt })
  }
  if (!updates.length) return

  // Current summaries still describe the same prose after a position change.
  // The caller read all source rows under its write lock. One bulk write lets
  // the entity validator read the table once for the entire batch.
  if (sceneRevisions.length) {
    const summaries = await entities.bulkGet(sceneRevisions.map(revision => revision.summaryId)) as Array<SummaryEntity | undefined>
    for (const [index, summary] of summaries.entries()) {
      const { previous, next } = sceneRevisions[index]
      const revision = summary?.summarizedSourceRevision
      if (summary && revision !== undefined && revision >= previous && revision < next) {
        updates.push({ ...summary, summarizedSourceRevision: next })
      }
    }
  }
  await entities.bulkPut(updates)
}

export async function moveStructuralEntity(id: string, direction: -1 | 1): Promise<void> {
  const db = await database()
  await db.transaction('rw', db.table('entities'), async () => {
    const entity = await db.table('entities').get(id) as StructuralEntity | undefined
    if (!entity?.parentId) throw new Error(`Cannot move missing entity ${id}`)
    const siblings: StructuralEntity[] = (await db.table('entities').where('parentId').equals(entity.parentId).toArray())
      .filter((candidate: ArcEntity) => candidate.type === entity.type && candidate.bookId === entity.bookId && !candidate.hiddenInBook)
      .sort(compareOutlineSiblings)
    const index = siblings.findIndex((candidate) => candidate.id === id)
    const targetIndex = index + direction
    if (index < 0 || targetIndex < 0 || targetIndex >= siblings.length) return
    // On older imports two siblings can share an order. Swapping their
    // stored numbers alone would leave the visible order unchanged.
    const positions = siblings.map(item => item.order)
    const normalize = new Set(positions).size !== positions.length || positions.some(order => !Number.isFinite(order))
    siblings.splice(index, 1)
    siblings.splice(targetIndex, 0, entity)
    const now = Date.now()
    await updateOutlinePositions(db, siblings.map((item, i) => ({
      item, parentId: entity.parentId, order: normalize ? i : positions[i],
    })), now)
    await touchAncestors(db, entity.parentId, now, true)
  })
}

export async function placeStructuralEntity(id: string, targetParentId: string, beforeId?: string): Promise<StructuralEntity> {
  const db = await database()
  return db.transaction('rw', db.table('entities'), async () => {
    const entity = await db.table('entities').get(id) as StructuralEntity | undefined
    const parent = await db.table('entities').get(targetParentId) as ArcEntity | undefined
    if (!entity || !['act', 'chapter', 'scene'].includes(entity.type)) throw new Error(`Cannot move missing structural entity ${id}`)
    const validParent = entity.type === 'act'
      ? parent?.type === 'book' && parent.id === entity.bookId
      : entity.type === 'chapter'
        ? (parent?.type === 'book' && parent.id === entity.bookId) || (parent?.type === 'act' && parent.bookId === entity.bookId)
        : parent?.type === 'chapter' && parent.bookId === entity.bookId
    if (!validParent) throw new Error(`Cannot move ${entity.type} under ${parent?.type ?? 'missing parent'}`)

    const sourceParentId = entity.parentId
    const sourceOrder = (await db.table('entities').where('parentId').equals(sourceParentId).toArray() as ArcEntity[])
      .filter((candidate): candidate is StructuralEntity => candidate.type === entity.type && candidate.bookId === entity.bookId)
      .sort(compareOutlineSiblings)
    const sourceSiblings = sourceOrder.filter(candidate => candidate.id !== id)
    const targetSiblings = sourceParentId === targetParentId
      ? sourceSiblings
      : (await db.table('entities').where('parentId').equals(targetParentId).toArray() as ArcEntity[])
          .filter((candidate): candidate is StructuralEntity => candidate.type === entity.type && candidate.bookId === entity.bookId && candidate.id !== entity.id)
          .sort(compareOutlineSiblings)

    let targetIndex = targetSiblings.length
    if (beforeId) {
      targetIndex = targetSiblings.findIndex((candidate) => candidate.id === beforeId)
      if (targetIndex < 0) throw new Error('The requested before_id is no longer a sibling in the target parent.')
    }
    if (sourceParentId === targetParentId && sourceOrder[targetIndex]?.id === id) return entity
    const destination = [...targetSiblings]
    destination.splice(targetIndex, 0, entity)
    const now = Date.now()
    const positions = destination.map((item, order) => ({ item, parentId: targetParentId, order }))
    if (sourceParentId !== targetParentId) {
      for (const [order, item] of sourceSiblings.entries()) positions.push({ item, parentId: sourceParentId, order })
    }
    await updateOutlinePositions(db, positions, now)
    const movedDraft = targetParentId !== sourceParentId && await needsDraftSummaryGuard(db, entity)
    await touchAncestors(db, sourceParentId, now, true, movedDraft)
    if (targetParentId !== sourceParentId) await touchAncestors(db, targetParentId, now, true)
    const updated = await db.table('entities').get(id) as StructuralEntity | undefined
    if (!updated || !['act', 'chapter', 'scene'].includes(updated.type)) throw new Error(`Cannot move missing structural entity ${id}`)
    return updated
  })
}

async function collectEntityTreeIdsWithDb(db: any, id: string): Promise<{ root?: ArcEntity; ids: string[]; chatIds: string[] }> {
  const chatIds: string[] = []
  const removedIds = new Set<string>()
  const seen = new Set<string>()
  async function collect(entityId: string) {
    seen.add(entityId)
    const children: ArcEntity[] = await db.table('entities').where('parentId').equals(entityId).toArray()
    for (const child of children) if (!seen.has(child.id)) await collect(child.id)
    removedIds.add(entityId)
  }
  const root = await db.table('entities').get(id) as ArcEntity | undefined
  await collect(id)
  if (root?.type === 'book') {
    const bookEntities: ArcEntity[] = await db.table('entities').where('bookId').equals(id).toArray()
    for (const entity of bookEntities) {
      if (entity.type === 'chat') chatIds.push(entity.id)
      // Most rows were reached through parentId already. Awaiting a resolved
      // native promise per visited row can lose Dexie's transaction context
      // before cleanup starts. Only await work that issues an IndexedDB read.
      if (!seen.has(entity.id)) await collect(entity.id)
    }
  }
  return { root, ids: [...removedIds], chatIds }
}

export async function collectEntityTreeIds(id: string): Promise<string[]> {
  const db = await database()
  return (await collectEntityTreeIdsWithDb(db, id)).ids
}

export async function deleteEntityTree(
  id: string,
  beforeDelete?: (root: ArcEntity, ids: string[]) => Promise<void>,
): Promise<string[]> {
  const db = await database()
  let deletedIds: string[] = []
  await db.transaction('rw', db.table('entities'), db.table('snapshots'), db.table('codexDependencies'), db.table('illustrations'), db.table('visualReferences'), db.table('illustrationUndo'), db.table('imageJobs'), db.table('galleryImages'), db.table('syncLinks'), db.table('syncState'), db.table('meta'), ...playTables(db), async () => {
    const { root, ids, chatIds } = await collectEntityTreeIdsWithDb(db, id)
    // Conditional deletions must check the final subtree under this write
    // lock. Any approval update made here rolls back with a failed delete.
    if (beforeDelete) {
      if (!root) throw new Error('The item to delete is no longer available.')
      await beforeDelete(root, ids)
    }
    // Device drafts and running providers cannot be rolled back. Wait for the
    // underlying IndexedDB commit, including when nested in a larger write.
    if (root?.type === 'book') {
      Dexie.currentTransaction!.idbtrans.addEventListener('complete', () => {
        forgetBookActivity(id, chatIds)
        for (const chatId of chatIds) {
          clearChatRecovery(id, chatId)
          clearDraft(draftKey(id, chatId))
        }
        try { localStorage.removeItem(recentMentionKey(id)) } catch { /* Storage is disabled. */ }
      }, { once: true })
    }
    if (root?.type === 'world') throw new Error('Use deleteWorld to delete an empty World safely.')
    await db.table('illustrationUndo').bulkDelete(ids)
    deletedIds = ids
    const removedDraft = await needsDraftSummaryGuard(db, root)
    if (root?.type === 'book') await pruneSceneLinks(db, root.id, ids)
    else if (root?.bookId && ['act', 'chapter', 'scene', 'codexEntry'].includes(root.type)) await pruneSceneLinks(db, root.bookId, ids)
    await clearPlayOwners(db, root, ids)
    await deleteImageJobsWithDb(db, ids)
    await db.table('visualReferences').where('entryId').anyOf(ids).delete()
    await db.table('illustrations').where('entryId').anyOf(ids).delete()
    await db.table('entities').bulkDelete(ids)
    await db.table('snapshots').where('entityId').anyOf(ids).delete()
    await db.table('codexDependencies').where('sourceId').anyOf(ids).delete()
    await db.table('codexDependencies').where('targetId').anyOf(ids).delete()
    if (root?.type === 'book') {
      await db.table('syncLinks').delete(root.id)
      await db.table('syncState').delete(root.id)
      await db.table('meta').bulkDelete([preservedAiId(root.id), ...mediaDraftKeys(root.id)])
    }
    await touchAncestors(db, root?.parentId, Date.now(), root?.type === 'scene' || root?.type === 'chapter' || root?.type === 'act', removedDraft)
  })
  await deleteTtsCacheOwners(deletedIds).catch(() => undefined)
  return deletedIds
}

export async function deleteEntity(id: string) {
  const db = await database()
  const linked = await db.table('entities').get(id) as ArcEntity | undefined
  if (linked?.type === 'world') throw new Error('Use deleteWorld to delete an empty World safely.')
  if (linked && ['codexEntry', 'note', 'chat'].includes(linked.type)) { await deleteEntityTree(id); return }
  await db.transaction('rw', db.table('entities'), db.table('codexDependencies'), db.table('illustrations'), db.table('visualReferences'), db.table('illustrationUndo'), db.table('imageJobs'), db.table('galleryImages'), db.table('syncLinks'), db.table('syncState'), db.table('meta'), ...playTables(db), async () => {
    const current = await db.table('entities').get(id) as ArcEntity | undefined
    if (await needsDraftSummaryGuard(db, current)) await touchAncestors(db, current?.parentId, Date.now(), true, true)
    if (current?.type === 'book') await pruneSceneLinks(db, id, [id])
    else if (current?.type === 'scene' && current.bookId) await pruneSceneLinks(db, current.bookId, [id])
    await clearPlayOwners(db, current, [id])
    await deleteImageJobsWithDb(db, [id])
    await db.table('illustrations').where('entryId').equals(id).delete()
    await db.table('illustrations').where('bookId').equals(id).delete()
    await db.table('visualReferences').where('bookId').equals(id).delete()
    await db.table('illustrationUndo').delete(id)
    await db.table('illustrationUndo').where('bookId').equals(id).delete()
    await db.table('entities').delete(id)
    if (linked?.type === 'book') {
      await db.table('syncLinks').delete(id)
      await db.table('syncState').delete(id)
      await db.table('meta').bulkDelete([preservedAiId(id), ...mediaDraftKeys(id)])
    }
    await db.table('codexDependencies').where('sourceId').equals(id).delete()
    await db.table('codexDependencies').where('targetId').equals(id).delete()
  })
  await deleteTtsCacheOwners([id]).catch(() => undefined)
}

function assertProseTarget(entity: ArcEntity) {
  if (entity.type !== 'scene') return
  const format = (entity.sceneDrafts as { main?: { format?: string } } | undefined)?.main?.format
  if (format !== undefined && format !== 'manuscript') {
    throw Object.assign(new Error('This scene is not an editable manuscript. Open a manuscript draft to edit its text.'), { code: 'DOCUMENT_CONFLICT' })
  }
}

export async function saveDocumentContent(entityId: string, content: string, expected?: { bookId?: string; updatedAt: number; content: string; workspaceOwnerId?: string }) {
  const db = await database()
  return db.transaction('rw', db.table('entities'), async () => {
    const current = await db.table('entities').get(entityId) as ArcEntity | undefined
    if (expected?.workspaceOwnerId) {
      // Check the initiating workspace inside the write transaction: a queued
      // save must not retain permission after a Book disconnects/hides lore.
      const owner = await db.table('entities').get(expected.workspaceOwnerId) as BookEntity | WorldEntity | undefined
      if (!entityAvailableInOwner(current, owner)) throw Object.assign(new Error('This article is no longer available in this workspace. Recover your unsaved draft before leaving.'), { code: 'ARTICLE_ACCESS_LOST' })
    }
    if (!current) throw new Error(`Cannot save missing entity ${entityId}`)
    assertProseTarget(current)
    if (expected && (current.bookId !== expected.bookId || current.updatedAt !== expected.updatedAt || String(current.content ?? '') !== expected.content)) throw Object.assign(new Error('This document changed after the proposal was created. Read it again and prepare a new edit.'), { code: 'DOCUMENT_CONFLICT' })

    const now = current.type === 'codexEntry' ? nextSummarySourceRevision(current) : Math.max(Date.now(), current.updatedAt + 1)
    const patch: Record<string, unknown> = { content, updatedAt: now }
    if (current.type === 'codexEntry') patch.sourceRevision = now
    await db.table('entities').update(entityId, patch)
    // The ancestor walk already advances the book. Writing the scene's
    // timestamp to it again here could undo the higher aggregate revision.
    if (current.type === 'scene' && current.parentId) await touchAncestors(db, current.parentId, now, true)
    else if (current.bookId) {
      const book = await db.table('entities').get(current.bookId) as ArcEntity | undefined
      if (book) await db.table('entities').update(book.id, { updatedAt: now })
    }
    const updated = await db.table('entities').get(entityId) as ArcEntity | undefined
    if (!updated) throw new Error(`Cannot save missing entity ${entityId}`)
    return updated
  })
}

export async function listSnapshots(entityId: string): Promise<DocumentSnapshot[]> {
  const db = await database()
  const snapshots: DocumentSnapshot[] = await db.table('snapshots').where('entityId').equals(entityId).toArray()
  return snapshots.sort((a, b) => b.createdAt - a.createdAt)
}

export async function readSnapshot(id: string): Promise<DocumentSnapshot | undefined> {
  const db = await database()
  return db.table('snapshots').get(id)
}

export async function createSnapshot(entityId: string, reason: SnapshotReason, contentOverride?: string) {
  const db = await database()
  let result: DocumentSnapshot | undefined
  let created = false
  await db.transaction('rw', db.table('entities'), db.table('snapshots'), async () => {
    const entity = await db.table('entities').get(entityId) as ArcEntity | undefined
    if (!entity) throw new Error(`Cannot snapshot missing entity ${entityId}`)
    assertProseTarget(entity)
    const content = contentOverride ?? String(entity.content ?? '')
    const snapshots: DocumentSnapshot[] = await db.table('snapshots').where('entityId').equals(entityId).toArray()
    snapshots.sort((a, b) => b.createdAt - a.createdAt)
    // A restore point must survive retention even when the previous automatic
    // snapshot contains identical prose. Keep its own ID so an in-flight prune
    // of the older row can never remove the manual point.
    if (snapshots[0]?.content === content && (reason !== 'manual' || snapshots[0].reason === 'manual')) {
      result = snapshots[0]
      return
    }
    result = {
      id: makeId('snapshot'),
      entityId,
      entityType: entity.type,
      createdAt: Date.now(),
      content,
      reason,
    }
    await db.table('snapshots').put(result)
    created = true
  })
  if (!result) throw new Error(`Could not create snapshot for ${entityId}`)
  if (created) await pruneSnapshots(entityId)
  return result
}

export async function restoreSnapshot(snapshotId: string) {
  const db = await database()
  const snapshot = await readSnapshot(snapshotId)
  if (!snapshot) throw new Error(`Snapshot ${snapshotId} was not found`)
  const entity = await db.table('entities').get(snapshot.entityId) as ArcEntity | undefined
  if (!entity) throw new Error(`Cannot restore missing entity ${snapshot.entityId}`)

  // A queued restore must not replace an intervening edit or draft promotion.
  // Read both records again under the same lock as the recovery point and save.
  return db.transaction('rw', db.table('entities'), db.table('snapshots'), async () => {
    const source = await readSnapshot(snapshotId)
    const current = await db.table('entities').get(entity.id) as ArcEntity | undefined
    if (!source || source.entityId !== entity.id || source.content !== snapshot.content || source.createdAt !== snapshot.createdAt
      || (source.entityType !== undefined && source.entityType !== entity.type)
      || !current || current.type !== entity.type || current.bookId !== entity.bookId || current.createdAt !== entity.createdAt
      || current.updatedAt !== entity.updatedAt || current.content !== entity.content) {
      throw Object.assign(new Error('The document or snapshot changed. Review it again before restoring.'), { code: 'DOCUMENT_CONFLICT' })
    }
    assertProseTarget(current)
    await createSnapshot(entity.id, 'manual')
    return saveDocumentContent(entity.id, source.content)
  })
}

export async function pruneSnapshots(entityId: string, now = Date.now()) {
  const db = await database()
  const snapshots = await listSnapshots(entityId)
  const keep = new Set<string>()
  const buckets = new Set<string>()
  const hour = 60 * 60 * 1000
  const day = 24 * hour

  for (const snapshot of snapshots) {
    const age = now - snapshot.createdAt
    if (snapshot.reason === 'manual') {
      keep.add(snapshot.id)
      continue
    }
    if (age <= hour) {
      keep.add(snapshot.id)
      continue
    }
    if (age <= day) {
      const bucket = `hour:${Math.floor(snapshot.createdAt / hour)}`
      if (!buckets.has(bucket)) { buckets.add(bucket); keep.add(snapshot.id) }
      continue
    }
    if (age <= 30 * day) {
      const bucket = `day:${Math.floor(snapshot.createdAt / day)}`
      if (!buckets.has(bucket)) { buckets.add(bucket); keep.add(snapshot.id) }
    }
  }

  const remove = snapshots.filter((snapshot) => !keep.has(snapshot.id)).map((snapshot) => snapshot.id)
  if (remove.length) await db.table('snapshots').bulkDelete(remove)
}


// Approval-time checks and writes share a transaction so stale cards cannot
// overwrite metadata, triggers or dependency settings changed elsewhere.
export async function applyChatManagementChange(bookId: string, entityId: string, operation: ChatManagementOperation): Promise<void> {
  const db = await database()
  await db.transaction('rw', db.table('entities'), db.table('codexDependencies'), async () => {
    const entity = await db.table('entities').get(entityId) as ArcEntity | undefined
    if (!entity) throw new Error('The proposed item no longer exists.')
    const now = Date.now()
    if (operation.kind === 'author_plan') {
      if (entity.type !== 'book' || entity.id !== bookId) throw new Error('The Book is no longer available.')
      const entities = await db.table('entities').where('bookId').equals(bookId).toArray()
      const planning = applyAuthorPlanOperation(authorPlanning(entity as BookEntity), operation, bookId, entities)
      await db.table('entities').update(bookId, { authorPlanning: planning, updatedAt: now })
      return
    }
    if (operation.kind === 'metadata') {
      if (entity.type !== 'book' || entity.id !== bookId) throw new Error('The Book is no longer available.')
      const current = metadataValues(entity as BookEntity)
      const patch = validateMetadataPatch(operation.patch)
      for (const key of Object.keys(patch) as Array<keyof BookMetadata>) {
        if (current[key] !== operation.before[key]) throw new Error(`Book ${key} changed since this proposal. Read metadata again.`)
      }
      const seriesId = patch.seriesId ?? current.seriesId
      if (seriesId) {
        const series = await db.table('entities').get(seriesId) as SeriesEntity | undefined
        if (series?.type !== 'series') throw new Error('The selected Series no longer exists.')
      } else if (patch.seriesOrder) throw new Error('A standalone Book cannot have a Series order.')

      await db.table('entities').update(entityId, { ...patch, ...(!seriesId ? { seriesOrder: '' } : {}), updatedAt: now })
      return
    }
    if (operation.kind === 'beat') {
      assertProseTarget(entity)
      if (entity.type !== 'scene' || entity.bookId !== bookId || typeof operation.text !== 'string' || !operation.text.trim() || !['create', 'edit'].includes(operation.action)) throw new Error('Provide a nonempty beat for a Scene in this Book.')
      const content = String(entity.content ?? '')
      const matches = documentBlocks(content).filter((item) => item.block.id === operation.beatId)
      if (operation.action === 'create' ? matches.length > 0 : matches.length !== 1 || matches[0].block.type !== 'beat' || matches[0].block.text !== operation.before) throw new Error('The scene beat changed. Read the Scene and propose the change again.')
      const block = encodeDocumentBlock({ id: operation.beatId, type: 'beat', text: operation.text.trim() })
      const next = operation.action === 'create' ? `${content}\n\n${block}\n\n` : content.slice(0, matches[0].from) + block + content.slice(matches[0].to)
      await db.table('entities').update(entityId, { content: next, updatedAt: now })
      await touchAncestors(db, String(entity.parentId), now)
      return
    }
    if (operation.kind === 'scene_metadata') {
      if (entity.type !== 'scene' || entity.bookId !== bookId) throw new Error('This Scene is not available in this Book.')
      const patch = validateSceneWritingPatch(operation.patch)
      const current = sceneWritingValues(entity)
      for (const key of Object.keys(patch) as SceneWritingField[]) {
        if (current[key] !== operation.before[key]) throw new Error(`Scene ${key} changed. Reopen settings and try again.`)
      }
      await db.table('entities').update(entityId, { ...patch, updatedAt: now })
      await touchAncestors(db, bookId, now)
      return
    }
    const book = await db.table('entities').get(bookId) as BookEntity | WorldEntity | undefined
    if (entity.type !== 'codexEntry' || !entityAvailableInOwner(entity, book) || isCodexEntryArchived(entity)) throw new Error('The Codex entry is unavailable or archived.')
    await db.table('entities').update(entityId, { updatedAt: Math.max(Date.now(), entity.updatedAt + 1) })
    if (operation.kind === 'triggers') {
      if (JSON.stringify(entity.autoIncludeTriggers ?? []) !== JSON.stringify(operation.before)) throw new Error('The triggers changed since this proposal. Read settings again.')
      await db.table('entities').update(entityId, { autoIncludeTriggers: normalizeCodexTriggerList(operation.triggers), sourceRevision: typeof entity.sourceRevision === 'number' ? entity.sourceRevision : entity.updatedAt, updatedAt: now })
      await touchAncestors(db, bookId, now)
      return
    }
    if (operation.kind !== 'dependency') throw new Error('Unsupported management operation.')
    const target = await db.table('entities').get(operation.targetId) as CodexEntryEntity | undefined
    if (!target || target.type !== 'codexEntry' || !entityAvailableInOwner(target, book) || (entity.worldId && target.worldId !== entity.worldId) || target.id === entityId || (operation.action !== 'remove' && isCodexEntryArchived(target))) throw new Error('The dependency target is unavailable.')
    const current = await db.table('codexDependencies').where('[sourceId+targetId]').equals([entityId, target.id]).first() as CodexDependencyEdge | undefined
    if (operation.action === 'create') {
      if (current) throw new Error('This dependency already exists.')
      await db.table('codexDependencies').put({ id: makeId('codex-dependency'), bookId: entity.bookId, sourceId: entityId, targetId: target.id, relationLabel: operation.relationLabel, includeWithSource: operation.includeWithSource, createdAt: now, updatedAt: now })
    } else {
      const before = operation.before
      if (!current || current.bookId !== entity.bookId || !before || current.id !== before.id || current.updatedAt !== before.updatedAt || current.relationLabel !== before.relationLabel || current.includeWithSource !== before.includeWithSource) throw new Error('The dependency changed since this proposal. Read settings again.')
      if (operation.action === 'remove') await db.table('codexDependencies').delete(current.id)
      else await db.table('codexDependencies').update(current.id, { relationLabel: operation.relationLabel, includeWithSource: operation.includeWithSource, updatedAt: now })
    }
  })
}
export type Illustration = ImageDetails & ImagePixels & {
  id: string
  bookId: string
  entryId: string
  createdAt: number
  updatedAt: number
}

export async function getIllustration(entryId: string): Promise<Illustration | undefined> {
  const db = await database()
  return db.table('illustrations').where('entryId').equals(entryId).first()
}

export async function saveIllustration(entryId: string, pixels: ImagePixels, details: ImageDetails, expectedImageId?: string, workspaceId?: string): Promise<Illustration> {
  const db = await database()
  return db.transaction('rw', db.table('entities'), db.table('illustrations'), db.table('illustrationUndo'), async () => {
    const entry = await db.table('entities').get(entryId) as CodexEntryEntity | undefined
    if (entry?.type !== 'codexEntry') throw new Error('This Codex entry no longer exists.')
    if (workspaceId && !entityAvailableInOwner(entry, await db.table('entities').get(workspaceId))) throw new Error('This entry is unavailable in this book.')
    if (isCodexEntryArchived(entry)) throw new Error('Restore this archived entry before changing its illustration.')
    const existing = await db.table('illustrations').where('entryId').equals(entryId).first() as Illustration | undefined
    if (expectedImageId !== existing?.id) throw new Error('The illustration changed in another window. Reopen the entry and try again.')
    const now = Date.now()
    const image: Illustration = { ...pixels, ...details, id: makeId('image'), entryId, bookId: entry.bookId, createdAt: existing?.createdAt ?? now, updatedAt: now }
    await db.table('illustrationUndo').put({ id: makeId('image-undo'), entryId, bookId: entry.bookId, before: existing, expectedImageId: image.id })
    if (existing) await db.table('illustrations').delete(existing.id)
    await db.table('illustrations').add(image)
    await db.table('entities').update(entryId, { primaryImageId: image.id })
    await db.table('entities').update(entry.bookId, { updatedAt: now })
    return image
  })
}

export async function removeIllustration(entryId: string, expectedImageId: string, workspaceId?: string): Promise<void> {
  const db = await database()
  await db.transaction('rw', db.table('entities'), db.table('illustrations'), db.table('illustrationUndo'), async () => {
    const entry = await db.table('entities').get(entryId) as CodexEntryEntity | undefined
    if (entry?.type !== 'codexEntry') throw new Error('This Codex entry no longer exists.')
    if (workspaceId && !entityAvailableInOwner(entry, await db.table('entities').get(workspaceId))) throw new Error('This entry is unavailable in this book.')
    if (isCodexEntryArchived(entry)) throw new Error('Restore this archived entry before changing its illustration.')
    const existing = await db.table('illustrations').where('entryId').equals(entryId).first() as Illustration | undefined
    if (existing?.id !== expectedImageId) throw new Error('The illustration changed. Reopen the entry and try again.')
    await db.table('illustrationUndo').put({ id: makeId('image-undo'), entryId, bookId: entry.bookId, before: existing, expectedImageId: undefined })
    await db.table('illustrations').delete(existing.id)
    await db.table('entities').update(entryId, { primaryImageId: undefined })
    await db.table('entities').update(entry.bookId, { updatedAt: Date.now() })
  })
}

export type BookArchiveData = {
  mediaFormat?: number
  mediaCatalog?: MediaCatalog
  visualNovel?: VisualNovelArchive
  entities: ArcEntity[]
  snapshots: DocumentSnapshot[]
  dependencies: CodexDependencyEdge[]
  visualReferences?: VisualReference[]
  illustrations: Illustration[]
  galleryImages?: GalleryImage[]
  imageJobs?: ImageJob[]
  settingsProfiles?: SettingsProfile[]
}

// Both the normal backup and the locked sync comparison use this path.
// A retained private still must never become a public Gallery item.
export async function readBookArchiveMedia(db: Dexie, book: BookEntity, entries: ArcEntity[], snapshots: DocumentSnapshot[]) {
  const visualNovel = await readVisualNovelArchive(db, book.id, entries)
  const shots = new Set(visualNovel?.shots.flatMap(shotAssetIds))
  const visualReferences = await db.table<VisualReference>('visualReferences').where('entryId')
    .anyOf(entries.filter(entry => entry.type === 'codexEntry').map(entry => entry.id)).toArray()
  const referenced = referencedBookAssets(entries, snapshots)
  const owners = book.worldId ? [book.id, book.worldId] : [book.id]
  const assets = await db.table<GalleryImage>('galleryImages').where('bookId').anyOf(owners).toArray()
  const galleryImages = assets.filter(asset =>
    (asset.bookId === book.id && (asset.kept || shots.has(asset.id))) || referenced.has(asset.id))
    .map(asset => ({ ...asset, kept: shots.has(asset.id) ? asset.kept : true, sourceIds: [] }))
  const keptIds = new Set(galleryImages.filter(asset => asset.kept).map(asset => asset.id))
  if ([...referenced].some(id => !keptIds.has(id))) throw new Error('This book snapshot references unavailable media. Restore it before backing up.')
  const jobs = await db.table<ImageJob>('imageJobs').where('bookId').equals(book.id).toArray()
  const imageJobs = jobs.filter(j => !j.vnShot && j.status === 'completed' && j.decision === 'kept' && j.assetId && keptIds.has(j.assetId))
    .map(({ sceneTarget: _target, providerJobId: _p, owner: _o, heartbeat: _h, sources: _sources, localConnectionFingerprint: _identity,
      localAnlasAuthorization: _permission, localReferenceApproval: _approval, novelaiReference: _reference, novelaiVibe: _vibe, novelaiBase: _base, novelaiInpaint: _edit, editMask: _mask,
      novelAiSubmitted: _submitted, novelAiRetryId: _retry, ...job }) => job)
  const mediaCatalog = await readCatalog(db, book.id)
  return { ...(hasCatalog(mediaCatalog) ? { mediaCatalog } : {}), galleryImages, imageJobs, ...(visualReferences.length && { visualReferences }), ...(visualNovel && { visualNovel }) }
}

export async function finishBookSnapshot(data: BookArchiveData, bookId: string): Promise<BookArchiveData> {
  const portable = portableWorldBookSnapshot(data, bookId)
  const book = data.entities.find(row => row.type === 'book')
  if ((book?.worldId || book?.seriesId) && hasVisualNovelContinuity(data)) {
    await rebaseVisualNovelArchive(data, portable, await readBookContinuity(bookId))
  }
  return portable
}

export async function readBookArchive(bookId: string): Promise<BookArchiveData> {
  await getBookProfileSelections(bookId)
  const db = await database()
  const loreTypes: LoreType[] = await db.transaction('rw', db.table('entities'), () => ensureLoreTypesWithDb(db, bookId))
  return db.transaction('r', [db.table('meta'), db.table('entities'), db.table('snapshots'), db.table('codexDependencies'), db.table('illustrations'), db.table('visualReferences'), db.table('galleryImages'), db.table('imageJobs'), ...playTables(db)], async () => {
    const book = await db.table('entities').get(bookId) as BookEntity | undefined
    if (book?.type !== 'book') throw new Error('This book no longer exists.')
    const entries = await listEntitiesByBook(bookId)
    const selections = entries.find(entry => entry.id === bookProfilesId(bookId)) as BookProfileSelectionsEntity | undefined
    if (!selections || selections.settingsType !== 'profiles-book') throw new Error('Book profile selections changed. Retry the backup.')
    const settingsProfiles = selections.definitions !== undefined ? selections.definitions.map(sanitizeSettingsProfile) : settingsProfilesForSelections(selections.value)
    const series = book.seriesId ? await db.table('entities').get(book.seriesId) : undefined
    const ids = [bookId, ...entries.map((entry) => entry.id)]
    const snapshots = await db.table('snapshots').where('entityId').anyOf(ids).toArray() as DocumentSnapshot[]
    const media = await readBookArchiveMedia(db, book, entries, snapshots)
    return finishBookSnapshot({
      ...media, settingsProfiles,
      entities: [{ ...book, loreTypes: loreTypes.map(type => ({ ...type, ownerId: bookId })) }, ...entries.filter(entry => !(entry.type === 'settings' && entry.settingsType === 'ai')).map(entity => entity.settingsType === 'profiles-book' ? { ...entity, definitions: settingsProfiles } : entity), ...(series ? [series] : [])],
      snapshots,
      dependencies: await listCodexDependencies(bookId),
      illustrations: await db.table('illustrations').where('entryId').anyOf(entries.filter(entry => entry.type === 'codexEntry').map(entry => entry.id)).toArray(),
    }, bookId)
  })
}

/** Also exported for the sync owner: keep entity identities while isolating incoming profiles. */
export function prepareBookArchiveProfiles(data: BookArchiveData): BookArchiveData {
  const entities = data.entities.map(entity => {
    if (entity.type !== 'settings' || entity.settingsType !== 'profiles-book') return entity
    const definitions = (entity.definitions ?? data.settingsProfiles) as SettingsProfile[] | undefined
    if (!definitions) throw new Error('This backup is missing its selected profile definitions.')
    const value = importSettingsProfiles(definitions, entity.value as BookProfileSelections, Dexie.currentTransaction?.idbtrans)
    const { definitions: _definitions, ...local } = entity
    return { ...local, value }
  })
  return { ...data, entities }
}

/** Import only a validated, remapped archive. All records commit together or none do. */
export async function writeBookArchive(data: BookArchiveData): Promise<void> {
  validateBookGameplay(data)
  const db = await database()
  // Existing manuscript callers can wrap this write in the original six-store
  // transaction. Enlist optional stores only for archives that need them.
  const gameplay = data.visualNovel ? playTables(db) : []
  await db.transaction('rw', [
    db.table('entities'), db.table('snapshots'), db.table('codexDependencies'),
    db.table('illustrations'), db.table('galleryImages'), db.table('imageJobs'), ...gameplay,
    ...(data.mediaCatalog ? [db.table('meta')] : []),
    ...(data.visualReferences?.length ? [db.table('visualReferences')] : []),
  ], async () => {
    // Stage potentially large media and history writes before touching localStorage.
    if (data.mediaCatalog) await writeCatalog(db, data.entities.find(row => row.type === 'book')!.id, data.mediaCatalog)
    await db.table('galleryImages').bulkAdd(data.galleryImages ?? [])
    await db.table('imageJobs').bulkAdd(data.imageJobs ?? [])
    await installVisualNovelArchive(db, data)
    await db.table('snapshots').bulkAdd(data.snapshots)
    await db.table('illustrations').bulkAdd(data.illustrations)
    if (data.visualReferences?.length) await db.table('visualReferences').bulkAdd(data.visualReferences)
    // Keep profile installation and its references under the same writer lock.
    data = prepareBookArchiveProfiles(data)
    await db.table('entities').bulkAdd(data.entities)
    await db.table('codexDependencies').bulkAdd(data.dependencies)
  })
}


export type IllustrationUndo = { id: string; entryId: string; bookId: string; before?: Illustration; expectedImageId?: string }

export async function getIllustrationUndo(entryId: string): Promise<IllustrationUndo | undefined> {
  const db = await database()
  return db.table('illustrationUndo').get(entryId)
}

export async function undoIllustration(entryId: string, expectedUndoId: string, workspaceId?: string): Promise<void> {
  const db = await database()
  await db.transaction('rw', db.table('entities'), db.table('illustrations'), db.table('illustrationUndo'), async () => {
    const entry = await db.table('entities').get(entryId) as CodexEntryEntity | undefined
    if (entry?.type !== 'codexEntry') throw new Error('This Codex entry no longer exists.')
    if (workspaceId && !entityAvailableInOwner(entry, await db.table('entities').get(workspaceId))) throw new Error('This entry is unavailable in this book.')
    if (isCodexEntryArchived(entry)) throw new Error('Restore this archived entry before undoing its illustration change.')
    const undo = await db.table('illustrationUndo').get(entryId) as IllustrationUndo | undefined
    const current = await db.table('illustrations').where('entryId').equals(entryId).first() as Illustration | undefined
    if (!undo || undo.expectedImageId !== current?.id || undo.id !== expectedUndoId) throw new Error('The illustration changed. Reopen the entry before undoing.')
    if (current) await db.table('illustrations').delete(current.id)
    const restored = undo.before ? { ...undo.before, id: makeId('image'), updatedAt: Date.now() } : undefined
    if (restored) await db.table('illustrations').add(restored)
    await db.table('entities').update(entryId, { primaryImageId: restored?.id })
    await db.table('entities').update(entry.bookId, { updatedAt: Date.now() })
    await db.table('illustrationUndo').delete(entryId)
  })
}

export async function dismissIllustrationUndo(entryId: string, expectedUndoId: string): Promise<void> {
  const db = await database()
  await db.transaction('rw', db.table('illustrationUndo'), async () => {
    const undo = await db.table('illustrationUndo').get(entryId) as IllustrationUndo | undefined
    if (undo?.id === expectedUndoId) await db.table('illustrationUndo').delete(entryId)
  })
}

// Chat messages are leaves. Keep the edit, all removed versions, their local
// attachments and the new preview under one write lock. Invalidate speech only
// after committing, since its cache lives in a separate database.
export async function writeChatHistory<T extends { chat: ArcEntity; removedIds: string[] }>(change: (db: Dexie) => Promise<T>) {
  const db = await database()
  const result = await db.transaction('rw', [
    'entities', 'meta', 'imageJobs', 'galleryImages', 'snapshots',
    'illustrations', 'illustrationUndo', 'codexDependencies',
  ], async () => {
    const updated = await change(db)
    const ids = updated.removedIds
    if (ids.length) {
      await deleteImageJobsWithDb(db, ids, true)
      await db.table('snapshots').where('entityId').anyOf(ids).delete()
      await db.table('illustrations').where('entryId').anyOf(ids).delete()
      await db.table('illustrationUndo').bulkDelete(ids)
      await db.table('codexDependencies').where('sourceId').anyOf(ids).delete()
      await db.table('codexDependencies').where('targetId').anyOf(ids).delete()
      await db.table('entities').bulkDelete(ids)
      await touchAncestors(db, updated.chat.parentId, updated.chat.updatedAt)
    }
    await db.table('entities').put(updated.chat)
    return updated
  })
  if (result.removedIds.length) await deleteTtsCacheOwners(result.removedIds).catch(() => undefined)
  return result
}

async function deleteImageJobsWithDb(db: any, ids: string[], messagesOnly = false) {
  // Drafts belong to chats and sent originals belong to individual messages.
  await db.table('meta').bulkDelete(ids.map(id => 'chat-attachments:' + id))
  const removed = new Set(ids)
  const table = db.table('imageJobs')
  // Jobs can match a removed Book, chat and message at once. Deduplicate
  // primary keys before materializing prompts and source attachments.
  const jobs = messagesOnly ? await table.where('messageId').anyOf(ids).toArray()
    : await table.bulkGet([...new Set<string>([
      ...await table.where('bookId').anyOf(ids).primaryKeys(),
      ...await table.where('chatId').anyOf(ids).primaryKeys(),
      ...await table.where('messageId').anyOf(ids).primaryKeys(),
    ])])
  for (const job of jobs) if (removed.has(job.bookId) || removed.has(job.chatId) || removed.has(job.messageId)) {
    if (job.assetId) {
      const asset = await db.table('galleryImages').get(job.assetId)
      if (asset && !asset.kept) await db.table('galleryImages').delete(asset.id)
    }
    await releaseBatch(db, job)
    await db.table('imageJobs').delete(job.id)
  }
}
