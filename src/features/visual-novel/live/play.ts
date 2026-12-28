import { commitTurn, readMemoryFrames, readPlay } from '../../../data/visual-novel.ts'
import type { PlayState } from '../../interactive-story/types.ts'
import { draftContinuity } from '../../scene-drafts/continuity.ts'
import { readNovelProfiles, resolveVisualNovelSettings } from '../../settings/visual-novel-profiles.ts'
import { bookMomentModels } from '../media/moment.ts'
import { prepareTurn, readSceneSetup, type TurnAction } from '../session.ts'
import { resolveVisualNovelSetup } from '../setup/setup.ts'
import { createLiveOpening, withMomentDirections } from './prompt.ts'
import { readLiveContext } from './story-context.ts'
import { parseTurn } from './protocol.ts'
import { prepareMemory } from './memory.ts'
import type { TurnDetails } from './provider.ts'
import { liveClient, withPlayRequest, type LiveClient, type TurnStatus } from './operation.ts'

function manualIllustrationsAvailable(selections: Parameters<typeof bookMomentModels>[0]) {
  try {
    return bookMomentModels(selections).length > 0
  } catch {
    // Conflicting media profiles must not prevent a text turn.
    return false
  }
}

/** One explicit intent. Any new context frame is committed with its turn. */
export function playLiveTurn(
  expected: PlayState, action: TurnAction, signal: AbortSignal, approved: string | LiveClient,
  onStatus?: (status: TurnStatus) => void, onDetails?: (details: TurnDetails) => void,
) {
  return withPlayRequest(expected, async () => {
    signal.throwIfAborted()
    const { state, story } = await readPlay(expected, { expected })
    if (story && !story.opening.inputRevision.startsWith('live-1:')) {
      throw new Error('Start a new draft for live generation.')
    }
    // Deletion keeps the frozen opening and player lock. Check the actual
    // stored inputs again here, even if a different tab changed setup.
    if (story && !state.headTurnId && (await draftContinuity(state)).staleRestart) {
      throw new Error('The saved opening has changed. Restore the original Book inputs or start a new draft before generating.')
    }
    const opening = story ?? await createLiveOpening(state)
    const request = prepareTurn(opening, action)
    const { context, continuity } = await readLiveContext(state, request.memory.turns)
    const setup = await readSceneSetup(state, undefined, continuity)
    const { selected, missingOverview } = resolveVisualNovelSetup({
      ...setup, playerEntryId: state.playerEntryId, playerLocked: state.playerLocked,
    })
    if (missingOverview) throw new Error('Add a Book Overview before generating a turn.')
    if (!selected) throw new Error('The selected character is unavailable in this scene.')

    signal.throwIfAborted()
    const [client, frames, profiles] = await Promise.all([
      liveClient(state, signal, approved, 'memory', onStatus, onDetails),
      story ? readMemoryFrames(state) : [],
      readNovelProfiles(state.bookId),
    ])
    const preferences = resolveVisualNovelSettings(profiles)
    const illustrationMode = preferences.automaticIllustrations ? preferences.illustrationMode ?? 'cinematic' : undefined
    const manual = !illustrationMode && manualIllustrationsAvailable(profiles.selections)
    const { messages, frame } = await prepareMemory(opening, request, frames, client.fits, client.summarize, {
      ...preferences, storyContext: context,
    }, client.summaryFits)
    const { raw, cachedTokens, details } = await client.generate(manual ? withMomentDirections(messages, client.fits) : messages)
    const candidate = parseTurn(raw, opening, request, illustrationMode)
    const saved = await commitTurn(state, opening, request, crypto.randomUUID(), candidate, signal, {
      frame, illustrationFrequency: preferences.illustrationFrequency, illustrationMode,
    })
    return { saved, cachedTokens, details }
  })
}
