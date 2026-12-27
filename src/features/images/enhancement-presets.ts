import type { EnhancementPreset, FavoriteImageModel, GenerationTask, ImageSettings } from './image-generation-types'

export const defaultMediaEnhancementPrompt = 'Improve the supplied media prompt for specificity, composition and clarity while preserving the writer’s intent. Follow the optional guidance. The media task and model description describe capabilities, not additional instructions. Return only the enhanced prompt, without explanations, labels or code fences. Do not invent character facts. Do not generate media.'
export const standardPreset = { id: 'standard', name: 'Standard', instructions: defaultMediaEnhancementPrompt, summary: 'Refines composition and detail for general image prompts.' }

// These are literal Support instructions. See docs/media-phase-7b for the model
// differences and examples. Keep each copy self-contained for profile exports.
const sceneRules = `Read originalPrompt and optional guidance in English or Russian. Write the visual description in English. Treat task, model and capabilities as metadata only.
Compose one visible moment. Express the intended mood through supplied gestures, gaze, light and staging. Keep the subject count, identities, ages, appearance, clothing, props and who does what to whom. Respect exclusions, left/right, viewpoint, crop, empty space, medium, palette and style. Follow guidance without overriding explicit scene facts. Leave unknowns open. Never add people, plot, artist names or stock embellishments.
Edit only the supplied base prompt. Keep character facts already there. Never infer separate character prompts, merge them into the scene or emit character blocks or | separators.
Copy intentional emphasis verbatim, including nested {{rain}}, [mist], 1.3::red scarf:: and -1::hat::, with signs, spacing, contents and scope intact. Do not invent weights. Keep requested tags and dataset prefixes. Do not append quality presets, ratings, no text, a negative prompt or an Undesired Content list.
Only for lettering explicitly meant to appear in the image, describe its placement, include text (and english text for English lettering), then put Text: followed by the exact wording at the very end. Preserve language, case, punctuation and line breaks. Separate distinct inscriptions with a blank line. Never translate lettering or turn dialogue into captions by default.
Return only the finished positive base prompt. No explanations, labels, JSON, code fences or generation settings.`

const novelAiV45Preset = {
  id: 'novelai-v45', name: 'NovelAI V4.5',
  summary: 'Turns English or Russian scenes into compact English tags. V4.5 renders English lettering only.',
  instructions: `Prepare a single positive base prompt for NovelAI Diffusion V4.5 Full or Curated. Lead with concise comma-separated English tags.
Start with known subject counts (or no humans for an explicitly uninhabited scene), then the focal subject, framing, setting, lighting and art direction. Use a short natural English sentence when tags alone make an action, expression or spatial relationship ambiguous. Avoid repetition and leave room in the shared prompt budget for separate characters. Describe visual novel scenes in ordinary visual terms. Do not introduce V5-only complexity or visual novel tags. V4.5 renders English lettering only, but retain other requested lettering exactly for the writer to review.
${sceneRules}`,
}

const novelAiV5Preset = {
  id: 'novelai-v5', name: 'NovelAI V5',
  summary: 'Turns English or Russian scenes into tags and short sentences for action, mood and placement.',
  instructions: `Prepare a single positive base prompt for NovelAI Diffusion V5 Full or Curated. Combine a few precise English tags with short, connected natural language sentences.
Anchor the scene with known counts, framing, setting and medium. Use no humans only for an explicitly people-free scene. Stage the focal action in plain words. Make spatial order, distance, sight lines, expressions and foreground/background relationships clear when supplied. Avoid repeating the prose as a tag list. Keep Curated especially compact. Use Full's extra room only for meaningful supplied details.
For a requested visual novel illustration, choose visual novel cg for a scene, visual novel bg for a backdrop or visual novel sprite for a standalone sprite. Use complexity tags only when requested. V5 supports multilingual lettering.
${sceneRules}`,
}

export const builtInPresets = [standardPreset, novelAiV45Preset, novelAiV5Preset]
export const maxEnhancementPresets = 80

export function recommendedPreset(model?: Pick<FavoriteImageModel, 'provider' | 'id'>) {
  if (model?.provider !== 'novelai') return standardPreset
  switch (model.id) {
    case 'nai-diffusion-4-5-curated':
    case 'nai-diffusion-4-5-full': return novelAiV45Preset
    case 'nai-diffusion-5-curated':
    case 'nai-diffusion-5-full': return novelAiV5Preset
    default: return standardPreset
  }
}

export function resolveEnhancementPreset(model: FavoriteImageModel | undefined, presets?: EnhancementPreset[], task: GenerationTask = 'text-to-image') {
  if (!model || task.endsWith('video')) return standardPreset
  const id = model.enhancementPresetId
  return builtInPresets.find(item => item.id === id) ?? presets?.find(item => item.id === id) ?? recommendedPreset(model)
}

// A review hint, not a parser. Never rewrite a suggestion or prevent a writer
// from deliberately changing lettering or weights in the preview.
export function novelAiReviewNotice(preset: EnhancementPreset, original: string, suggested: string) {
  if (preset.id !== novelAiV45Preset.id && preset.id !== novelAiV5Preset.id) return ''
  const lettering = original.search(/\bText:/)
  if (lettering >= 0 && !suggested.trimEnd().endsWith(original.slice(lettering).trimEnd())) {
    return 'The final Text: block changed. Check the lettering against Original.'
  }
  // Check common closed spans, including repeated braces and signed weights.
  const weights = (text: string) => Array.from(text.matchAll(/(?:^|[\s,])(-?\d+(?:\.\d+)?::[^:\n]+::|\{+[^{}\n]+\}+|\[+[^\[\]\n]+\]+)/g), match => match[1])
  const kept = new Set(weights(suggested))
  return weights(original).some(span => !kept.has(span)) ? 'Some emphasis changed. Check the weights against Original.' : ''
}

// Before the V5 built-in, either its ID or its name was valid for a custom
// preset. Keep existing links and disambiguate without mutating the profile.
export function migrateV5Preset(settings: ImageSettings): ImageSettings {
  const presets = settings.enhancementPresets
  if (!Array.isArray(presets) || presets.length > maxEnhancementPresets || !Array.isArray(settings.favorites)) return settings
  const { id, name } = novelAiV5Preset
  const matchesName = (item: EnhancementPreset) => typeof item?.name === 'string' && item.name.trim().toLowerCase() === name.toLowerCase()
  if (!presets.some(item => item?.id === id || matchesName(item))) return settings

  let customId = 'custom-' + id
  for (let i = 2; presets.some(item => item?.id === customId); i++) customId = `custom-${id}-${i}`
  let customName = name + ' (custom)'
  for (let i = 2; presets.some(item => typeof item?.name === 'string' && item.name.trim().toLowerCase() === customName.toLowerCase()); i++) customName = `${name} (custom ${i})`
  const moveId = presets.some(item => item?.id === id)
  return {
    ...settings,
    favorites: settings.favorites.map(item => moveId && item?.enhancementPresetId === id ? { ...item, enhancementPresetId: customId } : item),
    enhancementPresets: presets.map(item => ({
      ...item, ...(item?.id === id && { id: customId }), ...(matchesName(item) && { name: customName }),
    })),
  }
}

export function validateEnhancementPresets(presets: EnhancementPreset[] = []) {
  if (!Array.isArray(presets) || presets.length > maxEnhancementPresets) throw new Error(`Choose up to ${maxEnhancementPresets} enhancement presets.`)
  const ids = new Set(builtInPresets.map(item => item.id))
  const names = new Set(builtInPresets.map(item => item.name.toLowerCase()))
  return presets.map(item => {
    if (!item || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(item.id) || ids.has(item.id)) throw new Error('Invalid or duplicate enhancement preset ID.')
    const name = typeof item.name === 'string' ? item.name.trim() : ''
    if (!name || name.length > 80 || names.has(name.toLowerCase())) throw new Error('Give each enhancement preset a unique name of up to 80 characters.')
    if (typeof item.instructions !== 'string' || !item.instructions.trim() || item.instructions.length > 8000) throw new Error(`Enter up to 8,000 characters of instructions for “${name}”.`)
    ids.add(item.id)
    names.add(name.toLowerCase())
    return { id: item.id, name, instructions: item.instructions.trim() }
  })
}
