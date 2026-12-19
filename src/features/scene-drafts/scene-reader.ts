import type { ArcEntity, StructuralEntity, SummaryEntity } from '../../data/persistence.ts'
import { readPlay } from '../../data/visual-novel.ts'
import { replay } from '../interactive-story/engine.ts'
import {
  readSceneText, sceneDraftPromotion, type DraftKey,
  type PublicTranscript, type SceneText, type TranscriptLine,
} from './drafts.ts'

type Session = Awaited<ReturnType<typeof readPlay>>

function matches(key: DraftKey, row: DraftKey) {
  return row.bookId === key.bookId && row.sceneId === key.sceneId && row.draftId === key.draftId
}

// replay validates ancestry and cursor position, then selects the visible path.
// Whitelist fields a second time here: even visible elements carry private shots.
export function mapPublicTranscript(key: DraftKey, { state, story, result }: Session): PublicTranscript {
  const unavailable = { ...key, status: 'unavailable' } as const
  if (!matches(key, state)) return unavailable
  if (state.phase !== 'finished') return { ...key, status: 'unfinished' }
  if (!story || !result || !matches(key, result) || !matches(key, story.state)
    || story.state.phase !== 'finished' || story.state.revision !== state.revision
    || story.state.playerEntryId !== state.playerEntryId || story.state.playerLocked !== state.playerLocked
    || story.state.contextId !== state.contextId || story.state.headTurnId !== state.headTurnId
    || story.state.cursor?.turnId !== state.cursor?.turnId || story.state.cursor?.elementIndex !== state.cursor?.elementIndex
    || result.headTurnId !== state.headTurnId || result.inputRevision !== story.opening.inputRevision
    || result.inputRevision === 'script-1' || typeof result.summary !== 'string' || !result.summary.trim()) return unavailable

  const lines: TranscriptLine[] = []
  try {
    for (const { action, elements } of replay(story).history) {
      if (action.kind === 'respond') lines.push({ kind: 'response', text: action.text })
      for (const { speaker, speakerLabel, text } of elements) {
        lines.push(speaker === 'narrator' ? { kind: 'narration', text } : { kind: 'dialogue', speakerLabel, text })
      }
    }
  } catch {
    return unavailable
  }
  return { ...key, status: 'ready', lines }
}

async function readMain(scene: StructuralEntity) {
  let summary = ''
  let spoken = ''
  const body = await readSceneText(scene, async key => {
    try {
      // The snapshot used to build the outline might predate a promotion.
      const play = await readPlay(key, { mainOnly: true })
      const transcript = mapPublicTranscript(key, play)
      if (transcript.status === 'ready') {
        summary = play.result!.summary.trim()
        spoken = transcript.lines.filter(line => line.kind !== 'response').map(line => line.text).join('\n')
      }
      return transcript
    } catch {
      return { ...key, status: 'unavailable' }
    }
  })
  return { body, summary, spoken }
}

export async function readBookScene(scene: StructuralEntity): Promise<SceneText> {
  return (await readMain(scene)).body
}

// Keep the projection out of serialized Book data. Only use these copies for
// reading. The content of a projected playable is literal text, never editor source.
const publication = Symbol('scene publication')
type Projected = ArcEntity & {
  [publication]?: { status: SceneText['status']; summary: string; spoken: string }
}

export { isPlayableMain } from './scene-format.ts'

export function playableStatus(scene: ArcEntity) {
  return (scene as Projected)[publication]?.status
}

export function playableSpokenText(scene: ArcEntity) {
  return (scene as Projected)[publication]?.spoken ?? ''
}

export function playableSummary(scene: ArcEntity) {
  return (scene as Projected)[publication]?.summary ?? ''
}

export function sceneGap(status: 'unfinished' | 'unavailable') {
  return status === 'unfinished' ? 'Visual Novel unfinished. No published text.' : 'Visual Novel unavailable. No published text.'
}

function isScene(item: ArcEntity): item is StructuralEntity {
  return item.type === 'scene'
}

function isSummary(item: ArcEntity): item is SummaryEntity {
  return item.type === 'summary'
}

export async function projectBookScenes<T extends ArcEntity>(entities: T[]): Promise<T[]> {
  if (!entities.some(item => (item.type === 'scene' && item.sceneDrafts !== undefined) || typeof item.draftSummaryFloor === 'number')) return entities
  const projected = await Promise.all(entities.map(async (item): Promise<T> => {
    if (!isScene(item) || item.sceneDrafts === undefined) return item
    const { body, summary, spoken } = await readMain(playableStatus(item) ? { ...item, content: '' } : item)
    if (body.status === 'ready' && body.format === 'manuscript') return item
    return { ...item, content: body.status === 'ready' ? body.text : '', [publication]: { status: body.status, summary, spoken } }
  }))

  // A stale summary can disclose a private draft even when no scene text was
  // selected. Gameplay heads can change independently of the scene's prose
  // revision, so rebuild aggregates with playable descendants from the result.
  // After a return to prose, the promotion revision fences off earlier drafts.
  const byId = new Map(entities.map(item => [item.id, item]))
  const required = new Map<string, number>()
  for (const source of entities) {
    if ((source.type === 'chapter' || source.type === 'act') && typeof source.draftSummaryFloor === 'number') {
      required.set(source.id, source.draftSummaryFloor)
    }
  }
  for (const scene of projected) {
    if (!isScene(scene)) continue
    const status = playableStatus(scene)
    const minimum = status ? Infinity : sceneDraftPromotion(scene) ?? 0
    if (!minimum) continue
    const chapter = byId.get(scene.parentId)
    required.set(scene.id, minimum)
    for (const id of [scene.parentId, chapter?.parentId]) {
      if (id) required.set(id, Math.max(minimum, required.get(id) ?? 0))
    }
  }
  return projected.map(item => {
    if (!isSummary(item)) return item
    const minimum = required.get(item.sourceEntityId)
    const revision = item.summarizedSourceRevision ?? 0
    if (minimum === undefined || (Number.isFinite(revision) && revision >= minimum)) return item
    return { ...item, content: '' }
  })
}
