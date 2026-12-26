import { novelAiOutputTokens } from '../../shared/ai/novelai.ts'
import { streamTextProviderCompletion } from '../../shared/ai/text-provider'
import { prepareQuickToolRequest } from '../writing/quick-tool-generation'
import type { QuickToolCapture } from '../writing/quick-tools'
import { findPlaceholders, validReplacement } from './placeholders.ts'

const instruction = 'Resolve the selected [[description]] using the surrounding prose and book context. Suggest exactly five distinct replacements that fit the sentence, language, tone and grammar. Each option should replace only the bracketed text.'
const format = 'Return only a JSON array of five plain strings, without numbering, brackets around the names, markup or commentary.'

export function parsePlaceholderSuggestions(output: string, description: string) {
  const invalid = () => new Error('The model did not return five distinct replacements. Tap Suggest to try again.')
  let values: unknown
  try {
    values = JSON.parse(output.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''))
  } catch { throw invalid() }
  if (!Array.isArray(values)) throw invalid()
  const key = (text: string) => text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase()
  const seen = new Set([key(description)])
  const choices: string[] = []
  for (const value of values) {
    if (typeof value !== 'string' || !validReplacement(value) || seen.has(key(value))) continue
    seen.add(key(value))
    choices.push(value.trim())
    if (choices.length === 5) return choices
  }
  throw invalid()
}

export async function suggestPlaceholders(capture: QuickToolCapture, signal: AbortSignal) {
  signal.throwIfAborted()
  const { snapshot } = capture
  const item = findPlaceholders(snapshot.document).find(item => item.from === snapshot.from && item.to === snapshot.to)
  if (capture.document.type !== 'scene' || !item || item.raw !== snapshot.text) throw new Error('Open a placeholder in a scene first.')
  const { settings, model, request } = await prepareQuickToolRequest(capture, instruction, signal, format)
  signal.throwIfAborted()
  let output = ''
  await streamTextProviderCompletion({
    provider: settings.provider, task: 'story', maxTokens: novelAiOutputTokens(settings), thinkingEffort: settings.mainThinkingEffort,
    apiKey: settings.apiKey, baseUrl: settings.baseUrl, model,
    systemPrompt: '', userMessage: '', messages: request.providerMessages,
  }, chunk => { output += chunk }, signal)
  signal.throwIfAborted()
  return parsePlaceholderSuggestions(output, item.description)
}
