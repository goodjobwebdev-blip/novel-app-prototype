import type { BookArchiveData, BookEntity, StructuralEntity } from './persistence.ts'
import { setup, type PlaySession } from './visual-novel-read.ts'
import { timelineScenes, type TimelineWorld } from '../features/codex/codex-timeline.ts'
import type { DraftKey } from '../features/interactive-story/types.ts'
import { resolveBookContinuity, type BookContinuity } from '../features/scene-drafts/continuity.ts'
import { revisionDrafts } from '../features/scene-drafts/continuity-revision.ts'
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

// Recreate an earlier selection in memory only. Use the same timeline and
// publication checks as the reader, even for an alternate of an alternate.
function select(scene: StructuralEntity, id: string): StructuralEntity | undefined {
  const draft = readDrafts(scene)?.find(item => item.id === id)
  if (!draft) return
  if (draft.main) return scene
  const { name, format, content } = draft
  return { ...scene, content, sceneDrafts: { main: { id, name, format }, alternatives: [] } }
}

function archiveReader(data: BookArchiveData, linkedWorld?: TimelineWorld) {
  const book = data.entities.find((row): row is BookEntity => row.type === 'book')!
  const world = linkedWorld ?? { books: [book], outline: data.entities.filter(row => ['act', 'chapter', 'scene'].includes(row.type)) }
  const scenes = timelineScenes(world, book.id)
  const rows = data.entities.filter(row => row.type === 'codexEntry' || row.type === 'summary')
  const vn = data.visualNovel!
  const states = new Map(vn.states.map(state => [key(state), state]))
  const openings = new Map(vn.frames.filter(frame => 'entries' in frame).map(frame => [frame.id, frame]))
  const turns = group(vn.turns, key)
  const shots = group(vn.shots, key)
  const results = new Map(vn.results.map(result => [result.headTurnId, result]))

  function snapshot(selected = scenes) {
    const sessions = new Map<string, PlaySession>()
    for (const scene of selected) {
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
    return { book, world, scenes: selected, rows, sessions }
  }

  async function branch(sceneId: string, drafts: string[]) {
    if (scenes[drafts.length]?.id !== sceneId) return
    const selected = scenes.slice()
    for (const [index, id] of drafts.entries()) {
      const scene = select(scenes[index], id)
      if (!scene) return
      selected[index] = scene
    }
    return resolveBookContinuity(snapshot(selected), undefined, sceneId)
  }

  return { scenes, snapshot, branch }
}

// Older v5 backups have only a digest. Try the original sequence and single
// promotions, with a fixed work bound. Never enumerate combinations of drafts.
function* legacySelections(scenes: StructuralEntity[]) {
  yield scenes.map(() => 'original')
  const choices = scenes.map(scene => readDrafts(scene) ?? [])
  const main = choices.map(drafts => drafts[0]?.id ?? '')
  let remaining = 16
  for (let i = choices.length - 1; i >= 0; i--) {
    for (const other of choices[i].slice(1)) {
      if (!remaining--) return
      const selection = main.slice()
      selection[i] = other.id
      yield selection
    }
  }
}

export function hasVisualNovelContinuity(data: BookArchiveData) {
  return data.visualNovel?.frames.some(frame => frame.continuityRevision)
    || data.visualNovel?.results.some(result => result.reviewedRevision)
}

export async function rebaseVisualNovelArchive(source: BookArchiveData, copy: BookArchiveData, live?: BookContinuity) {
  const original = source.visualNovel
  const target = copy.visualNovel
  if (!original || !target || !hasVisualNovelContinuity(source)) return
  const from = archiveReader(source, live?.world)
  const to = archiveReader(copy)
  const current = live ?? await resolveBookContinuity(from.snapshot())
  const players = new Map(original.states.map(state => [state.contextId, state.playerEntryId]))
  const nextPlayers = new Map(target.states.map(state => [state.contextId, state.playerEntryId]))
  // A review can approve a previously unverifiable opening. Verify and
  // remap that decision independently, without changing the saved history.
  const approvals = new Map(original.results.map((result, index) => {
    const next = target.results[index]
    delete next.reviewedRevision
    return [key(result), { revision: result.reviewedRevision, next }] as const
  }))
  const openings = original.frames.flatMap((frame, i) => {
    const next = target.frames[i]
    // A detached World can coincidentally recreate older inputs. Begin with
    // no evidence and rebind only after verification in the source Book.
    delete next.continuityRevision
    if (!('entries' in frame) || !frame.inputRevision.startsWith('live-1:')) return []
    const player = players.get(frame.id)
    const nextPlayer = nextPlayers.get(next.id)
    if (!player || !nextPlayer) return []
    const records = []
    if (frame.continuityRevision) records.push({ frame, next, player, nextPlayer, approval: undefined })
    const approval = approvals.get(key(frame))
    if (approval?.revision) records.push({
      frame: { ...frame, continuityRevision: approval.revision }, next, player, nextPlayer, approval: approval.next,
    })
    return records
  })
  const byScene = group(openings, row => row.next.sceneId)
  const revisions = new Map<string, string>()
  // Rebind in outline order. Any earlier result needed by a private branch
  // has already been checked before we reconstruct that branch in the copy.
  await resolveBookContinuity(to.snapshot(), async (sceneId, revision) => {
    for (const { frame, next, player, nextPlayer, approval } of byScene.get(sceneId) ?? []) {
      let rebound: string | undefined
      const saved = frame.continuityRevision!
      if (saved === await current.revision(frame.sceneId, player, frame)) {
        rebound = await revision(sceneId, nextPlayer, next)
      } else {
        const index = from.scenes.findIndex(scene => scene.id === frame.sceneId)
        const drafts = revisionDrafts(saved)
        const candidates = drafts ? [drafts] : legacySelections(from.scenes.slice(0, index))
        for (const selection of candidates) {
          const prior = await from.branch(frame.sceneId, selection)
          if (!prior || saved !== await prior.revision(frame.sceneId, player, frame)) continue
          const restored = await to.branch(sceneId, selection)
          if (restored) rebound = await restored.revision(sceneId, nextPlayer, next)
          break
        }
      }
      if (!rebound) continue
      if (approval) approval.reviewedRevision = rebound
      else {
        next.continuityRevision = rebound
        revisions.set(next.id, rebound)
      }
    }
  })
  for (const frame of target.frames) {
    if (!('openingId' in frame)) continue
    const signature = revisions.get(frame.openingId)
    if (signature) frame.continuityRevision = signature
  }
}
