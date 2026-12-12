import { orderedBookOutline } from '../../data/outline-order.ts'
import type { CodexEntryEntity, StructuralEntity } from '../../data/persistence'
import { automaticCodexCandidates, normalizeCodexTriggerList, triggerMatchesText } from '../codex/codex-trigger-service.ts'
import { proseText } from '../editor/document-projection.ts'
import { matchesThreads } from '../plot-threads/threads.ts'
import { isPlannerCharacter } from './plan-character.ts'

export type PlanCharacter = {
  entry: CodexEntryEntity
  source: 'manual' | 'plan' | 'draft'
  trigger?: string
}

export type PlanScene = {
  scene: StructuralEntity
  chapterLabel: string
  hasDraft: boolean
  characters: PlanCharacter[]
}

export type PlanChapter = {
  chapter: StructuralEntity
  chapterNumber: number
  chapterLabel: string
  totalScenes: number
  scenes: PlanScene[]
}

export type PlanFilters = {
  threadIds?: readonly string[]
  chapterId?: string
  characterId?: string
  progress?: 'all' | 'planned' | 'drafted'
}

export function availablePlanCharacters(entries: CodexEntryEntity[]) {
  return entries.filter(isPlannerCharacter).sort((left, right) => left.title.localeCompare(right.title) || left.id.localeCompare(right.id))
}

type CharacterCandidate = { entry: CodexEntryEntity; triggers: string[] }

function sceneCharacters(scene: StructuralEntity, prose: string, candidates: CharacterCandidate[]): PlanCharacter[] {
  const attached = new Set(scene.planCharacterIds)
  const dismissed = new Set(scene.planDismissedCharacterIds)
  const description = scene.planDescription ?? ''
  const characters: PlanCharacter[] = []
  for (const { entry, triggers } of candidates) {
    if (attached.has(entry.id)) {
      characters.push({ entry, source: 'manual' })
      continue
    }
    if (dismissed.has(entry.id)) continue
    const planTrigger = triggers.find(trigger => triggerMatchesText(description, trigger))
    if (planTrigger) characters.push({ entry, source: 'plan', trigger: planTrigger })
    else {
      const draftTrigger = triggers.find(trigger => triggerMatchesText(prose, trigger))
      if (draftTrigger) characters.push({ entry, source: 'draft', trigger: draftTrigger })
    }
  }
  return characters
}

/** The workspace supplies the book's own Codex and its linked World's entries. */
export function buildBookPlan(bookId: string, entities: StructuralEntity[], entries: CodexEntryEntity[], characterId?: string): PlanChapter[] {
  // A local entry of any lore type can reserve a shared trigger.
  const scoped = entries.filter(entry => entry.bookId === bookId || entry.worldId)
  const automaticIds = new Set(automaticCodexCandidates(scoped).map(entry => entry.id))
  const candidates = availablePlanCharacters(scoped).filter(entry => !characterId || entry.id === characterId).map(entry => ({
    entry,
    triggers: automaticIds.has(entry.id) && Array.isArray(entry.autoIncludeTriggers)
      ? normalizeCodexTriggerList(entry.autoIncludeTriggers)
      : [],
  }))
  const outline = orderedBookOutline(bookId, entities)
  const scenesByChapter = new Map<string, StructuralEntity[]>()
  for (const scene of outline) {
    if (scene.type !== 'scene') continue
    const siblings = scenesByChapter.get(scene.parentId)
    if (siblings) siblings.push(scene)
    else scenesByChapter.set(scene.parentId, [scene])
  }
  return outline.filter(item => item.type === 'chapter').map((chapter, index) => {
    const chapterNumber = index + 1
    const numberLabel = `Chapter ${chapterNumber}`
    const chapterLabel = chapter.title && chapter.title !== numberLabel ? `${numberLabel} · ${chapter.title}` : numberLabel
    const scenes = (scenesByChapter.get(chapter.id) ?? []).map(scene => {
      const prose = scene.content ? proseText(scene.content) : ''
      return { scene, chapterLabel, hasDraft: Boolean(prose.trim()), characters: sceneCharacters(scene, prose, candidates) }
    })
    return { chapter, chapterNumber, chapterLabel, totalScenes: scenes.length, scenes }
  })
}

export function filterBookPlan(chapters: PlanChapter[], { chapterId, characterId, progress, threadIds = [] }: PlanFilters): PlanChapter[] {
  const scope = chapterId ? chapters.filter(group => group.chapter.id === chapterId) : chapters
  if (!threadIds.length && !characterId && (!progress || progress === 'all')) return scope
  return scope.map(group => ({
    ...group,
    scenes: group.scenes.filter(scene =>
      (!characterId || scene.characters.some(({ entry }) => entry.id === characterId))
      && (progress !== 'planned' || !scene.hasDraft)
      && (progress !== 'drafted' || scene.hasDraft)
      && matchesThreads(scene.scene, threadIds)
    ),
  }))
}
