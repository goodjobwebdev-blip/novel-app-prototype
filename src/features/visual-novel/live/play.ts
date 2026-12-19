import { commitTurn, readPlay } from '../../../data/visual-novel.ts'
import type { PlayState } from '../../interactive-story/types.ts'
import { prepareTurn, readSceneSetup, type TurnAction } from '../session.ts'
import { resolveVisualNovelSetup } from '../setup/setup.ts'
import { createLiveOpening, liveMessages } from './prompt.ts'
import { parseTurn } from './protocol.ts'
import { requestLiveJson } from './provider.ts'

/** One explicit intent, one provider response. The whole response must pass
 * before writing even the first line. Reading and resuming never call this. */
export async function playLiveTurn(
  expected: PlayState, action: TurnAction, signal: AbortSignal, send = requestLiveJson,
) {
  signal.throwIfAborted()
  const { state, story } = await readPlay(expected, { expected })
  if (story && !story.opening.inputRevision.startsWith('live-1:')) {
    throw new Error('Start a new draft for live generation.')
  }
  const opening = story ?? await createLiveOpening(state)
  const request = prepareTurn(opening, action)
  const setup = await readSceneSetup(state)
  const { selected, missingOverview } = resolveVisualNovelSetup({
    ...setup, playerEntryId: state.playerEntryId, playerLocked: state.playerLocked,
  })
  if (missingOverview) throw new Error('Add a Book Overview before generating a turn.')
  if (!selected) throw new Error('The selected character is unavailable in this scene.')

  signal.throwIfAborted()
  const { raw, cachedTokens } = await send(state.bookId, liveMessages(opening, request), signal)
  signal.throwIfAborted()
  const candidate = parseTurn(raw, opening, request)
  const saved = await commitTurn(state, opening, request, crypto.randomUUID(), candidate, signal)
  return { saved, cachedTokens }
}
