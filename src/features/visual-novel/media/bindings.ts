import type Dexie from 'dexie'
import type { ImageJob } from '../../images/image-generation-types'
import { lastShotIndex } from '../../interactive-story/illustrations.ts'
import type { DraftKey, PlayState, ShotBinding, TurnRecord } from '../../interactive-story/types'

// The image queue calls these inside its existing IndexedDB transactions.
// No providers, subscriptions or timers run while a write lock is held.
export function shotTables(db: Dexie) {
  return ['vnStates', 'vnTurns', 'vnShots'].map(name => db.table(name))
}

export function shotKey(shot: ShotBinding) {
  return [shot.bookId, shot.sceneId, shot.draftId, shot.turnId, shot.elementIndex, shot.requestId]
}

function sameDraft(a: DraftKey, b: DraftKey) {
  return a.bookId === b.bookId && a.sceneId === b.sceneId && a.draftId === b.draftId
}

// A later player action can extend the path while generation runs. A replacement,
// unlike an extension, removes its predecessor from this chain.
export async function activeShot(db: Dexie, shot: ShotBinding, mode: 'enqueue' | 'deliver' | 'display') {
  const state = await db.table<PlayState>('vnStates').get([shot.bookId, shot.sceneId, shot.draftId])
  if (!state?.cursor || (mode === 'enqueue' && (state.phase !== 'playing' || state.headTurnId !== shot.turnId))) return false
  if (mode === 'display' && state.cursor.turnId === shot.turnId && state.cursor.elementIndex < shot.elementIndex) return false
  const seen = new Set<string>()
  let id = state.headTurnId
  while (id && !seen.has(id)) {
    seen.add(id)
    const turn: TurnRecord | undefined = await db.table<TurnRecord>('vnTurns').get(id)
    if (!turn || !sameDraft(turn, shot)) return false
    if (turn.id === shot.turnId) return Boolean(turn.elements[shot.elementIndex]?.shot) && shot.elementIndex <= lastShotIndex(turn)
    id = turn.parentTurnId
  }
  return false
}

export async function ownsShot(db: Dexie, job: ImageJob) {
  const shot = job.vnShot
  if (!shot || shot.bookId !== job.bookId || shot.requestId !== job.submissionId) return false
  const saved = await db.table<ShotBinding>('vnShots').get(shotKey(shot))
  return saved?.jobId === job.id && await activeShot(db, shot, 'deliver')
}
