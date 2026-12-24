import type { CodexEntryEntity } from '../../data/persistence'
import type { SceneTarget } from '../images/media-catalog'
import type { CodexStill } from '../images/codex-media'
import { isPlannerCharacter } from '../book-plan/plan-character.ts'

export const traits = {
  appearance: 'Appearance', face: 'Facial features', age: 'Apparent age', eyes: 'Eyes',
  hair: 'Hair color', style: 'Hairstyle', body: 'Build and proportions', skin: 'Skin tone',
  marks: 'Distinguishing marks', clothes: 'Clothing', accessories: 'Accessories',
  condition: 'Physical condition', expression: 'Expression', pose: 'Pose', notes: 'Visual instructions',
}
export type Trait = keyof typeof traits
export const fields = Object.keys(traits) as Trait[]
export type Identity = Partial<Record<Trait, string>>
export type Anchor = { sceneId: string; draftId?: string; scope: 'from' | 'scene' | 'draft' }
export type Look = {
  id: string; name: string; description?: string
  // Absent inherits. An explicit empty string suppresses that field.
  changes: Identity
  references: string[]
  preview?: string
  artwork?: string[]
  anchor?: Anchor
}
export type Wardrobe = { entryId: string; looks: Look[]; preferred?: string }
export type Position = { id: string; title: string; drafts: { id: string; name: string }[] }

export function studioCharacter(entry?: CodexEntryEntity): entry is CodexEntryEntity {
  return !!entry && entry.type === 'codexEntry' && isPlannerCharacter(entry) && !entry.vnDiscovery && !entry.vnProgressed
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid character appearance. Check names, visual details and image links.')
}
function label(value: string) {
  return typeof value === 'string' && value.trim() && value.length <= 512
}

export function cleanIdentity(value: Identity, override = false): Identity {
  check(value && typeof value === 'object' && !Array.isArray(value))
  const clean: Identity = {}
  for (const key of fields) {
    const field = value[key]
    if (field === undefined) continue
    check(typeof field === 'string' && field.length <= 2000)
    if (override || field.trim()) clean[key] = field.trim()
  }
  return clean
}

export function cleanWardrobe(row: Wardrobe): Wardrobe {
  check(row && label(row.entryId) && Array.isArray(row.looks) && row.looks.length <= 500)
  const ids = new Set<string>()
  const links = (values: string[]) => {
    check(Array.isArray(values) && values.length <= 500 && values.every(label))
    return [...new Set(values)]
  }
  const looks = row.looks.map(look => {
    check(look && label(look.id) && !ids.has(look.id) && label(look.name) && look.name.length <= 80)
    ids.add(look.id)
    check(look.description === undefined || (typeof look.description === 'string' && look.description.length <= 1000))
    check(look.preview === undefined || label(look.preview))
    const result: Look = { id: look.id, name: look.name.trim(), changes: cleanIdentity(look.changes, true),
      references: links(look.references) }
    if (look.description?.trim()) result.description = look.description.trim()
    if (look.preview) result.preview = look.preview
    if (look.artwork?.length) result.artwork = links(look.artwork)
    if (look.anchor) {
      const { sceneId, scope, draftId } = look.anchor
      check(label(sceneId) && ['from','scene','draft'].includes(scope))
      if (scope === 'draft') check(draftId && label(draftId))
      result.anchor = { sceneId, scope, ...(scope === 'draft' && { draftId }) }
    }
    return result
  })
  return { entryId: row.entryId, looks, ...(row.preferred && ids.has(row.preferred) && { preferred: row.preferred }) }
}

export function resolveLook(row: Wardrobe, scenes: Position[], target?: SceneTarget, manual?: string, limited = false) {
  const ranks = new Map(scenes.map((scene, i) => [scene.id, i]))
  const at = target && ranks.get(target.sceneId)
  const eligible = row.looks.filter(({ anchor }) => {
    if (!anchor) return true
    if (!target) return !limited || ranks.has(anchor.sceneId)
    const start = ranks.get(anchor.sceneId)
    if (at === undefined || start === undefined || start > at) return false
    return anchor.scope === 'from' || (start === at && (anchor.scope === 'scene' || anchor.draftId === target.draftId))
  })
  const choose = (look: Look | undefined, reason: string, issue = '') => ({ look, reason, eligible, issue })
  if (manual !== undefined) {
    const look = eligible.find(item => item.id === manual)
    return choose(look, 'Selected', manual && !look ? 'Look unavailable. Choose another Look or Base identity.' : '')
  }
  const scheduled = eligible.filter(item => target && item.anchor)
  if (scheduled.length) {
    const rank = ({ anchor }: Look) => anchor!.scope === 'draft' ? scenes.length + 1
      : anchor!.scope === 'scene' ? scenes.length : ranks.get(anchor!.sceneId)!
    const best = Math.max(...scheduled.map(rank))
    const matches = scheduled.filter(item => rank(item) === best)
    return matches.length === 1 ? choose(matches[0], matches[0].anchor!.scope === 'from' ? 'Timeline' : 'Scene choice')
      : choose(undefined, 'Choose a Look', 'Several Looks match this scene. Choose one or Base identity.')
  }
  const preferred = eligible.find(item => item.id === row.preferred && !item.anchor)
  return choose(preferred, preferred ? 'Default' : 'Base identity')
}

export type Guidance = Partial<Record<Trait, 'preserve' | 'change'>>
const stable: Guidance = { face: 'preserve', age: 'preserve', body: 'preserve', hair: 'preserve', marks: 'preserve' }
export const configurations: Record<string, Guidance> = {
  'Preserve identity': stable,
  'Identity and outfit': { ...stable, style: 'preserve', clothes: 'preserve', accessories: 'preserve' },
  'Change outfit': { ...stable, clothes: 'change', accessories: 'change' },
  'Change pose or expression': { ...stable, pose: 'change', expression: 'change' },
  'Different age': { face: 'preserve', marks: 'preserve', age: 'change' },
  'Flexible': {},
}
export type CastMember = {
  entryId: string; lookId: string; guidance: Guidance; omit?: Trait[]
  // Only these inputs follow the character on removal. Manual choices are independent.
  linked?: string[]
}
export function configurationName(value: Guidance) {
  return Object.keys(configurations).find(name => fields.every(key => configurations[name][key] === value[key])) ?? 'Custom'
}
export function visualText(identity?: Identity, look?: Look, omit: Trait[] = []) {
  const values = { ...identity, ...look?.changes }
  return fields.filter(key => values[key] && !omit.includes(key)).map(key => traits[key] + ' — ' + values[key])
}
export function role(slot?: string) {
  if (slot?.startsWith('lore-place:')) return 'Location'
  switch (slot?.split(':').at(-1)) {
    case 'outfits': case 'accessories': return 'Clothing'
    case 'full-body': return 'Proportions and pose'
    case 'expressions': return 'Expression'
    case 'face': case 'character-sheet': case 'cover': case undefined: return 'Identity'
    default: return 'Reference'
  }
}

export function characterPrompt(entry: CodexEntryEntity, member: CastMember, look: Look | undefined, inputs: string[]) {
  const { omit, guidance } = member
  const change = fields.filter(key => guidance[key] === 'change')
  const lines = visualText(entry.visualIdentity, look, [...(omit ?? []), ...change])
  const preserve = fields.filter(key => guidance[key] === 'preserve')
  return ['Character — ' + entry.title + (look ? ' · ' + look.name : ''), look?.description,
    ...lines, preserve.length && 'Keep consistent — ' + preserve.map(key => traits[key]).join(', '),
    change.length && 'Vary from the reference — ' + change.map(key => traits[key]).join(', '),
    inputs.length && 'Use only these references for this character — ' + inputs.join(', ')].filter(Boolean).join('\n')
}

// Suggest only. Look-specific variations take priority over slot defaults.
// A picture reserved for a different appearance must never leak in as a default.
export function proposeReferences(art: CodexStill[], row: Wardrobe, look: Look | undefined, task: string, guidance: Guidance) {
  const chosen = new Set(look?.references)
  const reserved = new Set(row.looks.flatMap(item => [...item.references, item.preview ?? '']))
  const slots = task === 'animate' ? ['face', 'cover']
    : ['figure','turnaround'].includes(task) ? ['full-body','character-sheet','outfits','face','cover']
    : task === 'outfit' ? ['face','full-body','character-sheet','cover']
    : ['face','character-sheet','cover','outfits','full-body']
  const result: CodexStill[] = []
  const candidates = art.filter(item => chosen.has(item.id) || (!reserved.has(item.id) && (!item.slot || item.preferred)))
  const slot = (item: CodexStill) => item.slot?.split(':').at(-1) ?? 'cover'
  for (const key of slots) {
    const possible = candidates.filter(item => slot(item) === key)
    const best = possible.find(item => chosen.has(item.id)) ?? possible[0]
    if (!best || (key === 'outfits' && (guidance.clothes === 'change' || (!chosen.has(best.id) && !guidance.clothes)))) continue
    if (key === 'cover' && result.length) continue
    if (key === 'full-body' && !['turnaround','figure','scene','outfit'].includes(task) && result.length) continue
    result.push(best)
  }
  for (const item of candidates) if (chosen.has(item.id) && !result.includes(item) &&
    !(guidance.clothes === 'change' && role(item.slot) === 'Clothing')) result.push(item)
  return task === 'animate' ? result.slice(0, 1) : result
}
