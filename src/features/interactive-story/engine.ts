import type {
  ContextFrame, DeletionPreview, DraftKey, PlayerAction, Replay, ReplyLine, ReplyPart, Story, StoryEntry,
  StoryFacts, StoryVersion, TurnCandidate, TurnRecord, TurnRequest,
} from './types.ts'
import { candidateFields, check, fields, nonEmpty, sameDraft, validateAction, validateStory } from './validation.ts'
import { channelLabels } from './participants.ts'
import { applyDiscoveryChoice, discoveryChoices } from './discoveries.ts'

function key({ bookId, sceneId, draftId }: DraftKey): DraftKey {
  return { bookId, sceneId, draftId }
}

function version({ state }: Story): StoryVersion {
  return { ...key(state), expectedRevision: state.revision, expectedHeadTurnId: state.headTurnId }
}

function checkVersion({ state }: Story, expected: StoryVersion) {
  sameDraft(state, expected)
  check(state.revision === expected.expectedRevision && state.headTurnId === expected.expectedHeadTurnId, 'Stale story version')
}

// Only freeze private copies, never the caller's candidate or setup objects.
function freezeRecord(value: object) {
  Object.freeze(value)
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object' && !Object.isFrozen(child)) freezeRecord(child)
  }
}

export function createStory(opening: ContextFrame, entries: StoryEntry[], playerEntryId: string | null = null): Story {
  const story: Story = {
    opening: structuredClone(opening),
    entries: structuredClone(entries),
    state: {
      ...key(opening), schemaVersion: 1, revision: 0, playerEntryId, playerLocked: false,
      phase: 'setup', contextId: opening.id, headTurnId: null, cursor: null,
    },
    turns: [],
    shots: [],
  }
  validateStory(story)
  freezeRecord(story.opening)
  freezeRecord(story.entries)
  return story
}

export function selectPlayer(story: Story, playerEntryId: string | null): Story {
  check(!story.state.playerLocked, 'Player is locked')
  const next = { ...story, state: { ...story.state, playerEntryId, revision: story.state.revision + 1 } }
  validateStory(next)
  return next
}

function facts(story: Story, path: TurnRecord[], lastIndex?: number): StoryFacts {
  const result: StoryFacts = { situation: story.opening.initialSituation, discoveries: [], progressions: [], shots: [] }
  const limits = new Map<string, number>()
  const choices = discoveryChoices(story.state)
  for (const turn of path) {
    const limit = turn === path.at(-1) && lastIndex !== undefined ? lastIndex : turn.elements.length - 1
    limits.set(turn.id, limit)
    for (const { atElement, value } of turn.changes) {
      if (atElement > limit) break
      const source = { sourceTurnId: turn.id, atElement }
      if (value.kind === 'situation') result.situation = value.value
      else if (value.kind === 'introduce') {
        result.discoveries.push(applyDiscoveryChoice({ ...value, ...source }, choices))
      } else result.progressions.push({ ...value, ...source })
    }
  }
  result.shots = story.shots.filter(shot => shot.elementIndex <= (limits.get(shot.turnId) ?? -1))
  return result
}

// Rereading can point into an earlier turn. Bound the facts by that line, not
// just by the saved cursor, and never resolve an inactive version by ID alone.
export function revealedMoment(story: Story, turnId: string, elementIndex: number) {
  const { path } = validateStory(story)
  const turnIndex = path.findIndex(turn => turn.id === turnId)
  const turn = path[turnIndex]
  const { cursor } = story.state
  check(turn && cursor && Number.isSafeInteger(elementIndex) && elementIndex >= 0
    && elementIndex < turn.elements.length && (turnId !== cursor.turnId || elementIndex <= cursor.elementIndex),
    'This line is unavailable.')
  const { situation, discoveries } = facts(story, path.slice(0, turnIndex + 1), elementIndex)
  return structuredClone({ turnIndex, line: turn.elements[elementIndex], situation, discoveries })
}

// No raw assistant JSON or directions in the reading view. The full size of
// the current turn is separate from the visible prefix in history.
export function replay(story: Story): Replay {
  const { path } = validateStory(story)
  const { phase, cursor } = story.state
  const head = path.at(-1)
  const elementCount = head?.elements.length ?? 0
  const canReveal = phase === 'playing' && cursor !== null && cursor.elementIndex + 1 < elementCount
  const ready = phase === 'playing' && !canReveal
  const view = structuredClone({
    ...facts(story, path, cursor?.elementIndex),
    history: path.map(({ id, action, elements, illustrationFrequency }) => ({
      id, action, elements: id === cursor?.turnId ? elements.slice(0, cursor.elementIndex + 1) : elements,
      ...(illustrationFrequency && { illustrationFrequency }),
    })),
    currentElement: head && cursor ? head.elements[cursor.elementIndex] : null,
    elementCount, canReveal, canRespond: ready, canContinue: ready, canRegenerate: ready, canFinish: ready,
  })
  // The current element and its copy in history share one cloned record.
  // Keep the original labels in the wire-validated, immutable turns.
  const choices = discoveryChoices(story.state)
  for (const turn of view.history) for (const element of turn.elements) {
    if (element.speaker !== 'narrator' && element.speaker.kind === 'local') {
      const title = choices.get(element.speaker.localId)?.title
      if (title) element.speakerLabel = title
    }
    if (element.channel) element.speakerLabel += ' · ' + channelLabels[element.channel]
  }
  return view
}

export function listDiscoveries(story: Story) {
  const { path } = validateStory(story)
  const choices = discoveryChoices(story.state)
  return facts(story, path, story.state.cursor?.elementIndex).discoveries.map(item => {
    const choice = choices.get(item.localId)
    return { ...item, saveOnFinish: choice?.saveOnFinish ?? true, entryId: choice?.entryId }
  })
}

export function revealNext(story: Story): Story {
  const { path } = validateStory(story)
  const { cursor, phase } = story.state
  check(cursor && phase === 'playing' && cursor.elementIndex + 1 < path.at(-1)!.elements.length, 'Nothing left to reveal')
  const nextCursor = { ...cursor, elementIndex: cursor.elementIndex + 1 }
  return { ...story, state: { ...story.state, cursor: nextCursor } }
}

type Intent = { mode: 'append' | 'edit' | 'replace'; action?: PlayerAction; direction?: string }

function prepare(story: Story, intent: Intent): TurnRequest {
  const { path } = validateStory(story)
  const { playerEntryId, phase, cursor } = story.state
  check(playerEntryId && phase !== 'finished', 'Select a player in an unfinished story')
  const head = path.at(-1)
  if (head && intent.mode !== 'edit') check(cursor?.elementIndex === head.elements.length - 1, 'Read the whole turn first')

  let action: PlayerAction
  const { direction } = intent
  if (direction !== undefined) nonEmpty(direction)
  let fixedResponse: ReplyLine[] | undefined
  if (intent.mode === 'replace') {
    check(head, 'No turn to regenerate')
    path.pop()
    action = head.action
    if (action.kind === 'respond' && 'parts' in action) {
      fixedResponse = head.elements.slice(0, action.parts.length).map(line => ({
        speaker: line.speaker === 'narrator' ? 'narrator' : 'player', text: line.text,
      }))
    }
  } else {
    check(intent.action, 'Missing action')
    action = intent.action
    if (intent.mode === 'edit') {
      check(head?.action.kind === 'respond' && 'parts' in head.action
        && action.kind === 'respond' && 'parts' in action, 'Only the current reply can be edited')
      path.pop()
    } else check(intent.mode === 'append', 'Unknown request mode')
    check(direction === undefined || action.kind === 'start' || action.kind === 'continue', 'Directions require Start or Continue')
  }
  validateAction(action, !path.length)
  // No directions from earlier turns belong in a new request.
  const turns = path.map(({ direction: _direction, illustrationFrequency: _frequency, illustrationMode: _mode, ...turn }) => turn)
  return structuredClone({
    ...version(story), mode: intent.mode, contextId: story.opening.id, playerEntryId,
    parentTurnId: path.at(-1)?.id ?? null, action,
    ...(direction === undefined ? {} : { direction }),
    ...(fixedResponse && { fixedResponse }),
    memory: { turns, ...facts(story, path) },
  })
}

export function start(story: Story, direction?: string) {
  return prepare(story, { mode: 'append', action: { kind: 'start' }, direction })
}

export function respond(story: Story, value: string | ReplyPart[]) {
  return prepare(story, { mode: 'append', action: typeof value === 'string'
    ? { kind: 'respond', text: value } : { kind: 'respond', parts: value } })
}

export function editReply(story: Story, parts: ReplyPart[]) {
  return prepare(story, { mode: 'edit', action: { kind: 'respond', parts } })
}

export function continueStory(story: Story, direction?: string) {
  return prepare(story, { mode: 'append', action: { kind: 'continue' }, direction })
}

export function regenerate(story: Story, direction?: string) {
  return prepare(story, { mode: 'replace', direction })
}

export function acceptTurn(
  story: Story, request: TurnRequest, turnId: string, candidate: unknown,
  illustrationFrequency?: TurnRecord['illustrationFrequency'],
  illustrationMode?: TurnRecord['illustrationMode'],
): Story {
  checkVersion(story, request)
  // Re-derive the parent and action from the saved story. In particular,
  // never use the request's memory or a replacement's supplied reply as state.
  const source = prepare(story, request)
  check(request.contextId === source.contextId && request.parentTurnId === source.parentTurnId
    && request.playerEntryId === source.playerEntryId && request.direction === source.direction, 'Wrong turn source')
  validateAction(request.action, source.parentTurnId === null)
  check(JSON.stringify(request.action) === JSON.stringify(source.action), 'Changed player action')

  fields(candidate, ...candidateFields)
  const turn: TurnRecord = structuredClone({
    ...candidate as TurnCandidate, ...key(story.state), id: turnId,
    parentTurnId: source.parentTurnId, contextId: source.contextId, action: source.action,
    // Only regeneration keeps its direction. Opening and Guide instructions are request-only.
    ...(source.mode === 'replace' && source.direction !== undefined && { direction: source.direction }),
    ...(illustrationFrequency === undefined ? {} : { illustrationFrequency }),
    ...(illustrationMode === undefined ? {} : { illustrationMode }),
  })
  if (source.fixedResponse) {
    check(source.fixedResponse.every((line, i) => line.text === turn.elements[i]?.text),
      'Regeneration changed your reply. Try again or edit the reply.')
  }
  const next: Story = {
    ...story,
    turns: [...story.turns, turn],
    state: {
      ...story.state, revision: story.state.revision + 1, playerLocked: true, phase: 'playing',
      headTurnId: turn.id, cursor: { turnId: turn.id, elementIndex: 0 },
    },
  }
  if (source.mode !== 'append' && next.state.discoveryChoices) {
    next.state.discoveryChoices = next.state.discoveryChoices.filter(item => item.sourceTurnId !== story.state.headTurnId)
  }
  validateStory(next)
  freezeRecord(turn)
  return next
}

function deletionPlan(story: Story, turnId: string) {
  const { path, children } = validateStory(story)
  const index = path.findIndex(turn => turn.id === turnId)
  check(index !== -1, 'Turn is outside the selected history')
  // Include inactive descendants whose parent would otherwise dangle.
  // Sibling replacements are independent.
  const removed = new Set([turnId])
  for (const id of removed) {
    for (const child of children.get(id) ?? []) removed.add(child.id)
  }
  return { removed, parent: path[index - 1] }
}

export function previewDeletion(story: Story, turnId: string): DeletionPreview {
  const { removed } = deletionPlan(story, turnId)
  return { ...version(story), turnId, count: removed.size }
}

// Count each version once, including inactive descendants of selected turns.
// The database can return turns in ID order, so build a parent-first traversal
// before accumulating subtree sizes. Confirmation still rechecks the full plan.
export function previewDeletions(story: Story): Map<string, DeletionPreview> {
  const { path, children } = validateStory(story)
  const order = [...(children.get(null) ?? [])]
  for (const turn of order) {
    for (const child of children.get(turn.id) ?? []) order.push(child)
  }
  const counts = new Map<string, number>()
  for (const turn of order.reverse()) {
    let count = 1
    for (const child of children.get(turn.id) ?? []) count += counts.get(child.id)!
    counts.set(turn.id, count)
  }
  const expected = version(story)
  return new Map(path.map(({ id }) => [id, { ...expected, turnId: id, count: counts.get(id)! }]))
}

export function deleteFrom(story: Story, preview: DeletionPreview & { confirmed: true }): Story {
  check(preview.confirmed === true, 'Deletion needs confirmation')
  checkVersion(story, preview)
  const { removed, parent } = deletionPlan(story, preview.turnId)
  check(preview.count === removed.size, 'Wrong deletion count')
  const choices = story.state.discoveryChoices?.filter(item => !removed.has(item.sourceTurnId))
  return {
    ...story,
    turns: story.turns.filter(turn => !removed.has(turn.id)),
    shots: story.shots.filter(shot => !removed.has(shot.turnId)),
    state: {
      ...story.state, revision: story.state.revision + 1, phase: parent ? 'playing' : 'setup',
      headTurnId: parent?.id ?? null,
      cursor: parent ? { turnId: parent.id, elementIndex: parent.elements.length - 1 } : null,
      ...(choices && { discoveryChoices: choices }),
    },
  }
}
