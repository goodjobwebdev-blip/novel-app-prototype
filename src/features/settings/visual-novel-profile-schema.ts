import { defaultTurnPrompt, defaultImagePrompt, imageVariables, turnVariables } from '../visual-novel/live/templates'
import { illustrationModes } from '../interactive-story/illustrations.ts'
import type { IllustrationMode } from '../interactive-story/types.ts'
import { validateReferences, type IllustrationReferences } from './illustration-references'

export const visualNovelKinds = ['visualNovel', 'vnPrompt', 'vnImagePrompt'] as const
export type VisualNovelKind = typeof visualNovelKinds[number]
export type VisualNovelPromptKind = Exclude<VisualNovelKind, 'visualNovel'>
export const visualNovelLabels = {
  visualNovel: 'Visual Novel',
  vnPrompt: 'Visual Novel turn prompt',
  vnImagePrompt: 'Visual Novel image prompt',
}

export type VisualNovelModels = {
  textModel: string
  textModelContextLength?: number
  imageAlias: string
  illustrationRatio?: string
  automaticIllustrations: boolean
  illustrationReferences?: IllustrationReferences
  aiSuggestedResponses?: boolean
  turnLength: 'standard' | 'short' | 'long'
  illustrationMode?: IllustrationMode
  illustrationFrequency: 'all' | 'first'
}

export type IllustrationTiming = Pick<VisualNovelModels, 'illustrationMode' | 'illustrationFrequency'>

export function initialNovelFields(kind: VisualNovelKind) {
  if (kind === 'visualNovel') {
    const visualNovel: VisualNovelModels = {
      textModel: '', imageAlias: '', automaticIllustrations: false, turnLength: 'standard', illustrationFrequency: 'all',
    }
    return { visualNovel }
  }
  return { template: kind === 'vnPrompt' ? defaultTurnPrompt : defaultImagePrompt }
}

export function validateNovelModels(value?: VisualNovelModels): VisualNovelModels {
  if (!value || typeof value.textModel !== 'string' || typeof value.imageAlias !== 'string'
    || (value.aiSuggestedResponses !== undefined && typeof value.aiSuggestedResponses !== 'boolean')
    || typeof value.automaticIllustrations !== 'boolean'
    || (value.illustrationMode !== undefined && !illustrationModes.includes(value.illustrationMode))
    || !['standard', 'short', 'long'].includes(value.turnLength)
    || !['all', 'first'].includes(value.illustrationFrequency)) throw new Error('Invalid Visual Novel profile.')
  const { textModel, textModelContextLength, imageAlias, illustrationRatio, automaticIllustrations, turnLength, illustrationFrequency } = value
  const illustrationReferences = validateReferences(value.illustrationReferences)
  if (illustrationRatio !== undefined && (typeof illustrationRatio !== 'string' || !/^[1-9]\d{0,4}:[1-9]\d{0,4}$/.test(illustrationRatio))) {
    throw new Error('Invalid Visual Novel illustration aspect ratio.')
  }
  if (textModelContextLength !== undefined && (!Number.isSafeInteger(textModelContextLength) || textModelContextLength <= 0)) {
    throw new Error('Visual Novel model context length must be a positive integer.')
  }
  return {
    textModel: textModel.trim(), ...(textModel.trim() && textModelContextLength ? { textModelContextLength } : {}),
    imageAlias: imageAlias.trim(), ...(illustrationRatio ? { illustrationRatio } : {}),
    ...(value.aiSuggestedResponses && { aiSuggestedResponses: true }),
    ...(value.illustrationMode && value.illustrationMode !== 'cinematic' && { illustrationMode: value.illustrationMode }),
    ...(illustrationReferences && { illustrationReferences }),
    automaticIllustrations, turnLength, illustrationFrequency,
  }
}

export function templateError(kind: VisualNovelPromptKind, template?: string) {
  if (typeof template !== 'string' || !template.trim()) return 'Enter a prompt or restore the original template.'
  const variables: readonly string[] = kind === 'vnPrompt' ? turnVariables : imageVariables
  const unsupported = template.match(/{{[^{}]*}}/g)?.find(name => !variables.includes(name))
  if (unsupported) return `Unknown prompt variable ${unsupported}.`
}
