import { orderedBookOutline } from '../../data/outline-order'
import { entityAvailableInOwner } from '../../features/worlds/world-service'
import { resolveTimelineEntities, timelineOrderSignature } from '../../features/codex/codex-timeline'
import { readTimelineWorld } from '../../features/codex/codex-timeline-service'
import { textFingerprint } from '../text-fingerprint'
import { sceneBeats } from '../../features/writing/scene-beats'
import { applyContinuity } from '../../features/scene-drafts/continuity-lore.ts'
import { readBookContinuity, type BookContinuity } from '../../features/scene-drafts/continuity.ts'
import { isPlayableMain } from '../../features/scene-drafts/scene-format.ts'
import { sceneDraftPromotion } from '../../features/scene-drafts/drafts'
import { playableStatus, playableSummary, projectBookScenes, sceneGap } from '../../features/scene-drafts/scene-reader.ts'
import { proseText, proseEntities } from '../../features/editor/document-projection.ts'
import { getOwner, getBookContextSettings, isCodexEntryArchived, listCodexDependencies, listEntitiesByBook, type ArcEntity, type BookContextSettings, type CodexEntryEntity, type GenerationContextProfile, type GenerationContextType, type StructuralEntity, type SummaryEntity } from '../../data/persistence'
import { automaticCodexCandidates, normalizeCodexTriggerList, triggerMatchesText, automaticCodexMatches, type CodexTriggerSceneMatch } from '../../features/codex/codex-trigger-service'
import { cascadeAutomaticCodexDependencies } from '../../features/codex/codex-dependency-cascade'
import { codexContextRepresentation, type CodexContextRepresentation } from '../../features/writing/summary-service'
import type { DynamicContextSource } from '../ai/prompt-composition'

export type PreparedAutomaticCodex = { entryId: string; title: string; category: string; representation: 'Full entry' | 'Summary'; fallbackReason?: string; source: 'trigger' | 'dependency'; matches: CodexTriggerSceneMatch[]; dependencyPath?: Array<{ entryId: string; title: string }> }

export type PreparedContextValues = {
  requiredCharacterSources?: DynamicContextSource[]
  temporalCodex?: CodexEntryEntity[]
  temporalOrderFingerprint?: string
  sceneBeats?: Array<{ type: 'scene_beat'; sceneId: string; id: string; text: string }>
  currentSceneId: string
  currentSceneText: string
  currentSceneTitle: string
  previousSceneId: string
  previousSceneText: string
  previousSceneTitle: string
  summaryContext: string
  lastSceneText: string
  lastSceneTitle: string
  additionalContext: string
  codexRepresentations: CodexContextRepresentation[]
  automaticCodex: PreparedAutomaticCodex[]
  automaticCodexContext?: string
  manualAdditionalContext?: string
  storySoFarSources?: DynamicContextSource[]
  automaticSources?: DynamicContextSource[]
  additionalSources?: DynamicContextSource[]
  targetExcludedSources?: DynamicContextSource[]
}
export type ContextDiagnostics = {
  modelId: string
  modelContextTokens: number
  modelContextKnown: boolean
  configuredContextTokens?: number
  effectiveContextTokens: number
  usableInputTokens: number
  requestTokens: number
  responseReserveTokens: number
  usageRatio: number
  warning: boolean
  fits: boolean
  limitValid: boolean
  limitError?: string
  wasClamped: boolean
}
type BuildOptions = {
  contextSettings?: BookContextSettings
  continuity?: BookContinuity
  bookId: string
  type: GenerationContextType
  currentSceneId?: string | null
  currentSceneText?: string
  alternateDraft?: boolean
  currentDocumentId?: string
  previousScenesForCodexTriggers?: number
  profile: GenerationContextProfile
}
type AdditionalContextSection = {
  text: string
  id: string
  updatedAt: number
  stabilityRank: number
  typeRank: number
  outlineIndex: number
}

const codexScopeLabel = (entry: CodexEntryEntity) => entry.worldId ? 'World' : 'Book-only'
export const tokenEstimate = (text: string) => Math.max(1, Math.ceil(text.length / 4))
const section = (heading: string, content: string) => `## ${heading}\n\n${content.trim()}`

function summaryMap(entities: ArcEntity[], outline: StructuralEntity[], alternateSceneId?: string) {
  const summaries = new Map(entities.filter((item): item is SummaryEntity => item.type === 'summary' && Boolean(String(item.content ?? '').trim())).map((item) => [item.sourceEntityId, item]))
  // Mirror the summary editor's source revisions in one bottom-up pass.
  // A moved scene is no longer a descendant, but the old parent's revision
  // still invalidates its summary, which may now contain future events.
  const minimumRevision = new Map<string, number>()
  for (let i = outline.length - 1; i >= 0; i--) {
    const item = outline[i]
    const status = playableStatus(item)
    if (status) {
      // Only a result for the selected finished history can stand for this scene.
      // Retain a visible gap at its position when building earlier-story context.
      summaries.set(item.id, {
        // A published summary and its full transcript are different sources,
        // just like a prose summary and its manuscript. A gap has only one form.
        id: status === 'ready' ? 'vn-summary:' + item.id : item.id,
        sourceEntityId: item.id, parentId: item.id, bookId: item.bookId,
        type: 'summary', sourceType: 'scene', title: `${item.title} — Visual Novel`,
        content: status === 'ready' ? playableSummary(item) : sceneGap(status),
        createdAt: item.createdAt, updatedAt: item.updatedAt, summarizedSourceRevision: item.updatedAt,
      })
    }
    const summary = summaries.get(item.id)
    const revision = item.type === 'scene'
      ? item.id === alternateSceneId ? Infinity : Math.max(item.updatedAt, sceneDraftPromotion(item) ?? 0)
      : Math.max(item.updatedAt, minimumRevision.get(item.id) ?? 0)
    if (summary && (summary.summarizedSourceRevision ?? 0) < revision) summaries.delete(item.id)
    minimumRevision.set(item.parentId, Math.max(minimumRevision.get(item.parentId) ?? 0, revision, summary?.updatedAt ?? 0))
  }
  return summaries
}

// orderedBookOutline is a preorder traversal. Each subtree occupies a contiguous
// range, so two passes suffice for summary boundaries and full-text selections.
export function selectOutlineContext(
  outline: StructuralEntity[], summaries: Map<string, SummaryEntity>, profile: GenerationContextProfile,
  currentSceneId: string | undefined, automatic: boolean, previousFullId?: string,
) {
  const spans = new Map<string, { first: number; last: number }>()
  let anchor = -1
  for (let i = outline.length - 1; i >= 0; i--) {
    const { id, parentId, type } = outline[i]
    if (type === 'scene') {
      spans.set(id, { first: i, last: i })
      if (id === currentSceneId) anchor = i
    }
    const span = spans.get(id)
    if (span) spans.set(parentId, { first: span.first, last: spans.get(parentId)?.last ?? span.last })
  }

  const selected = new Set(profile.structuralIds)
  const selectedParents = new Set<string>()
  const fullSceneIds = new Set<string>()
  const earlier: SummaryEntity[] = []
  const additional: SummaryEntity[] = []
  let coveredThrough = -1
  for (const { id, parentId, type } of outline) {
    if (selected.has(id) || selectedParents.has(parentId)) {
      if (type !== 'scene') selectedParents.add(id)
      else if ((!automatic || id !== currentSceneId) && id !== previousFullId) fullSceneIds.add(id)
    }
    const summary = summaries.get(id)
    if (!summary) continue
    const span = spans.get(id)
    const before = span && span.last < anchor
    // An earlier parent replaces only its automatic descendants. Explicitly
    // requested child summaries and full text can still accompany that parent.
    if (automatic && span && before && span.first > coveredThrough && id !== previousFullId) {
      earlier.push(summary)
      coveredThrough = span.last
    } else if (profile.summaryRange === 'all'
      || (profile.summaryRange === 'before' && before)
      || (profile.summaryRange === 'after' && anchor >= 0 && span && span.first > anchor)) {
      additional.push(summary)
    }
  }
  return { earlier, additional, fullSceneIds }
}

function additionalContextOrder(a: AdditionalContextSection, b: AdditionalContextSection) {
  // Keep the cache-friendly prefix, but an edit must not reorder a chapter.
  if (a.stabilityRank === 0 && b.stabilityRank === 0) return a.outlineIndex - b.outlineIndex
  return a.stabilityRank - b.stabilityRank
    || a.updatedAt - b.updatedAt
    || a.typeRank - b.typeRank
    || a.outlineIndex - b.outlineIndex
    || a.id.localeCompare(b.id)
}

export async function buildContextValues(options: BuildOptions): Promise<PreparedContextValues> {
  const [owner, loadedEntities, loadedSettings, loadedEdges] = await Promise.all([
    getOwner(options.bookId), listEntitiesByBook(options.bookId),
    options.contextSettings ?? getBookContextSettings(options.bookId), listCodexDependencies(options.bookId),
  ])
  const world = owner?.type === 'world'
  const rawEntities = world ? loadedEntities.filter(entity => ['codexEntry', 'summary', 'note'].includes(entity.type) && entityAvailableInOwner(entity, owner)) : loadedEntities
  const ids = new Set(rawEntities.map(entity => entity.id))
  const dependencyEdges = world ? loadedEdges.filter(edge => ids.has(edge.sourceId) && ids.has(edge.targetId)) : loadedEdges
  // World articles and chat use their own prose for triggers, never a Book scene.
  const worldTriggerText = world ? proseText(options.currentSceneText ?? String(rawEntities.find(entity => entity.id === options.currentDocumentId)?.content ?? '')) : ''
  const contextSettings = world ? { ...loadedSettings, lastOpenedSceneId: '' } : loadedSettings
  if (world) options = { ...options, currentSceneId: undefined, currentSceneText: undefined, profile: { ...options.profile, structuralIds: [], summaryRange: 'none', includeLastScene: false, includePreviousSceneWhenEmpty: false, loreAtCurrentScene: false, codexEntryIds: options.profile.codexEntryIds.filter(id => ids.has(id)), noteIds: options.profile.noteIds.filter(id => ids.has(id)) } }
  // A resumed Book Chat can have an explicitly empty scene anchor.
  const anchorSceneId = options.currentSceneId === null ? undefined : options.currentSceneId || contextSettings.lastOpenedSceneId || undefined
  const temporal = (options.type === 'scene' || options.profile.loreAtCurrentScene) && anchorSceneId
  const continuity = world ? undefined : options.continuity?.bookId === options.bookId ? options.continuity
    : rawEntities.some(isPlayableMain) ? await readBookContinuity(options.bookId) : undefined
  const timeline = temporal ? continuity?.world ?? await readTimelineWorld(options.bookId) : undefined
  const resolved = timeline && anchorSceneId ? resolveTimelineEntities(rawEntities, { bookId: options.bookId, sceneId: anchorSceneId }, timeline) : rawEntities
  // Project editor markup before adding literal dialogue and player responses.
  const effective = continuity
    ? applyContinuity(resolved, { bookId: options.bookId, sceneId: anchorSceneId }, continuity.world, continuity.sources, rawEntities)
    : resolved
  const entities = await projectBookScenes(proseEntities(effective), continuity)
  const outline = orderedBookOutline(options.bookId, entities)
  const scenes = outline.filter((item) => item.type === 'scene')
  const outlineIndex = new Map(outline.map((item, index) => [item.id, index]))
  const currentIndex = anchorSceneId ? scenes.findIndex((item) => item.id === anchorSceneId) : -1
  const currentScene = currentIndex >= 0 ? scenes[currentIndex] : undefined
  const previousScene = currentIndex > 0 ? scenes[currentIndex - 1] : undefined
  const playable = currentScene && playableStatus(currentScene)
  const editingAlternate = options.type === 'scene' && options.alternateDraft && options.currentSceneId === anchorSceneId
  const liveCurrentText = playable && !editingAlternate
    ? currentScene?.content ?? ''
    : proseText(options.currentSceneText !== undefined && options.currentSceneId === anchorSceneId ? options.currentSceneText : String(currentScene?.content ?? ''))
  const storyAnchorEnabled = options.type === 'scene' || options.type === 'chat' || (options.type === 'codex' && options.profile.includeLastScene)
  const previousSceneText = storyAnchorEnabled && options.profile.includePreviousSceneWhenEmpty && currentScene && (!playable || editingAlternate) && !liveCurrentText.trim()
    ? String(previousScene?.content ?? '')
    : ''
  const summaries = summaryMap(entities, outline, options.alternateDraft ? anchorSceneId : undefined)
  const { earlier, additional, fullSceneIds } = selectOutlineContext(
    outline, summaries, options.profile, anchorSceneId, storyAnchorEnabled, previousSceneText ? previousScene?.id : undefined,
  )
  const fullSections: AdditionalContextSection[] = scenes
    .filter((scene) => fullSceneIds.has(scene.id) && (playableStatus(scene) || String(scene.content ?? '').trim()))
    .map((scene) => {
      const status = playableStatus(scene)
      const body = status && status !== 'ready' ? sceneGap(status) : String(scene.content)
      return {
        text: section(`Scene — ${scene.title}`, body),
        id: scene.id,
        updatedAt: scene.updatedAt,
        stabilityRank: 0,
        typeRank: 0,
        outlineIndex: outlineIndex.get(scene.id) ?? Number.MAX_SAFE_INTEGER,
      }
    })

  const summarySections: AdditionalContextSection[] = additional
    .map((summary) => ({
      text: section(summary.title, summary.content),
      id: summary.id,
      updatedAt: summary.updatedAt,
      stabilityRank: 1,
      typeRank: 1,
      outlineIndex: outlineIndex.get(summary.sourceEntityId) ?? Number.MAX_SAFE_INTEGER,
    }))
  const notes: AdditionalContextSection[] = entities.filter((item) => item.type === 'note' && options.profile.noteIds.includes(item.id) && String(item.content ?? '').trim())
    .map((item) => ({
      text: section(`Note — ${item.title ?? 'Untitled'}`, String(item.content)),
      id: item.id,
      updatedAt: item.updatedAt,
      stabilityRank: 1,
      typeRank: 2,
      outlineIndex: Number.MAX_SAFE_INTEGER,
    }))
  const automaticMatchesIncludingTarget = world ? automaticCodexCandidates(entities.filter((item): item is CodexEntryEntity => item.type === 'codexEntry')).map(entry => ({ entry, matches: normalizeCodexTriggerList(entry.autoIncludeTriggers ?? []).filter(trigger => triggerMatchesText(worldTriggerText, trigger)).map(trigger => ({ trigger, sceneId: options.currentDocumentId ?? '', sceneTitle: options.type === 'chat' ? 'World Chat message' : 'Current World article' })) })).filter(match => match.matches.length > 0) : ['scene', 'codex', 'chat'].includes(options.type) ? automaticCodexMatches({
    entities,
    scenes,
    anchorSceneId,
    anchorSceneText: liveCurrentText,
    previousSceneCount: options.previousScenesForCodexTriggers ?? contextSettings.previousScenesForCodexTriggers,
    excludeEntryId: undefined,
  }) : []
  // Keep an explicitly selected discovery in the manual context even if
  // its name also appears in the preceding transcript. Include it once.
  const automaticMatches = automaticMatchesIncludingTarget.filter(({ entry }) =>
    (options.type !== 'codex' || entry.id !== options.currentDocumentId)
    && !(entry.vnDiscovery && options.profile.codexEntryIds.includes(entry.id)))
  const allCodexEntries = entities.filter((item): item is CodexEntryEntity => item.type === 'codexEntry')
  const cascadedDependencies = cascadeAutomaticCodexDependencies(
    automaticMatches.map((match) => match.entry),
    allCodexEntries,
    dependencyEdges,
    options.type === 'codex' ? options.currentDocumentId : undefined,
  )
  const automaticEntries = [
    ...automaticMatches.map((match) => ({ entry: match.entry, source: 'trigger' as const, matches: match.matches, pathIds: [match.entry.id] })),
    ...cascadedDependencies.map((item) => ({ entry: item.entry, source: 'dependency' as const, matches: [] as CodexTriggerSceneMatch[], pathIds: item.pathIds })),
  ]
  const automaticIds = new Set(automaticEntries.map((item) => item.entry.id))
  const automaticRepresentations = automaticEntries.map((item) => codexContextRepresentation(item.entry, entities))
  const codexById = new Map(allCodexEntries.map((entry) => [entry.id, entry]))
  const automaticCodex: PreparedAutomaticCodex[] = automaticEntries.map((item) => {
    const representation = automaticRepresentations.find((candidate) => candidate.entryId === item.entry.id)!
    const dependencyPath = item.source === 'dependency'
      ? item.pathIds.map((entryId) => codexById.get(entryId)).filter((entry): entry is CodexEntryEntity => Boolean(entry)).map((entry) => ({ entryId: entry.id, title: entry.title }))
      : undefined
    return { entryId: item.entry.id, title: item.entry.title, category: item.entry.category, representation: representation.representation, fallbackReason: representation.fallbackReason, source: item.source, matches: item.matches, dependencyPath }
  })
  const automaticText = automaticEntries.map((item) => {
    const representation = automaticRepresentations.find((candidate) => candidate.entryId === item.entry.id)!
    return `### ${item.entry.category}: ${item.entry.title} (${codexScopeLabel(item.entry)})\n\n${representation.content}`
  }).join('\n\n')
  const automaticSection = automaticText ? section('Automatic Codex', automaticText) : ''

  const selectedCodex = entities.filter((item): item is CodexEntryEntity => item.type === 'codexEntry' && !item.hiddenInBook && !isCodexEntryArchived(item) && item.id !== options.currentDocumentId && !automaticIds.has(item.id) && options.profile.codexEntryIds.includes(item.id))
  const manualRepresentations = selectedCodex.map((item) => codexContextRepresentation(item, entities))
  const codexRepresentations = [...automaticRepresentations, ...manualRepresentations]
  const codex: AdditionalContextSection[] = selectedCodex.map((item) => {
    const representation = manualRepresentations.find((candidate) => candidate.entryId === item.id)!
    return {
      text: section(`Codex — ${String(item.category ?? 'Other')}: ${item.title ?? 'Untitled'} (${codexScopeLabel(item)})`, representation.content),
      id: item.id,
      updatedAt: item.updatedAt,
      stabilityRank: 1,
      typeRank: 0,
      outlineIndex: Number.MAX_SAFE_INTEGER,
    }
  })

  const manualSections = [...fullSections, ...summarySections, ...notes, ...codex].sort(additionalContextOrder)
  const targetEntry = options.type === 'codex' && options.currentDocumentId
    ? allCodexEntries.find((entry) => entry.id === options.currentDocumentId)
    : undefined
  const targetExcludedSources: DynamicContextSource[] = targetEntry && (
    automaticMatchesIncludingTarget.some((match) => match.entry.id === targetEntry.id)
    || options.profile.codexEntryIds.includes(targetEntry.id)
  ) ? [{
      sourceId: targetEntry.id,
      title: targetEntry.title,
      type: 'codex',
      category: targetEntry.category,
      representation: 'Authoritative target',
      content: targetEntry.content,
      reason: 'Current Codex target is represented through entry variables',
    }] : []
  return {
    temporalCodex: temporal ? allCodexEntries.filter(entry => !isCodexEntryArchived(entry)) : undefined,
    temporalOrderFingerprint: options.type === 'chat' && options.profile.loreAtCurrentScene
      ? (timeline ? await textFingerprint(timelineOrderSignature(timeline)) : '') : undefined,
    sceneBeats: options.type === 'chat' ? playable ? [] : sceneBeats(String(rawEntities.find((entity) => entity.id === anchorSceneId)?.content ?? '')).map(({ block }) => ({ type: 'scene_beat', sceneId: anchorSceneId || '', id: block.id, text: block.text || '' })) : undefined,
    currentSceneId: currentScene?.id ?? '',
    currentSceneText: liveCurrentText,
    currentSceneTitle: currentScene?.title ?? '',
    previousSceneId: previousSceneText ? previousScene?.id ?? '' : '',
    previousSceneText,
    previousSceneTitle: previousSceneText ? previousScene?.title ?? '' : '',
    summaryContext: earlier.map((summary) => section(summary.title, summary.content)).join('\n\n'),
    lastSceneText: (options.type === 'codex' || options.type === 'chat') && options.profile.includeLastScene && liveCurrentText.trim() ? liveCurrentText : '',
    lastSceneTitle: (options.type === 'codex' || options.type === 'chat') && options.profile.includeLastScene && liveCurrentText.trim() ? currentScene?.title ?? '' : '',
    codexRepresentations,
    automaticCodex,
    automaticCodexContext: automaticText,
    manualAdditionalContext: manualSections.map((item) => item.text).join('\n\n'),
    storySoFarSources: earlier.map((summary) => ({ sourceId: summary.id, title: summary.title, type: 'summary', representation: 'Summary', content: summary.content, reason: 'Earlier-story summary' })),
    automaticSources: automaticEntries.map((item) => {
      const representation = automaticRepresentations.find((candidate) => candidate.entryId === item.entry.id)!
      return { sourceId: item.entry.id, title: item.entry.title, type: 'codex', category: item.entry.category, representation: representation.representation, content: representation.content, reason: item.source === 'dependency' ? 'Dependency cascade' : 'Trigger match' }
    }),
    additionalSources: manualSections.map((item) => ({
      sourceId: item.id,
      title: item.text.match(/^## ([^\n]+)/)?.[1],
      representation: item.stabilityRank === 0 ? 'Full' : 'Selected',
      content: item.text,
      reason: 'Selected in Context Management',
    })),
    targetExcludedSources,
    additionalContext: [automaticSection, ...manualSections.map((item) => item.text)].filter(Boolean).join('\n\n'),
  }
}

function modelContextLimit(modelId: string, catalogLimit?: number) {
  if (Number.isFinite(catalogLimit) && Number(catalogLimit) >= 4_096) return { tokens: Math.floor(Number(catalogLimit)), known: true }
  const explicit = [...modelId.toLowerCase().matchAll(/(?:^|[^\d.])(\d+(?:\.\d+)?)\s*([km])(?:[^a-z]|$)/g)]
    .map((match) => Number(match[1]) * (match[2] === 'm' ? 1_000_000 : 1_000)).filter((value) => Number.isFinite(value) && value >= 4_096).sort((a, b) => b - a)[0]
  if (explicit) return { tokens: explicit, known: true }
  return { tokens: 64_000, known: false }
}

function configuredContextLimit(value: string | undefined) {
  const input = String(value ?? '').trim().toLowerCase()
  if (!input) return { valid: true as const, tokens: undefined }
  const match = input.match(/^(\d+(?:\.\d+)?)\s*([km])?$/)
  if (!match) return { valid: false as const, error: 'Enter a token count such as 32000, 32k, or 1m.' }
  const multiplier = match[2] === 'm' ? 1_000_000 : match[2] === 'k' ? 1_000 : 1
  const tokens = Math.floor(Number(match[1]) * multiplier)
  if (!Number.isSafeInteger(tokens) || tokens < 4_096) return { valid: false as const, error: 'Context cap must be at least 4,096 tokens.' }
  return { valid: true as const, tokens }
}

export function contextLimitInputError(value: string | undefined) {
  const parsed = configuredContextLimit(value)
  return parsed.valid ? '' : parsed.error
}

export function generationContextDiagnostics(modelId: string, modelContextLength: number | undefined, effectiveLimitInput: string | undefined, requestText: string): ContextDiagnostics {
  const model = modelContextLimit(modelId, modelContextLength)
  const configured = configuredContextLimit(effectiveLimitInput)
  const configuredContextTokens = configured.valid ? configured.tokens : undefined
  const effectiveContextTokens = configuredContextTokens === undefined
    ? model.tokens
    : model.known ? Math.min(configuredContextTokens, model.tokens) : configuredContextTokens
  const responseReserveTokens = Math.min(16_384, Math.max(2_048, Math.floor(effectiveContextTokens * .15)))
  const usableInputTokens = Math.max(0, effectiveContextTokens - responseReserveTokens)
  const requestTokens = tokenEstimate(requestText) + 512
  const usageRatio = usableInputTokens > 0 ? requestTokens / usableInputTokens : Number.POSITIVE_INFINITY
  const limitValid = configured.valid
  const fits = limitValid && requestTokens <= usableInputTokens
  return {
    modelId,
    modelContextTokens: model.tokens,
    modelContextKnown: model.known,
    configuredContextTokens,
    effectiveContextTokens,
    usableInputTokens,
    requestTokens,
    responseReserveTokens,
    usageRatio,
    warning: limitValid && fits && usageRatio >= .85,
    fits,
    limitValid,
    limitError: configured.valid ? undefined : configured.error,
    wasClamped: Boolean(model.known && configuredContextTokens !== undefined && configuredContextTokens > model.tokens),
  }
}
