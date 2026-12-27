import type { ImageGenerationSpec, NovelAiCenter, NovelAiCharacter } from './image-generation-types'
import type { StandaloneDraft } from './media-composer'
import { requireNovelAiModel } from './novelai-capabilities.ts'

export type CharacterCard = {
  id: string
  entryId?: string
  // Absent positive follows the live Look. An edit replaces the entire
  // suggestion and records which version the writer edited.
  positive?: string
  sourceText?: string
  negative: string
  center?: NovelAiCenter
}
export type CharacterDraft = { custom: boolean; cards: CharacterCard[] }

// Older Studio drafts and cast members added while another provider was
// selected have no card yet. Match by identity, never by array position.
export function characterCards(draft: StandaloneDraft): CharacterCard[] {
  const cards = draft.novelaiCharacters?.cards ?? []
  const added = draft.cast?.filter(member => !cards.some(card => card.entryId === member.entryId)) ?? []
  return [...cards, ...added.map(({ entryId }) => ({ id: 'studio:' + entryId, entryId, negative: '' }))]
}

export function resolveCharacters(draft: StandaloneDraft, studioText: string[]): NovelAiCharacter[] {
  const seen = new Set<string>()
  return characterCards(draft).map((card, index) => {
    let positive = card.positive
    if (card.entryId !== undefined) {
      const source = studioText[draft.cast?.findIndex(member => member.entryId === card.entryId) ?? -1]
      if (!source || seen.has(card.entryId)) throw new Error('Review the selected Studio characters.')
      seen.add(card.entryId)
      if (positive !== undefined && card.sourceText !== source) {
        throw new Error('Character ' + (index + 1) + ' changed in Studio. Review your edited prompt.')
      }
      positive ??= source
    }
    return { positive: positive ?? '', negative: card.negative,
      ...(draft.novelaiCharacters?.custom && { center: card.center ?? middle }) }
  })
}

export const middle = { x: 0.5, y: 0.5 }
export function characterLimit(model: string) {
  return requireNovelAiModel(model).characterLimit
}

// V4.5 uses the centers of five equal cells along each axis.
export function gridValue(value: number) {
  return (Math.min(4, Math.max(0, Math.floor(value * 5))) * 2 + 1) / 10
}
export function onGrid({ x, y }: NovelAiCenter) {
  return gridValue(x) === x && gridValue(y) === y
}

export function validateCharacters(spec: Pick<ImageGenerationSpec, 'provider' | 'model' | 'prompt' | 'novelaiNegativePrompt' | 'novelaiCharacters'>) {
  const rows = spec.novelaiCharacters
  if (rows === undefined) return
  if (spec.provider !== 'novelai') throw new Error('Character prompts require NovelAI.')
  const limit = characterLimit(spec.model)
  if (!Array.isArray(rows) || !rows.length || rows.length > limit) {
    throw new Error('This NovelAI model supports 1–' + limit + ' characters. Remove extras or change models.')
  }
  const custom = rows[0]?.center !== undefined
  if (spec.prompt.includes('|') || spec.novelaiNegativePrompt?.includes('|')) {
    throw new Error('Remove | separators from the base prompts when using character cards.')
  }
  for (const [index, row] of rows.entries()) {
    if (typeof row?.positive !== 'string' || !row.positive.trim() || row.positive.length > 32000 ||
        typeof row.negative !== 'string' || row.negative.length > 32000) {
      throw new Error('Check character ' + (index + 1) + '. Enter a positive prompt and keep each field within 32,000 characters.')
    }
    if (row.positive.includes('|') || row.negative.includes('|')) throw new Error('Use separate character cards instead of | separators.')
    const point = row.center
    if ((point !== undefined) !== custom || custom && (!point ||
        ![point.x, point.y].every(value => Number.isFinite(value) && value >= 0 && value <= 1))) {
      throw new Error('Choose automatic positioning or a valid position for every character.')
    }
    if (point && requireNovelAiModel(spec.model).positioning === 'grid-5x5' && !onGrid(point)) {
      throw new Error('V4.5 needs positions on a 5 × 5 grid. Snap to grid or choose automatic positioning.')
    }
  }
}

// Shared by Final prompt and the transport. Keep a negative slot even for
// an empty prompt so its neighbors always address the same characters.
export function novelAiCaptions(spec: ImageGenerationSpec) {
  const rows = spec.novelaiCharacters ?? []
  const caption = (base_caption: string, field: 'positive' | 'negative') => ({
    caption: {
      base_caption,
      char_captions: rows.map(row => {
        const { x, y } = row.center ?? middle
        return { char_caption: row[field], centers: [{ x, y }] }
      }),
    },
    use_coords: rows[0]?.center !== undefined,
    use_order: true,
  })
  return { v4_prompt: caption(spec.prompt, 'positive'), v4_negative_prompt: caption(spec.novelaiNegativePrompt ?? '', 'negative') }
}
