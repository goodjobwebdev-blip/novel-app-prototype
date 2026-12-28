import { getEntity, type CodexEntryEntity, type StructuralEntity } from '../../data/persistence'
import { textFingerprint } from '../../shared/text-fingerprint'
import { captureDiscussionPassage, type DiscussionPassage } from '../chat/discussion-passage'
import { automaticCodexCandidates, buildCodexMentionIndex, triggerMatchesText } from '../codex/codex-trigger-service'
import { resolveTimelineEntities } from '../codex/codex-timeline'
import { readTimelineWorld } from '../codex/codex-timeline-service'
import { proseText } from '../editor/document-projection'
import { readDrafts } from '../scene-drafts/drafts'
import { visibleEntries } from './codex-media'
import type { ImageWorkspaceState } from './ImageWorkspace'
import type { SceneTarget } from './media-catalog'
import type { StandaloneDraft } from './media-composer'
import { selectedMediaPrompt } from './media-prompt'

export type SceneChoices = {
  selection?: { from: number; to: number; fingerprint: string }
  included?: { id: string; fingerprint: string }[]
}

export function hasDraftWork(draft: StandaloneDraft) {
  return Boolean(draft.novelaiVibe || draft.novelaiReference || draft.novelaiSampling || draft.novelaiNegativePrompt || draft.seedOverride !== undefined || draft.explicitFraming ||
    draft.novelaiCharacters?.cards.length || draft.cast?.length || draft.preset || selectedMediaPrompt(draft) || draft.sources?.length || draft.enhancementGuidance ||
    draft.promptHistory?.length || draft.sceneTarget || draft.direction || draft.choices || draft.prompt || draft.enhancedPrompt ||
    draft.novelaiVariation || draft.recipe || draft.derive || draft.count || draft.seed !== undefined || draft.task && draft.task !== 'text-to-image')
}

export function parkDraft(draft: StandaloneDraft, others: StandaloneDraft[] = []) {
  // Reopening the exact same untouched selection needs only one recovery slot.
  if (!draft.sources?.length && draft.sceneTarget && others.some(row =>
    !row.sources?.length && JSON.stringify(row) === JSON.stringify(draft))) return others
  return draft.alias || hasDraftWork(draft) ? [draft, ...others] : others
}

// A selection lives once, as the editable prompt. The source bookmark contains
// only offsets and a revision. It never follows a matching string elsewhere.
export function prepareSceneDraft(state: ImageWorkspaceState, target: SceneTarget, passage?: DiscussionPassage, fingerprint?: string): ImageWorkspaceState {
  const selection = passage && fingerprint ? { from: passage.from, to: passage.to, fingerprint } : undefined
  return {
    ...state, tab: 'generate', fromGallery: !passage, parked: parkDraft(state.draft, state.parked),
    draft: {
      sceneTarget: { sceneId: target.sceneId, draftId: target.draftId }, sceneContext: { selection },
      prompt: passage ? 'Illustrate this moment in a single frame.\n\n' + passage.text : '',
      size: '1024x1024', alias: '', task: 'text-to-image', sources: [],
    },
  }
}

export function suggestedEntries(entries: CodexEntryEntity[], text: string, planned: string[]) {
  const eligible = automaticCodexCandidates(entries.filter(row => !row.vnDiscovery && !row.vnProgressed))
  const ids = new Set<string>()
  for (const term of buildCodexMentionIndex(eligible)) {
    if (triggerMatchesText(text, term.text)) for (const entry of term.entries) ids.add(entry.id)
  }
  for (const id of planned) ids.add(id)
  return eligible.filter(row => ids.has(row.id))
}

export type SceneSuggestion = {
  id: string; name: string; label: string; description: string; fingerprint: string
  artwork?: CodexEntryEntity
}

export async function sceneSuggestions(bookId: string, target: SceneTarget, selection?: SceneChoices['selection']) {
  const scene = await getEntity<StructuralEntity>(target.sceneId)
  const draft = scene?.type === 'scene' && scene.bookId === bookId && !scene.hiddenInBook
    ? readDrafts(scene)?.find(item => item.id === target.draftId && item.format !== 'visualNovel') : undefined
  if (!scene || !draft) throw new Error('This manuscript draft is unavailable. Unlink the draft to generate without a scene.')
  const chapter = await getEntity<StructuralEntity>(scene.parentId)
  const title = scene.title
  const draftName = draft.name + (draft.main ? ' · Main' : ' · Alternative')
  const chapterTitle = chapter?.bookId === bookId ? chapter.title : ''
  let excerpt = ''
  if (selection) {
    const passage = captureDiscussionPassage({ ...target, bookId, chapterTitle, sceneTitle: title, scrollTop: 0 },
      { ...selection, document: draft.content.replace(/\r\n?/g, '\n') })
    if (passage && await textFingerprint(passage.text) === selection.fingerprint) excerpt = passage.text
  }
  const plan = proseText(scene.planDescription ?? '').trim()
  const entries = suggestedEntries(await visibleEntries(bookId, false),
    [title, selection ? excerpt : proseText(draft.content).slice(0, 4000), plan].join('\n'), scene.planCharacterIds ?? [])
  const artwork = new Map((await visibleEntries(bookId)).map(row => [row.id, row]))
  const items: SceneSuggestion[] = []
  if (plan) items.push({ id: scene.id, name: 'Scene plan', label: 'Outline', description: plan,
    fingerprint: await textFingerprint(plan) })
  if (entries.length) {
    const resolved = resolveTimelineEntities(entries, { bookId, sceneId: target.sceneId }, await readTimelineWorld(bookId))
    for (const entry of resolved as CodexEntryEntity[]) {
      const description = entry.content.trim()
      const name = entry.title
      items.push({ id: entry.id, name, label: entry.category + (entry.worldId ? ' · World' : ' · Codex'),
        description, fingerprint: await textFingerprint(JSON.stringify([name, description])), artwork: artwork.get(entry.id) })
    }
  }
  return { title, chapterTitle, draftName, excerpt, changed: !!selection && !excerpt, items }
}

export type SceneInfo = Awaited<ReturnType<typeof sceneSuggestions>>

export function selectedContext(choices?: SceneChoices, info?: SceneInfo) {
  return (choices?.included ?? []).map(({ id, fingerprint }) => {
    const item = info?.items.find(row => row.id === id && row.fingerprint === fingerprint)
    if (!item) throw new Error('Scene context changed. Review the selected descriptions again.')
    return item.name + ' — ' + item.description
  })
}
