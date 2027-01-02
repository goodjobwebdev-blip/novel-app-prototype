import { textProviderBaseUrl } from '../settings/provider-profiles.ts'
import { deepSeekRequest } from '../../shared/ai/deepseek.ts'
import { NOVELAI_DEFAULT_OUTPUT, NovelAiOutputLimitError, isOutputLimit, novelAiError, novelAiRequest } from '../../shared/ai/novelai.ts'
import { thinkingRequestParameters, type ThinkingEffort } from '../../shared/ai/thinking-effort'
import type { AiProvider } from '../../shared/ai/ai-settings'
import { streamFakeProvider } from '../../shared/ai/fake-provider'
import { streamOpenAIResponse, type OpenAIRounds } from '../../shared/ai/openai-responses.ts'
import { consumeCompletionStream, fetchCompletionResponse, parseCompletionEvent, readCompletionError, redactCompletionKey } from '../../shared/ai/completion-stream'

export type ChatToolCall = {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export type ChatToolDefinition = {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export type ChatCompletionMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  reasoning_content?: string
  tool_calls?: ChatToolCall[]
  tool_call_id?: string
}

export type ChatCompletionInput = ChatCompletionMessage | {
  role: 'user'
  content: Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>
}

export type ChatCompletionRequest = {
  apiKey: string
  baseUrl: string
  provider: AiProvider
  model: string
  maxTokens?: number
  responseFormat?: { type: 'json_object' }
  onMetadata?: (metadata: Pick<ChatCompletionUsage, 'promptTokens' | 'completionTokens' | 'totalTokens'> & { finishReason?: string }) => void
  /** Reject partial streams. Opt into 'detailed' to distinguish token limits from early EOF. */
  requireComplete?: boolean | 'detailed'
  /** Other consumers of this transport report usage in their own UI. */
  suppressChatUsage?: boolean
  /** Opt in to chat-specific response validation; defaults to false. */
  validateChatResponse?: boolean
  /** Include safe per-request diagnostics in chat errors. */
  diagnosticRound?: number
  messages: ChatCompletionInput[]
  thinking: boolean
  thinkingEffort?: ThinkingEffort
  tools?: ChatToolDefinition[]
  /** Only the current OpenAI generation owns this state. Never part of saved chat history. */
  openAIRounds?: OpenAIRounds
}

export type ChatCompletionChunk = {
  content?: string
  thoughts?: string
}

export type ChatCompletionUsage = {
  promptTokens?: number
  completionTokens?: number
  totalTokens?: number
  cachedTokens?: number
  cacheReadInputTokens?: number
  cacheCreationInputTokens?: number
}

export type ChatCompletionResult = {
  toolCalls: ChatToolCall[]
  finishReason?: string
  usage?: ChatCompletionUsage
}

type ToolCallFragment = {
  index?: number
  id?: string
  type?: string
  function?: { name?: string; arguments?: string }
}

function completionEndpoint(baseUrl: string) {
  const normalized = baseUrl.trim().replace(/\/+$/, '')
  return `${normalized}/chat/completions`
}

function errorMessage(status: number, payload: unknown, apiKey: string, fallback = `Chat request failed (${status}).`) {
  if (payload && typeof payload === 'object') {
    const value = payload as { message?: unknown; error?: { message?: unknown } | string }
    const message = typeof value.error === 'object' && typeof value.error?.message === 'string'
      ? value.error.message
      : typeof value.error === 'string'
        ? value.error
        : typeof value.message === 'string'
          ? value.message
          : ''
    if (message) return redactCompletionKey(message, apiKey).slice(0, 320)
  }
  return fallback
}

function reasoningText(delta: Record<string, unknown>) {
  if (typeof delta.reasoning_content === 'string') return delta.reasoning_content
  if (typeof delta.reasoning === 'string') return delta.reasoning
  if (typeof delta.thinking === 'string') return delta.thinking
  const details = delta.reasoning_details
  if (!Array.isArray(details)) return ''
  return details.map((item) => {
    if (!item || typeof item !== 'object') return ''
    const value = item as Record<string, unknown>
    if (typeof value.text === 'string') return value.text
    if (typeof value.content === 'string') return value.content
    if (typeof value.reasoning === 'string') return value.reasoning
    return ''
  }).join('')
}

function parseChunk(payload: unknown): { chunk: ChatCompletionChunk; toolFragments: ToolCallFragment[]; finishReason?: string } {
  if (!payload || typeof payload !== 'object') return { chunk: {}, toolFragments: [] }
  const choice = (payload as { choices?: Array<{ delta?: Record<string, unknown>; finish_reason?: unknown }> }).choices?.[0]
  const delta = choice?.delta
  if (!delta) return { chunk: {}, toolFragments: [], finishReason: typeof choice?.finish_reason === 'string' ? choice.finish_reason : undefined }
  return {
    chunk: {
      content: typeof delta.content === 'string' ? delta.content : undefined,
      thoughts: reasoningText(delta) || undefined,
    },
    toolFragments: Array.isArray(delta.tool_calls) ? delta.tool_calls as ToolCallFragment[] : [],
    finishReason: typeof choice?.finish_reason === 'string' ? choice.finish_reason : undefined,
  }
}

function finiteNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function parseUsage(payload: unknown): ChatCompletionUsage {
  if (!payload || typeof payload !== 'object') return {}
  const value = payload as Record<string, unknown>
  const usage = value.usage && typeof value.usage === 'object' ? value.usage as Record<string, unknown> : undefined
  const details = usage?.prompt_tokens_details && typeof usage.prompt_tokens_details === 'object'
    ? usage.prompt_tokens_details as Record<string, unknown>
    : undefined
  if (!usage) return {}
  return {
    promptTokens: finiteNumber(usage.prompt_tokens),
    completionTokens: finiteNumber(usage.completion_tokens),
    totalTokens: finiteNumber(usage.total_tokens),
    cachedTokens: finiteNumber(details?.cached_tokens) ?? finiteNumber(usage.prompt_cache_hit_tokens),
    cacheReadInputTokens: finiteNumber(usage.cache_read_input_tokens) ?? finiteNumber(details?.cache_read_input_tokens),
    cacheCreationInputTokens: finiteNumber(usage.cache_creation_input_tokens) ?? finiteNumber(details?.cache_creation_input_tokens),
  }
}

function hasUsage(usage: ChatCompletionUsage) {
  return Object.values(usage).some((value) => value !== undefined)
}

export type StreamDiagnostics = {
  stage: string
  source?: string
  errorType?: unknown
  errorCode?: unknown
  status?: number
  lastFragmentAt?: number
  lastNetworkAt?: number
  networkGap?: number
  toolNames: Map<number, string>
  argumentsReceived: boolean
}

export async function streamChatCompletion(
  request: ChatCompletionRequest,
  onChunk: (chunk: ChatCompletionChunk) => void,
  signal: AbortSignal,
  onResponse?: () => void,
): Promise<ChatCompletionResult> {
  const startedAt = Date.now()
  const diagnostics: StreamDiagnostics = { stage: 'waiting for response', toolNames: new Map(), argumentsReceived: false }
  try {
    const result = request.provider === 'openai'
      ? await streamOpenAIResponse(request, onChunk, signal, onResponse, diagnostics)
      : await streamChatCompletionRequest(request, onChunk, signal, onResponse, diagnostics)
    if (!request.suppressChatUsage && result.usage && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('arc-chat-cache-usage', { detail: result.usage }))
    }
    return result
  } catch (error) {
    if (error instanceof NovelAiOutputLimitError) throw error
    if (request.diagnosticRound === undefined || signal.aborted || (error instanceof Error && error.name === 'AbortError')) throw error
    const now = Date.now()
    const seconds = (ms: number) => `${Math.max(0, Math.round(ms / 1000))} s`
    // Only known tool names are safe to display; never include streamed arguments/content.
    const names = [...diagnostics.toolNames.values()].map(name => request.tools?.some(tool => tool.function.name === name) ? name : 'unknown tool')
    const message = error instanceof Error ? error.message : 'Chat generation stopped unexpectedly.'
    const field = (value: unknown) => typeof value === 'string'
      ? JSON.stringify(redactCompletionKey(value, request.apiKey).slice(0, 120))
      : typeof value === 'number' && Number.isFinite(value) ? String(value) : 'not provided'
    const detail = [
      `Round: ${request.diagnosticRound}; Stage: ${diagnostics.stage}; HTTP: ${diagnostics.status ?? 'none'}`,
      `Error source: ${diagnostics.source ?? 'request transport'}; Error type: ${field(diagnostics.errorType ?? (error instanceof Error ? error.name : undefined))}; Error code: ${field(diagnostics.errorCode)}`,
      `Tool: ${names.join(', ') || 'not received'}; Tool arguments received: ${diagnostics.argumentsReceived ? 'yes' : 'no'}`,
      `Request duration: ${seconds(now - startedAt)}; Last fragment before error: ${diagnostics.lastFragmentAt === undefined ? 'none' : `${seconds(now - diagnostics.lastFragmentAt)} ago`}`,
      `Gap before last network chunk: ${diagnostics.networkGap === undefined ? 'none' : seconds(diagnostics.networkGap)}`,
    ].join('\n')
    throw new Error(`${errorMessage(0, { message }, request.apiKey)}\n${detail}`, { cause: error })
  }
}

async function streamChatCompletionRequest(
  request: ChatCompletionRequest,
  onChunk: (chunk: ChatCompletionChunk) => void,
  signal: AbortSignal,
  onResponse: (() => void) | undefined,
  diagnostics: StreamDiagnostics,
): Promise<ChatCompletionResult> {
  const providerMessages = request.messages
  if (request.provider === 'fake') {
    if (!providerMessages.every((message): message is ChatCompletionMessage => !Array.isArray(message.content))) {
      throw new Error('Choose a vision-capable Chat model to discuss images.')
    }
    const result = await streamFakeProvider({
      task: 'chat',
      model: request.model,
      messages: providerMessages,
      tools: request.tools,
      thinking: request.thinking,
      thinkingEffort: request.thinkingEffort,
      maxTokens: request.maxTokens,
    }, {
      onResponse,
      onContent: (content) => onChunk({ content }),
      onThoughts: (thoughts) => onChunk({ thoughts }),
    }, signal)
    return { toolCalls: result.toolCalls, finishReason: result.finishReason }
  }

  const novelai = request.provider === 'novelai'
  if (novelai && (request.tools?.length || providerMessages.some(message =>
    typeof message.content !== 'string' || message.role === 'tool' || ('tool_calls' in message && message.tool_calls?.length)))) {
    throw new Error('NovelAI supports text-only chat. Start a conversation without images or tool history.')
  }
  const body: Record<string, unknown> = {
    model: request.model,
    messages: providerMessages,
    stream: true,
  }
  if (request.responseFormat) body.response_format = request.responseFormat
  // NovelAI can default to a very short completion when max_tokens is absent.
  const maxTokens = request.maxTokens ?? (novelai ? NOVELAI_DEFAULT_OUTPUT : undefined)
  if (maxTokens !== undefined) body.max_tokens = maxTokens
  if (!novelai && request.provider !== 'compatible') body.stream_options = { include_usage: true }
  if (request.tools?.length) {
    body.tools = request.tools
    body.tool_choice = 'auto'
  }
  Object.assign(body, thinkingRequestParameters(request.provider, request.thinking, request.thinkingEffort))

  const deepseek = request.provider === 'deepseek'
  const baseUrl = deepseek || novelai ? textProviderBaseUrl(request.provider) : request.baseUrl
  if (!baseUrl.trim()) throw new Error('Set the provider endpoint in AI → Connections.')
  const options: RequestInit = novelai ? novelAiRequest(request.apiKey, 'text/event-stream', body)
    : deepseek ? deepSeekRequest(request.apiKey, body) : {
    method: 'POST',
    headers: {
      Accept: 'text/event-stream',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${request.apiKey.trim()}`,
    },
    body: JSON.stringify(body),
  }
  const response = await fetchCompletionResponse(completionEndpoint(baseUrl), options, signal)

  diagnostics.status = response.status
  diagnostics.stage = 'HTTP response'
  if (!response.ok) {
    if (novelai) throw novelAiError(response.status, 'text')
    const payload = await readCompletionError(response, signal)
    diagnostics.source = 'provider HTTP'
    const value = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {}
    const detail = value.error && typeof value.error === 'object' ? value.error as Record<string, unknown> : value
    diagnostics.errorType = detail.type
    diagnostics.errorCode = detail.code
    throw new Error(errorMessage(response.status, payload, request.apiKey))
  }
  if (!response.body) throw new Error('The provider returned an empty streaming response.')
  let received = false
  let receivedContent = false
  let streamingError = false
  let done = false
  let finishReason: string | undefined
  let usage: ChatCompletionUsage = {}
  const accumulated = new Map<number, ChatToolCall>()

  const appendToolFragment = (fragment: ToolCallFragment, fallbackIndex: number) => {
    const index = Number.isInteger(fragment.index) ? Number(fragment.index) : fallbackIndex
    const current = accumulated.get(index) ?? {
      id: '',
      type: 'function' as const,
      function: { name: '', arguments: '' },
    }
    if (fragment.id) current.id = fragment.id
    if (fragment.function?.name) current.function.name += fragment.function.name
    if (fragment.function?.arguments) current.function.arguments += fragment.function.arguments
    accumulated.set(index, current)
    diagnostics.toolNames.set(index, current.function.name)
    if (fragment.function?.arguments) diagnostics.argumentsReceived = true
    received = true
  }

  const consumeLine = (line: string) => {
    const trimmed = line.trim()
    const providerError = (payload?: unknown) => {
      if (novelai) throw new Error('NovelAI returned a streaming error.')
      diagnostics.source = 'provider stream'
      const value = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {}
      const detail = value.error && typeof value.error === 'object' ? value.error as Record<string, unknown> : value
      diagnostics.errorType = detail.type
      diagnostics.errorCode = detail.code
    }
    if ((novelai || request.requireComplete) && /^event:\s*error$/i.test(trimmed)) throw new Error('The provider returned a streaming error.')
    if (request.validateChatResponse && trimmed.startsWith('event:')) {
      streamingError = /^event:\s*error$/i.test(trimmed)
      return false
    }
    if (!trimmed.startsWith('data:')) return false
    const data = trimmed.slice(5).trim()
    if (!data) return false
    if (data === '[DONE]') {
      if (streamingError) providerError()
      if (streamingError) throw new Error('The provider returned a streaming error.')
      done = true
      return true
    }
    const payload = parseCompletionEvent(data)
    if (streamingError) providerError(payload)
    if ((novelai || request.requireComplete || request.validateChatResponse) && payload && typeof payload === 'object') {
      const value = payload as Record<string, unknown>
      if (streamingError || value.error != null || value.type === 'error' || value.object === 'error') {
        providerError(payload)
        if (request.requireComplete) throw new Error('The provider returned a streaming error.')
        throw new Error(errorMessage(response.status, payload, request.apiKey, 'The provider returned a streaming error.'))
      }
    } else if (streamingError) throw new Error('The provider returned a streaming error.')
    diagnostics.lastFragmentAt = Date.now()
    const nextUsage = parseUsage(payload)
    if (hasUsage(nextUsage)) {
      const definedUsage = Object.fromEntries(Object.entries(nextUsage).filter(([, value]) => value !== undefined)) as Partial<ChatCompletionUsage>
      usage = { ...usage, ...definedUsage }
    }
    const parsed = parseChunk(payload)
    if (novelai && (parsed.toolFragments.length || (parsed.finishReason && !['stop', 'length', 'max_tokens'].includes(parsed.finishReason)))) {
      throw new Error('Unexpected NovelAI response. This connection supports plain text only.')
    }
    if (!novelai && request.requireComplete && parsed.finishReason !== undefined && parsed.finishReason !== 'stop') {
      if (request.requireComplete === 'detailed' && isOutputLimit(parsed.finishReason)) throw new Error('The provider reached its output token limit. The response is incomplete.')
      throw new Error('The provider returned an incomplete response.')
    }
    if (parsed.finishReason) finishReason = parsed.finishReason
    parsed.toolFragments.forEach((fragment, index) => appendToolFragment(fragment, index))
    if (parsed.chunk.content || parsed.chunk.thoughts) {
      received = true
      if (parsed.chunk.content?.trim()) receivedContent = true
      onChunk(parsed.chunk)
    }
    return false
  }

  diagnostics.stage = 'receiving stream'
  diagnostics.source = 'stream read'
  await consumeCompletionStream(response.body, signal, line => {
    diagnostics.source = 'stream parsing'
    const done = consumeLine(line)
    diagnostics.source = 'stream read'
    return done
  }, onResponse, () => {
    const now = Date.now()
    diagnostics.networkGap = diagnostics.lastNetworkAt === undefined ? undefined : now - diagnostics.lastNetworkAt
    diagnostics.lastNetworkAt = now
  })
  diagnostics.source = streamingError ? 'provider stream' : 'response validation'

  if (novelai || deepseek) {
    // Read the entire last delta (and any trailing usage) before reporting a cutoff.
    request.onMetadata?.({ finishReason, promptTokens: usage.promptTokens, completionTokens: usage.completionTokens, totalTokens: usage.totalTokens })
  }
  if (novelai) {
    if (isOutputLimit(finishReason)) throw new NovelAiOutputLimitError(maxTokens!)
    if (!receivedContent || (!done && !finishReason)) throw new Error('NovelAI returned an empty or interrupted response.')
  }
  if (request.requireComplete && !done && finishReason !== 'stop') {
    if (request.requireComplete === 'detailed') throw new Error('The stream ended without a completion signal.')
    throw new Error('The provider did not complete the response.')
  }
  if (deepseek && request.requireComplete && !receivedContent) throw new Error('DeepSeek returned no answer text.')
  if (request.validateChatResponse) {
    if (streamingError) throw new Error('The provider returned a streaming error.')
    if (finishReason === 'length' || finishReason === 'max_tokens') throw new Error(`The provider hit its output token limit (${finishReason}). The response is incomplete; try again or adjust the provider's output limit.`)
    if (finishReason === 'content_filter') throw new Error('The provider stopped the response because of its content filter (content_filter).')
    if (finishReason && !['stop', 'tool_calls'].includes(finishReason)) throw new Error(errorMessage(response.status, { message: `The provider returned an incomplete response (finish_reason: ${finishReason}).` }, request.apiKey))
    if (!done && !finishReason) throw new Error('The provider did not complete the response. The stream was interrupted; try again.')
  }
  if (!received) throw new Error('The provider completed without returning a response.')
  const toolCalls = [...accumulated.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, call], index) => ({
      ...call,
      id: call.id || `tool-call-${index}`,
    }))
    .filter((call) => call.function.name)
  if (request.validateChatResponse && !receivedContent && !toolCalls.length) throw new Error('The provider completed without returning an answer or a tool call (only reasoning or empty content).')
  return { toolCalls, finishReason, ...(hasUsage(usage) ? { usage } : {}) }
}
