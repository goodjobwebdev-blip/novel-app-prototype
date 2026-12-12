import { getBookContextSettings, listEntitiesByBook, type CodexEntryEntity, type StructuralEntity } from '../../data/persistence'
import { availablePlanCharacters, buildBookPlan } from '../book-plan/book-plan'
import { automaticCodexCandidates } from '../codex/codex-trigger-service'
import { resolveCodexState, timelineScenes } from '../codex/codex-timeline'
import { readTimelineWorld } from '../codex/codex-timeline-service'
import { projectProse, proseText } from '../editor/document-projection'
import { entityAvailableInBook } from '../worlds/world-service'
import type { QuickToolCapture } from '../writing/quick-tools'
import { resolveSceneWriting, sceneWritingValues } from '../writing/scene-writing'
import { detectVoiceDialogue, type VoiceDialogue, type VoiceSpeaker } from './dialogue'
import { voiceSource } from './review'

export type VoiceTarget = VoiceDialogue & { speakerId: string; previousAlternative?: string }

async function readScene(capture: QuickToolCapture) {
  const { bookId, document } = capture
  if (document.type !== 'scene' || document.bookId !== bookId || Number(document.archivedAt) > 0) {
    throw new Error('Choose a manuscript scene in this Book.')
  }
  const [world, entries] = await Promise.all([readTimelineWorld(bookId), listEntitiesByBook(bookId, 'codexEntry')])
  const owner = world.books.find(book => book.id === bookId)
  const scenes = timelineScenes(world, bookId)
  const index = scenes.findIndex(scene => scene.id === document.id)
  if (index < 0 || !entityAvailableInBook(scenes[index], owner) || Number(scenes[index].archivedAt) > 0) {
    throw new Error('This scene is no longer available in this Book.')
  }
  const visible = entries.filter((entry): entry is CodexEntryEntity =>
    entry.type === 'codexEntry' && entry.codexStatus !== 'draft' && entityAvailableInBook(entry, owner))
  const characters = availablePlanCharacters(visible)
  const automatic = new Set(automaticCodexCandidates(visible).map(entry => entry.id))
  const speakers: VoiceSpeaker[] = characters.map(({ id, title, autoIncludeTriggers }) =>
    ({ id, title, autoIncludeTriggers: automatic.has(id) ? autoIncludeTriggers : undefined }))
  return { world, scenes, index, visible, characters, speakers }
}

export async function listVoiceSpeakers(capture: QuickToolCapture) {
  const { world, scenes, index, visible, speakers } = await readScene(capture)
  // Use the live draft and the same manual, dismissed and trigger associations as Book Plan.
  const outline = world.outline.filter((row): row is StructuralEntity =>
    row.bookId === capture.bookId && (row.type === 'chapter' || row.type === 'act'))
  outline.push({ ...scenes[index], content: capture.snapshot.document })
  const plan = buildBookPlan(capture.bookId, outline, visible).flatMap(chapter => chapter.scenes)
  return { speakers, sceneCharacterIds: plan.flatMap(scene => scene.characters.map(item => item.entry.id)) }
}

function excerpt(value: string, limit: number) {
  return value.length > limit ? value.slice(0, limit - 1) + '…' : value
}

export async function voiceContext(capture: QuickToolCapture, targets: VoiceTarget[]) {
  const { world, scenes, index, characters, speakers } = await readScene(capture)
  const { bookId, document, snapshot } = capture
  const projection = projectProse(snapshot.document)
  const { previousScenesForCodexTriggers } = await getBookContextSettings(bookId)
  const cutoff = { bookId, sceneId: document.id }
  const selected = new Set(targets.map(line => line.speakerId))
  const profiles = new Map(characters.filter(entry => selected.has(entry.id)).map(entry => {
    const state = resolveCodexState(entry, cutoff, world, 'strict')
    const profile = entry.preferSummaryForContext && state.summary ? proseText(state.summary) : state.content
    return [entry.id, { name: entry.title, profile, voice: state.voiceProfile }] as const
  }))
  if (profiles.size !== selected.size) throw new Error('A speaker is no longer available. Choose an active character from this Book.')

  // Only actual speech tags supply examples. A scene association alone is too weak.
  // Never send the saved main draft in place of live prose or include a later scene.
  const recent = new Map<string, string[]>()
  function remember(line: VoiceDialogue) {
    if (line.attribution !== 'tag' || !line.speakerId || !selected.has(line.speakerId)) return
    const last = recent.get(line.speakerId) ?? []
    recent.set(line.speakerId, [...last.slice(-1), excerpt(line.text, 240)])
  }
  const lookback = Math.min(8, previousScenesForCodexTriggers)
  for (const scene of scenes.slice(Math.max(0, index - lookback), index)) {
    if (Number(scene.archivedAt) > 0) continue
    detectVoiceDialogue(voiceSource(proseText(scene.content ?? '')), speakers).forEach(remember)
  }
  const prose = voiceSource(projection.text)
  const current = detectVoiceDialogue(prose, speakers)
  // Scan once in manuscript order, preserving the caller's order for result ids.
  const examples = new Map<VoiceTarget, string[]>()
  let cursor = 0
  for (const target of [...targets].sort((a, b) => a.from - b.from)) {
    const start = projection.sourceToProse(target.from)
    while (cursor < current.length && current[cursor].to <= start) remember(current[cursor++])
    examples.set(target, recent.get(target.speakerId) ?? [])
  }
  const writing = resolveSceneWriting(capture.book, sceneWritingValues(document))
  const lines = targets.map(target => {
    const { from, to, text, speakerId, previousAlternative } = target
    const start = projection.sourceToProse(from), end = projection.sourceToProse(to)
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > snapshot.document.length ||
        !text.trim() || snapshot.document.slice(from, to) !== text || prose.slice(start, end) !== text) {
      throw new Error('This dialogue changed or crosses private material. Select it again.')
    }
    return {
      speakerId, text, earlier: examples.get(target)!,
      before: prose.slice(Math.max(0, start - 480), start),
      after: prose.slice(end, end + 180).split('\n', 1)[0],
      avoid: previousAlternative ? excerpt(proseText(previousAlternative), 400) : undefined,
    }
  })

  // Deduplicate profiles within each request and keep database identifiers out of messages.
  return (offset: number, count: number, compact: boolean) => {
    const batch = lines.slice(offset, offset + count)
    const ids = [...new Set(batch.map(item => item.speakerId))]
    return {
      language: excerpt(writing.language.value, 80),
      style: excerpt(writing.style.value, 180),
      speakers: ids.map((id, i) => {
        const { name, profile, voice } = profiles.get(id)!
        return {
          speaker: i + 1, name: excerpt(name, 100), profile: excerpt(profile, compact ? 500 : 2200),
          voice: Object.fromEntries(Object.entries(voice ?? {}).map(([key, value]) => [key, excerpt(value, compact ? 100 : 400)])),
        }
      }),
      lines: batch.map(({ speakerId, before, after, earlier, ...item }, i) => ({
        id: i + 1, speaker: ids.indexOf(speakerId) + 1, ...item,
        earlier: compact ? earlier.slice(-1) : earlier,
        before: compact ? before.slice(-160) : before,
        after: compact ? after.slice(0, 80) : after,
      })),
    }
  }
}
