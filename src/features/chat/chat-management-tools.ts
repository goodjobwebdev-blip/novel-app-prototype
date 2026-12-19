import { authorPlanning, applyAuthorPlanOperation, authorPlanChanges, type AuthorPlanOperation, type AuthorGoal, type AuthorTask } from '../author-planning/author-planning'
import { readAuthorPlanning } from '../author-planning/author-planning-service'
import { sceneBeats } from '../writing/scene-beats'
import { isPlayableMain, playableStatus, playableSummary } from '../scene-drafts/scene-reader'
import { proseEntities } from '../editor/document-projection.ts'
import { sceneWritingFields, sceneWritingLabels, sceneWritingValues, validateSceneWritingPatch, resolveSceneWriting } from '../writing/scene-writing'
import type { ChatToolCall, ChatToolDefinition } from './chat-api'
import { transitionChatMessageProposal, type ChatEntityActionProposal, type ChatMessageEntity } from './chat-service'
import { applyChatManagementChange, database, getEntity, isCodexEntryArchived, listCodexDependencies, listEntitiesByBook, listSeries, removeCodexDependency, updateCodexDependency, type ArcEntity, type BookEntity, type CodexEntryEntity, type SummaryEntity } from '../../data/persistence'
import { entityAvailableInBook } from '../worlds/world-service'
import { bookMetadataFields, bookMetadataLabels, checkpointChanges, metadataValues, validateMetadataPatch, type ChatManagementOperation } from './chat-management-schema'
import { applyChatCheckpoint, proposeCheckpoint, readChatCheckpoint, type CheckpointContext } from './chat-codex-checkpoints'
import { normalizeCodexTriggerList } from '../codex/codex-trigger-service'
import { chatReadRows, isStoryLore } from './chat-lore'
import { searchBookEntities, searchableTypes } from './chat-search'
import { summaryStateForSource, type SummarySourceEntity } from '../writing/summary-service'
import { regenerateEntitySummary } from '../writing/summary-generation'

type Properties = Record<string, unknown>
function tool(name: string, description: string, properties: Properties, required: string[] = []): ChatToolDefinition {
  return { type: 'function', function: { name, description, parameters: { type: 'object', properties, required, additionalProperties: false } } }
}
const string = { type: 'string' }
const entityId = { entity_id: string }
const checkpointTarget = { ...entityId, scene_id: { type: 'string', description: 'Scene ID in this Book. Omit to use the current scene captured for this request.' } }
export const entitySearchProperties = {
  types: { type: 'array', items: { type: 'string', enum: searchableTypes } },
  parent_id: { type: 'string', description: 'Optional parent ID, for example a Chapter to limit results to its Scenes.' },
  offset: { type: 'integer', minimum: 0, description: 'Use next_offset from the previous page.' },
  limit: { type: 'integer', minimum: 1, maximum: 50 },
  include_archived: { type: 'boolean', description: 'Include archived Codex entries for discovery. They must be restored in the workspace before editing.' },
}
export const chatManagementTools: ChatToolDefinition[] = [
  tool('read_author_plan', 'Read only this Book’s author goals, ordered tasks and current manuscript word count. Use when the author asks about planning. This does not change tasks or mark anything complete.', {}),
  tool('propose_author_goal', 'Propose creating or updating an author goal. Supply goal_id to update, omit to create. Read the plan first. Only supplied fields change. targetWords is a positive absolute manuscript word target; null clears it. completed requires explicit user approval, even if a number was reached. One active goal per Book. Creates an editable approval card only.', { goal_id: string, changes: { type: 'object', properties: { title: string, description: string, targetWords: { type: ['integer', 'null'], minimum: 1 }, completed: { type: 'boolean' } }, additionalProperties: false }, summary: string }, ['changes']),
  tool('propose_author_task', 'Propose creating or updating an ordered author task. Supply task_id to update, omit to append. Read the plan first. Only supplied fields change. Optional goalId groups under the active goal, linkedEntityId links a Scene/Chapter/Note/Codex in this Book; empty strings remove them. Status todo/doing/done never changes without approval. Creates an editable approval card only.', { task_id: string, changes: { type: 'object', properties: { title: string, notes: string, status: { type: 'string', enum: ['todo', 'doing', 'done'] }, goalId: string, linkedEntityId: string }, additionalProperties: false }, summary: string }, ['changes']),
  tool('read_book_metadata', 'Read all current Book metadata and available Series IDs/titles before proposing metadata changes.', {}),
  tool('propose_book_metadata_update', 'Propose changes to any Book metadata fields. Only supplied fields change; empty strings clear optional fields. seriesId must identify an existing Series, or be empty for standalone. Requires approval.', { changes: { type: 'object', properties: Object.fromEntries(bookMetadataFields.map((field) => [field, string])), additionalProperties: false }, summary: string }, ['changes']),
  tool('propose_scene_beat', 'Propose creating a planning beat at the end of a Scene or editing an existing beat by beat_id returned by read_entity. This changes planning only after approval; it never generates or replaces prose.', { ...entityId, beat_id: string, text: string, summary: string }, ['entity_id', 'text']),
  tool('read_scene_settings', 'Read explicit scene writing overrides and effective settings with their origin.', entityId, ['entity_id']),
  tool('propose_scene_settings_update', 'Propose scene POV, tense, writingStyle or language overrides. Empty strings restore live inheritance from the Book. Requires approval.', { ...entityId, changes: { type: 'object', properties: Object.fromEntries(sceneWritingFields.map((field) => [field, string])), additionalProperties: false }, summary: string }, ['entity_id', 'changes']),
  tool('list_entities', 'List Scenes, Chapters, Acts, Notes and Codex entries without a search term. Results are paginated; use next_offset until null.', entitySearchProperties),
  tool('read_codex_checkpoint', 'Read the full public Codex state effective at a scene in this Book and its expected_state token. A null checkpointId means this scene inherits an earlier state or the baseline.', checkpointTarget, ['entity_id']),
  tool('propose_codex_checkpoint', 'Read the scene using read_codex_checkpoint first. Propose a labeled, complete Markdown state effective from that scene, including facts that still apply. Copy expected_state from the read. Creates an approval card for a new checkpoint or updates the one already at that scene. Put the proposed state in the tool call before accompanying commentary.', { ...checkpointTarget, expected_state: string, label: string, content: string, summary: string }, ['entity_id', 'expected_state', 'label', 'content']),
  tool('read_codex_settings', 'Read a Codex entry’s automatic inclusion triggers, outgoing dependencies, and incoming Needed by links. Edges are directional: including the source can include its dependency target.', entityId, ['entity_id']),
  tool('propose_codex_dependency', 'Propose creating, updating or removing a directional Codex dependency. Read settings first. source entity_id depends on target_id; include_with_source controls automatic inclusion of the target. Requires approval.', { ...entityId, target_id: string, action: { type: 'string', enum: ['create', 'update', 'remove'] }, relation_label: string, include_with_source: { type: 'boolean' }, summary: string }, ['entity_id', 'target_id', 'action']),
  tool('propose_codex_triggers', 'Propose replacing the entire automatic inclusion trigger list for a Codex entry. Read its settings first and retain any existing triggers that should remain. An empty array clears the list. Requires approval.', { ...entityId, triggers: { type: 'array', items: string }, summary: string }, ['entity_id', 'triggers']),
  tool('read_summary', 'Read the stored summary and its missing/current/outdated state for a Scene, Chapter, Act or Codex entry. Does not create or regenerate it. Notes and Books do not have summaries.', entityId, ['entity_id']),
  tool('propose_summary_regeneration', 'Propose generating or regenerating an entity summary using the existing summary prompt, hierarchical source selection, and the Support model selected for summaries in Book AI settings. Runs only after approval; use read_summary in a later turn to read the saved result. Supported: Scene, Chapter, Act, Codex entry.', { ...entityId, summary: string }, ['entity_id']),
]
export const chatManagementToolNames = new Set(chatManagementTools.map((item) => item.function.name))

async function bookEntity(bookId: string) {
  const book = await getEntity<BookEntity>(bookId)
  if (book?.type !== 'book') throw new Error('This Book is no longer available.')
  return book
}
async function codexEntity(bookId: string, id: unknown, allowArchived = false) {
  const entry = await getEntity<CodexEntryEntity>(String(id ?? ''))
  if (!entry || entry.type !== 'codexEntry' || !entityAvailableInBook(entry, await bookEntity(bookId)) || (!allowArchived && isCodexEntryArchived(entry))) throw new Error('The Codex entry is unavailable or archived in this Book.')
  return entry
}
async function summarySource(bookId: string, id: unknown) {
  const entity = await getEntity<SummarySourceEntity>(String(id ?? ''))
  if (!entity || !entityAvailableInBook(entity, await bookEntity(bookId)) || !['act', 'chapter', 'scene', 'codexEntry'].includes(entity.type)) throw new Error('Only Scenes, Chapters, Acts and Codex entries in this Book support summaries.')
  return entity
}
function proposal(entity: ArcEntity, action: ChatEntityActionProposal['action'], operation: ChatManagementOperation, args: Record<string, unknown>, changes: NonNullable<ChatEntityActionProposal['changes']>): ChatEntityActionProposal {
  return { id: `chat-management-${crypto.randomUUID()}`, action, entityId: entity.id, entityTitle: String(entity.title ?? 'Untitled'), entityType: entity.type as ChatEntityActionProposal['entityType'], operation, changes, summary: typeof args.summary === 'string' ? args.summary : '', status: 'proposed', createdAt: Date.now() }
}

export async function executeChatManagementTool(bookId: string, call: ChatToolCall, context: CheckpointContext = {}): Promise<{ content: string; entityAction?: ChatEntityActionProposal }> {
  try {
    const args = JSON.parse(call.function.arguments || '{}') as Record<string, unknown>
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Arguments must be an object.')
    const name = call.function.name
    let item: ChatEntityActionProposal
    if (name === 'read_author_plan') { const value = await readAuthorPlanning(bookId); return { content: JSON.stringify({ ok: true, bookId, ...value.planning, manuscriptWords: value.words }) } }
    if (name === 'read_book_metadata') return { content: JSON.stringify({ ok: true, bookId, metadata: metadataValues(await bookEntity(bookId)), series: (await listSeries()).map(({ id, title }) => ({ id, title })) }) }
    if (name === 'list_entities') return { content: JSON.stringify(searchBookEntities(await chatReadRows(bookId, context.currentSceneId), args, true)) }
    if (name === 'propose_author_goal' || name === 'propose_author_task') {
      const book = await bookEntity(bookId), planning = authorPlanning(book), isGoal = name === 'propose_author_goal'
      const changes = args.changes
      const fields = isGoal ? ['title', 'description', 'targetWords', 'completed'] : ['title', 'notes', 'status', 'goalId', 'linkedEntityId']
      if (!changes || typeof changes !== 'object' || Array.isArray(changes) || !Object.keys(changes).length || Object.keys(changes).some(key => !fields.includes(key))) throw new Error('Provide supported goal or task changes.')
      const requestedId = args[isGoal ? 'goal_id' : 'task_id']
      if (requestedId !== undefined && (typeof requestedId !== 'string' || !requestedId)) throw new Error('Use an existing goal or task ID, or omit it to create.')
      const before = (isGoal ? planning.goals : planning.tasks).find(item => item.id === requestedId) ?? null
      if (requestedId && !before) throw new Error('The requested goal or task is unavailable in this Book.')
      const id = before?.id ?? `${isGoal ? 'goal' : 'task'}-${crypto.randomUUID()}`
      const next = { ...(before ?? (isGoal ? { id, title: '', description: '', completed: false } : { id, title: '', notes: '', status: 'todo' })), ...changes } as AuthorGoal | AuthorTask
      if ('targetWords' in next && next.targetWords === null) next.targetWords = undefined
      const operation: AuthorPlanOperation = { kind: 'author_plan', target: isGoal ? 'goal' : 'task', item: next, before }
      const validated = applyAuthorPlanOperation(planning, operation, bookId, await listEntitiesByBook(bookId))
      operation.item = (isGoal ? validated.goals : validated.tasks).find(item => item.id === id)!
      item = proposal(book, 'update_author_plan', operation, args, authorPlanChanges(operation))
    } else if (name === 'propose_book_metadata_update') {
      const book = await bookEntity(bookId)
      const patch = validateMetadataPatch(args.changes)
      const current = metadataValues(book)
      const series = await listSeries()
      if (patch.seriesId && !series.some((s) => s.id === patch.seriesId)) throw new Error('Choose an existing Series ID returned by read_book_metadata.')
      if (patch.seriesOrder && !(patch.seriesId ?? current.seriesId)) throw new Error('Choose a Series before setting its book order.')
      const before = Object.fromEntries(Object.keys(patch).map((key) => [key, current[key as keyof typeof current]]))
      item = proposal(book, 'update_metadata', { kind: 'metadata', patch, before }, args, Object.entries(patch).map(([field, after]) => ({ field: bookMetadataLabels[field as keyof typeof bookMetadataLabels], before: field === 'seriesId' ? series.find((s) => s.id === before[field])?.title ?? 'Standalone' : before[field], after: field === 'seriesId' ? series.find((s) => s.id === after)?.title ?? 'Standalone' : after })))
    } else if (name === 'propose_scene_beat') {
      const entry = await getEntity(String(args.entity_id ?? ''))
      if (!entry || entry.type !== 'scene' || entry.bookId !== bookId) throw new Error('Choose a Scene in this Book.')
      if (isPlayableMain(entry)) throw new Error('Playable scenes are read-only in Chat. Choose a manuscript scene for a beat.')
      if (typeof args.text !== 'string' || !args.text.trim()) throw new Error('Provide nonempty planning text.')
      const existing = args.beat_id ? sceneBeats(String(entry.content ?? '')).filter((item) => item.block.id === args.beat_id) : []
      if (args.beat_id && existing.length !== 1) throw new Error('The beat is unavailable. Read the Scene again.')
      const before = existing[0]?.block.text
      const operation: ChatManagementOperation = { kind: 'beat', action: args.beat_id ? 'edit' : 'create', beatId: existing[0]?.block.id ?? `beat-${crypto.randomUUID()}`, text: args.text.trim(), before }
      item = proposal(entry, 'update_metadata', operation, args, [{ field: 'Scene beat (planning)', before: before ?? 'No beat', after: operation.text }])
    } else if (name === 'read_scene_settings' || name === 'propose_scene_settings_update') {
      const entry = await getEntity(String(args.entity_id ?? ''))
      if (!entry || entry.type !== 'scene' || entry.bookId !== bookId) throw new Error('This Scene is unavailable in this Book.')
      const before = sceneWritingValues(entry)
      const book = await bookEntity(bookId)
      if (name === 'read_scene_settings') return { content: JSON.stringify({ ok: true, entityId: entry.id, overrides: before, effective: resolveSceneWriting({ pov: book.pointOfView, tense: book.tense, style: book.writingStyle, language: book.language }, before) }) }
      const patch = validateSceneWritingPatch(args.changes)
      item = proposal(entry, 'update_metadata', { kind: 'scene_metadata', patch, before }, args, Object.entries(patch).map(([field, after]) => ({ field: sceneWritingLabels[field as keyof typeof sceneWritingLabels], before: before[field as keyof typeof before] || 'Inherit from book', after: after || 'Inherit from book' })))
    } else if (name === 'read_codex_checkpoint' || name === 'propose_codex_checkpoint') {
      const target = await readChatCheckpoint(bookId, args, context)
      if (name === 'read_codex_checkpoint') return { content: JSON.stringify(target.view) }
      const operation = proposeCheckpoint(target, args)
      item = proposal(target.entry, operation.before.checkpointId ? 'update_checkpoint' : 'create_checkpoint', operation, args, checkpointChanges(operation))
    } else if (name === 'read_codex_settings') {
      const entry = await codexEntity(bookId, args.entity_id, true)
      const [edges, entities] = await Promise.all([listCodexDependencies(bookId), listEntitiesByBook(bookId)])
      const withTitles = edges.map((edge) => ({ ...edge, sourceTitle: entities.find((e) => e.id === edge.sourceId)?.title, targetTitle: entities.find((e) => e.id === edge.targetId)?.title }))
      return { content: JSON.stringify({ ok: true, entityId: entry.id, title: entry.title, archived: isCodexEntryArchived(entry), triggers: entry.autoIncludeTriggers ?? [], dependencies: withTitles.filter((e) => e.sourceId === entry.id), neededBy: withTitles.filter((e) => e.targetId === entry.id) }) }
    } else if (name === 'propose_codex_triggers') {
      const entry = await codexEntity(bookId, args.entity_id)
      if (!Array.isArray(args.triggers) || args.triggers.some((v) => typeof v !== 'string')) throw new Error('triggers must be an array of strings.')
      const triggers = normalizeCodexTriggerList(args.triggers)
      const before = entry.autoIncludeTriggers ?? []
      item = proposal(entry, 'update_triggers', { kind: 'triggers', triggers, before }, args, [{ field: 'Automatic inclusion triggers', before: before.join(', '), after: triggers.join(', ') }])
    } else if (name === 'propose_codex_dependency') {
      const entry = await codexEntity(bookId, args.entity_id)
      const target = await codexEntity(bookId, args.target_id, args.action === 'remove')
      if (entry.id === target.id) throw new Error('An entry cannot depend on itself.')
      if (entry.worldId && entry.worldId !== target.worldId) throw new Error('A World entry can depend only on entries in the same World.')
      const action = args.action
      if (action !== 'create' && action !== 'update' && action !== 'remove') throw new Error('Choose create, update or remove.')
      const before = (await listCodexDependencies(bookId)).find((e) => e.sourceId === entry.id && e.targetId === target.id) ?? null
      if (action === 'create' ? before : !before) throw new Error(action === 'create' ? 'This dependency already exists.' : 'This dependency no longer exists.')
      if (args.relation_label !== undefined && typeof args.relation_label !== 'string') throw new Error('relation_label must be a string.')
      if (args.include_with_source !== undefined && typeof args.include_with_source !== 'boolean') throw new Error('include_with_source must be a boolean.')
      const relationLabel = typeof args.relation_label === 'string' ? args.relation_label.trim() : before?.relationLabel ?? ''
      const includeWithSource = typeof args.include_with_source === 'boolean' ? args.include_with_source : before?.includeWithSource ?? true
      item = proposal(entry, 'update_dependency', { kind: 'dependency', action, targetId: target.id, relationLabel, includeWithSource, before }, args, [{ field: `${entry.title} → ${target.title}`, before: before ? `${before.relationLabel || 'Dependency'}; include: ${before.includeWithSource}` : 'No dependency', after: action === 'remove' ? 'No dependency' : `${relationLabel || 'Dependency'}; include: ${includeWithSource}` }])
    } else if (name === 'read_summary' || name === 'propose_summary_regeneration') {
      const entities = await chatReadRows(bookId, context.currentSceneId)
      const effective = entities.find(item => item.id === args.entity_id)
      if (effective && isStoryLore(effective)) {
        // A stored baseline article summary is not the selected ending's state.
        if (name !== 'read_summary') throw new Error('Generated Book lore is read-only. Read the effective entry instead.')
        return { content: JSON.stringify({
          ok: true, entityId: effective.id, title: effective.title, state: 'missing',
          content: '', summaryId: null, updatedAt: null, readOnly: true,
        }) }
      }
      const source = await summarySource(bookId, args.entity_id)
      const entity = entities.find((item): item is SummarySourceEntity => item.id === source.id && item.type === source.type)
      if (!entity) throw new Error('The summary source is unavailable in this Book.')
      const status = playableStatus(entity)
      if (status) {
        if (name !== 'read_summary') throw new Error('A playable summary comes from its finished result. Chat cannot regenerate it.')
        return { content: JSON.stringify({
          ok: true, entityId: entity.id, title: entity.title, transcriptStatus: status,
          state: status === 'ready' ? 'current' : 'missing', content: playableSummary(entity), summaryId: null, updatedAt: null,
        }) }
      }
      const summary = proseEntities(entities.filter(row => !playableStatus(row))).find((e): e is SummaryEntity => e.type === 'summary' && e.sourceEntityId === entity.id)
      const state = summaryStateForSource(entity, entities)
      if (name === 'read_summary') return { content: JSON.stringify({ ok: true, entityId: entity.id, title: entity.title, state, summaryId: summary?.id ?? null, content: summary?.content ?? '', updatedAt: summary?.updatedAt ?? null }) }
      if (isCodexEntryArchived(entity)) throw new Error('Restore this Codex entry before regenerating its summary.')
      item = proposal(entity, 'regenerate_summary', { kind: 'summary' }, args, [{ field: 'Summary', before: state, after: 'Regenerate from the current source using Book summary settings' }])
    } else throw new Error(`Unknown tool: ${name}`)
    return { content: JSON.stringify({ ok: true, proposalId: item.id, message: 'Approval proposal created. No change has been applied. Summary generation starts only after approval.' }), entityAction: item }
  } catch (error) {
    return { content: JSON.stringify({ ok: false, error: error instanceof Error ? error.message : 'Tool failed.' }) }
  }
}

async function applyManagementChange(bookId: string, entityId: string, operation: ChatManagementOperation) {
  const db = await database()
  await db.transaction('rw', db.table('entities'), db.table('codexDependencies'), async () => {
    if (operation.kind === 'dependency' && operation.action !== 'create') {
      const entry = await codexEntity(bookId, entityId)
      if (entry.worldId) {
        const target = await codexEntity(bookId, operation.targetId, operation.action === 'remove')
        if (target.id === entry.id || target.worldId !== entry.worldId) throw new Error('The dependency target is unavailable.')
        const current = (await listCodexDependencies(bookId)).find(edge => edge.sourceId === entry.id && edge.targetId === target.id)
        const before = operation.before
        if (!current || current.bookId !== entry.bookId || !before || current.id !== before.id || current.updatedAt !== before.updatedAt || current.relationLabel !== before.relationLabel || current.includeWithSource !== before.includeWithSource) throw new Error('The dependency changed since this proposal. Read settings again.')
        // Canonical edges belong to the World, not the Book approving the edit.
        if (operation.action === 'remove') await removeCodexDependency(current.id)
        else await updateCodexDependency(current.id, { relationLabel: operation.relationLabel, includeWithSource: operation.includeWithSource })
        return
      }
    }
    await applyChatManagementChange(bookId, entityId, operation)
  })
}

export async function applyChatManagementProposal(message: ChatMessageEntity, item: ChatEntityActionProposal, signal: AbortSignal) {
  const operation = item.operation
  if (!operation || !item.entityId) throw new Error('This proposal is incomplete.')
  let entityId = item.entityId
  try {
    signal.throwIfAborted()
    if (operation.kind === 'checkpoint') {
      const db = await database(), appliedAt = Date.now()
      await db.transaction('rw', db.table('entities'), async () => {
        const applied = await transitionChatMessageProposal(message.id, 'entityActions', item.id, ['applying'], { status: 'applied', appliedAt, error: undefined }, false)
        if (!applied.changed) throw new Error('This checkpoint proposal is no longer pending.')
        await applyChatCheckpoint(message.bookId, entityId, operation)
      })
      return { entityId, appliedAt }
    }
    if (operation.kind === 'summary') entityId = (await regenerateEntitySummary(message.bookId, entityId, signal, { messageId: message.id, proposalId: item.id })).id
    else await applyManagementChange(message.bookId, entityId, operation)
  } catch (error) {
    await transitionChatMessageProposal(message.id, 'entityActions', item.id, ['applying'], { status: operation.kind === 'summary' ? 'proposed' : 'stale', error: signal.aborted ? 'Generation stopped. The previous summary was kept.' : error instanceof Error ? error.message : 'Could not apply this proposal.' })
    throw error
  }
  const appliedAt = Date.now()
  await transitionChatMessageProposal(message.id, 'entityActions', item.id, ['applying'], { status: 'applied', appliedAt, error: undefined })
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('arc-entity-changed', { detail: { bookId: message.bookId, entityId } }))
  return { entityId, appliedAt }
}
