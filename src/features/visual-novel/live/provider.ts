import { getBookAiSettings } from '../../../data/persistence'
import { initialAiSettings, loadAiSettings, textAiIsConfigured } from '../../../shared/ai/ai-settings'
import { FAKE_PROVIDER_MODEL } from '../../../shared/ai/fake-provider'
import { generationContextDiagnostics } from '../../../shared/context/context-service'
import { streamChatCompletion } from '../../chat/chat-api'
import type { ContextFrame, ReplyAction, TurnRequest } from '../../interactive-story/types'
import { loadVisualNovelSettings } from '../../settings/visual-novel-profiles'

type Messages = ContextFrame['orderedMessages']
type TurnResponse = { raw: string; cachedTokens?: number }
type NarrativePurpose = 'memory' | 'finish' | 'suggestions'
type ModelBudget = Pick<Awaited<ReturnType<typeof connection>>, 'model' | 'limit' | 'mainEffectiveContextLimit'>

async function connection(bookId: string, approvedModel?: string) {
  const [settings, visual] = await Promise.all([
    getBookAiSettings(bookId, loadAiSettings().favorites), loadVisualNovelSettings(bookId),
  ])
  const { provider, mainThinkingEffort, mainEffectiveContextLimit } = settings
  const model = visual.textModel.trim() || settings.mainModel.trim()
  if (!textAiIsConfigured({ ...settings, mainModel: model }) || (provider !== 'fake' && model === FAKE_PROVIDER_MODEL.id)) {
    throw new Error('Choose a Visual Novel text model or a Main model in the Book’s Text profile and configure its text connection in Settings.')
  }
  const baseUrl = settings.baseUrl.trim() || (provider === 'nanogpt' ? initialAiSettings.baseUrl : '')
  if (provider !== 'fake' && !/^https?:\/\//i.test(baseUrl)) throw new Error('Check the text connection URL in Settings.')
  const limit = provider === 'fake' ? FAKE_PROVIDER_MODEL.context_length
    : model === settings.mainModel.trim() ? settings.mainModelContextLength ?? visual.textModelContextLength
      : visual.textModelContextLength
  const current = { suggestions: visual.aiSuggestedResponses === true, provider, model, baseUrl, apiKey: settings.apiKey.trim(), mainThinkingEffort, limit, mainEffectiveContextLimit }
  if (approvedModel !== undefined && approvedModel !== modelLabel(current)) {
    throw new Error('The Book’s model changed. Refresh the model and submit the turn again.')
  }
  return current
}

function modelLabel({ provider, model }: { provider: string; model: string }) {
  if (provider === 'fake') return `Fake · ${model} (offline)`
  return `${provider === 'nanogpt' ? 'NanoGPT' : 'LiteLLM'} · ${model}`
}

export async function liveModelLabel(bookId: string) {
  return modelLabel(await connection(bookId))
}

function orderedText(messages: Messages) {
  // Only ordered text enters the transport, even if a restored object has extra fields.
  const ordered = messages.map(({ role, content }) => {
    if (!['system', 'assistant', 'user'].includes(role) || typeof content !== 'string' || !content.trim()) {
      throw new Error('This turn contains an invalid message.')
    }
    return { role, content }
  })
  if (!ordered.length) throw new Error('This turn has no messages.')
  return ordered
}

function measure({ model, limit, mainEffectiveContextLimit }: ModelBudget, ordered: Messages) {
  // Use the Book's saved catalog metadata and cap. Preparing a turn never
  // starts a model lookup, edits settings or silently trims accepted history.
  const budget = generationContextDiagnostics(model, limit, mainEffectiveContextLimit, JSON.stringify({ messages: ordered }))
  if (!budget.limitValid) throw new Error(budget.limitError)
  const exceedsModel = limit !== undefined && limit < budget.requestTokens + budget.responseReserveTokens
  return { fits: budget.fits && !exceedsModel, maxTokens: budget.responseReserveTokens }
}

export async function liveBudget(bookId: string, approvedModel?: string) {
  const { provider, model, limit, mainEffectiveContextLimit } = await connection(bookId, approvedModel)
  const budget = { model, limit, mainEffectiveContextLimit }
  return {
    model: modelLabel({ provider, model }),
    fits: (messages: Messages) => measure(budget, orderedText(messages)).fits,
  }
}

export async function requestLiveJson(
  bookId: string, messages: Messages, signal: AbortSignal, approvedModel?: string, onFirstToken?: () => void,
): Promise<TurnResponse> {
  return requestJson(bookId, messages, signal, approvedModel, 'turn', onFirstToken)
}

export async function requestNarrativeJson(
  bookId: string, messages: Messages, signal: AbortSignal, approvedModel?: string, purpose: NarrativePurpose = 'memory',
): Promise<string> {
  return (await requestJson(bookId, messages, signal, approvedModel, purpose)).raw
}

async function requestJson(
  bookId: string, messages: Messages, signal: AbortSignal, approvedModel: string | undefined, purpose: 'turn' | NarrativePurpose,
  onFirstToken?: () => void,
): Promise<TurnResponse> {
  signal.throwIfAborted()
  const ordered = orderedText(messages)
  const current = await connection(bookId, approvedModel)
  signal.throwIfAborted()
  const { provider, model, baseUrl, apiKey, mainThinkingEffort } = current
  if (purpose === 'suggestions' && !current.suggestions) throw new Error('AI-suggested responses are off.')
  const { fits, maxTokens } = measure(current, ordered)
  if (!fits) {
    throw new Error('The turn exceeds the selected text model’s context budget. Choose a larger context or start a new scene.')
  }
  if (provider === 'fake') {
    if (purpose === 'memory') return { raw: JSON.stringify({ summary: 'A sound broke the silence.', unresolved: [] }) }
    if (purpose === 'finish') return { raw: JSON.stringify({ summary: 'A sound broke the silence.' }) }
    if (purpose === 'suggestions') return { raw: JSON.stringify({ suggestions: [
      { kind: 'say', text: 'What was that?' }, { kind: 'do', text: 'Listen carefully.' },
    ] }) }
    const last = ordered.at(-1)
    let input: { action?: ReplyAction; fixedResponse?: TurnRequest['fixedResponse'] } | undefined
    try { input = JSON.parse(last?.content ?? '') } catch { /* generic offline prompt */ }
    const playerResponse = input?.fixedResponse ?? input?.action?.parts?.map(part => ({
      speaker: part.kind === 'say' ? 'player' : 'narrator', text: part.text,
    }))
    return { raw: JSON.stringify({ schemaVersion: 2, playerResponse,
      elements: [{ speaker: 'narrator', text: 'A new sound breaks the silence.' }] }) }
  }

  let raw = ''
  // Reuse only the OpenAI-compatible SSE transport. No Chat thread, tools,
  // history compression or Chat usage notifications participate in gameplay.
  const result = await streamChatCompletion({
    provider, apiKey, baseUrl, model, messages: ordered, maxTokens,
    thinking: provider === 'nanogpt' || mainThinkingEffort !== 'default',
    thinkingEffort: mainThinkingEffort, requireComplete: true, suppressChatUsage: true,
  }, ({ content }) => {
    if (!content) return
    if (!raw && !signal.aborted) onFirstToken?.()
    // Bound buffering even if a provider ignores max_tokens.
    if (raw.length + content.length > maxTokens * 16) throw new Error('The turn response is too large.')
    raw += content
  }, signal)
  signal.throwIfAborted()
  if (result.toolCalls.length) throw new Error('A Visual Novel turn cannot call tools.')
  if (!raw.trim()) throw new Error('The model returned an empty turn.')
  if ((result.usage?.completionTokens ?? 0) > maxTokens) throw new Error('The turn exceeded its response budget.')
  const cachedTokens = result.usage?.cachedTokens ?? result.usage?.cacheReadInputTokens
  return cachedTokens !== undefined && Number.isSafeInteger(cachedTokens) && cachedTokens >= 0
    ? { raw, cachedTokens } : { raw }
}
