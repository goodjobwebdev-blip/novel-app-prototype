import { commitTurn, type PlaySession } from '../../data/visual-novel'
import { scriptedScene } from '../interactive-story/scripted'
import { prepareTurn, type readSceneSetup, type TurnAction } from './session'
import { resolveVisualNovelSetup } from './setup/setup'

export const exampleReply = 'I work as a detective.'
export function playDemoTurn(session: PlaySession, input: Awaited<ReturnType<typeof readSceneSetup>>, action: TurnAction) {
  const { state, story } = session
  const { playerEntryId, playerLocked } = state
  const { selected, options, draft, missingOverview } = resolveVisualNovelSetup({ ...input, playerEntryId, playerLocked })
  if (missingOverview) throw new Error('Add a Book Overview in Book settings to continue.')
  if (!selected) throw new Error('The selected character is unavailable in this scene.')

  // Keep the original guest across reloads, changed picker order and a restart after deletion.
  const savedFriend = story?.opening.referenceMap.friend
  const friend = savedFriend?.kind === 'codex'
    ? options.find(row => row.value === savedFriend.entryId)
    : !story ? options.find(row => row.value !== selected.value) : undefined
  if (savedFriend && !friend) throw new Error('The other character is unavailable. Restore their Codex entry or start a new draft.')

  const rewrite = action.kind === 'regenerate'
  const detective = action.kind === 'respond' && 'text' in action && action.text === exampleReply
  const answered = rewrite
    ? story?.turns.find(turn => turn.id === state.headTurnId)?.action.kind === 'respond'
    : action.kind === 'respond'
  const demo = scriptedScene(draft, selected.value,
    friend ? { name: friend.title, entryId: friend.value } : { name: 'An old friend' }, { detective, rewrite, answered })
  demo.story.state.revision = state.revision
  const opening = story ?? demo.story
  const request = prepareTurn(opening, action)
  if (request.memory.turns.length > 1) throw new Error('The scripted demo ends after two turns.')
  const candidate = request.action.kind === 'start' ? demo.first : rewrite ? demo.alternate : demo.second
  return commitTurn(state, opening, request, crypto.randomUUID(), candidate)
}
