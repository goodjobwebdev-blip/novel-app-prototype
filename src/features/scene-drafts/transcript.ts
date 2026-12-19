import type { PlaySession } from '../../data/visual-novel-read.ts'
import { replay } from '../interactive-story/engine.ts'
import type { DraftKey, PublicTranscript, TranscriptLine } from './drafts.ts'

function matches(key: DraftKey, row: DraftKey) {
  return row.bookId === key.bookId && row.sceneId === key.sceneId && row.draftId === key.draftId
}

// replay validates ancestry and cursor position, then selects the visible path.
// Whitelist fields a second time here: even visible elements carry private shots.
export function mapPublicTranscript(key: DraftKey, { state, story, result }: PlaySession): PublicTranscript {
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
      if (action.kind === 'respond' && 'text' in action) lines.push({ kind: 'response', text: action.text })
      for (const { speaker, speakerLabel, text } of elements) {
        lines.push(speaker === 'narrator' ? { kind: 'narration', text } : { kind: 'dialogue', speakerLabel, text })
      }
    }
  } catch {
    return unavailable
  }
  return { ...key, status: 'ready', lines }
}
