import { replay } from './engine.ts'
import type { DraftKey, Replay, SceneResult, Story } from './types.ts'
import { check, nonEmpty } from './validation.ts'

export function shotRequestId({ bookId, sceneId, draftId }: DraftKey, turnId: string, elementIndex: number) {
  // IDs can contain punctuation. Include the draft and the exact turn version.
  return JSON.stringify([bookId, sceneId, draftId, turnId, elementIndex])
}

function firstPictures(story: Story, { history, shots }: Replay) {
  const pictures = new Map<string, string>()
  const ready = new Map<string, string>()
  for (const shot of shots) {
    if (shot.assetId && shot.requestId === shotRequestId(story.state, shot.turnId, shot.elementIndex)) {
      ready.set(shot.requestId, shot.assetId)
    }
  }
  if (!ready.size) return pictures

  // Follow the selected path in reading order, independent of job completion
  // order. A full-scene image can establish both its subject and its setting.
  const byId = new Map(story.turns.map(turn => [turn.id, turn]))
  let { location } = story.opening.initialSituation
  for (const { id, elements } of history) {
    const { changes } = byId.get(id)!
    let next = 0
    for (const [index, element] of elements.entries()) {
      while (changes[next]?.atElement === index) {
        const { value } = changes[next++]
        if (value.kind === 'situation') location = value.value.location
      }
      if (!element.shot) continue
      const asset = ready.get(shotRequestId(story.state, id, index))
      if (!asset) continue
      const focus = element.shot.focus ?? (element.speaker === 'narrator' ? location : element.speaker)
      for (const ref of [focus, location]) {
        if (ref?.kind === 'local' && !pictures.has(ref.localId)) pictures.set(ref.localId, asset)
      }
    }
  }
  return pictures
}

function consolidate({ progressions }: Replay): SceneResult['progressions'] {
  const groups = new Map<string, SceneResult['progressions'][number]>()
  for (const { target, change, sourceTurnId } of progressions) {
    const id = target.kind === 'codex' ? target.entryId : target.localId
    const key = JSON.stringify([target.kind, id, change])
    const group = groups.get(key)
    if (!group) groups.set(key, { target, change, sourceTurnIds: [sourceTurnId] })
    else if (group.sourceTurnIds.at(-1) !== sourceTurnId) group.sourceTurnIds.push(sourceTurnId)
  }
  return [...groups.values()]
}

// Reserve an identity for publication. Retries and later turns keep it,
// while alternatives that share a local alias remain independent.
export function discoveryEntryId({ bookId, sceneId, draftId }: DraftKey, sourceTurnId: string, localId: string) {
  return 'vn-' + encodeURIComponent(JSON.stringify([bookId, sceneId, draftId, sourceTurnId, localId]))
}

// Only the narrative comes from the summarizer. Replay validates the original
// turn graph and supplies all consequences, even after prompt compression.
export function buildSceneResult(story: Story, summary: string): SceneResult {
  nonEmpty(summary)
  const view = replay(story)
  const { bookId, sceneId, draftId, headTurnId } = story.state
  const { inputRevision } = story.opening
  check(inputRevision.startsWith('live-1:') && inputRevision.slice('live-1:'.length).trim(), 'Expected a live opening')
  check(view.canFinish && headTurnId, 'Finish requires a fully revealed turn in a playing scene')

  const pictures = firstPictures(story, view)
  const discoveries = view.discoveries.map(({ localId, sourceTurnId, loreTypeId, title, description, appearance }) => {
    const entryId = discoveryEntryId(story.state, sourceTurnId, localId)
    const assetId = pictures.get(localId)
    return {
      localId, entryId, sourceTurnId, loreTypeId, title, description,
      ...(appearance && { appearance }), ...(assetId && { assetId }),
    }
  })
  return {
    bookId, sceneId, draftId, headTurnId, inputRevision, summary: summary.trim(),
    closingSituation: view.situation, progressions: consolidate(view), discoveries,
  }
}
