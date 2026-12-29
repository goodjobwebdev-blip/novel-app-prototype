import type { AiProvider } from '../../shared/ai/ai-settings'
import { isTextProvider } from './provider-profiles.ts'
import { THINKING_EFFORT_OPTIONS, type ThinkingEffort } from '../../shared/ai/thinking-effort'
import { contextLimitInputError } from '../../shared/context/context-limit'
import { defaultTurnPrompt, defaultImagePrompt, imageVariables, turnVariables } from '../visual-novel/live/templates'
import { isImageRatio } from '../images/image-generation-types'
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

// Missing values inherit independently. 'default' requests provider defaults.
export type NovelTextOptions = {
  textModel?: string
  textModelContextLength?: number
  thinkingEffort?: ThinkingEffort
}

export type VisualNovelModels = NovelTextOptions & {
  textProvider?: AiProvider // absent follows the Book’s Main connection
  textModel: string
  contextLimit?: string // absent follows Main, empty uses the model maximum
  summary?: NovelTextOptions
  suggestions?: NovelTextOptions
  showTurnDetails?: boolean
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

function cleanTextOptions(value: NovelTextOptions): NovelTextOptions {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (value.textModel !== undefined && typeof value.textModel !== 'string')) throw new Error('Invalid Visual Novel model.')
  const { textModelContextLength, thinkingEffort } = value
  const textModel = value.textModel?.trim()
  if (textModelContextLength !== undefined && (!Number.isSafeInteger(textModelContextLength) || textModelContextLength <= 0)) {
    throw new Error('Visual Novel model context length must be a positive integer.')
  }
  if (thinkingEffort !== undefined && !THINKING_EFFORT_OPTIONS.some(option => option.value === thinkingEffort)) {
    throw new Error('Invalid Visual Novel thinking effort.')
  }
  return {
    ...(textModel && { textModel, ...(textModelContextLength && { textModelContextLength }) }),
    ...(thinkingEffort && { thinkingEffort }),
  }
}

export function validateNovelModels(value?: VisualNovelModels): VisualNovelModels {
  if (!value || typeof value.textModel !== 'string' || typeof value.imageAlias !== 'string'
    || (value.aiSuggestedResponses !== undefined && typeof value.aiSuggestedResponses !== 'boolean')
    || (value.showTurnDetails !== undefined && typeof value.showTurnDetails !== 'boolean')
    || typeof value.automaticIllustrations !== 'boolean'
    || (value.illustrationMode !== undefined && !illustrationModes.includes(value.illustrationMode))
    || !['standard', 'short', 'long'].includes(value.turnLength)
    || !['all', 'first'].includes(value.illustrationFrequency)) throw new Error('Invalid Visual Novel profile.')
  const { textProvider, contextLimit, imageAlias, illustrationRatio, automaticIllustrations, turnLength, illustrationFrequency } = value
  if (textProvider !== undefined) {
    if (!isTextProvider(textProvider)) throw new Error('Invalid Visual Novel text provider.')
    if (!value.textModel.trim()) throw new Error('Choose a turn model for the selected Visual Novel provider.')
  }
  const illustrationReferences = validateReferences(value.illustrationReferences)
  if (illustrationRatio !== undefined && (typeof illustrationRatio !== 'string' || !isImageRatio(illustrationRatio))) {
    throw new Error('Invalid Visual Novel illustration aspect ratio.')
  }
  if (contextLimit !== undefined) {
    if (typeof contextLimit !== 'string') throw new Error('Invalid Visual Novel context cap.')
    const error = contextLimitInputError(contextLimit)
    if (error) throw new Error(error)
  }
  const summary = cleanTextOptions(value.summary === undefined ? {} : value.summary)
  const suggestions = cleanTextOptions(value.suggestions === undefined ? {} : value.suggestions)
  return {
    ...(textProvider && { textProvider }),
    textModel: '', ...cleanTextOptions(value),
    ...(contextLimit !== undefined && { contextLimit: contextLimit.trim() }),
    ...(Object.keys(summary).length && { summary }),
    ...(Object.keys(suggestions).length && { suggestions }),
    ...(value.showTurnDetails && { showTurnDetails: true }),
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
