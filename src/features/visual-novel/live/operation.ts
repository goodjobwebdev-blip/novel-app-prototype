import { readPlay } from '../../../data/visual-novel.ts'
import type { ContextFrame, PlayState } from '../../interactive-story/types.ts'
import { liveBudget, requestLiveJson, requestNarrativeJson, type TurnDetails } from './provider.ts'

type Messages = ContextFrame['orderedMessages']
export type LiveClient = {
  fits: (messages: Messages) => boolean
  summaryFits?: (messages: Messages) => boolean
  summarize: (messages: Messages) => Promise<string>
  generate: (messages: Messages) => ReturnType<typeof requestLiveJson>
}
export type TurnStatus = 'waiting' | 'generating' | 'summarizing'

const running = new Set<string>()
const busy = 'A request is already in progress for this draft. Wait for it to finish.'

// Never queue a second paid intent behind the first one. A Web Lock spans
// tabs, releases on navigation and needs no persisted "pending" state.
export async function withPlayRequest<T>(state: PlayState, work: () => Promise<T>): Promise<T> {
  const name = 'arc-vn:' + JSON.stringify([state.bookId, state.sceneId, state.draftId])
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request(name, { ifAvailable: true }, async lock => {
      if (!lock) throw new Error(busy)
      return work()
    })
  }
  if (running.has(name)) throw new Error(busy)
  running.add(name)
  try {
    return await work()
  } finally {
    running.delete(name)
  }
}

export async function liveClient(
  expected: PlayState, signal: AbortSignal, approved: string | LiveClient, purpose: 'memory' | 'finish',
  onStatus?: (status: TurnStatus) => void, onDetails?: (details: TurnDetails) => void,
): Promise<Required<LiveClient>> {
  const { bookId } = expected
  const client = typeof approved === 'string' ? {
    ...await liveBudget(bookId, approved),
    summarize: (messages: Messages) => requestNarrativeJson(bookId, messages, signal, approved, purpose),
    generate: (messages: Messages) => requestLiveJson(bookId, messages, signal, approved, () => onStatus?.('generating'), onDetails),
  } : approved
  // The original action covers the turn or first ending summary. Each extra
  // NovelAI recap needs its own explicit user action before sending.
  let summaryRequested = false
  // The head can change between summary batches, e.g. a deletion in another
  // tab. Recheck before each send, then again inside the final transaction.
  async function send<T>(request: () => Promise<T>) {
    signal.throwIfAborted()
    await readPlay(expected, { expected })
    signal.throwIfAborted()
    const result = await request()
    signal.throwIfAborted()
    return result
  }
  return {
    fits: client.fits,
    summaryFits: client.summaryFits ?? client.fits,
    summarize: messages => send(() => {
      if ('provider' in client && client.provider === 'novelai' && (purpose === 'memory' || summaryRequested)) {
        const reason = purpose === 'memory' ? 'This turn needs a recap of earlier events.' : 'The scene summary needs another part.'
        if (!window.confirm(reason + ' Send one additional summary request to NovelAI?')) {
          throw new Error('NovelAI summary cancelled.')
        }
      }
      summaryRequested = true
      onStatus?.('summarizing')
      return client.summarize(messages)
    }),
    generate: messages => send(() => {
      onStatus?.('waiting')
      return client.generate(messages)
    }),
  }
}
