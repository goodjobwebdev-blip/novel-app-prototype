import { buildSceneResult } from '../features/interactive-story/result.ts'
import type {
  DraftKey, LoreRef, PlayState, SceneResult, ShotBinding, Situation, Story, TurnRecord,
} from '../features/interactive-story/types.ts'
import { check, fields, nonEmpty, validateStory } from '../features/interactive-story/validation.ts'
import { readDrafts, type DraftMetadata } from '../features/scene-drafts/drafts.ts'
import { memoryBoundary, type MemoryChange } from '../features/visual-novel/live/memory-boundary.ts'
import type { MemoryFrame } from '../features/visual-novel/live/memory.ts'
import { openingBindings, parseBoundTurn } from '../features/visual-novel/live/protocol.ts'
import type { ArcEntity, BookArchiveData, StructuralEntity } from './persistence.ts'
import type { Opening } from './visual-novel-read.ts'

const keyFields = ['bookId', 'sceneId', 'draftId']
const frameFields = [...keyFields, 'id', 'inputRevision', 'continuityRevision', 'throughTurnId',
  'orderedMessages', 'initialSituation', 'referenceMap']

function valid(condition: unknown): asserts condition {
  check(condition, 'Invalid Visual Novel history.')
}

function identity({ bookId, sceneId, draftId }: DraftKey) {
  return JSON.stringify([bookId, sceneId, draftId])
}

function unique(seen: Set<string>, id: string) {
  nonEmpty(id)
  valid(!seen.has(id))
  seen.add(id)
}

// Compare against a freshly derived, bounded schema. Object property order
// is irrelevant. Array order, serialized model messages and aliases are exact.
function matches(actual: unknown, expected: unknown): boolean {
  if (actual === expected) return true
  if (!actual || !expected || typeof actual !== 'object' || typeof expected !== 'object') return false
  if (Array.isArray(expected)) return Array.isArray(actual) && actual.length === expected.length
    && expected.every((value, i) => matches(actual[i], value))
  const values = actual as Record<string, unknown>
  const entries = Object.entries(expected).filter(([, value]) => value !== undefined)
  return !Array.isArray(actual) && entries.length === Object.keys(values).filter(key => values[key] !== undefined).length
    && entries.every(([key, value]) => Object.hasOwn(values, key) && matches(values[key], value))
}

function scriptedTurns(story: Story, names: Map<string, string>) {
  // The built-in demo records a different wire format using fixed local aliases.
  for (const { assistantJson, elements, changes } of story.turns) {
    const expected = JSON.stringify({ elements, changes }, (key, value) => {
      if (value?.kind === 'codex') return names.get(value.entryId)
      if (value?.kind === 'local') return value.localId.slice('local-'.length)
      return key === 'localId' ? value.slice('local-'.length) : value
    })
    valid(matches(JSON.parse(assistantJson), JSON.parse(expected)))
  }
}

// Traverse all versions, restoring aliases on branch exit. Reusing the live
// parser catches discrepancies between the immutable raw responses and the
// typed records that the engine would otherwise display and apply.
function validateWire(story: Story, children: Map<string | null, TurnRecord[]>, memories: MemoryFrame[]) {
  const { opening, state } = story
  const known = openingBindings(story)
  const names = new Map<string, string>()
  for (const [name, { ref }] of known) {
    valid(ref.kind === 'codex' && !names.has(ref.entryId))
    names.set(ref.entryId, name)
  }
  valid(state.playerEntryId && names.get(state.playerEntryId) === 'player' && names.size === story.entries.length)
  valid(opening.orderedMessages.length === 1 && opening.orderedMessages[0].role === 'system')
  if (opening.continuityRevision !== undefined) nonEmpty(opening.continuityRevision)
  if (opening.inputRevision === 'script-1') {
    valid(!memories.length)
    return scriptedTurns(story, names)
  }
  valid(opening.inputRevision.startsWith('live-1:') && opening.inputRevision.slice('live-1:'.length).trim())

  const cuts = new Map<string, MemoryFrame[]>()
  for (const frame of memories) {
    fields(frame, ...frameFields, 'openingId', 'summary', 'unresolved')
    nonEmpty(frame.throughTurnId)
    nonEmpty(frame.summary)
    valid(Array.isArray(frame.unresolved))
    frame.unresolved.forEach(nonEmpty)
    if (!cuts.has(frame.throughTurnId)) cuts.set(frame.throughTurnId, [])
    cuts.get(frame.throughTurnId)!.push(frame)
  }

  const locals = new Map<string, string>()
  function alias(ref: LoreRef) {
    const name = ref.kind === 'codex' ? names.get(ref.entryId) : locals.get(ref.localId)
    valid(name)
    return name
  }
  const changes: MemoryChange[] = []
  type Visit = { turn: TurnRecord; situation: Situation } | { restore: number }
  const pending: Visit[] = []
  for (const turn of children.get(null) ?? []) pending.push({ turn, situation: opening.initialSituation })
  while (pending.length) {
    const visit = pending.pop()!
    if ('restore' in visit) {
      while (changes.length > visit.restore) {
        const change = changes.pop()!
        if (change.kind === 'introduce') {
          known.delete(locals.get(change.localId)!)
          locals.delete(change.localId)
        }
      }
      continue
    }
    const { turn } = visit
    let { situation } = visit
    const introduced = turn.changes.flatMap(({ value }) => value.kind === 'introduce' ? [value.localId] : [])
    let index = 0
    const parsed = parseBoundTurn(turn.assistantJson, state.playerEntryId, situation, known, name => {
      const id = introduced[index++]
      valid(id)
      locals.set(id, name)
      return id
    }, turn.action, turn.illustrationMode)
    valid(turn.schemaVersion === parsed.schemaVersion && matches(turn.elements, parsed.elements) && matches(turn.changes, parsed.changes))
    pending.push({ restore: changes.length })
    for (const { value } of turn.changes) {
      if (value.kind === 'situation') situation = value.value
      else changes.push(value)
    }

    // A cut on an inactive path remains reusable if that version is restored.
    // Derive the entire prefix, including the recap injected into the prompt.
    for (const frame of cuts.get(turn.id) ?? []) {
      const { summary, unresolved } = frame
      const expected = memoryBoundary(opening, turn.id, situation, changes, alias, { summary, unresolved })
      valid(matches(frame, { ...expected, id: frame.id }))
    }
    cuts.delete(turn.id)
    for (const child of children.get(turn.id) ?? []) pending.push({ turn: child, situation })
  }
  valid(!cuts.size)
}

type Recording = {
  state: PlayState
  opening?: Opening
  memories: MemoryFrame[]
  turns: TurnRecord[]
  shots: ShotBinding[]
  result?: SceneResult
}

function validateRecording(row: Recording) {
  const { state, memories, turns, shots, result } = row
  fields(state, ...keyFields, 'schemaVersion', 'revision', 'playerEntryId', 'playerLocked', 'phase',
    'contextId', 'headTurnId', 'cursor', 'discoveryChoices')
  valid(state.schemaVersion === 1 && Number.isSafeInteger(state.revision)
    && state.revision >= turns.length && state.revision < Number.MAX_SAFE_INTEGER)
  if (state.cursor !== null) fields(state.cursor, 'turnId', 'elementIndex')
  if (!row.opening) {
    valid(state.discoveryChoices === undefined)
    valid(state.contextId === null && state.phase === 'setup' && state.playerLocked === false
      && state.cursor === null && state.headTurnId === null && !turns.length && !memories.length && !shots.length && !result)
    return
  }
  valid(state.playerLocked)
  const { entries, ...opening } = row.opening
  fields(opening, ...frameFields)
  const story = { state, entries, opening, turns, shots }
  const { children } = validateStory(story)
  validateWire(story, children, memories)
  if (state.phase !== 'finished' || opening.inputRevision === 'script-1') {
    valid(!result)
    return
  }
  valid(result && Array.isArray(result.discoveries))
  // Completion snapshots the first suitable image available at that time.
  // Ignore shots that might only have completed after the ending was saved.
  const claimed = new Set(result.discoveries.map(item => item.assetId))
  const expected = buildSceneResult({
    ...story, state: { ...state, phase: 'playing' },
    shots: shots.filter(shot => shot.assetId && claimed.has(shot.assetId)),
  }, result.summary)
  if (result.reviewedRevision !== undefined) {
    nonEmpty(result.reviewedRevision)
    valid(result.reviewedRevision.startsWith('v2:'))
    expected.reviewedRevision = result.reviewedRevision
  }
  valid(matches(result, expected))
}

function validateArchive({ entities, visualNovel }: BookArchiveData) {
  const drafts = new Set<string>()
  const books = entities.filter(row => row.type === 'book')
  for (const row of entities) {
    valid(row.vnDiscovery === undefined && row.vnProgressed === undefined)
    if (row.type !== 'scene' || row.sceneDrafts === undefined) continue
    const headers = readDrafts(row as StructuralEntity)
    valid(headers)
    if (!headers.some(draft => draft.format === 'visualNovel')) continue
    valid(visualNovel && row.bookId && row.bookId === books[0]?.id && row.worldId === undefined && !row.hiddenInBook)
    const metadata = row.sceneDrafts as DraftMetadata
    fields(metadata, 'main', 'alternatives', 'promotedAt')
    fields(metadata.main, 'id', 'name', 'format')
    if (metadata.promotedAt !== undefined) valid(Number.isFinite(metadata.promotedAt))
    for (const alternate of metadata.alternatives) fields(alternate, 'id', 'name', 'format', 'content')
    for (const draft of headers) if (draft.format === 'visualNovel') {
      unique(drafts, identity({ bookId: row.bookId, sceneId: row.id, draftId: draft.id }))
    }
  }
  if (visualNovel === undefined) return
  fields(visualNovel, 'states', 'frames', 'turns', 'results', 'shots')
  const { states, frames, turns, results, shots } = visualNovel
  for (const rows of [states, frames, turns, results, shots]) valid(Array.isArray(rows) && rows.length <= 100_000)

  valid(books.length === 1)
  const book = books[0]
  const byId = new Map<string, ArcEntity>(entities.map(row => [row.id, row]))
  valid(byId.size === entities.length)
  function checkEntry(id: string) {
    nonEmpty(id)
    const row = byId.get(id)
    // Historical snapshots survive deletion, archival and World detachment.
    if (row) valid(row.type === 'codexEntry' && (row.worldId
      ? row.worldId === book.worldId && row.bookId === row.worldId : row.bookId === book.id))
  }

  const records = new Map<string, Recording>()
  const savedEntries = new Set<string>()
  for (const state of states) {
    const key = identity(state)
    valid(state.bookId === book.id && drafts.has(key) && !records.has(key))
    if (state.playerEntryId !== null) checkEntry(state.playerEntryId)
    if (state.discoveryChoices !== undefined) {
      valid(Array.isArray(state.discoveryChoices))
      for (const { entryId } of state.discoveryChoices) {
        if (entryId === undefined) continue
        unique(savedEntries, entryId)
        checkEntry(entryId)
        valid(!entryId.startsWith('vn-'))
      }
    }
    records.set(key, { state, memories: [], turns: [], shots: [] })
  }
  function owner(key: DraftKey) {
    const record = records.get(identity(key))
    valid(record)
    return record
  }
  const frameIds = new Set<string>()
  for (const frame of frames) {
    unique(frameIds, frame.id)
    const record = owner(frame)
    if ('entries' in frame) {
      valid(!record.opening && frame.throughTurnId === null && Array.isArray(frame.entries))
      for (const entry of frame.entries) {
        fields(entry, 'entryId', 'loreTypeId', 'title')
        checkEntry(entry.entryId)
      }
      record.opening = frame
    } else record.memories.push(frame)
  }
  const turnIds = new Set<string>()
  for (const turn of turns) {
    unique(turnIds, turn.id)
    owner(turn).turns.push(turn)
  }
  for (const shot of shots) owner(shot).shots.push(shot)
  const occupied = new Set(byId.keys())
  for (const result of results) {
    const record = owner(result)
    valid(!record.result && Array.isArray(result.discoveries))
    for (const item of result.discoveries) unique(occupied, item.entryId)
    record.result = result
  }
  for (const record of records.values()) validateRecording(record)
}

export function validateVisualNovelArchive(data: BookArchiveData): void {
  try {
    validateArchive(data)
  } catch {
    // Do not surface arbitrary keys or fragments of private model responses.
    throw new Error('Invalid or incomplete Visual Novel data. The Book cannot be transferred.')
  }
}
