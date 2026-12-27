import { isImageRatio, type MediaKind } from './image-generation-types.ts'

export const categories = ['Characters', 'Places', 'Scenes', 'Design', 'Motion'] as const
export type Preset = {
  id: string
  name: string
  category: typeof categories[number]
  kind: MediaKind
  instructions: string
  defaultLighting?: string
  defaultComposition?: string
  ratio?: string
  reference?: 'required' | 'suggested'
}
export type PresetLibrary = { custom: Preset[]; favorites: string[] }
export type PresetInput = { definition: Preset; subject: string; lighting?: string; composition?: string }

function task(id: string, name: string, category: Preset['category'], ratio: string, instructions: string, reference?: Preset['reference']): Preset {
  return { id, name, category, ratio, kind: category === 'Motion' ? 'video' : 'image', instructions, reference }
}

export const builtins = [
  task('portrait', 'Character portrait', 'Characters', '2:3', 'Frame a chest-up portrait with a readable expression and a clear silhouette. Let one detail of dress or posture hint at the character’s history. Keep the background quiet and preserve distinctive features.', 'suggested'),
  task('figure', 'Full-body character', 'Characters', '2:3', 'Show the entire figure from head to feet with breathing room. Convey occupation and temperament through stance, clothing construction and the way weight rests on the ground.', 'suggested'),
  task('turnaround', 'Turnaround sheet', 'Characters', '3:2', 'Arrange front, profile and back views at one scale on a plain ground. Align eye and foot levels. Keep proportions, fastenings, colors and the side of every accessory consistent.', 'suggested'),
  task('expression', 'Expression sheet', 'Characters', '3:2', 'Show the same face in a clean two-by-two grid. Vary only the expression from guarded to surprised, relieved and delighted. Hold framing, hairstyle and lighting constant. Omit labels.', 'suggested'),
  task('outfit', 'Outfit variation', 'Characters', '2:3', 'Redesign the clothes for the specified occasion while keeping the reference face, build and age intact. Show the complete outfit, including footwear and the way the fabric moves.', 'required'),
  task('location', 'Location concept art', 'Places', '16:9', 'Establish a place from the viewpoint of an arriving traveler. Lead the eye from a foreground landmark toward the destination. Use familiar objects for scale and weathering to suggest history.'),
  task('interior', 'Interior illustration', 'Places', '3:2', 'Look into a lived-in space from the threshold. Establish believable walkways, a motivated light source and a focal object that reveals something about the occupant.'),
  task('scene', 'Cinematic scene', 'Scenes', '16:9', 'Capture one decisive beat just before the action resolves. Stage the subjects with clear sight lines and readable gestures. Use foreground and depth to guide attention without inventing another event.'),
  task('cover', 'Book cover', 'Design', '2:3', 'Build a vertical cover around one unmistakable motif. Preserve strong contrast at thumbnail size and leave quiet space for a title and author credit. Render artwork only, without lettering or mockups.'),
  task('object', 'Object concept art', 'Design', '1:1', 'Isolate the object in a three-quarter view. Show how it is held or assembled through material changes, contact shadows, tool marks and one revealing sign of use.'),
  task('animate', 'Animated portrait', 'Motion', '2:3', 'Start from the supplied portrait. Preserve face, costume and framing. Animate a subtle breath, a blink and a small change of gaze. End in a settled pose without a cut.', 'required'),
  task('camera', 'Cinematic camera movement', 'Motion', '16:9', 'Use a single continuous shot. Establish a foreground anchor and move smoothly toward the focal point with natural parallax. Keep spatial relationships stable and ease to a stop.'),
]

// Reusable settings have a deliberately small allowlist. Never spread a draft,
// a model profile, a Codex entry or an archive record into this object.
export function cleanPreset(value: Preset): Preset {
  if (!value || typeof value.id !== 'string' || !/^custom-[a-zA-Z0-9-]{1,100}$/.test(value.id) ||
      typeof value.name !== 'string' || !value.name.trim() || value.name.length > 80 ||
      typeof value.instructions !== 'string' || !value.instructions.trim() || value.instructions.length > 2400 ||
      [value.defaultLighting, value.defaultComposition].some(field => field !== undefined && (typeof field !== 'string' || field.length > 500)) ||
      !categories.includes(value.category) || !['image', 'video'].includes(value.kind) ||
      (value.ratio !== undefined && (typeof value.ratio !== 'string' || !isImageRatio(value.ratio))) ||
      (value.reference !== undefined && !['required', 'suggested'].includes(value.reference))) {
    throw new Error('Check the preset name, instructions, output and optional aspect ratio.')
  }
  return { id: value.id, name: value.name.trim(), kind: value.kind, category: value.category,
    ...(value.defaultLighting?.trim() && { defaultLighting: value.defaultLighting.trim() }),
    ...(value.defaultComposition?.trim() && { defaultComposition: value.defaultComposition.trim() }),
    instructions: value.instructions.trim(), ...(value.ratio && { ratio: value.ratio }), ...(value.reference && { reference: value.reference }) }
}

export function portablePresets(value: PresetLibrary, newId?: () => string): PresetLibrary {
  if (!value || !Array.isArray(value.custom) || !Array.isArray(value.favorites) ||
      value.custom.length > 1000 || value.favorites.length > 1100) throw new Error('Invalid preset library or too many presets.')
  const ids = new Map(builtins.map(item => [item.id, item.id]))
  const custom = value.custom.map(item => {
    const clean = cleanPreset(item)
    if (ids.has(clean.id)) throw new Error('Duplicate generation preset.')
    const id = newId ? 'custom-' + newId() : clean.id
    ids.set(clean.id, id)
    return { ...clean, id }
  })
  return { custom, favorites: [...new Set(value.favorites.flatMap(id => ids.get(id) ?? []))] }
}

// Explicitly project reusable controls. Subject, draft wording, enhancement
// history, reference identities and the number of outputs never travel here.
export function reusableSetup({ definition, lighting, composition }: PresetInput): Preset {
  return { ...definition, defaultLighting: lighting, defaultComposition: composition }
}

export function presetParts(input: PresetInput, kind: MediaKind, references: number, includeSubject = true) {
  const { definition, subject, lighting, composition } = input
  if (definition.kind !== kind) throw new Error('Switch to ' + definition.kind + ' or remove the preset.')
  if (!subject.trim()) throw new Error('Add a subject in the preset.')
  if (!definition.instructions.trim()) throw new Error('Add instructions in the preset.')
  if (definition.reference === 'required' && !references) throw new Error('This preset needs a reference. Choose a picture first.')
  const parts = [{ label: '', text: definition.instructions.trim() }]
  if (includeSubject) parts.push({ label: 'Subject', text: subject.trim() })
  if (lighting?.trim()) parts.push({ label: 'Lighting', text: lighting.trim() })
  if (composition?.trim()) parts.push({ label: kind === 'image' ? 'Composition' : 'Camera movement', text: composition.trim() })
  return parts
}

export function presetText(...args: Parameters<typeof presetParts>) {
  return presetParts(...args).map(({ label, text }) => label ? label + ' — ' + text : text).join('\n')
}
