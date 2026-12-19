import { BUILTIN_LORE_TYPES } from '../codex/lore-types'
import { entityAvailableInWorkspace as entityAvailableInBook, type WorkspaceOwner } from '../../app/workspace-owner'
import { requireLoreType } from '../codex/lore-types-service'
import { sceneBeats } from '../writing/scene-beats'
import { protectedRanges, rangeTouchesProtected } from '../editor/document-projection.ts'
import type { ChatToolCall, ChatToolDefinition } from './chat-api'
import { chatReadRows, isStoryLore } from './chat-lore'
import { projectBookLore } from '../scene-drafts/continuity'
import { isPlayableMain, projectBookScenes } from '../scene-drafts/scene-reader'
import { chatEntityText, playableDetails, searchBookEntities } from './chat-search'
import { entitySearchProperties } from './chat-management-tools'
import { isActiveCodexTitleDuplicate } from './chat-codex-duplicate'
import { loadProposalTargetOrMarkStale } from './chat-proposal-target'
import {
  claimChatMessageProposal,
  transitionChatMessageProposal,
  type ChatCodexCreationProposal,
  type ChatDocumentEditProposal,
  type ChatMessageEntity,
  type ChatTextReplacement,
} from './chat-service'
import {
  createCodexEntry,
  createSnapshot,
  database,
  getEntity,
  isCodexEntryArchived,
  listEntitiesByBook,
  listCodexDependencies,
  saveDocumentContent,
  type ArcEntity,

} from '../../data/persistence'

const editableTypes = ['scene', 'note', 'codexEntry'] as const
const editableTypeSet = new Set<string>(editableTypes)
const MAX_REPLACEMENTS = 12

export const chatWorkspaceTools: ChatToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'search_entities',
      description: 'Search Scenes, Notes, Codex entries, Chapters and Acts in the current book. Returns matching snippets and paginated results; use next_offset until null.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Title, category, or content text to search for.' },
          ...entitySearchProperties,
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_entity',
      description: 'Read the current complete content and metadata of one Scene, Note, or Codex entry before proposing an edit. Playable scenes provide a read-only public transcript when available.',
      parameters: {
        type: 'object',
        properties: {
          entity_id: { type: 'string' },
        },
        required: ['entity_id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_codex_entry',
      description: 'Propose creating a new Codex/lore entry in the current book. Search existing Codex entries first when the name may already exist. This only creates a proposal; the entry is not created until the user presses Create.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Concise canonical name for the lore entry.' },
          category: { type: 'string', enum: BUILTIN_LORE_TYPES.map(type => type.id), description: 'Codex category.' },
          content: { type: 'string', description: 'Markdown body for the new Codex entry.' },
          summary: { type: 'string', description: 'Short explanation of why this lore entry should be created.' },
        },
        required: ['title', 'category', 'content'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_document_edit',
      description: 'Propose one or more exact-text replacements in a Scene, Note, or Codex entry. Before every proposal, call read_entity on the target—even if outline or search data is available—and pass its latest updatedAt as expected_updated_at. old_text must be copied exactly from that read_entity result and uniquely identify the text to replace. Never write proposed Scene/story or document content in chat commentary: put it exclusively in this tool’s parameters. Call this tool before any accompanying commentary so a long response cannot prevent the tool call. This does not modify the document; all replacements are validated and applied together only after the user presses Apply.',
      parameters: {
        type: 'object',
        properties: {
          entity_id: { type: 'string' },
          expected_updated_at: { type: 'number', description: 'The exact updatedAt value returned by read_entity.' },
          summary: { type: 'string', description: 'Short human-readable explanation of the proposed change.' },
          edits: {
            type: 'array',
            minItems: 1,
            maxItems: MAX_REPLACEMENTS,
            items: {
              type: 'object',
              properties: {
                old_text: { type: 'string', description: 'Exact existing text to replace. It must occur exactly once.' },
                new_text: { type: 'string', description: 'Replacement text. Use an empty string to delete old_text.' },
              },
              required: ['old_text', 'new_text'],
              additionalProperties: false,
            },
          },
        },
        required: ['entity_id', 'expected_updated_at', 'edits'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_document_replacement',
      description: 'Propose replacing the complete body of a Scene, Note, or Codex entry. Before every proposal, call read_entity on the target—even if outline or search data is available—and pass its latest updatedAt as expected_updated_at. Never write proposed Scene/story or document content in chat commentary: put it exclusively in new_content. Call this tool before any accompanying commentary so a long response cannot prevent the tool call. Use this only for whole-document rewrites; prefer propose_document_edit for localized changes. This does not modify the document until the user presses Apply.',
      parameters: {
        type: 'object',
        properties: {
          entity_id: { type: 'string' },
          expected_updated_at: { type: 'number', description: 'The exact updatedAt value returned by read_entity.' },
          new_content: { type: 'string' },
          summary: { type: 'string', description: 'Short human-readable explanation of the proposed rewrite.' },
        },
        required: ['entity_id', 'expected_updated_at', 'new_content'],
        additionalProperties: false,
      },
    },
  },
]

function makeProposalId(prefix = 'chat-edit') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

function toolResult(value: unknown) {
  return JSON.stringify(value)
}

function parseArguments(call: ChatToolCall): Record<string, unknown> {
  try {
    const parsed = JSON.parse(call.function.arguments || '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
  } catch {
    throw new Error(`Invalid JSON arguments for ${call.function.name}.`)
  }
}

function titleFor(entity: ArcEntity) {
  return String(entity.title ?? 'Untitled')
}

async function readableEntity(bookId: string, entityId: string, context?: { currentSceneId?: string }) {
  let entity = await getEntity<ArcEntity>(entityId)
  const book = await getEntity<WorkspaceOwner>(bookId)
  if (context && book?.type === 'book' && (!entity || entity.type === 'codexEntry')
    && (await listEntitiesByBook(bookId, 'scene')).some(isPlayableMain)) {
    const entries = await projectBookLore(await listEntitiesByBook(bookId, 'codexEntry'), bookId, context.currentSceneId || undefined)
    entity = entries.find(entry => entry.id === entityId)
  }
  if (!entity || !entityAvailableInBook(entity, book) || !editableTypeSet.has(entity.type) || isCodexEntryArchived(entity)) {
    throw new Error('That editable document was not found in the current book.')
  }
  return entity
}

async function editableEntity(bookId: string, entityId: string, context?: { currentSceneId?: string }) {
  const entity = await readableEntity(bookId, entityId, context)
  if (isStoryLore(entity)) throw new Error('Generated Book lore is read-only. Edit the authored baseline or add a Story Checkpoint in the Codex.')
  if (isPlayableMain(entity)) throw new Error('Playable scenes are read-only in Chat. Choose a manuscript scene to edit.')
  return entity
}

function occurrenceCount(text: string, needle: string) {
  if (!needle) return 0
  let count = 0
  let from = 0
  while (true) {
    const index = text.indexOf(needle, from)
    if (index < 0) return count
    count += 1
    from = index + needle.length
  }
}

function applyExactReplacements(content: string, edits: ChatTextReplacement[]) {
  let next = content
  for (const edit of edits) {
    if (!edit.oldText) throw new Error('old_text cannot be empty. Use an exact existing anchor or a whole-document replacement.')
    const count = occurrenceCount(next, edit.oldText)
    if (count === 0) throw new Error('One requested old_text passage is no longer present. Read the document again before proposing the edit.')
    if (count > 1) throw new Error(`One requested old_text passage is ambiguous (${count} exact matches). Use a larger unique passage.`)
    const index = next.indexOf(edit.oldText)
    if (rangeTouchesProtected(next, index, index + edit.oldText.length) || protectedRanges(edit.newText).length) throw new Error('AI edits may only change prose outside image and private blocks.')
    next = `${next.slice(0, index)}${edit.newText}${next.slice(index + edit.oldText.length)}`
  }
  return next
}

function normalizeReplacements(value: unknown): ChatTextReplacement[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_REPLACEMENTS) {
    throw new Error(`Provide between 1 and ${MAX_REPLACEMENTS} text replacements.`)
  }
  return value.map((item) => {
    if (!item || typeof item !== 'object') throw new Error('Each edit must contain old_text and new_text.')
    const edit = item as Record<string, unknown>
    if (typeof edit.old_text !== 'string' || typeof edit.new_text !== 'string') throw new Error('Each edit must contain string old_text and new_text values.')
    return { oldText: edit.old_text, newText: edit.new_text }
  })
}

export async function executeChatWorkspaceTool(bookId: string, call: ChatToolCall, context: { currentSceneId?: string } = {}): Promise<{ content: string; proposal?: ChatDocumentEditProposal; codexCreation?: ChatCodexCreationProposal }> {
  try {
    const args = parseArguments(call)
    if (call.function.name === 'search_entities') {
      return { content: toolResult(searchBookEntities(await chatReadRows(bookId, context.currentSceneId), args)) }
    }

    if (call.function.name === 'read_entity') {
      const entityId = typeof args.entity_id === 'string' ? args.entity_id : ''
      const [entity] = await projectBookScenes([await readableEntity(bookId, entityId, context)])
      let dependencyMetadata: Record<string, unknown> = {}
      if (entity.type === 'codexEntry') {
        const [edges, codexEntries] = await Promise.all([
          listCodexDependencies(bookId),
          listEntitiesByBook(bookId, 'codexEntry'),
        ])
        const byId = new Map(codexEntries.map((entry) => [entry.id, entry]))
        dependencyMetadata = {
          dependencies: edges.filter((edge) => edge.sourceId === entity.id).map((edge) => {
            const target = byId.get(edge.targetId)
            return { targetId: edge.targetId, title: titleFor(target ?? { title: 'Missing dependency' } as ArcEntity), category: target ? String(target.category ?? 'Other') : undefined, relationLabel: edge.relationLabel || undefined, includeWithSource: edge.includeWithSource, inactive: !target || isCodexEntryArchived(target) }
          }),
          neededBy: edges.filter((edge) => edge.targetId === entity.id).map((edge) => {
            const source = byId.get(edge.sourceId)
            return { sourceId: edge.sourceId, title: titleFor(source ?? { title: 'Missing source' } as ArcEntity), category: source ? String(source.category ?? 'Other') : undefined, relationLabel: edge.relationLabel || undefined, inactive: !source || isCodexEntryArchived(source) }
          }),
        }
      }
      return { content: toolResult({
        ok: true,
        entity: {
          id: entity.id,
          type: entity.type,
          title: titleFor(entity),
          category: entity.type === 'codexEntry' ? String(entity.category ?? 'Other') : undefined,
          typeId: entity.typeId,
          updatedAt: entity.updatedAt,
          ...playableDetails(entity),
          content: chatEntityText(entity),
          planningBlocks: entity.type === 'scene' && !isPlayableMain(entity) ? sceneBeats(String(entity.content ?? '')).map(({ block }) => ({ type: 'scene_beat', id: block.id, text: block.text || '' })) : [],
          ...dependencyMetadata,
        },
      }) }
    }

    if (call.function.name === 'propose_codex_entry') {
      const title = typeof args.title === 'string' ? args.title.trim().replace(/\s+/g, ' ') : ''
      const loreType = await requireLoreType(bookId, typeof args.category === 'string' ? args.category : 'lore-other')
      const category = loreType.name
      const content = typeof args.content === 'string' ? args.content : ''
      if (!title) return { content: toolResult({ ok: false, error: 'Codex title cannot be empty.' }) }
      const existing = (await listEntitiesByBook(bookId, 'codexEntry'))
        .filter((entity) => isActiveCodexTitleDuplicate(entity, title))
      if (existing.length) {
        return { content: toolResult({ ok: false, error: 'A Codex entry with this title already exists. Read or edit the existing entry instead of creating a duplicate.', existing: existing.map((entity) => ({ id: entity.id, title: titleFor(entity), category: String(entity.category ?? 'Other') })) }) }
      }
      const proposal: ChatCodexCreationProposal = {
        id: makeProposalId('chat-codex-create'),
        title,
        category,
        typeId: loreType.id,
        content,
        summary: typeof args.summary === 'string' ? args.summary.trim() : '',
        status: 'proposed',
        createdAt: Date.now(),
      }
      return { content: toolResult({ ok: true, proposalId: proposal.id, message: 'Codex creation proposal created. The entry has not been created; the user must press Create.' }), codexCreation: proposal }
    }

    if (call.function.name === 'propose_document_edit') {
      const entityId = typeof args.entity_id === 'string' ? args.entity_id : ''
      const entity = await editableEntity(bookId, entityId, context)
      const expectedUpdatedAt = Number(args.expected_updated_at)
      if (!Number.isFinite(expectedUpdatedAt) || expectedUpdatedAt !== entity.updatedAt) {
        return { content: toolResult({ ok: false, error: 'The document changed since it was read. Read it again and retry with the new updatedAt value.', currentUpdatedAt: entity.updatedAt }) }
      }
      const edits = normalizeReplacements(args.edits)
      applyExactReplacements(String(entity.content ?? ''), edits)
      const proposal: ChatDocumentEditProposal = {
        id: makeProposalId(),
        entityId: entity.id,
        entityType: entity.type as ChatDocumentEditProposal['entityType'],
        entityTitle: titleFor(entity),
        expectedUpdatedAt,
        mode: 'text_replacements',
        edits,
        summary: typeof args.summary === 'string' ? args.summary.trim() : '',
        status: 'proposed',
        createdAt: Date.now(),
      }
      return { content: toolResult({ ok: true, proposalId: proposal.id, message: 'Edit proposal created. The document has not been changed; the user must press Apply.' }), proposal }
    }

    if (call.function.name === 'propose_document_replacement') {
      const entityId = typeof args.entity_id === 'string' ? args.entity_id : ''
      const entity = await editableEntity(bookId, entityId, context)
      const expectedUpdatedAt = Number(args.expected_updated_at)
      if (!Number.isFinite(expectedUpdatedAt) || expectedUpdatedAt !== entity.updatedAt) {
        return { content: toolResult({ ok: false, error: 'The document changed since it was read. Read it again and retry with the new updatedAt value.', currentUpdatedAt: entity.updatedAt }) }
      }
      if (protectedRanges(String(entity.content ?? '')).length || (typeof args.new_content === 'string' && protectedRanges(args.new_content).length)) throw new Error('This document contains protected blocks. Propose localized prose edits instead.')
      if (typeof args.new_content !== 'string') return { content: toolResult({ ok: false, error: 'new_content must be a string.' }) }
      const proposal: ChatDocumentEditProposal = {
        id: makeProposalId(),
        entityId: entity.id,
        entityType: entity.type as ChatDocumentEditProposal['entityType'],
        entityTitle: titleFor(entity),
        expectedUpdatedAt,
        mode: 'replace_document',
        newContent: args.new_content,
        summary: typeof args.summary === 'string' ? args.summary.trim() : '',
        status: 'proposed',
        createdAt: Date.now(),
      }
      return { content: toolResult({ ok: true, proposalId: proposal.id, message: 'Whole-document proposal created. The document has not been changed; the user must press Apply.' }), proposal }
    }

    return { content: toolResult({ ok: false, error: `Unknown tool: ${call.function.name}` }) }
  } catch (error) {
    return { content: toolResult({ ok: false, error: error instanceof Error ? error.message : 'Tool execution failed.' }) }
  }
}

async function setProposalStatus(messageId: string, proposalId: string, status: ChatDocumentEditProposal['status'], appliedAt?: number, touchChat = true) {
  return transitionChatMessageProposal(messageId, 'documentEdits', proposalId, ['applying'], { status, ...(appliedAt ? { appliedAt } : {}) }, touchChat)
}

export async function applyChatDocumentEdit(messageId: string, proposalId: string) {
  const claimed = await claimChatMessageProposal(messageId, 'documentEdits', proposalId)
  const message = claimed.message
  const proposal = claimed.proposal as ChatDocumentEditProposal
  const entity = await loadProposalTargetOrMarkStale(
    () => editableEntity(message.bookId, proposal.entityId),
    () => setProposalStatus(message.id, proposal.id, 'stale'),
  )
  if (entity.updatedAt !== proposal.expectedUpdatedAt) {
    await setProposalStatus(message.id, proposal.id, 'stale')
    throw new Error('This document changed after the proposal was created. Ask the chat to read it again and prepare a new edit.')
  }

  const currentContent = String(entity.content ?? '')
  let nextContent: string
  try {
    if (proposal.mode === 'replace_document' && (protectedRanges(currentContent).length || protectedRanges(proposal.newContent ?? '').length)) throw new Error('Whole-document rewrites cannot replace protected blocks. Request localized prose edits.')
    nextContent = proposal.mode === 'replace_document'
      ? proposal.newContent ?? ''
      : applyExactReplacements(currentContent, proposal.edits ?? [])
  } catch (error) {
    await setProposalStatus(message.id, proposal.id, 'stale')
    throw error
  }

  const appliedAt = Date.now()
  try {
    const db = await database()
    await db.transaction('rw', db.table('entities'), db.table('snapshots'), async () => {
      const current = await editableEntity(message.bookId, entity.id)
      if (current.updatedAt !== entity.updatedAt || String(current.content ?? '') !== currentContent || current.bookId !== entity.bookId) throw new Error('This document changed after the proposal was created. Read it again and prepare a new edit.')
      if (nextContent !== currentContent) {
        await createSnapshot(entity.id, 'generation', currentContent)
        // The requesting Book authorizes access; the optimistic write retains the canonical owner.
        await saveDocumentContent(entity.id, nextContent, { bookId: current.bookId, updatedAt: current.updatedAt, content: currentContent })
      }
      await setProposalStatus(message.id, proposal.id, 'applied', appliedAt, false)
    })
  } catch (error) { await setProposalStatus(message.id, proposal.id, 'stale'); throw error }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('arc-entity-changed', { detail: { bookId: message.bookId, entityId: entity.id } }))
  return { entityId: entity.id, appliedAt }
}

export async function rejectChatDocumentEdit(messageId: string, proposalId: string) {
  await transitionChatMessageProposal(messageId, 'documentEdits', proposalId, ['proposed'], { status: 'rejected' })
}

async function setCodexCreationStatus(messageId: string, proposalId: string, patch: Partial<ChatCodexCreationProposal>, touchChat = true) {
  return transitionChatMessageProposal(messageId, 'codexCreations', proposalId, ['applying'], patch, touchChat)
}

export async function createChatCodexEntry(messageId: string, proposalId: string) {
  const claimed = await claimChatMessageProposal(messageId, 'codexCreations', proposalId)
  const message = claimed.message
  const proposal = claimed.proposal as ChatCodexCreationProposal

  const duplicates = (await listEntitiesByBook(message.bookId, 'codexEntry'))
    .filter((entity) => isActiveCodexTitleDuplicate(entity, proposal.title))
  if (duplicates.length) {
    await setCodexCreationStatus(message.id, proposal.id, { status: 'duplicate', entityId: duplicates[0].id })
    throw new Error('A Codex entry with this title now exists. The proposal was not created again.')
  }

  let entityId: string
  const appliedAt = Date.now()
  try {
    const db = await database()
    entityId = await db.transaction('rw', db.table('entities'), db.table('codexDependencies'), async () => {
      // Creation, its initial body, and proposal approval are one durable change.
      // A body write failure must not leave an empty orphan article behind.
      const currentEntries = await listEntitiesByBook(message.bookId, 'codexEntry')
      if (currentEntries.some(entity => isActiveCodexTitleDuplicate(entity, proposal.title))) throw new Error('A Codex entry with this title now exists. The proposal was not created again.')
      const created = await createCodexEntry(message.bookId, proposal.title, proposal.typeId ?? proposal.category)
      if (proposal.content) await saveDocumentContent(created.id, proposal.content)
      await setCodexCreationStatus(message.id, proposal.id, { status: 'created', entityId: created.id, appliedAt }, false)
      return created.id
    })
  } catch (error) { await setCodexCreationStatus(message.id, proposal.id, { status: 'stale' }); throw error }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('arc-entity-changed', { detail: { bookId: message.bookId, entityId } }))
  return { entityId, appliedAt }
}

export async function rejectChatCodexEntry(messageId: string, proposalId: string) {
  await transitionChatMessageProposal(messageId, 'codexCreations', proposalId, ['proposed'], { status: 'rejected' })
}

