import type { BookArchiveData, BookEntity } from './persistence.ts'
import { setup, type PlaySession } from './visual-novel-read.ts'
import { timelineScenes } from '../features/codex/codex-timeline.ts'
import type { DraftKey } from '../features/interactive-story/types.ts'
import { resolveBookContinuity, type BookContinuity } from '../features/scene-drafts/continuity.ts'
import { readDrafts, sceneDraftKey } from '../features/scene-drafts/drafts.ts'

function key({ sceneId, draftId }: DraftKey) {
  return JSON.stringify([sceneId, draftId])
}

function group<T>(rows: T[], index: (row: T) => string) {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const id = index(row)
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id)!.push(row)
  }
  return groups
}

// A detached snapshot has just one Book. Reconstruct the same selected
// sessions the database reader would see, without a temporary database.
function snapshot(data: BookArchiveData) {
  const book = data.entities.find((row): row is BookEntity => row.type === 'book')!
  const world = { books: [book], outline: data.entities.filter(row => ['act', 'chapter', 'scene'].includes(row.type)) }
  const scenes = timelineScenes(world, book.id)
  const rows = data.entities.filter(row => row.type === 'codexEntry' || row.type === 'summary')
  const vn = data.visualNovel!
  const states = new Map(vn.states.map(state => [key(state), state]))
  const openings = new Map(vn.frames.filter(frame => 'entries' in frame).map(frame => [frame.id, frame]))
  const turns = group(vn.turns, key)
  const shots = group(vn.shots, key)
  const results = new Map(vn.results.map(result => [result.headTurnId, result]))
  const sessions = new Map<string, PlaySession>()
  for (const scene of scenes) {
    const main = readDrafts(scene)?.[0]
    if (main?.format !== 'visualNovel') continue
    const draft = sceneDraftKey(scene, main.id)
    const id = key(draft)
    const state = states.get(id) ?? setup(draft)
    const opening = state.contextId ? openings.get(state.contextId) : undefined
    const result = state.phase === 'finished' && state.headTurnId ? results.get(state.headTurnId) : undefined
    const story = opening ? { state, opening, entries: opening.entries, turns: turns.get(id) ?? [], shots: shots.get(id) ?? [] } : null
    sessions.set(scene.id, { state, story, result })
  }
  return { book, world, scenes, rows, sessions }
}

// The typed remapper preserves row order. Match each opening against the
// original inputs, never a "current" flag supplied by a file. Include private
// versions in the rebase, but only selected endings contribute to the prefix.
export async function rebaseVisualNovelArchive(source: BookArchiveData, copy: BookArchiveData, live?: BookContinuity) {
  const original = source.visualNovel
  const target = copy.visualNovel
  if (!original || !target || !original.frames.some(row => row.continuityRevision)) return
  const current = live ?? await resolveBookContinuity(snapshot(source))
  const players = new Map(original.states.map(state => [state.contextId, state.playerEntryId]))
  const nextPlayers = new Map(target.states.map(state => [state.contextId, state.playerEntryId]))
  const verified = new Set<string>()
  for (const [index, frame] of original.frames.entries()) {
    if (frame.throughTurnId !== null || !frame.continuityRevision || !frame.inputRevision.startsWith('live-1:')) continue
    const player = players.get(frame.id)
    const next = target.frames[index]
    if (player && frame.continuityRevision === await current.revision(frame.sceneId, player)) {
      verified.add(next.id)
    } else {
      // Detaching an empty World can recreate the exact inputs of an older
      // draft. Its old digest must not make a stale ending public on import.
      delete next.continuityRevision
    }
  }
  const byScene = group(target.frames, row => row.sceneId)
  const revisions = new Map<string, string>()
  if (verified.size) await resolveBookContinuity(snapshot(copy), async (sceneId, revision) => {
    for (const frame of byScene.get(sceneId) ?? []) {
      if (!verified.has(frame.id)) continue
      frame.continuityRevision = await revision(sceneId, nextPlayers.get(frame.id)!)
      revisions.set(frame.id, frame.continuityRevision)
    }
  })
  for (const frame of target.frames) {
    if (!('openingId' in frame)) continue
    const signature = revisions.get(frame.openingId)
    if (signature) frame.continuityRevision = signature
    else delete frame.continuityRevision
  }
}
