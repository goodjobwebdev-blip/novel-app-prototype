// Fixed origins for the same persistent token, independent of custom connection URLs.
export const NOVELAI_DEFAULT_MODEL = { id: 'glm-4-6', name: 'GLM 4.6' }
// These are app choices, not advertised provider limits. Keep them within the
// smallest output reserve used by generationContextDiagnostics.
export const NOVELAI_OUTPUT_OPTIONS = [256, 512, 1000, 2048]
export const NOVELAI_DEFAULT_OUTPUT = 1000

export function normalizeNovelAiOutput(value: unknown) {
  return typeof value === 'number' && NOVELAI_OUTPUT_OPTIONS.includes(value) ? value : NOVELAI_DEFAULT_OUTPUT
}

export function novelAiOutputTokens(settings: { provider: string; novelaiMaxTokens?: number }) {
  return settings.provider === 'novelai' ? normalizeNovelAiOutput(settings.novelaiMaxTokens) : undefined
}

export function isOutputLimit(reason?: string) {
  return reason === 'length' || reason === 'max_tokens'
}

export class NovelAiOutputLimitError extends Error {
  constructor(tokens: number) {
    super(`NovelAI reached its output token limit. Arc requested up to ${tokens.toLocaleString()} tokens. The response is incomplete. ` +
      (NOVELAI_OUTPUT_OPTIONS.includes(tokens) && tokens < Math.max(...NOVELAI_OUTPUT_OPTIONS)
        ? 'Try a higher limit in AI → Writing → Text models or request a shorter section.'
        : 'Request a shorter section or continue from the last sentence.'))
  }
}

export const NOVELAI_TEXT = 'https://text.novelai.net/oa/v1'
export const NOVELAI_VOICE = 'https://text.novelai.net/ai/generate-voice'
export const NOVELAI_IMAGE = 'https://image.novelai.net/ai/generate-image'

export function novelAiRequest(token: string, accept: string, body?: unknown): RequestInit {
  const key = token.trim()
  if (!key || /\s/.test(key)) throw new Error('Enter the NovelAI persistent API token in AI → Connections.')
  return {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    headers: {
      Authorization: `Bearer ${key}`, Accept: accept,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }
}

// Never echo upstream payloads. They can contain credentials or unpublished prose.
export function novelAiError(status: number, kind: 'text' | 'image' | 'voice') {
  const messages: Record<number, string> = {
    400: 'Check the input length and model settings.',
    401: 'Check the persistent API token in AI → Connections.',
    402: kind === 'image' ? 'Check your Anlas balance.' : 'Check your usage limit and subscription.',
    403: 'Check whether your subscription includes this model.',
    404: 'The selected model or endpoint is unavailable.',
    429: 'Rate limit reached. Wait before trying again.',
  }
  return new Error(`NovelAI (${status}). ${messages[status] ?? 'The request failed. Check service availability.'}`)
}
