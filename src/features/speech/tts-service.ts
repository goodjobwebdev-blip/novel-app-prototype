import { NOVELAI_VOICE, novelAiError, novelAiRequest } from '../../shared/ai/novelai.ts'
import { defaultTtsOwner, pinTtsCache, readTtsCachePlan, readTtsModelInfo, saveTtsModelInfo, writeTtsCacheChunk, type TtsOwner, type TtsCacheIdentity, type TtsCachePlan } from './tts-cache.ts'
import { readingProse } from '../placeholders/placeholders.ts'
import type { SpeechSettings } from '../../shared/ai/ai-settings'

export type SpeechModel = {
  id: string
  name: string
  voices: string[]
  price?: string
  maxChars?: number
}

export type TtsStatus = 'idle' | 'preparing' | 'generating' | 'playing' | 'paused' | 'waiting' | 'awaiting' | 'stopping' | 'stopped' | 'complete' | 'failed'
export type TtsState = {
  status: TtsStatus
  label: string
  chunkIndex: number
  chunkCount: number
  currentTime?: number
  duration?: number
  cachedChunks?: number
  missingChunks?: number
  canReplay?: boolean
  error?: string
}

type GeneratedAudio = { url: string; objectUrl: boolean; blob?: Blob }
type RetainedPlayback = { label: string; items: GeneratedAudio[]; cache?: TtsCachePlan }

const TTS_EVENT = 'arc-tts-state'
const TTS_BASE = 'https://nano-gpt.com/api'
const AUDIO_MODELS_URL = 'https://nano-gpt.com/api/v1/audio-models?detailed=true&type=tts'

let state: TtsState = { status: 'idle', label: '', chunkIndex: 0, chunkCount: 0 }
let sessionId = 0
let activeController: AbortController | null = null
let activeAudio: HTMLAudioElement | null = null
let nextPart: (() => void) | null = null
let finishActiveAudio: (() => void) | null = null
let retainedPlayback: RetainedPlayback | null = null
let objectUrls = new Set<string>()

function emit(next: TtsState) {
  state = next
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(TTS_EVENT, { detail: next }))
}

export function getTtsState() { return state }
export function dismissTtsState() {
  if (activeController || activeAudio) return
  retainedPlayback = null
  cleanupObjectUrls()
  emit({ status: 'idle', label: '', chunkIndex: 0, chunkCount: 0 })
}
export function subscribeTtsState(listener: (value: TtsState) => void) {
  if (typeof window === 'undefined') return () => undefined
  const handler = (event: Event) => listener((event as CustomEvent<TtsState>).detail)
  window.addEventListener(TTS_EVENT, handler)
  listener(state)
  return () => window.removeEventListener(TTS_EVENT, handler)
}

function finite(value: unknown) {
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) && number > 0 ? number : undefined
}

function stringValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function recordValue(value: unknown) {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function bool(value: unknown) {
  return value === true || value === 'true' || value === 1
}

function extractVoices(model: Record<string, unknown>) {
  const supported = recordValue(model.supported_parameters)
  const metadata = recordValue(model.metadata)
  const raw = supported.voices ?? supported.available_voices ?? supported.voice_options ?? model.voices ?? model.available_voices ?? model.voice_options ?? metadata.voices
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.map((item) => typeof item === 'string' ? item : item && typeof item === 'object' ? stringValue((item as Record<string, unknown>).id) || stringValue((item as Record<string, unknown>).name) : undefined).filter((item): item is string => Boolean(item)))]
}

function extractPrice(model: Record<string, unknown>) {
  const pricing = recordValue(model.pricing)
  const value = stringValue(pricing.display) || stringValue(model.average_price) || stringValue(model.avg_price) || stringValue(model.price) || stringValue(pricing.average)
  if (value) return value
  const currency = (stringValue(pricing.currency) || 'USD').toUpperCase()
  const rates: Array<[unknown, string]> = [
    [pricing.per_thousand_chars, ' / 1k chars'],
    [pricing.per_generation, ' / generation'],
    [pricing.per_second, ' / second'],
    [pricing.per_minute, ' / minute'],
    [pricing.per_character, ' / character'],
  ]
  for (const [raw, unit] of rates) {
    const numeric = finite(raw)
    if (numeric === undefined) continue
    const amount = String(Number(numeric.toFixed(6)))
    return `${currency === 'USD' ? '$' : `${currency} `}${amount}${unit}`
  }
  const numeric = finite(model.average_price) ?? finite(model.avg_price) ?? finite(pricing.average)
  return numeric !== undefined ? String(numeric) : undefined
}

function isTextToSpeechModel(model: Record<string, unknown>) {
  const capabilities = recordValue(model.capabilities)
  if ('text_to_speech' in capabilities) return bool(capabilities.text_to_speech)
  if (Object.keys(capabilities).length) return false
  const modelType = stringValue(model.type) || stringValue(model.model_type) || stringValue(model.category)
  return modelType ? /(?:text[-_ ]?to[-_ ]?speech|\btts\b)/i.test(modelType) : true
}

export async function fetchSpeechModels(apiKey = '', signal?: AbortSignal): Promise<SpeechModel[]> {
  const response = await fetch(AUDIO_MODELS_URL, {
    headers: { Accept: 'application/json', ...(apiKey.trim() ? { Authorization: `Bearer ${apiKey.trim()}` } : {}) },
    signal,
  })
  if (!response.ok) throw new Error(`NanoGPT audio model list failed (${response.status}).`)
  const payload = await response.json().catch(() => ({})) as { data?: unknown[] }
  return (Array.isArray(payload.data) ? payload.data : []).map((raw): SpeechModel | null => {
    const model = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    if (!isTextToSpeechModel(model)) return null
    const id = stringValue(model.id) || stringValue(model.model) || stringValue(model.slug) || ''
    const name = stringValue(model.name) || id
    const supported = recordValue(model.supported_parameters)
    const metadata = recordValue(model.metadata)
    const maxChars = finite(supported.max_chars) ?? finite(supported.max_input_chars) ?? finite(model.max_chars) ?? finite(model.max_input_chars) ?? finite(metadata.max_chars) ?? finite(metadata.max_input_chars)
    return id ? { id, name, voices: extractVoices(model), price: extractPrice(model), maxChars } : null
  }).filter((model): model is SpeechModel => Boolean(model))
}

export function normalizeSpeakableText(markdown: string) {
  return readingProse(markdown)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*(?:[-+*]|\d+[.)])\s+/gm, '')
    .replace(/[*_~`]+/g, '')
    .replace(/<[^>]+>/g, ' ')
    .split(/\n\s*\n+/)
    .map((paragraph) => paragraph.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean)
    .join('\n\n')
}

function knownMaxChars(model: string) {
  if (model.toLowerCase() === 'kokoro-82m') return 10_000
  if (/^(tts-1|tts-1-hd|gpt-4o-mini-tts)$/i.test(model)) return 4_096
  return 8_000
}

function sentenceUnits(text: string) {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    try {
      const segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' })
      return [...segmenter.segment(text)].map((part) => part.segment.trim()).filter(Boolean)
    } catch { /* fallback below */ }
  }
  return text.match(/[^.!?]+[.!?]+(?:[”’"']+)?|[^.!?]+$/g)?.map((value) => value.trim()).filter(Boolean) ?? [text]
}

function splitOversizedUnit(text: string, maxChars: number) {
  const sentences = sentenceUnits(text)
  const chunks: string[] = []
  let current = ''
  const push = () => { if (current.trim()) chunks.push(current.trim()); current = '' }
  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      push()
      for (let start = 0; start < sentence.length;) {
        let end = Math.min(sentence.length, start + maxChars)
        if (end < sentence.length) {
          const space = sentence.lastIndexOf(' ', end)
          if (space > start + maxChars / 2) end = space
          else if (/^[\uDC00-\uDFFF]$/.test(sentence[end])) end--
        }
        chunks.push(sentence.slice(start, end).trim())
        start = end
      }
      continue
    }
    const candidate = current ? `${current} ${sentence}` : sentence
    if (candidate.length > maxChars) push()
    current = current ? `${current} ${sentence}` : sentence
  }
  push()
  return chunks
}

export function buildTtsChunks(markdown: string, model: string, modelInfo?: SpeechModel) {
  return chunkSpeakableText(normalizeSpeakableText(markdown), model, modelInfo)
}

// Stripping Markdown can expose literal [[example]] text from inline code.
// Only recognize placeholders in the original source, once per playback plan.
function chunkSpeakableText(normalized: string, model: string, modelInfo?: SpeechModel) {
  if (!normalized) return []
  const hardMax = Math.max(500, Math.floor(modelInfo?.maxChars ?? knownMaxChars(model)))
  const preferred = Math.max(500, Math.min(hardMax, Math.floor(hardMax * 0.72)))
  const units = normalized.split(/\n\n+/).flatMap((paragraph) => paragraph.length > hardMax ? splitOversizedUnit(paragraph, hardMax) : [paragraph])
  const chunks: string[] = []
  let current = ''
  for (const unit of units) {
    const candidate = current ? `${current}\n\n${unit}` : unit
    if (current && candidate.length > preferred) {
      chunks.push(current)
      current = unit
    } else current = candidate
  }
  if (current) chunks.push(current)
  return chunks
}

export function estimateSpeechRequest(settings: SpeechSettings, markdown: string, modelInfo?: SpeechModel) {
  const text = normalizeSpeakableText(markdown)
  const chunks = speechChunks(settings, text, modelInfo)
  return {
    characters: text.length,
    words: text ? text.split(/\s+/).length : 0,
    chunks: chunks.length,
    price: modelInfo?.price,
  }
}

function speechChunks(settings: SpeechSettings, text: string, modelInfo?: SpeechModel) {
  if (settings.provider !== 'novelai') return chunkSpeakableText(text, settings.model, modelInfo)
  // Keep short passages intact and avoid submitting a chapter as one voice request.
  const maxChars = 1000
  if (text.length <= maxChars) return text ? [text] : []
  return chunkSpeakableText(text, settings.model, { id: settings.model, name: 'NovelAI', voices: [], maxChars })
}
function speechKey(settings: SpeechSettings) {
  return settings.provider === 'novelai' ? settings.novelaiToken?.trim() || '' : settings.apiKey.trim()
}

export function ttsAudioIdentity(settings: SpeechSettings): TtsCacheIdentity {
  if (settings.provider === 'novelai') return {
    provider: settings.provider, profile: 'novelai-speech', endpoint: NOVELAI_VOICE,
    model: settings.model, voice: settings.voice.trim(), format: 'mp3',
    version: 'spoken-projection-2:novelai-parts-1', parameters: { voice: -1 },
  }
  return { provider: settings.provider, profile: 'nanogpt-speech', endpoint: `${TTS_BASE}/tts`, model: settings.model, voice: settings.voice.trim(), format: 'mp3', version: 'spoken-projection-2:paragraph-chunker-1', parameters: {} }
}
export type SpeechPlaybackPlan = { text: string; identity: TtsCacheIdentity; chunks: string[]; cache: TtsCachePlan; modelInfo?: SpeechModel; cachedChunks: number; missingChunks: number; missingCharacters: number }
export async function prepareSpeechPlayback(settings: SpeechSettings, markdown: string, owner: TtsOwner = defaultTtsOwner, signal?: AbortSignal): Promise<SpeechPlaybackPlan> {
  const text = normalizeSpeakableText(markdown)
  if (!text) throw new Error('There is no readable text for this action.')
  if (settings.provider !== 'nanogpt' && settings.provider !== 'novelai') throw new Error('Unsupported TTS provider.')
  if (settings.provider === 'novelai' && !['v1', 'v2'].includes(settings.model)) throw new Error('Choose a NovelAI voice model in Speech settings.')
  if (!settings.model.trim()) throw new Error('Choose a TTS model in Speech settings.')
  if (!settings.voice.trim()) throw new Error('Choose a TTS voice in Speech settings.')
  const identity = ttsAudioIdentity(settings)
  let modelInfo = settings.provider === 'novelai' ? undefined : await readTtsModelInfo<SpeechModel>(settings.model)
  signal?.throwIfAborted()
  let chunks = speechChunks(settings, text, modelInfo), cache = await readTtsCachePlan(owner, identity, chunks)
  signal?.throwIfAborted()
  const needsAudio = cache.cached.some(blob => !blob)
  if (needsAudio && settings.provider === 'novelai' && !speechKey(settings)) throw new Error('Add your NovelAI persistent API token in AI → Connections.')
  if (needsAudio && settings.provider === 'nanogpt') {
    if (!settings.apiKey.trim()) throw new Error('Add a NanoGPT Speech API key in Speech settings to generate missing audio.')
    const models = await fetchSpeechModels(settings.apiKey, signal).catch(error => { signal?.throwIfAborted(); return [] as SpeechModel[] })
    signal?.throwIfAborted()
    const currentInfo = models.find(model => model.id === settings.model)
    if (models.length && !currentInfo) throw new Error(`Saved TTS model “${settings.model}” is unavailable. Choose another model in Speech settings.`)
    if (currentInfo?.voices.length && !currentInfo.voices.includes(settings.voice)) throw new Error(`Saved voice “${settings.voice}” is unavailable for ${settings.model}.`)
    if (currentInfo) { modelInfo = currentInfo; await saveTtsModelInfo(settings.model, modelInfo) }
    const currentChunks = chunkSpeakableText(text, settings.model, modelInfo)
    if (JSON.stringify(chunks) !== JSON.stringify(currentChunks)) { chunks = currentChunks; cache = await readTtsCachePlan(owner, identity, chunks) }
  }
  const missing = new Map<string, string>()
  chunks.forEach((chunk, index) => { if (!cache.cached[index]) missing.set(cache.keys[index], chunk) })
  return { text, identity, chunks, cache, modelInfo, cachedChunks: cache.cached.filter(Boolean).length, missingChunks: missing.size, missingCharacters: [...missing.values()].reduce((sum, text) => sum + text.length, 0) }
}
function audioFromBlob(blob: Blob): GeneratedAudio { const url = URL.createObjectURL(blob); objectUrls.add(url); return { url, objectUrl: true, blob } }
async function downloadableAudio(url: string, signal: AbortSignal): Promise<GeneratedAudio> {
  // A failed asset download can still use the provider URL for temporary playback.
  try { const response = await fetch(url, { signal }); if (response.ok) { const blob = await response.blob(); if (blob.size) return audioFromBlob(blob) } } catch { signal.throwIfAborted() }
  return { url, objectUrl: false }
}

function safeError(payload: unknown, fallback: string) {
  if (!payload || typeof payload !== 'object') return fallback
  const value = payload as Record<string, unknown>
  const error = value.error
  if (typeof error === 'string' && error.trim()) return error.slice(0, 240)
  if (error && typeof error === 'object' && typeof (error as Record<string, unknown>).message === 'string') return String((error as Record<string, unknown>).message).slice(0, 240)
  if (typeof value.message === 'string' && value.message.trim()) return value.message.slice(0, 240)
  return fallback
}

async function pollAudioUrl(ticket: Record<string, unknown>, apiKey: string, signal: AbortSignal) {
  const runId = stringValue(ticket.runId)
  const model = stringValue(ticket.model)
  if (!runId || !model) throw new Error('NanoGPT queued TTS without a usable run identifier.')
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    const params = new URLSearchParams({ runId, model })
    if (typeof ticket.cost === 'number') params.set('cost', String(ticket.cost))
    if (typeof ticket.paymentSource === 'string') params.set('paymentSource', ticket.paymentSource)
    if (typeof ticket.isApiRequest === 'boolean') params.set('isApiRequest', String(ticket.isApiRequest))
    const response = await fetch(`${TTS_BASE}/tts/status?${params}`, { headers: { 'x-api-key': apiKey }, signal })
    const payload = await response.json().catch(() => ({})) as Record<string, unknown>
    if (!response.ok) throw new Error(safeError(payload, `NanoGPT TTS status failed (${response.status}).`))
    if (payload.status === 'completed' && typeof payload.audioUrl === 'string') return payload.audioUrl
    if (payload.status === 'error' || payload.status === 'failed') throw new Error(safeError(payload, 'NanoGPT TTS generation failed.'))
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(resolve, 2500)
      signal.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')) }, { once: true })
    })
  }
  throw new Error('NanoGPT TTS timed out while waiting for generated audio.')
}

async function requestChunk(settings: SpeechSettings, text: string, signal: AbortSignal): Promise<GeneratedAudio> {
  if (settings.provider === 'novelai') {
    signal.throwIfAborted()
    const response = await fetch(NOVELAI_VOICE, {
      ...novelAiRequest(speechKey(settings), 'audio/mpeg', {
        text, version: settings.model, voice: -1, seed: settings.voice.trim(), opus: false,
      }), signal,
    })
    if (!response.ok) throw novelAiError(response.status, 'voice')
    const audio = await response.blob()
    signal.throwIfAborted()
    const bytes = new Uint8Array(await audio.slice(0, 3).arrayBuffer())
    const mp3 = (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) || String.fromCharCode(...bytes) === 'ID3'
    if (audio.size < 4 || !mp3 || !/^audio\/(mpeg|mp3)\b/i.test(audio.type)) throw new Error('NovelAI returned invalid MP3 audio.')
    signal.throwIfAborted()
    return audioFromBlob(audio)
  }
  const response = await fetch(`${TTS_BASE}/tts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': settings.apiKey.trim() },
    body: JSON.stringify({ text, model: settings.model, ...(settings.voice.trim() ? { voice: settings.voice.trim() } : {}), response_format: 'mp3' }),
    signal,
  })
  if (response.status === 202) {
    const ticket = await response.json().catch(() => ({})) as Record<string, unknown>
    return downloadableAudio(await pollAudioUrl(ticket, settings.apiKey.trim(), signal), signal)
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}))
    throw new Error(safeError(payload, `NanoGPT TTS failed (${response.status}).`))
  }
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('application/json')) {
    const payload = await response.json().catch(() => ({})) as Record<string, unknown>
    if (typeof payload.audioUrl !== 'string' || !payload.audioUrl) throw new Error('NanoGPT TTS returned no audio URL.')
    return downloadableAudio(payload.audioUrl, signal)
  }
  const blob = await response.blob()
  if (!blob.size) throw new Error('NanoGPT TTS returned empty audio.')
  return audioFromBlob(blob)
}

function cleanupObjectUrls() {
  objectUrls.forEach((url) => URL.revokeObjectURL(url))
  objectUrls = new Set()
}

export function stopTtsSession() {
  if (!activeController && !activeAudio) return
  emit({ ...state, status: 'stopping' })
  const canReplay = Boolean(retainedPlayback?.items.length)
  sessionId += 1
  activeController?.abort()
  activeController = null
  if (activeAudio) {
    activeAudio.pause()
    activeAudio.src = ''
    activeAudio = null
  }
  finishActiveAudio?.()
  finishActiveAudio = null
  if (!canReplay) cleanupObjectUrls()
  emit({ ...state, status: 'stopped', canReplay, error: undefined })
}

export function generateNextTtsPart() {
  nextPart?.()
}

function waitForPartRequest(signal: AbortSignal, chunkIndex: number) {
  signal.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    const finish = () => {
      signal.removeEventListener('abort', finish)
      if (nextPart === finish) nextPart = null
      if (signal.aborted) reject(signal.reason)
      else resolve()
    }
    nextPart = finish
    signal.addEventListener('abort', finish, { once: true })
    emit({ ...state, status: 'awaiting', chunkIndex, currentTime: 0, duration: 0 })
  })
}

export function pauseTtsSession() {
  if (!activeAudio || state.status !== 'playing') return
  activeAudio.pause()
  emit({ ...state, status: 'paused' })
}

export async function resumeTtsSession() {
  if (!activeAudio || state.status !== 'paused') return
  await activeAudio.play()
  emit({ ...state, status: 'playing' })
}

function playableDuration(audio: HTMLAudioElement) {
  return Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0
}

function emitPlaybackProgress(audio: HTMLAudioElement) {
  if (activeAudio !== audio) return
  emit({
    ...state,
    currentTime: Math.max(0, Number.isFinite(audio.currentTime) ? audio.currentTime : 0),
    duration: playableDuration(audio),
  })
}

export function seekTtsTo(seconds: number) {
  if (!activeAudio || !Number.isFinite(seconds)) return
  const duration = playableDuration(activeAudio)
  activeAudio.currentTime = Math.max(0, Math.min(duration || seconds, seconds))
  emitPlaybackProgress(activeAudio)
}

export function seekTtsBy(seconds: number) {
  if (!activeAudio || !Number.isFinite(seconds)) return
  seekTtsTo((Number.isFinite(activeAudio.currentTime) ? activeAudio.currentTime : 0) + seconds)
}

async function playAudio(url: string, currentSession: number, chunkIndex: number, chunkCount: number, label: string) {
  if (currentSession !== sessionId) return
  const audio = new Audio(url)
  activeAudio = audio
  emit({ ...state, status: 'playing', label, chunkIndex, chunkCount, currentTime: 0, duration: 0, canReplay: Boolean(retainedPlayback) })
  await new Promise<void>((resolve, reject) => {
    let settled = false
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      if (finishActiveAudio === stop) finishActiveAudio = null
      if (activeAudio === audio) activeAudio = null
      if (error) reject(error); else resolve()
    }
    const stop = () => finish()
    finishActiveAudio = stop
    audio.onloadedmetadata = () => emitPlaybackProgress(audio)
    audio.ondurationchange = () => emitPlaybackProgress(audio)
    audio.ontimeupdate = () => emitPlaybackProgress(audio)
    audio.onended = () => { emitPlaybackProgress(audio); finish() }
    audio.onerror = () => finish(new Error('The browser could not play generated audio.'))
    audio.play().catch((error) => finish(error instanceof Error ? error : new Error('The browser could not play generated audio.')))
  })
}

async function playRetained(currentSession: number, playback: RetainedPlayback) {
  const controller = new AbortController()
  activeController = controller
  const release = playback.cache ? await pinTtsCache(playback.cache) : () => undefined
  try {
    for (let index = 0; index < playback.items.length; index += 1) {
      if (controller.signal.aborted || currentSession !== sessionId) return
      await playAudio(playback.items[index].url, currentSession, index + 1, playback.items.length, playback.label)
    }
    if (currentSession === sessionId) emit({ ...state, status: 'complete', canReplay: true, error: undefined })
  } catch (error) {
    if (controller.signal.aborted || currentSession !== sessionId) return
    emit({ ...state, status: 'failed', canReplay: true, error: error instanceof Error ? error.message : 'The browser could not replay generated audio.' })
  } finally {
    release()
    if (currentSession === sessionId) {
      activeController = null
      activeAudio = null
      finishActiveAudio = null
    }
  }
}

export async function replayTtsSession() {
  if (!retainedPlayback?.items.length || activeController || activeAudio) return
  const currentSession = ++sessionId
  await playRetained(currentSession, retainedPlayback)
}

export async function startTtsSession(settings: SpeechSettings, markdown: string, label = 'Read aloud', owner: TtsOwner = defaultTtsOwner, prepared?: SpeechPlaybackPlan) {
  stopTtsSession()
  retainedPlayback = null
  cleanupObjectUrls()
  settings = structuredClone(settings)
  const currentSession = ++sessionId
  const controller = new AbortController()
  activeController = controller
  emit({ status: 'preparing', label, chunkIndex: 0, chunkCount: 0, currentTime: 0, duration: 0, canReplay: false })
  let plan: SpeechPlaybackPlan
  try {
    plan = prepared && prepared.text === normalizeSpeakableText(markdown) && JSON.stringify(prepared.identity) === JSON.stringify(ttsAudioIdentity(settings)) && JSON.stringify(prepared.cache.owner) === JSON.stringify(owner) ? prepared : await prepareSpeechPlayback(settings, markdown, owner, controller.signal)
    controller.signal.throwIfAborted()
    if (plan.missingChunks && !speechKey(settings)) throw new Error('Add a Speech API key to generate missing audio.')
  } catch (error) {
    if (currentSession !== sessionId || controller.signal.aborted) return
    activeController = null
    emit({ status: 'failed', label, chunkIndex: 0, chunkCount: 0, error: error instanceof Error ? error.message : 'Could not prepare speech.' })
    throw error
  }
  const chunks = plan.chunks, count = chunks.length, releaseCache = await pinTtsCache(plan.cache)
  if (currentSession !== sessionId || controller.signal.aborted) { releaseCache(); return }
  emit({ status: 'generating', label, chunkIndex: 0, chunkCount: count, cachedChunks: plan.cachedChunks, missingChunks: plan.missingChunks, currentTime: 0, duration: 0, canReplay: false })
  const generatedItems: GeneratedAudio[] = new Array(count)
  // Read aloud authorizes one NovelAI request. Never prefetch additional uncached parts.
  const manual = settings.provider === 'novelai'
  const deferred = (manual ? [] : chunks).map(() => {
    let resolve!: (value: { url: string; objectUrl: boolean }) => void
    let reject!: (reason?: unknown) => void
    const promise = new Promise<{ url: string; objectUrl: boolean }>((res, rej) => { resolve = res; reject = rej })
    // Workers may reject chunks that the ordered playback loop never reaches after a fatal failure.
    // Mark every deferred rejection as observed while preserving rejection for later awaiters.
    void promise.catch(() => undefined)
    return { promise, resolve, reject, ready: false }
  })
  const inFlight = new Map<string, Promise<GeneratedAudio>>()
  const getAudio = (index: number) => {
    const key = plan.cache.keys[index]
    let work = inFlight.get(key)
    if (!work) { work = (async () => {
      const cached = plan.cache.cached[index]
      const result = cached ? audioFromBlob(cached) : await requestChunk(settings, chunks[index], controller.signal)
      if (!cached && result.blob && !controller.signal.aborted) await writeTtsCacheChunk(plan.cache, index, result.blob)
      return result
    })(); inFlight.set(key, work) }
    return work
  }
  let nextIndex = 0
  let fatalError: unknown
  const concurrency = Math.max(1, Math.min(8, Number.parseInt(settings.maxParallelRequests, 10) || 1))
  const worker = async () => {
    while (currentSession === sessionId && !controller.signal.aborted) {
      const index = nextIndex++
      if (index >= chunks.length) return
      try {
        const result = await getAudio(index)
        if (controller.signal.aborted || currentSession !== sessionId || fatalError !== undefined) {
          if (result.objectUrl) {
            URL.revokeObjectURL(result.url)
            objectUrls.delete(result.url)
          }
          return
        }
        generatedItems[index] = result
        deferred[index].ready = true
        deferred[index].resolve(result)
      } catch (error) {
        deferred[index].reject(error)
        if (!controller.signal.aborted && currentSession === sessionId && fatalError === undefined) {
          fatalError = error
          controller.abort()
        }
        return
      }
    }
  }
  const abortPending = () => { deferred.forEach(item => { if (!item.ready) item.reject(new DOMException('Aborted', 'AbortError')) }); activeAudio?.pause(); finishActiveAudio?.() }
  controller.signal.addEventListener('abort', abortPending, { once: true })
  const workers = Array.from({ length: Math.min(concurrency, deferred.length) }, () => worker())

  let completed = false
  try {
    let requested = false
    for (let index = 0; index < count; index += 1) {
      if (manual) {
        if (!plan.cache.cached[index] && !inFlight.has(plan.cache.keys[index])) {
          if (requested) await waitForPartRequest(controller.signal, index + 1)
          controller.signal.throwIfAborted()
          requested = true
          emit({ ...state, status: 'generating', chunkIndex: index + 1, currentTime: 0, duration: 0 })
        }
        generatedItems[index] = await getAudio(index)
        controller.signal.throwIfAborted()
      } else {
        if (!deferred[index].ready && index > 0) emit({ ...state, status: 'waiting', label, chunkIndex: index, chunkCount: count, currentTime: 0, duration: 0, canReplay: false })
        await deferred[index].promise
      }
      await playAudio(generatedItems[index].url, currentSession, index + 1, count, label)
      if (fatalError !== undefined) throw fatalError
      if (controller.signal.aborted || currentSession !== sessionId) return
    }
    await Promise.allSettled(workers)
    if (currentSession === sessionId) {
      retainedPlayback = { label, items: generatedItems, cache: plan.cache }
      completed = true
      emit({ ...state, status: 'complete', label, chunkIndex: count, chunkCount: count, canReplay: true, error: undefined })
    }
  } catch (error) {
    const userCancelled = currentSession !== sessionId || (controller.signal.aborted && fatalError === undefined)
    if (!userCancelled && fatalError === undefined) {
      fatalError = error
      controller.abort()
    }
    await Promise.allSettled(workers)
    if (userCancelled) return
    const failure = fatalError ?? error
    const message = failure instanceof Error ? failure.message : 'Text-to-speech failed.'
    if (currentSession === sessionId) emit({ status: 'failed', label, chunkIndex: state.chunkIndex, chunkCount: count, error: message })
    throw failure
  } finally {
    controller.signal.removeEventListener('abort', abortPending)
    releaseCache()
    if (currentSession === sessionId) {
      activeController = null
      activeAudio = null
      finishActiveAudio = null
      if (!completed) {
        retainedPlayback = null
        cleanupObjectUrls()
      }
    }
  }
}
