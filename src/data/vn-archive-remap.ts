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
  // Deleted articles can still have a frozen identity in an old opening.
  // Never bind one of those to an unrelated article on the importing device.
  const entry = (id: string) => ids.get(id) ?? missing(id)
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

  // A published discovery has no article row. Reserve its new identity before
  // copying any other result, later player, frozen opening, or Character Chat.
  for (const result of vn.results) {
    const { local } = bindings(result)
    for (const item of result.discoveries) {
      const id = discoveryEntryId(key(result), turn(item.sourceTurnId), local(item.localId))
      if (ids.has(item.entryId) && ids.get(item.entryId) !== id) throw new Error('Conflicting Visual Novel discovery ID.')
      ids.set(item.entryId, id)
    }
  }

  return {
    states: vn.states.map(state => ({
      ...state, ...key(state),
      playerEntryId: state.playerEntryId && entry(state.playerEntryId),
      contextId: state.contextId && frame(state.contextId), headTurnId: state.headTurnId && turn(state.headTurnId),
      cursor: state.cursor && { ...state.cursor, turnId: turn(state.cursor.turnId) },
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
        parentTurnId: row.parentTurnId && turn(row.parentTurnId), action: { ...row.action },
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
        ...(assetId && { assetId: external(assetId) }),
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
