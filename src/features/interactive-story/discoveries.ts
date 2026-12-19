import type { PlayState, StoryFacts } from './types.ts'

// Local IDs are unique on the selected path. Alternatives may reuse an ID,
// so the introducing turn must match as well.
export function discoveryChoices(state: PlayState) {
  return new Map(state.discoveryChoices?.map(choice => [choice.localId, choice]))
}

type Discovery = StoryFacts['discoveries'][number]

export function applyDiscoveryChoice(item: Discovery, choices: ReturnType<typeof discoveryChoices>): Discovery {
  const choice = choices.get(item.localId)
  if (!choice || choice.sourceTurnId !== item.sourceTurnId) return item
  const { title, description, appearance } = choice
  const updated = { ...item, title: title ?? item.title, description: description ?? item.description }
  if (appearance === '') delete updated.appearance
  else if (appearance !== undefined) updated.appearance = appearance
  // The protocol fills a missing appearance with the original description.
  else if (item.appearance === item.description) updated.appearance = updated.description
  return updated
}
