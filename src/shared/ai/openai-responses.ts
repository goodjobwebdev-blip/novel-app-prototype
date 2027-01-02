import type {
  ChatCompletionChunk, ChatCompletionRequest, ChatCompletionResult, ChatCompletionUsage,
  ChatToolCall, StreamDiagnostics,
} from '../../features/chat/chat-api'
import { consumeCompletionStream, fetchCompletionResponse, parseCompletionEvent, readCompletionError, redactCompletionKey } from './completion-stream.ts'
import { thinkingRequestParameters } from './thinking-effort.ts'

type Item = Record<string, unknown>
// Chat appends one assistant message after each tool round. Keep its exact output
// items (including phase and encrypted reasoning) at that position until this turn ends.
export type OpenAIRounds = Map<number, Item[]>

function inputItems({ messages, openAIRounds }: ChatCompletionRequest) {
  const input: Item[] = []
  for (const [index, message] of messages.entries()) {
    const { role, content } = message
    if (role === 'tool') {
      if (!message.tool_call_id) throw new Error('Missing tool result ID in the chat history.')
      input.push({ type: 'function_call_output', call_id: message.tool_call_id, output: content ?? '' })
      continue
    }
    if (Array.isArray(content)) {
      input.push({ role, content: content.map(part => part.type === 'text'
        ? { type: 'input_text', text: part.text }
        : { type: 'input_image', image_url: part.image_url.url, detail: 'auto' }) })
      continue
    }
    const calls = role === 'assistant' ? message.tool_calls : undefined
    const output = calls?.length && openAIRounds?.get(index)
    if (output) {
      input.push(...output)
      continue
    }
    // Saved history, including Continue after approval, uses portable calls and
    // results. Never copy another provider's reasoning_content into OpenAI input.
    if (content || !calls?.length) input.push({ role, content: content ?? '' })
    for (const call of calls ?? []) {
      input.push({ type: 'function_call', call_id: call.id, name: call.function.name, arguments: call.function.arguments })
    }
  }
  return input
}

function responseBody(request: ChatCompletionRequest) {
  const tools = request.tools?.map(tool => ({
    type: 'function', name: tool.function.name, description: tool.function.description,
    parameters: tool.function.parameters, strict: false,
  }))
  return {
    model: request.model, input: inputItems(request), stream: true, store: false,
    ...(tools?.length && { tools, tool_choice: 'auto', include: ['reasoning.encrypted_content'] }),
    ...(request.maxTokens !== undefined && { max_output_tokens: request.maxTokens }),
    ...(request.responseFormat && { text: { format: request.responseFormat } }),
    ...thinkingRequestParameters('openai', request.thinking, request.thinkingEffort),
  }
}

function isObject(value: unknown): value is Item {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function usageFrom(value: unknown): ChatCompletionUsage | undefined {
  if (!isObject(value)) return
  const tokens = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined
  const usage = {
    promptTokens: tokens(value.input_tokens),
    completionTokens: tokens(value.output_tokens),
    totalTokens: tokens(value.total_tokens),
    cachedTokens: isObject(value.input_tokens_details) ? tokens(value.input_tokens_details.cached_tokens) : undefined,
  }
  return Object.values(usage).some(n => n !== undefined) ? usage : undefined
}

function providerError(payload: unknown, diagnostics: StreamDiagnostics, key: string) {
  const error = isObject(payload) && isObject(payload.error) ? payload.error : payload
  if (isObject(error)) {
    diagnostics.errorCode = error.code
    diagnostics.errorType = error.type
    if (typeof error.message === 'string' && error.message) {
      return new Error(redactCompletionKey(error.message, key).slice(0, 320))
    }
  }
  return new Error(`OpenAI request failed (HTTP ${diagnostics.status}).`)
}

function completeCall(item: Item): ChatToolCall {
  const { call_id, name, arguments: args } = item
  const invalid = new Error('OpenAI returned an incomplete function call.')
  if (typeof call_id !== 'string' || !call_id || typeof name !== 'string' || !name || typeof args !== 'string') throw invalid
  // Never pass partial JSON to a workspace tool, or quote it in errors.
  let parsed: unknown
  try { parsed = JSON.parse(args) } catch { throw invalid }
  if (!isObject(parsed)) throw invalid
  return { id: call_id, type: 'function', function: { name, arguments: args } }
}

export async function streamOpenAIResponse(
  request: ChatCompletionRequest,
  onChunk: (chunk: ChatCompletionChunk) => void,
  signal: AbortSignal,
  onResponse: (() => void) | undefined,
  diagnostics: StreamDiagnostics,
): Promise<ChatCompletionResult> {
  const baseUrl = request.baseUrl.trim().replace(/\/+$/, '')
  if (!baseUrl) throw new Error('Set the provider endpoint in AI → Connections.')
  const response = await fetchCompletionResponse(baseUrl + '/responses', {
    method: 'POST',
    headers: {
      Accept: 'text/event-stream',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${request.apiKey.trim()}`,
    },
    body: JSON.stringify(responseBody(request)),
  }, signal)
  diagnostics.status = response.status
  diagnostics.stage = 'HTTP response'
  if (!response.ok) {
    diagnostics.source = 'provider HTTP'
    throw providerError(await readCompletionError(response, signal), diagnostics, request.apiKey)
  }
  if (!response.body) throw new Error('OpenAI returned an empty streaming response.')

  const finished = new Map<number, Item>()
  let completed: Item | undefined
  let text = ''
  diagnostics.stage = 'receiving stream'
  diagnostics.source = 'stream read'
  await consumeCompletionStream(response.body, signal, line => {
    if (!line.startsWith('data:')) return false
    const data = line.slice(5).trim()
    if (!data) return false
    if (data === '[DONE]') return true
    diagnostics.source = 'stream parsing'
    const event = parseCompletionEvent(data)
    if (!isObject(event)) throw new Error('OpenAI sent a malformed streaming event.')
    diagnostics.lastFragmentAt = Date.now()
    const { type, delta, item, output_index: index } = event
    const result = isObject(event.response) ? event.response : undefined
    if (type === 'error' || type === 'response.failed' || event.error || result?.error) {
      diagnostics.source = 'provider stream'
      throw providerError(result ?? event, diagnostics, request.apiKey)
    }
    if (type === 'response.incomplete' || result?.status === 'incomplete') {
      const details = result?.incomplete_details
      if (isObject(details) && details.reason === 'max_output_tokens') {
        throw new Error('OpenAI reached its output token limit. The response is incomplete.')
      }
      throw new Error('OpenAI returned an incomplete response.')
    }
    if (type === 'response.completed') {
      if (!result || (result.status !== undefined && result.status !== 'completed')) throw new Error('OpenAI did not complete the response.')
      completed = result
      return true
    }
    if (type === 'response.output_text.delta' && typeof delta === 'string' && delta) {
      text += delta
      onChunk({ content: delta })
    }
    if (type === 'response.reasoning_summary_text.delta' && typeof delta === 'string' && delta) {
      onChunk({ thoughts: delta })
    }
    if (type === 'response.refusal.delta' || type === 'response.refusal.done') throw new Error('OpenAI declined this request.')
    if (type === 'response.function_call_arguments.delta' && delta) diagnostics.argumentsReceived = true
    if (typeof index === 'number' && isObject(item) && (type === 'response.output_item.added' || type === 'response.output_item.done')) {
      if (item.type === 'function_call' && typeof item.name === 'string') {
        diagnostics.toolNames.set(index, item.name)
        if (item.arguments) diagnostics.argumentsReceived = true
      }
      if (type === 'response.output_item.done') finished.set(index, item)
    }
    diagnostics.source = 'stream read'
    return false
  }, onResponse, () => {
    const now = Date.now()
    diagnostics.networkGap = diagnostics.lastNetworkAt === undefined ? undefined : now - diagnostics.lastNetworkAt
    diagnostics.lastNetworkAt = now
  })

  diagnostics.source = 'response validation'
  if (!completed) throw new Error('The OpenAI stream ended before response.completed.')
  // Use the complete response as the authority. Deltas and item.done alone
  // never authorize tool execution, even if they contain valid JSON.
  const output: unknown[] = Array.isArray(completed.output)
    ? completed.output : [...finished.keys()].sort((a, b) => a - b).map(i => finished.get(i))
  const items: Item[] = []
  const toolCalls: ChatToolCall[] = []
  let finalText = ''
  for (const item of output) {
    if (!isObject(item) || (item.status && item.status !== 'completed')) throw new Error('OpenAI returned an incomplete output item.')
    if (item.type === 'function_call') {
      if (!request.tools?.length) throw new Error('OpenAI returned an unexpected tool call.')
      const call = completeCall(item)
      if (toolCalls.some(previous => previous.id === call.id)) throw new Error('OpenAI returned duplicate function call IDs.')
      toolCalls.push(call)
    } else if (item.type === 'message' && Array.isArray(item.content)) {
      for (const part of item.content) {
        if (part.type === 'refusal') throw new Error('OpenAI declined this request.')
        if (part.type === 'output_text' && typeof part.text === 'string') finalText += part.text
      }
    } else if (item.type !== 'reasoning') continue
    items.push(item)
  }
  if (finalText && !finalText.startsWith(text)) throw new Error('OpenAI returned inconsistent streamed text.')
  if (finalText.length > text.length) onChunk({ content: finalText.slice(text.length) })
  if (!toolCalls.length && !(finalText || text).trim()) throw new Error('OpenAI returned no answer or tool call.')
  signal.throwIfAborted()
  if (toolCalls.length) request.openAIRounds?.set(request.messages.length, items)
  const usage = usageFrom(completed.usage)
  const finishReason = toolCalls.length ? 'tool_calls' : 'stop'
  request.onMetadata?.({ finishReason, ...usage })
  return { toolCalls, finishReason, ...(usage && { usage }) }
}
