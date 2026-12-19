import Dexie from 'dexie'
import { database, getBook, type ArcEntity, type CodexEntryEntity, type SummaryEntity } from '../../data/persistence.ts'
import { loadPlay, readPlay, type PlaySession } from '../../data/visual-novel-read.ts'
import { playTables } from '../../data/visual-novel-tables.ts'
import { textFingerprint } from '../../shared/text-fingerprint.ts'
import { resolveTimelineEntities, timelineScenes, type TimelineWorld } from '../codex/codex-timeline.ts'
import { readTimelineWorld } from '../codex/codex-timeline-service.ts'
import { proseText } from '../editor/document-projection.ts'
import type { ContextFrame, SceneResult } from '../interactive-story/types.ts'
import { entityAvailableInBook } from '../worlds/world-service.ts'
import { resolveSceneWriting } from '../writing/scene-writing.ts'
import { applyContinuity, publishedResult } from './continuity-lore.ts'
import { encodeRevision, legacyProgressionsMatch, openingLore } from './continuity-revision.ts'
import { readDrafts, sceneDraftKey, type DraftKey, type PublicTranscript } from './drafts.ts'
import { isPlayableMain } from './scene-format.ts'
import { mapPublicTranscript } from './transcript.ts'

export type BookContinuity = {
  bookId: string
  world: TimelineWorld
  review: Set<string>
  gaps: Set<string>
  sources: SceneResult[]
  transcripts: Map<string, PublicTranscript>
  previousPlayer: (sceneId: string) => string | undefined
  revision: (sceneId: string, playerId: string, saved?: ContextFrame) => Promise<string>
}

function fingerprint(input: unknown) {
  const digest = textFingerprint(JSON.stringify(input))
  // A generated player is checked under the same lock as its turn write.
  return Dexie.currentTransaction ? Dexie.waitFor(digest) : digest
}

async function snapshot(bookId: string) {
  const db: Dexie = await database()
  const entities = db.table<ArcEntity>('entities')
  return db.transaction('r', [entities, ...playTables(db)], async () => {
    const world = await readTimelineWorld(bookId)
    const book = world.books.find(row => row.id === bookId)!
    const scenes = timelineScenes(world, bookId)
    const ids = book.worldId ? [bookId, book.worldId] : [bookId]
    const rows = await entities.where('bookId').anyOf(ids)
      .filter(row => (row.type === 'codexEntry' || row.type === 'summary') && entityAvailableInBook(row, book)).toArray()
    const sessions = new Map<string, PlaySession>()
    for (const scene of scenes) {
      const main = readDrafts(scene)?.[0]
      if (main?.format !== 'visualNovel') continue
      try {
        const { session } = await loadPlay(db, sceneDraftKey(scene, main.id), true)
        sessions.set(scene.id, session)
      } catch {
        // A broken recording is a gap. Do not select a different draft.
      }
    }
    return { world, book, scenes, rows, sessions }
  })
}

async function needsReview(play: PlaySession, revision: BookContinuity['revision']) {
  const opening = play.story?.opening
  if (!opening || !opening.inputRevision.startsWith('live-1:')) return false
  // Approval belongs to the selected finished head. Deleting its turns
  // restores the original opening check, including the locked restart guard.
  const saved = play.result?.reviewedRevision
    ? { ...opening, continuityRevision: play.result.reviewedRevision } : opening
  return !saved.continuityRevision || !play.state.playerEntryId
    || saved.continuityRevision !== await revision(saved.sceneId, play.state.playerEntryId, saved)
}

/** One forward pass over the selected drafts. No prompt construction, model
 * calls, writes to the Codex or recursive requests for later Book context. */
export async function readBookContinuity(bookId: string): Promise<BookContinuity> {
  return resolveBookContinuity(await snapshot(bookId))
}

// Archive import resolves the same prefix without installing temporary rows.
// Rebind verified opening signatures just before evaluating their scene so
// the following scenes see the newly selected, eligible predecessors.
export async function resolveBookContinuity(
  { book, world, scenes, rows, sessions }: Awaited<ReturnType<typeof snapshot>>,
  beforeScene?: (sceneId: string, revision: BookContinuity['revision']) => Promise<void>,
  stopBefore?: string,
): Promise<BookContinuity> {
  const bookId = book.id
  const sources: SceneResult[] = []
  const transcripts = new Map<string, PublicTranscript>()
  const gaps = new Set<string>()
  const review = new Set<string>()
  const authored = rows.filter((row): row is CodexEntryEntity => row.type === 'codexEntry')
  const summaries = new Map(rows.filter((row): row is SummaryEntity => row.type === 'summary')
    .map(row => [row.sourceEntityId, row]))
  const rank = new Map(scenes.map((scene, index) => [scene.id, index]))
  const predecessors: unknown[] = []
  const selected: string[] = []
  const previous = new Map<string, string>()
  let lastPlayer: string | undefined

  // A chapter or act summary can stand in for all its earlier scenes. Only
  // count it after its last scene. Aggregates with a playable descendant
  // are already suppressed by the public Book reader.
  const parents = new Map(world.outline.map(row => [row.id, row.parentId]))
  const end = new Map<string, number>()
  const mixed = new Set<string>()
  for (const [index, scene] of scenes.entries()) {
    for (const id of [scene.parentId, parents.get(scene.parentId)]) {
      if (!id || id === bookId) continue
      end.set(id, index)
      if (isPlayableMain(scene)) mixed.add(id)
    }
  }
  const aggregates = [...end].flatMap(([id, last]) => {
    const row = summaries.get(id)
    return row?.content.trim() && !mixed.has(id)
      ? [{ last, id, title: row.title, content: proseText(row.content) }] : []
  })

  async function revision(sceneId: string, playerId: string, saved?: ContextFrame) {
    const index = rank.get(sceneId)
    if (index === undefined) throw new Error('This scene has no position in the Book.')
    const scene = scenes[index]
    const cutoff = { bookId, sceneId }
    const entries = resolveTimelineEntities(authored, cutoff, world) as CodexEntryEntity[]
    const prior = sources.filter(result => rank.get(result.sceneId)! < index)
    // Use the same checkpoint and progression projection as the live prompt.
    const effective = applyContinuity(entries, cutoff, world, prior, authored) as CodexEntryEntity[]
    const legacy = saved?.continuityRevision && !saved.continuityRevision.startsWith('v2:')
    if (legacy && !legacyProgressionsMatch(saved, effective, prior)) return ''
    // Only entries in the saved opening can invalidate its lore. Compare
    // after resolving trigger conflicts so a newly shadowed original entry
    // still counts as a removal. A new playthrough uses the full roster.
    const original = saved && new Set(Object.values(saved.referenceMap).flatMap(ref => ref.kind === 'codex' ? [ref.entryId] : []))
    const lore = openingLore(legacy ? entries : effective, playerId).filter(([id]) => !original || original.has(id!))
    const writing = resolveSceneWriting({
      pov: book.pointOfView, tense: book.tense, style: book.writingStyle, language: book.language,
    }, scene)
    // Only the prefix counts. An alternate, an image job or a cursor update
    // must not change an earlier opening. Restoring the same facts is reversible.
    const digest = await fingerprint({
      bookId, worldId: book.worldId, title: book.title, genre: book.genre, overview: book.overview,
      sceneId, name: scene.title, plan: scene.planDescription, cast: scene.planCharacterIds,
      narration: Object.values(writing).map(field => field.value), playerId, lore,
      before: predecessors.slice(0, index), summaries: aggregates.filter(group => group.last < index),
    })
    return legacy ? digest : encodeRevision(digest, selected.slice(0, index))
  }

  for (const scene of scenes) {
    if (scene.id === stopBefore) break
    if (beforeScene) await beforeScene(scene.id, revision)
    const main = readDrafts(scene)?.[0]
    selected.push(main?.id ?? '')
    if (lastPlayer) previous.set(scene.id, lastPlayer)
    const identity = [scene.id, scene.parentId, main?.id, scene.title]
    if (main?.format !== 'visualNovel') {
      const summary = summaries.get(scene.id)
      predecessors.push([...identity, 'prose', proseText(main?.content ?? ''),
        summary && (summary.summarizedSourceRevision ?? 0) >= scene.updatedAt ? summary.content : null])
      continue
    }
    const key = sceneDraftKey(scene, main.id)
    const play = sessions.get(scene.id)
    lastPlayer = play?.state.playerLocked ? play.state.playerEntryId ?? undefined : undefined
    const unavailable = { ...key, status: 'unavailable' } as const
    let transcript: PublicTranscript = unavailable
    if (play) {
      if (await needsReview(play, revision)) review.add(scene.id)
      else transcript = mapPublicTranscript(key, play)
    }
    transcripts.set(scene.id, transcript)
    if (transcript.status === 'ready' && play?.result) {
      const result = play.result
      sources.push(publishedResult(result, play.state))
      // The selected head distinguishes two outcomes with identical summaries.
      predecessors.push([...identity, 'play', result.headTurnId, result.inputRevision, result.summary])
    } else {
      if (!review.has(scene.id)) gaps.add(scene.id)
      predecessors.push([...identity, transcript.status])
    }
  }
  return { bookId, world, sources, transcripts, gaps, review, revision, previousPlayer: id => previous.get(id) }
}

async function reviewNotice(play: PlaySession, current: BookContinuity) {
  const { contextId, sceneId, playerEntryId } = play.state
  const opening = play.story?.opening
  const revision = await current.revision(sceneId, playerEntryId ?? '', opening && { ...opening, continuityRevision: undefined })
  return { revision, noticeId: await fingerprint([contextId, revision]) }
}

// Check before spending credits, then recheck inside the final write. An
// edit elsewhere can change the Book without changing this draft's head.
export async function reviewedEnding(play: PlaySession, noticeId: string) {
  const { state, story, result } = play
  if (!story || !result || !story.opening.inputRevision.startsWith('live-1:')
    || mapPublicTranscript(state, play).status !== 'ready') {
    throw new Error('Review requires a finished Live AI scene with a saved ending.')
  }
  const current = await readBookContinuity(state.bookId)
  const notice = await reviewNotice(play, current)
  if (notice.noticeId !== noticeId || !await needsReview(play, current.revision)) {
    throw new Error('The Book changed during review. Check the latest changes and try again.')
  }
  return { story, result, revision: notice.revision }
}

export async function draftContinuity(key: DraftKey) {
  const current = await readBookContinuity(key.bookId)
  const scenes = timelineScenes(current.world, key.bookId)
  const index = scenes.findIndex(scene => scene.id === key.sceneId)
  if (index < 0) throw new Error('This scene has no position in the Book.')
  const missing = scenes.slice(0, index).filter(row => current.gaps.has(row.id) || current.review.has(row.id))
  const gaps = missing.length
  // Identify the earliest gap first, since it can invalidate later openings.
  const first = missing[0]
  const firstGap = first && {
    title: first.title,
    number: scenes.filter(row => row.parentId === first.parentId).findIndex(row => row.id === first.id) + 1,
    chapter: current.world.outline.find(row => row.id === first.parentId)?.title,
    status: current.review.has(first.id) ? 'needs review' : current.transcripts.get(first.id)?.status,
  }
  const main = current.transcripts.get(key.sceneId)?.draftId === key.draftId
  if (main && !current.review.has(key.sceneId)) return { review: false, gaps, firstGap, main, staleRestart: false, noticeId: undefined }
  const play = await readPlay(key)
  const review = main || await needsReview(play, current.revision)
  // Use today's full projection even for legacy openings with no comparable
  // revision. More turns, cursor moves and image jobs keep the same notice.
  const noticeId = review ? (await reviewNotice(play, current)).noticeId : undefined
  return { review, gaps, firstGap, main, noticeId, staleRestart: review && play.state.headTurnId === null && play.state.playerLocked }
}

/** Overlay only eligible results on the caller's visible rows. World workspaces
 * never receive Book consequences. Callers with a cutoff pass their original
 * rows too, so authored checkpoints can reset the effective state. */
export async function projectBookLore(
  rows: ArcEntity[], bookId: string, sceneId?: string | null, originals: ArcEntity[] = rows, snapshot?: BookContinuity,
): Promise<ArcEntity[]> {
  if ((await getBook(bookId))?.type !== 'book') return rows
  const current = snapshot?.bookId === bookId ? snapshot : await readBookContinuity(bookId)
  return applyContinuity(rows, { bookId, sceneId }, current.world, current.sources, originals)
}
