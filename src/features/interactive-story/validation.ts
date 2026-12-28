import type {
  DraftKey, ElementRecord, LoreRef, PlayerAction, Situation, Story, TurnChange, TurnRecord,
} from './types.ts'
import { isChannel, referenceKey, remoteChannel } from './participants.ts'
import { illustrationModes, lastShotIndex } from './illustrations.ts'

export function check(valid: unknown, message: string): asserts valid {
  if (!valid) throw new Error(message)
}

function record(value: unknown): asserts value is Record<string, unknown> {
  check(value !== null && typeof value === 'object' && !Array.isArray(value), 'Expected a record')
}

export function fields(value: unknown, ...allowed: string[]): asserts value is Record<string, unknown> {
  record(value)
  for (const key of Object.keys(value)) check(allowed.includes(key), 'Unexpected field: ' + key)
}

export function nonEmpty(value: unknown): asserts value is string {
  check(typeof value === 'string' && value.trim(), 'Expected non-empty text or ID')
}

export function sameDraft(a: DraftKey, b: DraftKey) {
  check(a.bookId === b.bookId && a.sceneId === b.sceneId && a.draftId === b.draftId, 'Wrong draft')
}

function indexWithin(index: number, length: number) {
  check(Number.isSafeInteger(index) && index >= 0 && index < length, 'Invalid element index')
}

export function validateAction(action: PlayerAction, first: boolean) {
  if (action.kind === 'respond' && 'parts' in action) {
    fields(action, 'kind', 'parts')
    check(Array.isArray(action.parts) && action.parts.length >= 1 && action.parts.length <= 2, 'Expected one or two reply parts')
    for (const part of action.parts) {
      fields(part, 'kind', 'text')
      check(part.kind === 'say' || part.kind === 'do', 'Invalid reply mode')
      nonEmpty(part.text)
    }
    check(action.parts[0].kind !== action.parts[1]?.kind, 'Duplicate reply mode')
  } else if (action.kind === 'respond') {
    fields(action, 'kind', 'text')
    nonEmpty(action.text)
  } else {
    fields(action, 'kind')
    check(action.kind === 'start' || action.kind === 'continue', 'Invalid player action')
  }
  check((action.kind === 'start') === first, 'Only the first turn can start the story')
}

const character = 'lore-character'
const place = 'lore-place'
type Lore = { entries: Map<string, string>; locals: Map<string, string>; types: Set<string> }

function resolve(lore: Lore, ref: LoreRef, expectedType?: string) {
  let type: string | undefined
  if (ref.kind === 'codex') {
    fields(ref, 'kind', 'entryId')
    type = lore.entries.get(ref.entryId)
  } else {
    fields(ref, 'kind', 'localId')
    check(ref.kind === 'local', 'Invalid reference kind')
    type = lore.locals.get(ref.localId)
  }
  check(type && (!expectedType || type === expectedType), 'Unknown reference or wrong lore type')
}

function validateSituation(lore: Lore, situation: Situation, playerId: string | null) {
  fields(situation, 'location', 'present', 'time', 'remote')
  if (situation.location !== null) resolve(lore, situation.location, place)
  if (situation.time !== undefined) nonEmpty(situation.time)
  check(Array.isArray(situation.present), 'Invalid cast')
  const seen = new Set<string>()
  for (const ref of situation.present) {
    resolve(lore, ref, character)
    const key = referenceKey(ref)
    check(!seen.has(key), 'Duplicate cast member')
    seen.add(key)
  }
  if (situation.remote === undefined) return
  check(Array.isArray(situation.remote), 'Invalid remote participants')
  for (const connection of situation.remote) {
    fields(connection, 'character', 'channel')
    const ref = connection.character
    resolve(lore, ref, character)
    check(isChannel(connection.channel), 'Unknown communication channel')
    check(ref.kind !== 'codex' || ref.entryId !== playerId, 'The player cannot be a remote participant')
    const key = referenceKey(ref)
    check(!seen.has(key), 'A character can only participate once')
    seen.add(key)
  }
}

function validateOpening({ state, opening, entries }: Story): Lore {
  for (const id of [state.bookId, state.sceneId, state.draftId, opening.id, opening.inputRevision]) nonEmpty(id)
  sameDraft(state, opening)
  check(state.schemaVersion === 1 && Number.isSafeInteger(state.revision) && state.revision >= 0, 'Invalid play state')
  check(opening.throughTurnId === null && state.contextId === opening.id, 'Invalid opening context')
  const lore: Lore = {
    entries: new Map(), locals: new Map(),
    types: new Set([character, place, 'lore-object', 'lore-event', 'lore-group', 'lore-other']),
  }
  check(Array.isArray(entries), 'Invalid entry list')
  for (const { entryId, loreTypeId, title } of entries) {
    if (title !== undefined) nonEmpty(title)
    nonEmpty(entryId)
    nonEmpty(loreTypeId)
    check(!lore.entries.has(entryId), 'Duplicate entry ID')
    lore.entries.set(entryId, loreTypeId)
    lore.types.add(loreTypeId)
  }
  if (state.playerEntryId !== null) resolve(lore, { kind: 'codex', entryId: state.playerEntryId }, character)
  check(typeof state.playerLocked === 'boolean' && (!state.playerLocked || state.playerEntryId !== null), 'Invalid player lock')
  validateSituation(lore, opening.initialSituation, state.playerEntryId)
  record(opening.referenceMap)
  for (const [alias, ref] of Object.entries(opening.referenceMap)) {
    nonEmpty(alias)
    resolve(lore, ref)
  }
  check(Array.isArray(opening.orderedMessages), 'Invalid opening messages')
  for (const message of opening.orderedMessages) {
    fields(message, 'role', 'content')
    check(['system', 'assistant', 'user'].includes(message.role), 'Invalid message role')
    nonEmpty(message.content)
  }
  return lore
}

function applyChange(lore: Lore, change: TurnChange, situation: Situation, playerId: string): Situation {
  switch (change.kind) {
    case 'introduce':
      fields(change, 'kind', 'localId', 'loreTypeId', 'title', 'description', 'appearance')
      nonEmpty(change.localId)
      nonEmpty(change.title)
      nonEmpty(change.description)
      if (change.appearance !== undefined) nonEmpty(change.appearance)
      check(lore.types.has(change.loreTypeId), 'Unknown lore type')
      check(!lore.locals.has(change.localId), 'Duplicate introduction')
      lore.locals.set(change.localId, change.loreTypeId)
      return situation
    case 'progress':
      fields(change, 'kind', 'target', 'change')
      resolve(lore, change.target)
      nonEmpty(change.change)
      return situation
    case 'situation':
      fields(change, 'kind', 'value')
      validateSituation(lore, change.value, playerId)
      return change.value
    default:
      throw new Error('Invalid turn change')
  }
}

function validateElement(lore: Lore, situation: Situation, element: ElementRecord, playerId: string, automatic: boolean) {
  fields(element, 'speaker', 'speakerLabel', 'text', 'expression', 'pose', 'shot', 'channel')
  nonEmpty(element.text)
  nonEmpty(element.speakerLabel)
  if (element.expression !== undefined) nonEmpty(element.expression)
  if (element.pose !== undefined) nonEmpty(element.pose)
  if (element.shot !== undefined) {
    fields(element.shot, 'focus', 'direction', 'reuse')
    nonEmpty(element.shot.direction)
    if (element.shot.focus !== undefined) {
      resolve(lore, element.shot.focus)
      check(!remoteChannel(situation, element.shot.focus), 'A remote participant cannot be the shot focus')
    }
  }
  const { speaker } = element
  if (speaker === 'narrator') {
    check(element.channel === undefined, 'A narrator cannot be a remote speaker')
    return
  }
  resolve(lore, speaker, character)
  check(speaker.kind !== 'codex' || speaker.entryId !== playerId, 'Cannot speak for the player')
  const channel = remoteChannel(situation, speaker)
  check(element.channel === channel, 'Incorrect speaker channel')
  if (channel) {
    const emptyRoom = automatic && !situation.location && !situation.present.length
    check(!element.shot || element.shot.focus || emptyRoom, 'A remote line needs an explicit local shot focus')
  } else check(situation.present.some(ref => referenceKey(ref) === referenceKey(speaker)), 'Speaker is absent')
}

export const candidateFields = ['schemaVersion', 'assistantJson', 'elements', 'changes']

function validateTurn(lore: Lore, situation: Situation, turn: TurnRecord, playerId: string) {
  fields(turn, ...candidateFields, 'bookId', 'sceneId', 'draftId', 'id', 'contextId', 'parentTurnId', 'action', 'direction', 'illustrationFrequency', 'illustrationMode')
  check(turn.schemaVersion === 1 || turn.schemaVersion === 2, 'Unsupported turn version')
  check(turn.illustrationFrequency === undefined || turn.illustrationFrequency === 'first'
    || turn.illustrationFrequency === 'all', 'Invalid illustration frequency')
  check(turn.illustrationMode === undefined || illustrationModes.includes(turn.illustrationMode), 'Invalid illustration mode')
  validateAction(turn.action, turn.parentTurnId === null)
  if (turn.direction !== undefined) nonEmpty(turn.direction)
  nonEmpty(turn.assistantJson)
  const wire: unknown = JSON.parse(turn.assistantJson)
  record(wire)
  const parts = turn.action.kind === 'respond' && 'parts' in turn.action ? turn.action.parts : []
  if (turn.schemaVersion === 2 || parts.length) {
    check(turn.schemaVersion === 2 && wire.schemaVersion === 2, 'Expected a v2 turn')
    check(parts.length ? Array.isArray(wire.playerResponse) && wire.playerResponse.length === parts.length
      : wire.playerResponse === undefined, 'Unexpected player contribution')
  }
  check(Array.isArray(turn.elements) && turn.elements.length > parts.length, 'Expected a world response')
  check(Array.isArray(turn.changes), 'Invalid change list')
  // An introduction can be used by a later change at the same element, then
  // by that element's speaker. An earlier element cannot see it.
  let next = 0
  for (const [index, element] of turn.elements.entries()) {
    // V2 stores a single indexed reading sequence. Only this bounded prefix
    // may voice the player. Effects and illustrations belong to the reaction.
    if (index < parts.length) {
      const line = turn.elements[index]
      fields(line, 'speaker', 'speakerLabel', 'text')
      nonEmpty(line.text)
      nonEmpty(line.speakerLabel)
      const said = parts[index].kind === 'say'
      const original = (wire.playerResponse as unknown[])[index]
      fields(original, 'speaker', 'text')
      check(original.speaker === (said ? 'player' : 'narrator') && original.text === line.text, 'Changed player contribution')
      if (said) {
        check(line.speaker !== 'narrator' && line.speaker.kind === 'codex' && line.speaker.entryId === playerId, 'Wrong player')
        resolve(lore, line.speaker, character)
      } else check(line.speaker === 'narrator', 'Player actions must be narrated')
      continue
    }
    while (next < turn.changes.length) {
      const change = turn.changes[next]
      fields(change, 'atElement', 'value')
      indexWithin(change.atElement, turn.elements.length)
      check(change.atElement >= index, 'Changes must be ordered')
      if (change.atElement > index) break
      situation = applyChange(lore, change.value, situation, playerId)
      next++
    }
    validateElement(lore, situation, element, playerId, !!turn.illustrationMode)
    if (element.shot?.reuse !== undefined) {
      indexWithin(element.shot.reuse, index)
      const source = turn.elements[element.shot.reuse].shot
      check(turn.illustrationMode === 'speaker' && !element.channel && element.speaker !== 'narrator'
        && source?.focus && source.reuse === undefined && element.shot.focus
        && referenceKey(source.focus) === referenceKey(element.speaker)
        && referenceKey(element.shot.focus) === referenceKey(element.speaker), 'Invalid repeated portrait')
    }
  }
  return situation
}

function validateShots({ state, shots }: Story, byId: Map<string, TurnRecord>) {
  check(Array.isArray(shots), 'Invalid shot list')
  const requests = new Set<string>()
  for (const shot of shots) {
    sameDraft(state, shot)
    nonEmpty(shot.requestId)
    if (shot.assetId !== undefined) nonEmpty(shot.assetId)
    if (shot.previousAssetId !== undefined) {
      nonEmpty(shot.previousAssetId)
      check(shot.assetId && shot.assetId !== shot.previousAssetId, 'Invalid previous illustration')
    }
    if (shot.jobId !== undefined) nonEmpty(shot.jobId)
    if (shot.replacementJobId !== undefined) nonEmpty(shot.replacementJobId)
    const turn = byId.get(shot.turnId)
    check(turn, 'Unknown shot turn')
    indexWithin(shot.elementIndex, turn.elements.length)
    if (shot.manual !== undefined) {
      check(shot.manual === true, 'Invalid manual illustration')
    } else {
      check(turn.elements[shot.elementIndex].shot?.reuse === undefined, 'A repeated portrait cannot have its own job')
      check(shot.elementIndex <= lastShotIndex(turn), 'Shot exceeds the turn’s illustration limit')
    }
    const key = JSON.stringify([shot.turnId, shot.elementIndex, shot.requestId])
    check(!requests.has(key), 'Duplicate shot binding')
    requests.add(key)
  }
}

function validateChoices({ state, opening }: Story, path: TurnRecord[]) {
  const choices = state.discoveryChoices
  if (choices === undefined) return // Includes legacy endings with virtual discoveries.
  check(opening.inputRevision.startsWith('live-1:') && Array.isArray(choices), 'Invalid discovery choices')
  const visible = new Map<string, string>()
  for (const turn of path) {
    for (const { value, atElement } of turn.changes) {
      if (turn.id === state.cursor?.turnId && atElement > state.cursor.elementIndex) break
      if (value.kind === 'introduce') visible.set(value.localId, turn.id)
    }
  }
  const saved = new Set<string>()
  for (const row of choices) {
    fields(row, 'sourceTurnId', 'localId', 'title', 'description', 'appearance', 'saveOnFinish', 'entryId')
    check(visible.get(row.localId) === row.sourceTurnId && visible.delete(row.localId), 'Unknown or duplicate discovery')
    if (row.title !== undefined) nonEmpty(row.title)
    if (row.description !== undefined) nonEmpty(row.description)
    if (row.appearance !== undefined && row.appearance !== '') nonEmpty(row.appearance)
    if (row.saveOnFinish !== undefined) check(typeof row.saveOnFinish === 'boolean', 'Invalid discovery selection')
    if (row.entryId !== undefined) {
      nonEmpty(row.entryId)
      check(!saved.has(row.entryId), 'Duplicate saved discovery')
      saved.add(row.entryId)
    } else if (state.phase === 'finished') check(row.saveOnFinish === false, 'Unsaved discovery')
  }
  if (state.phase === 'finished') check(!visible.size, 'Missing discovery choices')
}

// Traverse all versions, including inactive ones, without relying on database
// order or recursion depth. Undo local introductions when leaving a branch.
export function validateStory(story: Story) {
  const { state, turns, opening } = story
  const lore = validateOpening(story)
  check(Array.isArray(turns) && (!turns.length || state.playerLocked), 'History requires a locked player')
  const byId = new Map<string, TurnRecord>()
  const children = new Map<string | null, TurnRecord[]>()
  for (const turn of turns) {
    sameDraft(state, turn)
    nonEmpty(turn.id)
    check(turn.contextId === opening.id, 'Wrong turn context')
    check(!byId.has(turn.id), 'Duplicate turn ID')
    byId.set(turn.id, turn)
    if (!children.has(turn.parentTurnId)) children.set(turn.parentTurnId, [])
    children.get(turn.parentTurnId)!.push(turn)
  }

  type Visit = { turn: TurnRecord; situation: Situation } | { leave: TurnRecord }
  const stack: Visit[] = []
  for (const turn of children.get(null) ?? []) stack.push({ turn, situation: opening.initialSituation })
  let visited = 0
  while (stack.length) {
    const visit = stack.pop()!
    if ('leave' in visit) {
      for (const { value } of visit.leave.changes) if (value.kind === 'introduce') lore.locals.delete(value.localId)
      continue
    }
    const { turn } = visit
    const situation = validateTurn(lore, visit.situation, turn, state.playerEntryId!)
    visited++
    stack.push({ leave: turn })
    for (const child of children.get(turn.id) ?? []) stack.push({ turn: child, situation })
  }
  check(visited === turns.length, 'Missing parent or cyclic history')
  validateShots(story, byId)

  const { headTurnId, cursor, phase } = state
  if (headTurnId === null) {
    check(cursor === null && phase === 'setup', 'Invalid empty history')
    validateChoices(story, [])
    return { path: [], children }
  }
  const head = byId.get(headTurnId)
  check(head && cursor && cursor.turnId === head.id, 'Invalid head or cursor')
  indexWithin(cursor.elementIndex, head.elements.length)
  check(phase === 'playing' || (phase === 'finished' && cursor.elementIndex === head.elements.length - 1), 'Invalid phase')
  const path: TurnRecord[] = []
  for (let turn: TurnRecord | undefined = head; turn; turn = turn.parentTurnId === null ? undefined : byId.get(turn.parentTurnId)) {
    path.push(turn)
  }
  path.reverse()
  validateChoices(story, path)
  return { path, children }
}
