import type { ArcEntity, StructuralEntity, SummaryEntity } from '../../data/persistence.ts'
import { readSceneText, sceneDraftPromotion, type SceneText } from './drafts.ts'
import { isPlayableMain } from './scene-format.ts'
import { readBookContinuity, type BookContinuity } from './continuity.ts'

export { mapPublicTranscript } from './transcript.ts'

async function readMain(scene: StructuralEntity, snapshot?: BookContinuity) {
  let summary = ''
  let spoken = ''
  let review = false
  const body = await readSceneText(scene, async key => {
    try {
      const current = snapshot ?? await readBookContinuity(scene.bookId)
      // readSceneText also verifies the exact draft key. An outline saved
      // before a promotion must never be able to publish the former ending.
      const transcript = current.transcripts.get(scene.id)
      if (transcript?.draftId === key.draftId && transcript.bookId === key.bookId) {
        review = current.review.has(scene.id)
        if (transcript.status === 'ready') {
          summary = current.sources.find(row => row.sceneId === scene.id)!.summary.trim()
          spoken = transcript.lines.filter(line => line.kind !== 'response').map(line => line.text).join('\n')
        }
        return transcript
      }
    } catch { /* Missing or invalid gameplay data is never public. */ }
    return { ...key, status: 'unavailable' }
  })
  return { body, summary, spoken, review }
}

export async function readBookScene(scene: StructuralEntity, snapshot?: BookContinuity): Promise<SceneText> {
  return (await readMain(scene, snapshot)).body
}

// Keep the projection out of serialized Book data. Only use these copies for
// reading. The content of a projected playable is literal text, never editor source.
const publication = Symbol('scene publication')
type Projected = ArcEntity & {
  [publication]?: { status: SceneText['status']; summary: string; spoken: string; review: boolean }
}

export { isPlayableMain }

export function playableStatus(scene: ArcEntity) {
  return (scene as Projected)[publication]?.status
}

export function playableNeedsReview(scene: ArcEntity) {
  return (scene as Projected)[publication]?.review === true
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

export async function projectBookScenes<T extends ArcEntity>(entities: T[], snapshot?: BookContinuity): Promise<T[]> {
  if (!entities.some(item => (item.type === 'scene' && item.sceneDrafts !== undefined) || typeof item.draftSummaryFloor === 'number')) return entities
  const books = new Map<string, Promise<BookContinuity | undefined>>()
  const projected = await Promise.all(entities.map(async (item): Promise<T> => {
    if (!isScene(item) || item.sceneDrafts === undefined) return item
    if (isPlayableMain(item) && !books.has(item.bookId)) {
      books.set(item.bookId, snapshot?.bookId === item.bookId ? Promise.resolve(snapshot)
        : readBookContinuity(item.bookId).catch(() => undefined))
    }
    const { body, summary, spoken, review } = await readMain(playableStatus(item) ? { ...item, content: '' } : item, await books.get(item.bookId))
    if (body.status === 'ready' && body.format === 'manuscript') return item
    return { ...item, content: body.status === 'ready' ? body.text : '', [publication]: { status: body.status, summary, spoken, review } }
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
