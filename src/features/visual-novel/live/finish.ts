import { commitLiveResult, keepEnding, readPlay } from '../../../data/visual-novel.ts'
import type { PlayState } from '../../interactive-story/types.ts'
import { liveClient, withPlayRequest, type LiveClient } from './operation.ts'
import { reviewedEnding } from '../../scene-drafts/continuity.ts'
import { summarizeScene } from './summary.ts'

export function finishLiveScene(expected: PlayState, signal: AbortSignal, approved: string | LiveClient) {
  return withPlayRequest(expected, async () => {
    signal.throwIfAborted()
    const { state, story } = await readPlay(expected, { expected })
    if (!story) throw new Error('Play a turn before finishing the scene.')
    const client = await liveClient(state, signal, approved, 'finish')
    const summary = await summarizeScene(story, client.summaryFits, client.summarize)
    return commitLiveResult(state, summary, signal)
  })
}

export function regenerateEndingSummary(
  expected: PlayState, noticeId: string, signal: AbortSignal, approved: string | LiveClient,
) {
  return withPlayRequest(expected, async () => {
    signal.throwIfAborted()
    const play = await readPlay(expected, { expected })
    const { story } = await reviewedEnding(play, noticeId)
    const client = await liveClient(expected, signal, approved, 'finish')
    const summary = await summarizeScene(story, client.summaryFits, client.summarize, 'review')
    return keepEnding(expected, noticeId, { summary, signal })
  })
}
