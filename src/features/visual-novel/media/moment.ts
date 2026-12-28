import { shotRequestId, visibleShot } from './shots'
import { getBookProfileSelections } from '../../../data/persistence'
import { readPlay } from '../../../data/visual-novel-read'
import { modelTasks, type ImageSettings } from '../../images/image-generation-types'
import { matchesNovelAiSize, novelAiCapabilities } from '../../images/novelai-capabilities'
import { evaluateNovelAiRequest } from '../../images/novelai-pricing'
import { revealedMoment } from '../../interactive-story/engine'
import { shotFocus } from '../../interactive-story/illustrations'
import { referenceKey } from '../../interactive-story/participants'
import type { PlayState, Story } from '../../interactive-story/types'
import { loadSettingsProfiles, profileMedia } from '../../settings/settings-profiles'
import { fields, type Identity } from '../../studio/character'
import { readerAppearance } from '../../studio/studio-service'

// Only explicit visual fields become suggestions. Never mine dialogue, a
// previous image prompt, the scene plan or the assistant's raw response.
function tags(...parts: (string | undefined)[]) {
  const values = parts.flatMap(part => part?.split(/[,;|\n]+|[.!?]\s+/) ?? [])
    .map(value => value.replace(/[_\s]+/g, ' ').trim().toLowerCase()
      .replace(/^(?:a|an|the) /, '').replace(/[.!?]+$/, ''))
  return [...new Set(values.filter(Boolean))].join(', ')
}

function visualTags(identity: Identity) {
  return fields.map(field => {
    const value = identity[field]?.replaceAll('_', ' ')
    if (field === 'eyes' && value && !/\beyes?\b/i.test(value)) return value + ' eyes'
    if (field === 'hair' && value && !/\bhair\b/i.test(value)) return value + ' hair'
    return value
  })
}

export function momentModels(settings: Omit<ImageSettings, 'keys'>) {
  const preferred = settings.defaultAliases?.['text-to-image'] || settings.defaultAlias
  return settings.favorites.flatMap(favorite => {
    if (favorite.provider !== 'novelai' || !modelTasks(favorite).includes('text-to-image')) return []
    const { id, alias, defaultSize, enabledSizes } = favorite
    const capabilities = novelAiCapabilities(id)
    if (!capabilities) return []
    const sizes = capabilities.sizes.filter(size => enabledSizes.includes(size.value)
      && favorite.sizes.some(saved => matchesNovelAiSize(size, saved)))
    if (!sizes.length) return []
    return [{ id, alias, name: capabilities.name, sizes,
      defaultSize: sizes.find(size => size.value === defaultSize)?.value ?? sizes[0].value }]
  }).sort((a, b) => Number(b.alias === preferred) - Number(a.alias === preferred))
}

export function bookMomentModels(selections: Awaited<ReturnType<typeof getBookProfileSelections>>) {
  return momentModels(profileMedia(loadSettingsProfiles(), selections))
}

async function characterSuggestion({ state, entries }: Story, { line, situation, discoveries }: ReturnType<typeof revealedMoment>) {
  const focus = shotFocus(line, situation.location)
  if (!focus || !situation.present.some(person => referenceKey(person) === referenceKey(focus))) {
    return { character: '', source: line.channel ? 'Off-screen speaker omitted' : '' }
  }
  // Narration can describe the focused actor. A speaker's own pose must
  // never transfer to a listener, including on the local end of a call.
  const describesFocus = !line.channel && (line.speaker === 'narrator'
    ? !!line.shot?.focus : referenceKey(line.speaker) === referenceKey(focus))
  const acting = (identity: Identity) => ({
    ...identity,
    ...(describesFocus && line.expression && { expression: line.expression }),
    ...(describesFocus && line.pose && { pose: line.pose }),
  })
  if (focus.kind === 'local') {
    const guest = discoveries.find(item => item.localId === focus.localId)
    return { character: tags(guest?.appearance, ...visualTags(acting({}))), source: guest?.title ?? '' }
  }
  const title = entries.find(entry => entry.entryId === focus.entryId)?.title
  const appearance = await readerAppearance(state.bookId, focus.entryId, state).catch(() => undefined)
  if (appearance?.ambiguous) return { character: '', source: 'Several Looks match' }
  const character = tags(appearance?.description, ...visualTags(acting(appearance?.identity ?? {})))
  const source = appearance?.name ? 'Scene-wide Studio Look · ' + appearance.name
    : appearance && Object.values(appearance.identity).some(Boolean) ? 'Base identity' : 'No Studio Look'
  return { character, source: [title, source].filter(Boolean).join(' · ') }
}

// Keep both the line's own reservation and the still the reader sees.
// A held or reused picture belongs to a different request.
export function momentSlot(story: Story, turnId: string, turnIndex: number, elementIndex: number) {
  const requestId = shotRequestId(story.state, turnId, elementIndex)
  const own = story.shots.find(row => row.requestId === requestId)
  const view = visibleShot(story, { turnIndex, elementIndex })
  const current = story.shots.find(row => row.requestId === view?.target)
  return { requestId, own, displayed: current?.assetId ? current : view?.fallback }
}

export async function prepareMoment(expected: PlayState, turnId: string, elementIndex: number) {
  const { story } = await readPlay(expected, { expected })
  if (!story || story.opening.inputRevision === 'script-1') throw new Error('Open a live Visual Novel first.')
  const moment = revealedMoment(story, turnId, elementIndex)
  const { situation, discoveries, line, turnIndex } = moment
  const { location, time } = situation
  const place = location?.kind === 'codex' ? story.entries.find(entry => entry.entryId === location.entryId)?.title
    : discoveries.find(item => item.localId === location?.localId)?.title
  // Free-form camera directions may describe the other end of a call.
  const direction = situation.remote?.length ? undefined : line.shot?.direction
  const [suggestion, profile] = await Promise.all([
    characterSuggestion(story, moment),
    getBookProfileSelections(expected.bookId).then(selections =>
      ({ id: selections.image, models: bookMomentModels(selections) })).catch(() => undefined),
  ])
  const models = profile?.models ?? []
  // A single reveal moves the cursor without changing the revision. Retain
  // both the saved position and the line under review for a later recheck.
  const { bookId, sceneId, draftId, revision, headTurnId, contextId, cursor } = story.state
  return {
    target: { bookId, sceneId, draftId, contextId, headTurnId, revision, cursor, turnId, elementIndex },
    slot: momentSlot(story, turnId, turnIndex, elementIndex),
    turnIndex, profileId: profile?.id, models, alias: models[0]?.alias, size: models[0]?.defaultSize,
    prompt: tags('game cg', place, time, direction), ...suggestion,
    negative: 'lowres, blurry, text, watermark',
  }
}

export type MomentDraft = Awaited<ReturnType<typeof prepareMoment>>

// A local review only. No connection, usage lookup, spending authority or job.
// The exact line remains independent of any held or reused automatic still.
export function reviewMoment(draft: MomentDraft) {
  const model = draft.models.find(item => item.alias === draft.alias)
  const size = model?.sizes.find(item => item.value === draft.size)
  if (!model || !size) return
  if ([draft.prompt, draft.character, draft.negative].some(value => value.includes('|'))) {
    return { error: 'Use commas instead of |. This preview supports one character.' }
  }
  const spec = {
    provider: 'novelai', model: model.id, modelAlias: model.alias, size, task: 'text-to-image',
    prompt: draft.prompt, novelaiNegativePrompt: draft.negative,
    ...(draft.character.trim() && { novelaiCharacters: [{ positive: draft.character, negative: '' }] }),
  } as const
  const estimate = evaluateNovelAiRequest(spec)
  if (estimate.kind === 'unsupported') return { error: estimate.reason }
  return { target: draft.target, spec: { ...spec, novelaiSampling: estimate.settings.sampling }, estimate }
}
