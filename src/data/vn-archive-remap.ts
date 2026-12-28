import { discoveryEntryId, shotRequestId } from '../features/interactive-story/result.ts'
import type { DraftKey, LoreRef, Situation, TurnChange } from '../features/interactive-story/types.ts'
import type { VisualNovelArchive } from './vn-archive-types.ts'

// Each table has its own identity space. In particular a turn ID need not
// differ from a frame ID or an article ID. A detached World snapshot only
// rebinds external references, leaving the Book's play identities intact.
function internalIds(newId?: () => string) {
  const values = new Map<string, string>()
  return (id: string) => {
    if (!newId) return id
    if (!values.has(id)) values.set(id, newId())
    return values.get(id)!
  }
}

function scope({ bookId, sceneId, draftId }: DraftKey) {
  return JSON.stringify([bookId, sceneId, draftId])
}

export function remapVisualNovelArchive(
  vn: VisualNovelArchive, ids: Map<string, string>, newId?: () => string,
): VisualNovelArchive {
  const turn = internalIds(newId)
  const frame = internalIds(newId)
  const missing = internalIds(newId)
  const external = (id: string) => ids.get(id) ?? id
  // Deleted articles keep an isolated, frozen identity in old openings.
  // A deleted discovery also needs the same ID in Character Chat.
  function entry(id: string) {
    if (newId && id.startsWith('vn-') && !ids.has(id)) ids.set(id, 'vn-missing-' + missing(id))
    return ids.get(id) ?? missing(id)
  }
  const key = ({ bookId, sceneId, draftId }: DraftKey) => ({
    bookId: external(bookId), sceneId: external(sceneId), draftId,
  })

  // Local names can repeat in every draft. The scripted demo's next move
  // explicitly uses its fixed local IDs (e.g. local-cafe) after a reload.
  const locals = new Map(vn.frames.filter(row => row.throughTurnId === null)
    .map(row => [scope(row), internalIds(row.inputRevision === 'script-1' ? undefined : newId)]))
  function bindings(row: DraftKey) {
    const local = locals.get(scope(row))!
    const ref = (value: LoreRef): LoreRef => value.kind === 'codex'
      ? { kind: 'codex', entryId: entry(value.entryId) }
      : { kind: 'local', localId: local(value.localId) }
    const situation = (value: Situation): Situation => ({
      ...value, location: value.location && ref(value.location), present: value.present.map(ref),
      ...(value.remote && { remote: value.remote.map(({ character, channel }) => ({ character: ref(character), channel })) }),
    })
    function change(value: TurnChange): TurnChange {
      switch (value.kind) {
        case 'introduce': return { ...value, localId: local(value.localId), loreTypeId: external(value.loreTypeId) }
        case 'progress': return { ...value, target: ref(value.target) }
        case 'situation': return { ...value, value: situation(value.value) }
      }
    }
    return { local, ref, situation, change }
  }

  // An introduction can outlive its result when a later turn is deleted.
  // Reserve the identity from the retained turn so finishing it again can
  // reconnect the same player, opening and Character Chat in the copy.
  for (const row of vn.turns) {
    for (const { value } of row.changes) {
      if (value.kind !== 'introduce') continue
      const original = discoveryEntryId(row, row.id, value.localId)
      const id = discoveryEntryId(key(row), turn(row.id), bindings(row).local(value.localId))
      if (ids.has(original) && ids.get(original) !== id) throw new Error('Conflicting Visual Novel discovery ID.')
      ids.set(original, id)
    }
  }

  return {
    states: vn.states.map(state => ({
      ...state, ...key(state),
      playerEntryId: state.playerEntryId && entry(state.playerEntryId),
      contextId: state.contextId && frame(state.contextId), headTurnId: state.headTurnId && turn(state.headTurnId),
      cursor: state.cursor && { ...state.cursor, turnId: turn(state.cursor.turnId) },
      ...(state.discoveryChoices && { discoveryChoices: state.discoveryChoices.map(choice => ({
        ...choice, sourceTurnId: turn(choice.sourceTurnId), localId: bindings(state).local(choice.localId),
        ...(choice.entryId && { entryId: entry(choice.entryId) }),
      })) }),
    })),
    frames: vn.frames.map(row => {
      const { ref, situation } = bindings(row)
      // Keep aliases, ordered messages and input revisions byte-for-byte.
      const fields = {
        ...key(row), id: frame(row.id), initialSituation: situation(row.initialSituation),
        orderedMessages: row.orderedMessages.map(message => ({ ...message })),
        referenceMap: Object.fromEntries(Object.entries(row.referenceMap).map(([name, value]) => [name, ref(value)])),
      }
      if ('entries' in row) return {
        ...row, ...fields,
        entries: row.entries.map(item => ({ ...item, entryId: entry(item.entryId), loreTypeId: external(item.loreTypeId) })),
      }
      return {
        ...row, ...fields, openingId: frame(row.openingId), throughTurnId: turn(row.throughTurnId),
        unresolved: [...row.unresolved],
      }
    }),
    turns: vn.turns.map(row => {
      const { ref, change } = bindings(row)
      return {
        ...row, ...key(row), id: turn(row.id), contextId: frame(row.contextId),
        parentTurnId: row.parentTurnId && turn(row.parentTurnId), action: structuredClone(row.action),
        changes: row.changes.map(item => ({ ...item, value: change(item.value) })),
        elements: row.elements.map(item => ({
          ...item, speaker: item.speaker === 'narrator' ? item.speaker : ref(item.speaker),
          ...(item.shot && { shot: { ...item.shot, ...(item.shot.focus && { focus: ref(item.shot.focus) }) } }),
        })),
      }
    }),
    shots: vn.shots.map(row => {
      const { elementIndex, assetId } = row
      const turnId = turn(row.turnId)
      const draft = key(row)
      return {
        ...draft, turnId, elementIndex, requestId: shotRequestId(draft, turnId, elementIndex),
        ...(row.manual && { manual: true }), ...(assetId && { assetId: external(assetId) }),
        ...(row.previousAssetId && { previousAssetId: external(row.previousAssetId) }),
      }
    }),
    results: vn.results.map(row => {
      const { local, ref, situation } = bindings(row)
      return {
        ...row, ...key(row), headTurnId: turn(row.headTurnId), closingSituation: situation(row.closingSituation),
        progressions: row.progressions.map(item => ({
          ...item, target: ref(item.target), sourceTurnIds: item.sourceTurnIds.map(turn),
        })),
        discoveries: row.discoveries.map(item => ({
          ...item, entryId: entry(item.entryId), localId: local(item.localId), sourceTurnId: turn(item.sourceTurnId),
          loreTypeId: external(item.loreTypeId), ...(item.assetId && { assetId: external(item.assetId) }),
        })),
      }
    }),
  }
}
