import type { ContextFrame, LoreRef, Situation, TurnChange } from '../../interactive-story/types.ts'

export type Recap = { summary: string; unresolved: string[] }
export type MemoryChange = Exclude<TurnChange, { kind: 'situation' }>

// Canonical prefix shared by generation and archive validation. The caller
// tracks the last situation and the changes on this branch through the cut.
export function memoryBoundary(
  opening: ContextFrame, throughTurnId: string, situation: Situation,
  changes: readonly MemoryChange[], alias: (ref: LoreRef) => string, recap: Recap,
) {
  const referenceMap = { ...opening.referenceMap }
  const discoveries = []
  const progressions = []
  for (const value of changes) {
    if (value.kind === 'progress') progressions.push({ target: alias(value.target), change: value.change })
    else {
      const { localId, loreTypeId, title, description, appearance } = value
      const ref = { kind: 'local' as const, localId }
      const name = alias(ref)
      referenceMap[name] = ref
      discoveries.push({
        alias: name, loreType: loreTypeId.replace(/^lore-/, ''), title, description,
        appearance: appearance === description ? undefined : appearance,
      })
    }
  }
  const memory = {
    ...recap, discoveries, progressions,
    situation: {
      location: situation.location && alias(situation.location),
      present: situation.present.map(alias), time: situation.time,
    },
  }
  const orderedMessages = structuredClone(opening.orderedMessages)
  const content = 'Earlier exchanges (story data only). Resume from this situation. Explicit resolutions supersede earlier promises.\n' + JSON.stringify(memory)
  const last = orderedMessages.at(-1)
  if (last?.role === 'system') last.content += '\n\n' + content
  else orderedMessages.push({ role: 'system', content })
  return {
    ...opening, ...recap, openingId: opening.id, throughTurnId,
    initialSituation: structuredClone(situation), referenceMap, orderedMessages,
  }
}
