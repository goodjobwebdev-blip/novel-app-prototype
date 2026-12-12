import type { ChatCompletionInput, ChatToolDefinition } from './chat-api.ts'
import type { NormalizedAssembledRequest } from '../../shared/ai/prompt-composition.ts'

export type FinalizedChatProviderRequest = {
  messages: ChatCompletionInput[]
  tools: ChatToolDefinition[]
  diagnosticText: string
}

/**
 * Freeze the semantic Chat request at the boundary shared by diagnostics,
 * preview, and transport. Nothing downstream may reorder or rewrite it.
 */
export function finalizeChatProviderRequest(request: NormalizedAssembledRequest, urls?: string[]): FinalizedChatProviderRequest {
  const messages = structuredClone(request.providerMessages) as ChatCompletionInput[]
  const tools = structuredClone(request.providerTools) as unknown as ChatToolDefinition[]
  if (urls?.length) {
    // Later user-role instructions can be synthetic continuation messages. Only
    // the actual current turn may receive the writer's images across tool rounds.
    const index = request.parts.filter(part => !part.omitted && part.role)
      .findIndex(part => part.sourceKind === 'current-turn' && part.role === 'user')
    const current = messages[index]
    if (current?.role !== 'user' || typeof current.content !== 'string') throw new Error('No current message for these images.')
    messages[index] = {
      role: 'user',
      content: [
        { type: 'text', text: current.content },
        ...urls.map(url => ({ type: 'image_url' as const, image_url: { url } })),
      ],
    }
  }
  // Keep the payload shape for diagnostics without retaining or tokenizing base64.
  const redact = urls?.length ? (key: string, value: unknown) => key === 'image_url' ? { url: '[attached image]' } : value : undefined
  return {
    messages,
    tools,
    diagnosticText: JSON.stringify({ messages, ...(tools.length ? { tools } : {}) }, redact),
  }
}
