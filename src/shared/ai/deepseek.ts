import type { ProviderModel } from './model-catalog'

// https://api-docs.deepseek.com/api/list-models/
type DeepSeekModel = Pick<ProviderModel, 'id' | 'name'> & {
  context_window?: number
  input_modalities?: string[]
}

export function deepSeekModel(model: DeepSeekModel): ProviderModel {
  const length = model.context_window
  const inputs = Array.isArray(model.input_modalities)
    ? model.input_modalities.filter(input => input === 'text' || input === 'image') : []
  return {
    id: model.id,
    name: typeof model.name === 'string' ? model.name : undefined,
    context_length: typeof length === 'number' && Number.isSafeInteger(length) && length > 0 ? length : undefined,
    architecture: inputs.length ? { input_modalities: inputs, modality: inputs.join('+') + '->text' } : undefined,
  }
}

export function deepSeekRequest(apiKey: string, body?: Record<string, unknown>): RequestInit {
  const key = apiKey.trim()
  if (!key || /\s/.test(key)) throw new Error('Enter a DeepSeek API key in AI → Connections.')
  return {
    method: body ? 'POST' : 'GET',
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: body ? 'text/event-stream' : 'application/json',
      ...(body && { 'Content-Type': 'application/json' }),
    },
    ...(body && { body: JSON.stringify(body) }),
  }
}
