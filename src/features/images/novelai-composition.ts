import type { presetParts } from './generation-presets'
import type { NovelAiCharacter } from './image-generation-types'
import type { PromptBoundaries } from './prompt-boundaries'

export type NovelAiComposition = {
  scene: string
  preset: string
  context: string[]
  style: string
  lettering: string
  prompt: string
  boundaries: PromptBoundaries
}

// Only inspect separators outside emphasis. Leave the author's text and
// the entire first Text: block opaque, including repeated tags and blank lines.
export function splitLettering(value: string) {
  const tags: string[] = []
  let depth = 0, start = 0, numeric = false
  for (const match of value.matchAll(/\\.|::|[{}\[\](),\n]|Text:(?!:)/gu)) {
    const token = match[0]
    if (token.startsWith('\\')) continue
    if (token === '::') numeric = !numeric
    else if ('}])'.includes(token)) depth = Math.max(0, depth - 1)
    else if ('{[('.includes(token)) depth++
    else if (!depth && !numeric) {
      const index = match.index!
      if (token === 'Text:') {
        if (index && !/[\s,]/.test(value[index - 1])) continue
        tags.push(value.slice(start, index))
        return { body: value.slice(0, index), lettering: value.slice(index), tags }
      }
      tags.push(value.slice(start, index))
      start = index + 1
    }
  }
  tags.push(value.slice(start))
  return { body: value, lettering: '', tags }
}

const key = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase()
const plainTags = /^[\p{L}\p{N}\s,_-]+$/u

export function composeNovelAi(base: string, instructions: ReturnType<typeof presetParts>, descriptions: string[],
  direction: string | undefined, characters: NovelAiCharacter[]): NovelAiComposition {
  const { body: scene, lettering: original, tags } = splitLettering(base)
  let lettering = original
  const seen = new Set<string>()
  // Only discard duplicates contributed by later fields. Treat weighted
  // phrases, punctuation and prose as whole units, even with internal commas.
  function remember(text: string, fragments: string[]) {
    seen.add(key(text))
    for (const fragment of fragments) {
      if (plainTags.test(fragment)) seen.add(key(fragment))
    }
  }
  remember(scene, tags)
  for (const { positive } of characters) seen.add(key(positive))

  function add(text: string, label = '') {
    const part = splitLettering(text)
    if (part.lettering) lettering += lettering ? '\n\n' + part.lettering.slice(5).replace(/^ /, '') : part.lettering
    let value = part.body.trim()
    if (!value || seen.has(key(value))) return ''
    if (plainTags.test(value)) {
      const tags = value.split(',')
      const remaining = tags.filter(tag => !seen.has(key(tag)))
      if (remaining.length !== tags.length) value = remaining.map(tag => tag.trim()).filter(Boolean).join(', ')
    }
    if (!value) return ''
    const line = label ? label + ' — ' + value : value
    if (seen.has(key(line))) return ''
    remember(value, part.tags)
    seen.add(key(line))
    return line
  }

  const preset = instructions.map(({ label, text }) => add(text, label)).filter(Boolean).join('\n')
  const context = descriptions.map(text => {
    const separator = text.indexOf(' — ')
    if (separator > 0 && seen.has(key(text.slice(separator + 3)))) return ''
    return add(text)
  }).filter(Boolean)
  const style = add(direction ?? '', 'Art direction')
  const additions = [preset, ...context, style].filter(Boolean).join('\n\n')
  // The prefix includes the author's original whitespace. Gallery can
  // rejoin it with just their inscription, even if other fields add more.
  const join = scene.endsWith('\n') ? '' : '\n\n'
  const body = [scene, additions].filter(Boolean).join(join)
  const gap = body && lettering && (additions || !original) ? '\n\n' : ''
  const prompt = body + gap + lettering
  const boundaries: PromptBoundaries = {}
  if (prompt !== base) {
    boundaries.basePromptLength = scene.length
    if (style) boundaries.novelaiStyle = { offset: body.length - style.length, length: style.length }
    if (original) boundaries.basePromptTail = { offset: body.length + gap.length, length: original.length }
  }
  return { scene, preset, context, style, lettering, prompt, boundaries }
}

export const characterCount = (value = '') => Array.from(value).length

// https://docs.novelai.net/en/image/models/ and /image/textrendering/
// Prompt budgets are approximate. Only the lettering guide uses characters.
export function promptGuide(model: string) {
  if (model === 'nai-diffusion-5-full') return { budget: 'V5 Full · about 1,471 effective tokens for the base prompt', lettering: 750 }
  if (model === 'nai-diffusion-5-curated') return { budget: 'V5 Curated · about 703 effective tokens for the base prompt', lettering: 374 }
  return { budget: 'V4.5 · about 512 T5 tokens shared by the base and all character prompts', lettering: 118 }
}
