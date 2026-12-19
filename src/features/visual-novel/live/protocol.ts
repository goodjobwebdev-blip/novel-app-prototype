import type { ElementRecord, LoreRef, PlayerAction, Situation, Story, TurnCandidate, TurnChange, TurnRequest } from '../../interactive-story/types.ts'
import { check, fields, nonEmpty } from '../../interactive-story/validation.ts'

type Binding = { ref: LoreRef; loreTypeId: string; title: string }

function object(value: unknown, ...keys: string[]) {
  fields(value, ...keys)
  return value as Record<string, unknown>
}

function list(value: unknown): unknown[] {
  check(Array.isArray(value), 'Expected a list in the Visual Novel turn.')
  return value
}

function text(value: unknown) {
  nonEmpty(value)
  return value
}

function alias(value: unknown) {
  check(typeof value === 'string' && /^[a-z][a-z0-9_]*$/.test(value) && value !== 'narrator', 'Invalid lore alias.')
  return value
}

function wireTurn(raw: string, action: PlayerAction) {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('Expected a complete JSON turn.')
  }
  const parts = action.kind === 'respond' && 'parts' in action ? action.parts : []
  const turn = object(parsed, 'schemaVersion', 'elements', ...(parts.length ? ['playerResponse'] : []))
  const version = turn.schemaVersion
  check(version === 2 || (version === 1 && !parts.length), 'Unsupported Visual Novel turn version.')
  const reaction = list(turn.elements)
  check(reaction.length, 'A turn needs at least one world element.')
  const prefix = parts.length ? list(turn.playerResponse) : []
  check(prefix.length === parts.length, 'The model missed part of your reply.')
  // Translate wire offsets once. All saved indexes (including introductions,
  // history, artwork and the cursor) then refer to the same reading order.
  const items = prefix.map((line, i) => {
    const item = object(line, 'speaker', 'text')
    check(item.speaker === (parts[i].kind === 'say' ? 'player' : 'narrator'), 'Wrong speaker for your reply.')
    return item
  })
  for (const item of reaction) items.push(object(item, 'speaker', 'text', 'expression', 'pose', 'shot', 'changes'))
  return { version, items, prefixLength: prefix.length } as const
}

export function openingBindings(story: Story) {
  const known = new Map<string, Binding>()
  const entries = new Map(story.entries.map(entry => [entry.entryId, entry]))
  for (const [name, ref] of Object.entries(story.opening.referenceMap)) {
    const entry = ref.kind === 'codex' && entries.get(ref.entryId)
    check(entry, 'A character or lore entry is missing from the opening.')
    known.set(alias(name), { ref, loreTypeId: entry.loreTypeId, title: entry.title?.trim() || name })
  }
  return known
}

// On reload, pair each original introduction alias with its saved local ID.
// The request contains only ancestors of this attempt, excluding a replaced turn.
export function bindings(story: Story, request: TurnRequest) {
  const known = openingBindings(story)
  for (const turn of request.memory.turns) {
    const saved = turn.changes.filter(change => change.value.kind === 'introduce')
    if (!saved.length) continue
    let next = 0
    for (const [index, item] of wireTurn(turn.assistantJson, turn.action).items.entries()) {
      if (item.changes === undefined) continue
      for (const change of list(item.changes)) {
        if (!change || typeof change !== 'object' || !('kind' in change) || change.kind !== 'introduce') continue
        const intro = saved[next++]
        check(intro?.atElement === index && intro.value.kind === 'introduce' && 'alias' in change, 'Missing saved introduction.')
        const name = alias(change.alias)
        const { localId, title, loreTypeId } = intro.value
        check(!known.has(name), 'Duplicate saved alias.')
        known.set(name, { ref: { kind: 'local', localId }, title, loreTypeId })
      }
    }
    check(next === saved.length, 'Missing saved alias.')
  }
  return known
}

function identity(ref: LoreRef) {
  return ref.kind === 'codex' ? 'codex:' + ref.entryId : 'local:' + ref.localId
}

/** Translate only the model's wire fields. The engine validates the resulting candidate again on commit. */
export function parseTurn(raw: string, story: Story, request: TurnRequest): TurnCandidate {
  return parseBoundTurn(raw, request.playerEntryId, request.memory.situation, bindings(story, request), () => crypto.randomUUID(), request.action)
}

// Extend this branch's bindings in wire order. Import can replay the same
// protocol with the recorded local identities instead of allocating new ones.
export function parseBoundTurn(
  raw: string, playerEntryId: string, initialSituation: Situation,
  known: Map<string, Binding>, allocate: (name: string) => string, action: PlayerAction,
): TurnCandidate {
  const { version, items, prefixLength } = wireTurn(raw, action)
  const candidate: TurnCandidate = { schemaVersion: version, assistantJson: raw, elements: [], changes: [] }
  let situation = initialSituation

  function resolve(value: unknown, type?: string) {
    const binding = known.get(alias(value))
    check(binding && (!type || binding.loreTypeId === type), 'Unknown alias or wrong lore type.')
    return binding
  }

  function apply(change: unknown): TurnChange {
    check(change && typeof change === 'object' && 'kind' in change, 'Expected a change kind.')
    switch (change.kind) {
      case 'introduce': {
        const item = object(change, 'kind', 'alias', 'loreType', 'title', 'description', 'appearance')
        const name = alias(item.alias)
        check(!known.has(name), 'That alias is already in use.')
        const type = text(item.loreType)
        check(['character', 'place', 'object', 'event', 'group', 'other'].includes(type), 'Invalid lore type.')
        const title = text(item.title)
        const description = text(item.description)
        const appearance = item.appearance === undefined ? description : text(item.appearance)
        const localId = allocate(name)
        const loreTypeId = 'lore-' + type
        known.set(name, { ref: { kind: 'local', localId }, title, loreTypeId })
        return { kind: 'introduce', localId, loreTypeId, title, description, appearance }
      }
      case 'progress': {
        const item = object(change, 'kind', 'target', 'change')
        return { kind: 'progress', target: resolve(item.target).ref, change: text(item.change) }
      }
      case 'situation': {
        const item = object(change, 'kind', 'location', 'present', 'time')
        const location = item.location === null ? null : resolve(item.location, 'lore-place').ref
        const present = list(item.present).map(name => resolve(name, 'lore-character').ref)
        check(new Set(present.map(identity)).size === present.length, 'Duplicate cast member.')
        const time = item.time === undefined ? situation.time : text(item.time)
        situation = { location, present, ...(time === undefined ? {} : { time }) }
        return { kind: 'situation', value: situation }
      }
      default:
        throw new Error('Unknown Visual Novel change.')
    }
  }

  for (const [atElement, item] of items.entries()) {
    // Introductions and entrances take effect before this line, in the order sent.
    if (item.changes !== undefined) {
      for (const change of list(item.changes)) candidate.changes.push({ atElement, value: apply(change) })
    }
    const speaker = item.speaker === 'narrator' ? null : resolve(item.speaker, 'lore-character')
    if (speaker) {
      const isPlayer = speaker.ref.kind === 'codex' && speaker.ref.entryId === playerEntryId
      check(isPlayer === (atElement < prefixLength), 'Cannot speak for the player.')
      check(situation.present.some(ref => identity(ref) === identity(speaker.ref)), 'The speaker is absent.')
    }
    const line: ElementRecord = {
      speaker: speaker?.ref ?? 'narrator', speakerLabel: speaker?.title ?? 'Narrator', text: text(item.text),
    }
    if (item.expression !== undefined) line.expression = text(item.expression)
    if (item.pose !== undefined) line.pose = text(item.pose)
    if (item.shot !== undefined) {
      const shot = object(item.shot, 'focus', 'direction')
      const focus = shot.focus === undefined ? speaker?.ref ?? situation.location : resolve(shot.focus).ref
      check(focus, 'A narrator shot needs a focus or current location.')
      line.shot = { focus, direction: text(shot.direction) }
    }
    candidate.elements.push(line)
  }
  return candidate
}
