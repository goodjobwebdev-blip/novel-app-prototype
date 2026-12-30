import { isTextProvider } from '../../features/settings/provider-profiles.ts'
import { fetchTextModels, getCachedModelCatalog } from './model-catalog.ts'
import type { AiProvider } from './ai-settings'
import { FAKE_PROVIDER_MODEL, streamFakeProvider, type FakeProviderMessage } from './fake-provider'
import { streamChatCompletion, type ChatCompletionMessage } from '../../features/chat/chat-api'
import {
  fetchNanoGPTModelContextLength,
  nanoGPTCompletionMessages,
  streamNanoGPTCompletion,
  type NanoGPTGenerationRequest,
  type NanoGPTStreamLifecycle,
} from './nanogpt'

export type TextProviderTask = 'story' | 'codex' | 'summary' | 'autotitle' | 'autocomplete' | 'character-voice' | 'enhancement'
export type TextProviderGenerationRequest = NanoGPTGenerationRequest & {
  provider: AiProvider
  task: TextProviderTask
  thinking?: boolean
}

function fakeMessages(request: Pick<TextProviderGenerationRequest, 'systemPrompt' | 'contextMessage' | 'userMessage' | 'messages'>): FakeProviderMessage[] {
  return nanoGPTCompletionMessages(request).map((message) => ({
    ...message,
    ...(message.tool_calls ? { tool_calls: message.tool_calls.map((call) => ({ ...call, function: { ...call.function } })) } : {}),
  }))
}

export function textProviderMessages(request: Pick<TextProviderGenerationRequest, 'systemPrompt' | 'contextMessage' | 'userMessage' | 'messages'>) {
  return fakeMessages(request)
}

export function textProviderRequestText(request: Pick<TextProviderGenerationRequest, 'systemPrompt' | 'contextMessage' | 'userMessage' | 'messages'>) {
  return JSON.stringify({ messages: textProviderMessages(request) })
}

export async function fetchTextProviderModelContextLength(request: Pick<TextProviderGenerationRequest, 'provider' | 'apiKey' | 'baseUrl' | 'model'>, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (request.provider === 'fake') return request.model === FAKE_PROVIDER_MODEL.id ? FAKE_PROVIDER_MODEL.context_length : undefined
  if (request.provider === 'deepseek') {
    const cached = getCachedModelCatalog(request)?.models.find(item => item.id === request.model)
    if (cached) return cached.context_length
    const timeout = AbortSignal.timeout(4_000)
    const models = await fetchTextModels(request, signal ? AbortSignal.any([signal, timeout]) : timeout)
    return models.find(item => item.id === request.model)?.context_length
  }
  if (request.provider !== 'nanogpt') return undefined
  return fetchNanoGPTModelContextLength(request.apiKey, request.baseUrl, request.model, signal)
}

export async function streamTextProviderCompletion(
  request: TextProviderGenerationRequest,
  onChunk: (text: string) => void,
  signal: AbortSignal,
  lifecycle: NanoGPTStreamLifecycle = {},
) {
  if (request.provider === 'fake') {
    return streamFakeProvider({
      task: request.task,
      model: request.model,
      messages: textProviderMessages(request),
      thinking: request.thinking === true || (request.thinkingEffort !== undefined && request.thinkingEffort !== 'default'),
      thinkingEffort: request.thinkingEffort,
      maxTokens: request.maxTokens,
    }, {
      onResponse: lifecycle.onResponse,
      onContent: onChunk,
      onThoughts: lifecycle.onThoughts,
    }, signal)
  }
  // Codex keeps inserted text on failure, but a truncated stream must not
  // count as a successful generation or trigger completion-only actions.
  const requireComplete = request.task === 'codex' || request.task === 'autocomplete' || request.task === 'character-voice' || request.task === 'summary' || request.task === 'autotitle' || request.task === 'enhancement'
  if (request.provider === 'nanogpt') {
    const metadata = await streamNanoGPTCompletion({ ...request, requireComplete }, onChunk, signal, lifecycle)
    return { toolCalls: [], finishReason: requireComplete ? metadata.finishReason : 'stop' }
  }
  if (request.provider === 'novelai' && request.task === 'autocomplete') throw new Error('NovelAI requires an explicit generation action.')
  if (isTextProvider(request.provider)) {
    return streamChatCompletion({
      apiKey: request.apiKey,
      baseUrl: request.baseUrl,
      provider: request.provider,
      requireComplete: requireComplete || request.provider === 'deepseek',
      model: request.model,
      messages: textProviderMessages(request) as ChatCompletionMessage[],
      thinking: request.provider === 'deepseek' ? request.thinking ?? (request.task !== 'autocomplete')
        : request.thinking === true || (request.thinkingEffort !== undefined && request.thinkingEffort !== 'default'),
      thinkingEffort: request.thinkingEffort,
      maxTokens: request.maxTokens,
      onMetadata: lifecycle.onMetadata,
    }, (chunk) => {
      if (chunk.thoughts) lifecycle.onThoughts?.(chunk.thoughts)
      if (chunk.content) onChunk(chunk.content)
    }, signal, lifecycle.onResponse)
  }
  throw new Error('Choose a supported text provider in AI settings.')
}
