import { roleProvider, textProviders } from '../../settings/provider-profiles.ts'
import type { AiSettings } from '../../../shared/ai/ai-settings'
import { FAKE_PROVIDER_MODEL } from '../../../shared/ai/fake-provider'
import { novelAiOutputTokens } from '../../../shared/ai/novelai.ts'
import { THINKING_EFFORT_OPTIONS, type ThinkingEffort } from '../../../shared/ai/thinking-effort'
import type { NovelTextOptions, VisualNovelModels } from '../../settings/visual-novel-profile-schema'

export type GenerationRole = {
  model: string
  limit?: number
  effort: ThinkingEffort
  contextLimit: string
  modelSource?: string
  effortSource?: string
}

// Resolve against the current Book every time. Shared VN profiles can be
// linked to different Main profiles. Model and effort inherit independently.
export function resolveGeneration(settings: AiSettings, visual: VisualNovelModels) {
  const mainProvider = roleProvider(settings, 'main')
  const provider = visual.textProvider ?? mainProvider
  // Identical IDs on different providers may have different context lengths.
  const main = provider === mainProvider ? settings.mainModel.trim() : ''
  const contextLimit = visual.contextLimit ?? settings.mainEffectiveContextLimit
  function role(options: NovelTextOptions = {}, parent?: GenerationRole): GenerationRole {
    const source = parent ? 'turn' : 'Main'
    const model = options.textModel?.trim() || parent?.model || main
    const limit = provider === 'fake' ? FAKE_PROVIDER_MODEL.context_length
      : (model === main ? settings.mainModelContextLength : undefined)
        ?? (model === parent?.model ? parent.limit : undefined)
        ?? options.textModelContextLength
    return {
      model, limit, contextLimit,
      effort: options.thinkingEffort ?? parent?.effort ?? settings.mainThinkingEffort,
      modelSource: options.textModel ? undefined : source,
      effortSource: options.thinkingEffort ? undefined : source,
    }
  }

  const turn = role(visual)
  const summary = role(visual.summary, turn)
  const suggestions = visual.aiSuggestedResponses ? role(visual.suggestions, turn) : undefined
  const showTurnDetails = visual.showTurnDetails === true
  const fromMain = visual.contextLimit === undefined
  // Only public generation settings enter the approval. A changed effort,
  // auxiliary model or budget invalidates the previously displayed choice.
  const outputLimit = novelAiOutputTokens({ provider, novelaiMaxTokens: settings.novelaiMaxTokens })
  const approval = JSON.stringify({ provider, turn, summary, suggestions, showTurnDetails, fromMain, outputLimit })
  return { provider, turn, summary, suggestions, showTurnDetails, fromMain, outputLimit, approval }
}

export function generationLabels(plan: ReturnType<typeof resolveGeneration>) {
  const { provider, approval, turn, summary, suggestions, fromMain } = plan
  function label(role: GenerationRole) {
    const model = provider === 'fake' ? `Fake · ${role.model} (offline)`
      : `${textProviders[provider]} · ${role.model}`
    const effort = THINKING_EFFORT_OPTIONS.find(item => item.value === role.effort)!.label
    const source = (name?: string) => name ? ` (from ${name})` : ''
    return `${model}${source(role.modelSource)} · Thinking effort: ${effort}${source(role.effortSource)}`
  }
  return {
    approval, turn: label(turn), summary: label(summary),
    suggestions: suggestions && label(suggestions),
    context: (turn.contextLimit || 'Model maximum') + (fromMain ? ' (from Main)' : ''),
  }
}
