import { forTextProvider, textProviders } from '../../settings/provider-profiles.ts'
import { getBookAiSettings } from '../../../data/persistence'
import { initialAiSettings, loadAiSettings, textAiIsConfigured, type AiProvider } from '../../../shared/ai/ai-settings'
import { getCachedModelCatalog } from '../../../shared/ai/model-catalog.ts'
import { redactCompletionKey } from '../../../shared/ai/completion-stream'
import { generationLabels, resolveGeneration, type GenerationRole } from './generation'
import { FAKE_PROVIDER_MODEL } from '../../../shared/ai/fake-provider'
import { generationContextDiagnostics } from '../../../shared/context/context-service'
import { streamChatCompletion } from '../../chat/chat-api'
import type { ContextFrame, ReplyAction, TurnRequest } from '../../interactive-story/types'
import { loadVisualNovelSettings } from '../../settings/visual-novel-profiles'

type Messages = ContextFrame['orderedMessages']
export type TurnDetails = {
  provider: string
  model: string
  messages: Messages
  response?: string
  finishReason?: string
  reasoning?: string
  elapsedMs?: number
  inputTokens?: number
  outputTokens?: number
}
type TurnResponse = { raw: string; cachedTokens?: number; details?: TurnDetails }
type NarrativePurpose = 'memory' | 'finish' | 'suggestions'

function supportsJsonOutput(provider: AiProvider, baseUrl: string, apiKey: string, model: string) {
  if (provider === 'deepseek' || provider === 'openai' || provider === 'openrouter') return true
  if (provider === 'novelai' || provider === 'fake') return false
  // A custom endpoint or proxy can reject unsupported parameters. Use only
  // the selected connection's existing catalog, never a lookup or trial call.
  const cached = getCachedModelCatalog({ provider, baseUrl, apiKey })?.models.find(item => item.id === model)
  return cached?.supports_response_format
    ?? (provider === 'nanogpt' && baseUrl.replace(/\/+$/, '') === initialAiSettings.baseUrl)
}

async function connection(bookId: string, approvalKey?: string) {
  const [bookSettings, visual] = await Promise.all([
    getBookAiSettings(bookId, loadAiSettings().favorites), loadVisualNovelSettings(bookId),
  ])
  const plan = resolveGeneration(bookSettings, visual)
  const { provider, turn } = plan
  const settings = forTextProvider(bookSettings, provider)
  if (!textAiIsConfigured({ ...settings, mainModel: turn.model }) || (provider !== 'fake' && turn.model === FAKE_PROVIDER_MODEL.id)) {
    if (visual.textProvider) {
      throw new Error(`Check the turn model in AI → Visual Novel and the ${textProviders[provider]} connection in AI → Connections.`)
    }
    throw new Error('Choose a Visual Novel text model or a Main model in the Book’s Text profile and configure its text connection in Settings.')
  }
  const baseUrl = settings.baseUrl.trim() || (provider === 'nanogpt' ? initialAiSettings.baseUrl : '')
  if (provider !== 'fake' && !/^https?:\/\//i.test(baseUrl)) throw new Error('Check the text connection URL in Settings.')
  if (approvalKey !== undefined && approvalKey !== plan.approval) {
    throw new Error('The Book’s model changed or its generation settings were updated. Refresh models and try again.')
  }
  return { plan, baseUrl, apiKey: settings.apiKey.trim() }
}

export async function liveGenerationSettings(bookId: string) {
  return generationLabels((await connection(bookId)).plan)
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

function measure({ model, limit, contextLimit }: GenerationRole, ordered: Messages) {
  // Use the Book's saved catalog metadata and cap. Preparing a turn never
  // starts a model lookup, edits settings or silently trims accepted history.
  const budget = generationContextDiagnostics(model, limit, contextLimit, JSON.stringify({ messages: ordered }))
  if (!budget.limitValid) throw new Error(budget.limitError)
  const exceedsModel = limit !== undefined && limit < budget.requestTokens + budget.responseReserveTokens
  return { fits: budget.fits && !exceedsModel, maxTokens: budget.responseReserveTokens }
}

export async function liveBudget(bookId: string, approvalKey?: string) {
  const { plan: { provider, turn, summary, approval } } = await connection(bookId, approvalKey)
  return {
    approval, provider,
    fits: (messages: Messages) => measure(turn, orderedText(messages)).fits,
    summaryFits: (messages: Messages) => measure(summary, orderedText(messages)).fits,
  }
}

export async function requestLiveJson(
  bookId: string, messages: Messages, signal: AbortSignal, approvalKey?: string, onFirstToken?: () => void,
  onDetails?: (details: TurnDetails) => void,
): Promise<TurnResponse> {
  return requestJson(bookId, messages, signal, approvalKey, 'turn', onFirstToken, onDetails)
}

export async function requestNarrativeJson(
  bookId: string, messages: Messages, signal: AbortSignal, approvalKey?: string, purpose: NarrativePurpose = 'memory',
): Promise<string> {
  return (await requestJson(bookId, messages, signal, approvalKey, purpose)).raw
}

async function requestJson(
  bookId: string, messages: Messages, signal: AbortSignal, approvalKey: string | undefined, purpose: 'turn' | NarrativePurpose,
  onFirstToken?: () => void, onDetails?: (details: TurnDetails) => void,
): Promise<TurnResponse> {
  signal.throwIfAborted()
  const ordered = orderedText(messages)
  const current = await connection(bookId, approvalKey)
  signal.throwIfAborted()
  const { plan, baseUrl, apiKey } = current
  const { provider } = plan
  const role = purpose === 'turn' ? plan.turn : purpose === 'suggestions' ? plan.suggestions : plan.summary
  if (!role) throw new Error('AI-suggested responses are off.')
  const { model, effort } = role
  if ((provider === 'fake') !== (model === FAKE_PROVIDER_MODEL.id)) {
    throw new Error('Choose a Visual Novel model that matches the selected text connection.')
  }
  const { fits, maxTokens: reserve } = measure(role, ordered)
  const maxTokens = Math.min(reserve, plan.outputLimit ?? reserve)
  if (!fits) {
    throw new Error('The turn exceeds the selected text model’s context budget. Choose a larger context or start a new scene.')
  }
  // Capture the actual ordered messages after memory compaction. Only these
  // display fields may leave the transport, never headers or connection data.
  const clean = (text: string) => redactCompletionKey(text, apiKey)
  const inspection: TurnDetails | undefined = purpose === 'turn' && plan.showTurnDetails ? {
    provider, model: clean(model), messages: ordered.map(({ role, content }) => ({ role, content: clean(content) })),
  } : undefined
  const started = Date.now()
  if (inspection) onDetails?.(inspection)
  function complete(response: TurnResponse, metrics?: Pick<TurnDetails, 'inputTokens' | 'outputTokens' | 'finishReason' | 'reasoning'>) {
    if (inspection) {
      response.details = { ...inspection, ...metrics, response: clean(response.raw), elapsedMs: Date.now() - started }
      onDetails?.(response.details)
    }
    return response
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
    return complete({ raw: JSON.stringify({ schemaVersion: 2, playerResponse,
      elements: [{ speaker: 'narrator', text: 'A new sound breaks the silence.' }] }) })
  }

  let reasoning = ''
  let raw = ''
  // Reuse only the OpenAI-compatible SSE transport. No Chat thread, tools,
  // history compression or Chat usage notifications participate in gameplay.
  const result = await streamChatCompletion({
    provider, apiKey, baseUrl, model, messages: ordered, maxTokens,
    responseFormat: purpose === 'turn' && supportsJsonOutput(provider, baseUrl, apiKey, model)
      ? { type: 'json_object' } : undefined,
    thinking: provider === 'nanogpt' || provider === 'deepseek' || effort !== 'default',
    thinkingEffort: effort, requireComplete: purpose === 'turn' ? 'detailed' : true, suppressChatUsage: true,
  }, ({ content, thoughts }) => {
    // Separate, bounded display-only data. Never mix it into the JSON parser.
    if (inspection && thoughts && reasoning.length < 16_384) reasoning += thoughts.slice(0, 16_384 - reasoning.length)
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
  const response: TurnResponse = { raw }
  if (cachedTokens !== undefined && Number.isSafeInteger(cachedTokens) && cachedTokens >= 0) response.cachedTokens = cachedTokens
  return complete(response, {
    reasoning: clean(reasoning).slice(0, 16_384), finishReason: result.finishReason,
    inputTokens: result.usage?.promptTokens, outputTokens: result.usage?.completionTokens,
  })
}
