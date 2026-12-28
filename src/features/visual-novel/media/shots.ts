import { replay } from '../../interactive-story/engine.ts'
import { applyDiscoveryChoice, discoveryChoices } from '../../interactive-story/discoveries.ts'
import { remoteChannel } from '../../interactive-story/participants.ts'
import { lastShotIndex, shotFocus } from '../../interactive-story/illustrations.ts'
import { shotRequestId } from '../../interactive-story/result.ts'
import type { DraftKey, LoreRef, ShotBinding, Story, TurnChange, TurnRecord } from '../../interactive-story/types.ts'
import { validateStory } from '../../interactive-story/validation.ts'
import type { ReviewPosition } from '../player/index.ts'
import { defaultImagePrompt, renderImagePrompt } from '../live/templates.ts'
import { defaultReferences, type IllustrationReferences } from '../../settings/illustration-references.ts'

export { shotRequestId }

type Reference = {
  role: 'focus' | 'previous' | 'location'
  subject?: string
} & (
  | { kind: 'codex'; entryId: string; slot?: 'lore-character:character-sheet' | 'lore-place:environment' }
  | { kind: 'asset'; assetId: string }
)
export type ShotPlan = ShotBinding & { prompt: string; references: Reference[] }

function loreKey(ref: LoreRef | null) {
  return ref === null ? '' : ref.kind === 'codex' ? 'entry:' + ref.entryId : 'local:' + ref.localId
}

function byRequest(key: DraftKey, rows: ShotBinding[]) {
  const result = new Map<string, ShotBinding>()
  for (const row of rows) {
    if (row.bookId === key.bookId && row.sceneId === key.sceneId && row.draftId === key.draftId
      && row.requestId === shotRequestId(key, row.turnId, row.elementIndex)) result.set(row.requestId, row)
  }
  return result
}

type PlanOptions = {
  fallbackFrequency?: TurnRecord['illustrationFrequency']
  targetTurnId?: string
  preferences?: IllustrationReferences
}

// Queue planning may see the whole accepted turn. It walks the selected
// ancestry in order, never the database order or a discarded sibling path.
export function planShots(
  story: Story, imagePrompt = defaultImagePrompt,
  { fallbackFrequency, targetTurnId, preferences = defaultReferences }: PlanOptions = {},
): ShotPlan[] {
  const { path } = validateStory(story)
  const { bookId, sceneId, draftId, headTurnId } = story.state
  const bindings = byRequest(story.state, story.shots)
  const entries = new Map(story.entries.map(entry => [entry.entryId, entry]))
  const locals = new Map<string, Extract<TurnChange, { kind: 'introduce' }>>()
  const choices = discoveryChoices(story.state)
  const firstPicture = new Map<string, string>()
  const pictureFocus = new Map<string, LoreRef>()
  let previous: string | undefined
  let situation = story.opening.initialSituation
  const plans: ShotPlan[] = []

  function describe(ref: LoreRef | null) {
    if (!ref) return
    if (ref.kind === 'codex') return entries.get(ref.entryId)?.title
    const local = locals.get(ref.localId)
    if (local) return local.title + ' — ' + (local.appearance || local.description)
  }

  for (const turn of path) {
    const limit = lastShotIndex(turn, turn.id === headTurnId ? fallbackFrequency : undefined)
    let next = 0
    for (const [elementIndex, element] of turn.elements.entries()) {
      while (turn.changes[next]?.atElement === elementIndex) {
        const { value } = turn.changes[next++]
        if (value.kind === 'introduce') {
          const item = { ...value, sourceTurnId: turn.id, atElement: elementIndex }
          locals.set(value.localId, applyDiscoveryChoice(item, choices))
        }
        if (value.kind === 'situation') {
          if (loreKey(value.value.location) !== loreKey(situation.location)) previous = undefined
          situation = value.value
        }
      }
      if (!element.shot || elementIndex > limit) continue
      const { location, time } = situation
      const focus = shotFocus(element, location)
      const requestId = shotRequestId(story.state, turn.id, element.shot.reuse ?? elementIndex)
      if (element.shot.reuse === undefined && turn.id === (targetTurnId ?? headTurnId)) {
        const references: Reference[] = []
        function addAsset(role: Reference['role'], assetId?: string) {
          const subject = assetId && pictureFocus.get(assetId)
          if (subject && remoteChannel(situation, subject)) return
          if (assetId && !references.some(ref => ref.kind === 'asset' && ref.assetId === assetId)) {
            references.push({ kind: 'asset', assetId, role })
          }
        }
        function addReference(role: 'focus' | 'location', ref: LoreRef | null) {
          if (!ref) return
          if (ref.kind === 'local') return addAsset(role, firstPicture.get(ref.localId))
          const entry = entries.get(ref.entryId)
          const candidate: Reference = { ...ref, role }
          if (entry?.title) candidate.subject = entry.title
          if (entry?.loreTypeId === 'lore-place' && preferences.environment) {
            candidate.slot = 'lore-place:environment'
          } else if (role === 'focus' && preferences.characterSheet && entry?.loreTypeId === 'lore-character'
            && situation.present.some(person => loreKey(person) === loreKey(ref))) {
            candidate.slot = 'lore-character:character-sheet'
          }
          references.push(candidate)
        }
        // The queue resolves these in priority order, skipping missing images
        // before applying the selected model's reference limit.
        if (preferences.focus) addReference('focus', focus)
        if (preferences.previous) addAsset('previous', previous)
        if (preferences.location && (!preferences.focus || loreKey(location) !== loreKey(focus))) addReference('location', location)

        const speaking = element.speaker !== 'narrator' && !element.channel
        const subject = describe(focus) ?? (speaking ? element.speakerLabel : undefined)
        const setting = describe(location)
        // A custom template may omit the subject, leaving a fallback close-up
        // without any way to distinguish speakers on text-only image models.
        const template = turn.illustrationMode === 'speaker' && speaking && !imagePrompt.includes('{{focus}}')
          ? imagePrompt + '\nFocus on {{focus}}.' : imagePrompt
        const prompt = renderImagePrompt(template, {
          direction: element.shot.direction, focus: subject, setting, time,
          // The caller's expression and pose do not belong to the local listener.
          ...(!element.channel && { expression: element.expression, pose: element.pose }),
        })
        plans.push({ bookId, sceneId, draftId, turnId: turn.id, elementIndex, requestId, prompt, references })
      }

      // Only earlier, completed pictures can serve as references. Record the
      // first focused picture of a local guest, never a future or sibling image.
      const binding = bindings.get(requestId)
      if (binding?.manual) continue
      const asset = binding?.assetId
      if (!asset) continue
      previous = asset
      if (focus) pictureFocus.set(asset, focus)
      for (const ref of [focus, location]) {
        if (ref?.kind === 'local' && !firstPicture.has(ref.localId)) firstPicture.set(ref.localId, asset)
      }
    }
  }
  return plans
}

// Display follows the revealed prefix only. The target changes as soon as
// the next shot is reached, even if its queue row has not been written yet.
export function visibleShot(story: Story, through?: ReviewPosition) {
  const { history, shots } = replay(story)
  const snapshot = byRequest(story.state, shots)
  const visible = new Set<string>()
  let target: string | undefined
  let fallback: ShotBinding | undefined
  for (const [i, turn] of history.entries()) {
    if (through && i > through.turnIndex) break
    const limit = lastShotIndex(turn)
    for (const [index, line] of turn.elements.entries()) {
      if (through && i === through.turnIndex && index > through.elementIndex) break
      const own = shotRequestId(story.state, turn.id, index)
      const binding = snapshot.get(own)
      // An empty reservation must not displace a held/reused picture.
      if (binding?.manual && !binding.assetId && line.shot?.reuse === undefined) continue
      const manual = binding?.manual && binding.assetId
      if (!manual && (!line.shot || index > limit)) continue
      const prior = target && snapshot.get(target)
      if (prior && prior.assetId) fallback = prior
      target = manual ? own : shotRequestId(story.state, turn.id, line.shot?.reuse ?? index)
      visible.add(target)
    }
  }
  if (target) return { target, visible, fallback }
}

export function visibleBindings(story: Story, view: NonNullable<ReturnType<typeof visibleShot>>, rows: ShotBinding[]) {
  const bindings = byRequest(story.state, rows)
  const current = bindings.get(view.target)
  // Never bring a late result for an earlier shot onto the screen. On
  // resume, allow only a prior still already saved at the reading position.
  const prior = view.fallback && bindings.get(view.fallback.requestId)
  const fallback = prior?.assetId === view.fallback?.assetId ? prior : undefined
  return { current, fallback }
}
