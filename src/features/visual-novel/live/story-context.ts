import { getBookContextSettings, type BookContextSettings } from '../../../data/persistence.ts'
import { readPlay } from '../../../data/visual-novel.ts'
import { buildContextValues, type PreparedContextValues } from '../../../shared/context/context-service.ts'
import { replay, type DraftKey, type Story, type TurnRecord } from '../../interactive-story/index.ts'
import { readBookContinuity } from '../../scene-drafts/continuity.ts'

type History = Pick<TurnRecord, 'action' | 'elements'>[]

// Trigger matching and the empty-scene rule use the accepted parent path.
// Structured replies already have a rendered line. Never scan raw parts,
// Guide directions, shots, discarded turns or another draft of this scene.
function transcript(turns: History) {
  return turns.flatMap(({ action, elements }) => [
    ...(action.kind === 'respond' && 'text' in action ? [action.text] : []),
    ...elements.map(({ speaker, speakerLabel, text }) => speaker === 'narrator' ? text : speakerLabel + ': ' + text),
  ]).join('\n')
}

export async function readLiveContext(
  { bookId, sceneId }: DraftKey, turns: History, settings?: BookContextSettings,
) {
  const [continuity, contextSettings] = await Promise.all([
    readBookContinuity(bookId), settings ?? getBookContextSettings(bookId),
  ])
  const context = await buildContextValues({
    type: 'scene', bookId, currentSceneId: sceneId, currentDocumentId: sceneId, continuity,
    // Always use this playthrough as the live draft, even when it is main.
    alternateDraft: true, currentSceneText: transcript(turns), contextSettings, profile: contextSettings.profiles.scene,
  })
  if (context.currentSceneId !== sceneId) throw new Error('This scene has no position in the Book.')
  return { context, continuity }
}

export async function previewLiveContext(key: DraftKey, settings: BookContextSettings) {
  const { story } = await readPlay(key)
  return (await readLiveContext(key, story ? replay(story).history : [], settings)).context
}

type OpeningLore = { alias: string; title: string; loreType: string; description?: string }

// Overlay only the outgoing copy. Saved openings, recaps and their aliases
// remain usable across settings changes, including in older playthroughs.
export function withStoryContext(data: { lore: OpeningLore[] }, story: Story, context: PreparedContextValues) {
  const represented = new Set(context.codexRepresentations.map(item => item.entryId))
  const required = new Set(story.opening.initialSituation.present.flatMap(ref => ref.kind === 'codex' ? [ref.entryId] : []))
  for (const entry of context.temporalCodex ?? []) {
    if (entry.vnProgressed || entry.vnDiscovery) required.add(entry.id)
  }
  const lore = data.lore.map(item => {
    const ref = story.opening.referenceMap[item.alias]
    // Keep aliases available for entrances and calls. Story supplies the
    // selected/triggered body (or its preferred summary) exactly once.
    if (ref?.kind === 'codex' && required.has(ref.entryId) && !represented.has(ref.entryId)) return item
    return { alias: item.alias, title: item.title, loreType: item.loreType }
  })
  return {
    ...data, lore,
    priorSummaries: context.storySoFarSources?.map(({ title, content }) => ({ title, content })) ?? [],
    previousScene: context.previousSceneText ? { title: context.previousSceneTitle, text: context.previousSceneText } : undefined,
    additionalContext: context.additionalContext || undefined,
  }
}
