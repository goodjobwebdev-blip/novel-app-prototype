import type { SpeechSettings } from '../../shared/ai/ai-settings'

export type SttProvider = 'openai' | 'nanogpt'
export type SttModel = {
  id: string
  provider: SttProvider
  modelId: string
  name: string
  price?: string
  supportsFile: boolean
  supportsLive: boolean
  maxFileSizeMb?: number
  supportedFormats?: string[]
  supportedLanguages?: string[]
}

export type SttTargetKind = 'editor' | 'instruction' | 'chat' | 'media-prompt' | 'memo'
export type SttStatus = 'idle' | 'requesting-permission' | 'recording' | 'recording-live' | 'stopping' | 'transcribing' | 'finalizing' | 'cancelled' | 'failed' | 'completed'
export type SttState = {
  status: SttStatus
  label: string
  target: SttTargetKind | null
  presentation?: 'expanded'
  provider?: SttProvider
  model?: string
  live: boolean
  startedAt?: number
  error?: string
  canRetry?: boolean
}

export type SttTarget = {
  kind: SttTargetKind
  presentation?: 'expanded'
  label: string
  isValid: () => boolean
  onProvisional?: (text: string) => void
  onFinal: (text: string) => void | Promise<void>
  onCancel?: () => void
}

const STT_EVENT = 'arc-stt-state'
const OPENAI_BASE = 'https://api.openai.com/v1'
const NANOGPT_BASE = 'https://nano-gpt.com/api/v1'
const NANOGPT_AUDIO_MODELS = `${NANOGPT_BASE}/audio-models?detailed=true&type=stt`
const OPENAI_TRANSCRIPTION_IDS = /(?:whisper|transcribe)/i

let state: SttState = { status: 'idle', label: '', target: null, live: false }
let currentSession = 0
let active: ActiveSession | null = null

type ActiveSession = {
  id: number
  controller: AbortController
  target: SttTarget
  settings: SpeechSettings
  model: SttModel
  stream?: MediaStream
  recorder?: MediaRecorder
  chunks: BlobPart[]
  // Only a stopped memo can be retried. Drop the audio as soon as we have text.
  memo?: Blob | string
  peer?: RTCPeerConnection
  channel?: RTCDataChannel
  liveItems?: Map<string, { text: string; completed: boolean }>
  liveCommitPending?: boolean
  liveStopRequested?: boolean
  liveSettleTimer?: number
  liveDeadlineTimer?: number
}

function emit(next: SttState) {
  state = next
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(STT_EVENT, { detail: next }))
}

export function getSttState() { return state }
export function subscribeSttState(listener: (value: SttState) => void) {
  if (typeof window === 'undefined') return () => undefined
  const handler = (event: Event) => listener((event as CustomEvent<SttState>).detail)
  window.addEventListener(STT_EVENT, handler)
  listener(state)
  return () => window.removeEventListener(STT_EVENT, handler)
}
export function dismissSttState() {
  if (active?.target.kind === 'memo' && state.canRetry) cancelSttSession()
  if (active) return
  emit({ status: 'idle', label: '', target: null, live: false })
}

function stringValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function finite(value: unknown) {
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) && number > 0 ? number : undefined
}

function bool(value: unknown) { return value === true || value === 'true' || value === 1 }

export function parseTranscriptionModelId(value: string): { provider: SttProvider; modelId: string } | null {
  const separator = value.indexOf(':')
  if (separator <= 0) return null
  const provider = value.slice(0, separator)
  const modelId = value.slice(separator + 1).trim()
  if ((provider !== 'openai' && provider !== 'nanogpt') || !modelId) return null
  return { provider, modelId }
}

function usesManualLiveCommit(modelId: string) {
  return /^(?:gpt-live-transcribe|gpt-realtime-whisper)(?:-|$)/i.test(modelId)
}

export function openAiSupportsLiveTranscription(modelId: string) {
  const normalized = modelId.toLowerCase()
  if (normalized.startsWith('gpt-live-transcribe')) return true
  if (normalized.startsWith('gpt-realtime-whisper')) return true
  if (normalized.startsWith('gpt-4o-mini-transcribe')) return true
  if (normalized.startsWith('gpt-4o-transcribe') && !normalized.startsWith('gpt-4o-transcribe-diarize')) return true
  return false
}

function normalizeOpenAiModel(raw: unknown): SttModel | null {
  const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const modelId = stringValue(value.id)
  if (!modelId || !OPENAI_TRANSCRIPTION_IDS.test(modelId)) return null
  return {
    id: `openai:${modelId}`,
    provider: 'openai',
    modelId,
    name: modelId,
    supportsFile: true,
    supportsLive: openAiSupportsLiveTranscription(modelId),
    maxFileSizeMb: 25,
    supportedFormats: ['mp3', 'mp4', 'mpeg', 'mpga', 'm4a', 'wav', 'webm'],
  }
}

function nanoPrice(value: Record<string, unknown>) {
  const pricing = value.pricing && typeof value.pricing === 'object' ? value.pricing as Record<string, unknown> : {}
  const numeric = finite(pricing.per_minute) ?? finite(pricing.perMinute) ?? finite(value.price_per_minute)
  if (numeric !== undefined) return `$${numeric} / min`
  const display = stringValue(pricing.display) || stringValue(value.average_price) || stringValue(value.price)
  return display
}

function normalizeNanoModel(raw: unknown): SttModel | null {
  const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const modelId = stringValue(value.id) || stringValue(value.model) || stringValue(value.slug)
  if (!modelId) return null
  const modelType = stringValue(value.type) || stringValue(value.model_type) || stringValue(value.category)
  if (modelType && !/(?:speech[-_ ]?to[-_ ]?text|\bstt\b)/i.test(modelType)) return null
  const capabilities = value.capabilities && typeof value.capabilities === 'object' ? value.capabilities as Record<string, unknown> : {}
  const parameters = value.supported_parameters && typeof value.supported_parameters === 'object' ? value.supported_parameters as Record<string, unknown> : {}
  const formatsRaw = value.supported_formats ?? parameters.supported_formats
  const languagesRaw = value.supported_languages ?? parameters.supported_languages
  // NanoGPT currently documents synchronous file/URL transcription only. Keep live=false
  // even if upstream metadata exposes a provider-specific streaming hint; Arc has no NanoGPT
  // live transport in v1 and must not advertise a mode it cannot actually run.
  return {
    id: `nanogpt:${modelId}`,
    provider: 'nanogpt',
    modelId,
    name: stringValue(value.name) || modelId,
    price: nanoPrice(value),
    supportsFile: capabilities.speech_to_text === undefined ? true : bool(capabilities.speech_to_text),
    supportsLive: false,
    maxFileSizeMb: finite(parameters.max_file_size_mb) ?? finite(value.max_file_size_mb),
    supportedFormats: Array.isArray(formatsRaw) ? formatsRaw.filter((item): item is string => typeof item === 'string') : undefined,
    supportedLanguages: Array.isArray(languagesRaw) ? languagesRaw.filter((item): item is string => typeof item === 'string') : undefined,
  }
}

async function fetchNanoModels(apiKey: string, signal?: AbortSignal) {
  const response = await fetch(NANOGPT_AUDIO_MODELS, {
    headers: { Accept: 'application/json', ...(apiKey.trim() ? { Authorization: `Bearer ${apiKey.trim()}` } : {}) },
    signal,
  })
  if (!response.ok) throw new Error(`NanoGPT transcription model list failed (${response.status}).`)
  const payload = await response.json().catch(() => ({})) as { data?: unknown[] }
  return (Array.isArray(payload.data) ? payload.data : []).map(normalizeNanoModel).filter((model): model is SttModel => Boolean(model))
}

async function fetchOpenAiModels(apiKey: string, signal?: AbortSignal) {
  if (!apiKey.trim()) return []
  const response = await fetch(`${OPENAI_BASE}/models`, { headers: { Accept: 'application/json', Authorization: `Bearer ${apiKey.trim()}` }, signal })
  if (!response.ok) throw new Error(`OpenAI transcription model list failed (${response.status}).`)
  const payload = await response.json().catch(() => ({})) as { data?: unknown[] }
  return (Array.isArray(payload.data) ? payload.data : []).map(normalizeOpenAiModel).filter((model): model is SttModel => Boolean(model))
}

export async function fetchTranscriptionModels(settings: SpeechSettings, signal?: AbortSignal): Promise<SttModel[]> {
  const [openai, nanogpt] = await Promise.allSettled([
    fetchOpenAiModels(settings.openaiApiKey, signal),
    fetchNanoModels(settings.apiKey, signal),
  ])
  const models = [
    ...(openai.status === 'fulfilled' ? openai.value : []),
    ...(nanogpt.status === 'fulfilled' ? nanogpt.value : []),
  ]
  if (!models.length) {
    const errors = [openai, nanogpt].filter((result): result is PromiseRejectedResult => result.status === 'rejected').map((result) => result.reason instanceof Error ? result.reason.message : String(result.reason))
    if (errors.length) throw new Error(errors.join(' '))
  }
  return models.sort((a, b) => a.provider.localeCompare(b.provider) || a.name.localeCompare(b.name))
}

export function transcriptionModelUnavailable(catalog: SttModel[], provider: SttProvider, selectedId: string) {
  const providerModels = catalog.filter((model) => model.provider === provider)
  return providerModels.length > 0 && !providerModels.some((model) => model.id === selectedId)
}

export function normalizeTranscriptForInsertion(transcript: string, before = '', after = '') {
  const trimmed = transcript.trim()
  if (!trimmed) return ''
  const beforeChar = before.slice(-1)
  const afterChar = after.slice(0, 1)
  const first = trimmed.slice(0, 1)
  const last = trimmed.slice(-1)
  const word = /[\p{L}\p{N}]/u
  const leading = word.test(beforeChar) && word.test(first) ? ' ' : ''
  const trailing = word.test(last) && word.test(afterChar) ? ' ' : ''
  return `${leading}${trimmed}${trailing}`
}

function safeError(payload: unknown, fallback: string) {
  if (!payload || typeof payload !== 'object') return fallback
  const value = payload as Record<string, unknown>
  if (typeof value.error === 'string' && value.error.trim()) return value.error.slice(0, 300)
  if (value.error && typeof value.error === 'object' && typeof (value.error as Record<string, unknown>).message === 'string') return String((value.error as Record<string, unknown>).message).slice(0, 300)
  if (typeof value.message === 'string' && value.message.trim()) return value.message.slice(0, 300)
  return fallback
}

function selectedKey(settings: SpeechSettings, provider: SttProvider) {
  return provider === 'openai' ? settings.openaiApiKey.trim() : settings.apiKey.trim()
}

function chooseRecorderMime() {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
  return candidates.find((candidate) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(candidate)) ?? ''
}

function extensionForMime(mime: string) {
  if (mime.includes('mp4')) return 'm4a'
  if (mime.includes('ogg')) return 'ogg'
  if (mime.includes('wav')) return 'wav'
  return 'webm'
}

async function transcribeBlob(session: ActiveSession, blob: Blob) {
  const { provider, modelId } = session.model
  const key = selectedKey(session.settings, provider)
  const form = new FormData()
  form.append('file', new File([blob], `dictation.${extensionForMime(blob.type)}`, { type: blob.type || 'audio/webm' }))
  form.append('model', modelId)
  form.append('response_format', 'json')
  if (session.settings.transcriptionLanguage !== 'auto' && session.settings.transcriptionLanguage.trim()) form.append('language', session.settings.transcriptionLanguage.trim())
  const endpoint = provider === 'openai' ? `${OPENAI_BASE}/audio/transcriptions` : `${NANOGPT_BASE}/audio/transcriptions`
  const response = await fetch(endpoint, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form, signal: session.controller.signal })
  const contentType = response.headers.get('content-type') ?? ''
  const payload = contentType.includes('application/json') ? await response.json().catch(() => ({})) : await response.text()
  if (!response.ok) throw new Error(safeError(payload, `${provider === 'openai' ? 'OpenAI' : 'NanoGPT'} transcription failed (${response.status}).`))
  if (typeof payload === 'string') return payload.trim()
  const text = payload && typeof payload === 'object' ? stringValue((payload as Record<string, unknown>).text) || stringValue((payload as Record<string, unknown>).transcript) : undefined
  if (!text) throw new Error('The transcription provider returned no text.')
  return text
}

function releaseMicrophone(session: ActiveSession) {
  if (session.recorder) {
    session.recorder.ondataavailable = null
    session.recorder.onerror = null
    session.recorder.onstop = null
    session.recorder = undefined
  }
  session.chunks = []
  session.stream?.getTracks().forEach((track) => track.stop())
  session.stream = undefined
}

function cleanupSession(session: ActiveSession) {
  if (session.liveSettleTimer !== undefined && typeof window !== 'undefined') window.clearTimeout(session.liveSettleTimer)
  if (session.liveDeadlineTimer !== undefined && typeof window !== 'undefined') window.clearTimeout(session.liveDeadlineTimer)
  releaseMicrophone(session)
  session.memo = undefined
  try { session.channel?.close() } catch { /* noop */ }
  try { session.peer?.close() } catch { /* noop */ }
  if (active?.id === session.id) active = null
}

function sessionIsCurrent(session: ActiveSession) {
  return session.id === currentSession && active?.id === session.id && !session.controller.signal.aborted
}

function checkRecordingOwner(session: ActiveSession) {
  if (!sessionIsCurrent(session)) return false
  if (session.target.isValid()) return true
  cancelSttSession()
  return false
}

function sessionState(session: ActiveSession, status: SttStatus, patch: Partial<SttState> = {}) {
  emit({
    status,
    label: session.target.label,
    target: session.target.kind,
    presentation: session.target.presentation,
    provider: session.model.provider,
    model: session.model.modelId,
    live: session.model.supportsLive && session.settings.streamTranscription,
    startedAt: state.startedAt,
    ...patch,
  })
}

async function finalize(session: ActiveSession, transcript: string) {
  if (!checkRecordingOwner(session)) return
  if (!transcript.trim()) throw new Error('The transcription provider returned no text.')
  if (session.target.kind === 'memo') {
    session.memo = transcript
    sessionState(session, 'finalizing')
    if (!session.target.isValid()) throw new Error('The original book is no longer available.')
    await session.target.onFinal(transcript)
  } else {
    if (!session.target.isValid()) throw new Error('The original dictation target is no longer available.')
    session.target.onFinal(transcript)
  }
  cleanupSession(session)
  sessionState(session, 'completed')
}

function failSession(session: ActiveSession, error: unknown) {
  // Explicit cancellation already invalidates the session. A transport AbortError
  // on a still-current request must release the microphone and the busy state.
  if (!sessionIsCurrent(session)) return
  if (session.target.kind === 'memo' && !session.target.isValid()) {
    cleanupSession(session)
    sessionState(session, 'cancelled')
    return
  }
  const message = error instanceof Error ? error.message : 'Speech transcription failed.'
  if (session.memo) {
    sessionState(session, 'failed', { error: message, canRetry: true })
    return
  }
  session.target.onCancel?.()
  cleanupSession(session)
  sessionState(session, 'failed', { error: message })
}

async function finishRecording(session: ActiveSession, recording: Blob | string) {
  try {
    if (!checkRecordingOwner(session)) return
    if (typeof recording !== 'string') {
      sessionState(session, 'transcribing')
      if (!checkRecordingOwner(session)) return
      recording = await transcribeBlob(session, recording)
    }
    await finalize(session, recording)
  } catch (error) { failSession(session, error) }
}

export async function retryMemoTranscription() {
  if (!active?.memo || !state.canRetry) return
  await finishRecording(active, active.memo)
}

async function startRecordedSession(session: ActiveSession) {
  const stream = session.stream
  if (!stream) throw new Error('The microphone stream is no longer available.')
  if (typeof MediaRecorder === 'undefined') throw new Error('This browser does not support recorded transcription.')
  const mimeType = chooseRecorderMime()
  const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
  session.recorder = recorder
  recorder.ondataavailable = (event) => { if (event.data.size) session.chunks.push(event.data) }
  recorder.onerror = (event) => failSession(session, new Error((event as Event & { error?: DOMException }).error?.message || 'Microphone recording failed.'))
  recorder.onstop = () => {
    if (!sessionIsCurrent(session) || session.recorder !== recorder) return
    const blob = new Blob(session.chunks, { type: recorder.mimeType || mimeType || 'audio/webm' })
    releaseMicrophone(session)
    if (session.target.kind === 'memo') {
      if (state.status !== 'stopping' || !blob.size) {
        failSession(session, new Error('No memo was recorded. Try recording again.'))
        return
      }
      session.memo = blob
    }
    void finishRecording(session, blob)
  }
  recorder.start(250)
  sessionState(session, 'recording', { startedAt: Date.now() })
}

function liveCombinedText(session: ActiveSession) {
  return [...(session.liveItems?.values() ?? [])].map((item) => item.text).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
}

function allLiveItemsCompleted(session: ActiveSession) {
  const items = [...(session.liveItems?.values() ?? [])]
  return items.length > 0 && items.every((item) => item.completed)
}

function clearLiveSettleTimer(session: ActiveSession) {
  if (session.liveSettleTimer === undefined || typeof window === 'undefined') return
  window.clearTimeout(session.liveSettleTimer)
  session.liveSettleTimer = undefined
}

function scheduleLiveSettle(session: ActiveSession) {
  if (!session.liveStopRequested || session.liveCommitPending || !sessionIsCurrent(session) || !allLiveItemsCompleted(session) || typeof window === 'undefined') return
  clearLiveSettleTimer(session)
  session.liveSettleTimer = window.setTimeout(() => {
    if (!sessionIsCurrent(session) || !session.liveStopRequested || session.liveCommitPending || !allLiveItemsCompleted(session)) return
    const transcript = liveCombinedText(session)
    if (!transcript) { failSession(session, new Error('The realtime transcription returned no text.')); return }
    void finalize(session, transcript).catch((error) => failSession(session, error))
  }, 350)
}

function armLiveDeadline(session: ActiveSession) {
  if (!sessionIsCurrent(session) || typeof window === 'undefined' || session.liveDeadlineTimer !== undefined) return
  session.liveDeadlineTimer = window.setTimeout(() => {
    if (!sessionIsCurrent(session) || !session.liveStopRequested) return
    const transcript = liveCombinedText(session)
    if (!transcript || (usesManualLiveCommit(session.model.modelId) && (session.liveCommitPending || !allLiveItemsCompleted(session)))) { failSession(session, new Error('Timed out waiting for the final realtime transcript.')); return }
    void finalize(session, transcript).catch((error) => failSession(session, error))
  }, 10_000)
}

function handleRealtimeEvent(session: ActiveSession, raw: unknown) {
  if (!sessionIsCurrent(session)) return
  if (!raw || typeof raw !== 'object') return
  const event = raw as Record<string, unknown>
  const type = stringValue(event.type) ?? ''
  if (type === 'error') {
    failSession(session, new Error(safeError(event, 'OpenAI realtime transcription failed.')))
    return
  }
  if (!session.target.isValid()) {
    failSession(session, new Error('The original dictation target is no longer available.'))
    return
  }
  if (type === 'input_audio_buffer.committed' && session.liveCommitPending) {
    session.liveCommitPending = false
    const committedId = stringValue(event.item_id)
    if (committedId) {
      if (!session.liveItems) session.liveItems = new Map()
      if (!session.liveItems.has(committedId)) session.liveItems.set(committedId, { text: '', completed: false })
    }
    scheduleLiveSettle(session)
    return
  }
  const itemId = stringValue(event.item_id) || stringValue(event.itemId) || 'current'
  if (!session.liveItems) session.liveItems = new Map()
  const current = session.liveItems.get(itemId) ?? { text: '', completed: false }
  if (type === 'conversation.item.input_audio_transcription.delta') {
    clearLiveSettleTimer(session)
    const delta = typeof event.delta === 'string' ? event.delta : ''
    current.text += delta
    current.completed = false
    session.liveItems.set(itemId, current)
    session.target.onProvisional?.(liveCombinedText(session))
    return
  }
  if (type === 'conversation.item.input_audio_transcription.completed') {
    current.text = stringValue(event.transcript) || current.text
    current.completed = true
    session.liveItems.set(itemId, current)
    session.target.onProvisional?.(liveCombinedText(session))
    scheduleLiveSettle(session)
  }
}

async function startOpenAiRealtime(session: ActiveSession) {
  if (!session.stream) throw new Error('The microphone stream is no longer available.')
  if (typeof RTCPeerConnection === 'undefined') throw new Error('Realtime transcription is not supported by this browser.')
  const peer = new RTCPeerConnection()
  session.peer = peer
  session.stream.getTracks().forEach((track) => peer.addTrack(track, session.stream!))
  const channel = peer.createDataChannel('oai-events')
  session.channel = channel
  channel.onmessage = (event) => {
    let payload: unknown
    try { payload = JSON.parse(event.data) } catch { return }
    // A provisional edit can be rejected after a document revision. Never
    // treat a lost target as malformed JSON and keep the microphone live.
    try { handleRealtimeEvent(session, payload) } catch (error) { failSession(session, error) }
  }
  channel.onerror = () => failSession(session, new Error('The OpenAI realtime transcription connection failed.'))
  const offer = await peer.createOffer()
  if (!checkRecordingOwner(session)) return
  await peer.setLocalDescription(offer)
  if (!checkRecordingOwner(session)) return
  const sessionConfig: Record<string, unknown> = {
    type: 'transcription',
    audio: {
      input: {
        // Streaming-only models reject turn-based server VAD. Stop commits their audio.
        turn_detection: usesManualLiveCommit(session.model.modelId) ? null : { type: 'server_vad' },
        transcription: {
          model: session.model.modelId,
          ...(session.settings.transcriptionLanguage !== 'auto' && session.settings.transcriptionLanguage.trim()
            ? session.model.modelId.startsWith('gpt-live-transcribe')
              ? { languages: [session.settings.transcriptionLanguage.trim()] }
              : { language: session.settings.transcriptionLanguage.trim() }
            : {}),
        },
      },
    },
  }
  // JSON config belongs on client_secrets; the WebRTC call accepts raw SDP.
  // Arc is a device-local BYOK app: only the ephemeral token is used for the call.
  const tokenResponse = await fetch(`${OPENAI_BASE}/realtime/client_secrets`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.settings.openaiApiKey.trim()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ session: sessionConfig }),
    signal: session.controller.signal,
  })
  const tokenPayload = await tokenResponse.json().catch(() => null)
  if (!checkRecordingOwner(session)) return
  if (!tokenResponse.ok) throw new Error(safeError(tokenPayload, `OpenAI realtime session setup failed (${tokenResponse.status}).`))
  const token = tokenPayload && typeof tokenPayload === 'object' ? stringValue(tokenPayload.value) : undefined
  if (!token) throw new Error('OpenAI did not return a realtime session token.')
  if (!offer.sdp) throw new Error('The browser did not create a microphone connection offer.')
  const response = await fetch(`${OPENAI_BASE}/realtime/calls`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/sdp', Accept: 'application/sdp' },
    body: offer.sdp,
    signal: session.controller.signal,
  })
  if (!checkRecordingOwner(session)) return
  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    throw new Error(safeError(payload, `OpenAI realtime transcription setup failed (${response.status}).`))
  }
  const answer = await response.text()
  if (!checkRecordingOwner(session)) return
  await peer.setRemoteDescription({ type: 'answer', sdp: answer })
  if (!checkRecordingOwner(session)) return
  sessionState(session, 'recording-live')
}

export async function startSttSession(settings: SpeechSettings, target: SttTarget) {
  if (active) throw new Error('Another dictation session is already active.')
  if (target.kind === 'memo') settings = { ...settings, streamTranscription: false }
  const selected = parseTranscriptionModelId(settings.transcriptionModel)
  if (!selected) throw new Error('Choose a transcription model in Speech settings.')
  const key = selectedKey(settings, selected.provider)
  if (!key) throw new Error(`Add a ${selected.provider === 'openai' ? 'OpenAI' : 'NanoGPT'} Speech API key in Speech settings before dictating.`)
  if (!target.isValid()) throw new Error('The dictation target is no longer available.')
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser does not support microphone recording.')

  const id = ++currentSession
  const controller = new AbortController()
  const fallbackModel: SttModel = {
    id: settings.transcriptionModel,
    provider: selected.provider,
    modelId: selected.modelId,
    name: selected.modelId,
    supportsFile: true,
    supportsLive: selected.provider === 'openai' && openAiSupportsLiveTranscription(selected.modelId),
    maxFileSizeMb: selected.provider === 'openai' ? 25 : undefined,
  }
  const session: ActiveSession = { id, controller, target, settings, model: fallbackModel, chunks: [] }
  active = session
  emit({ status: 'requesting-permission', label: target.label, target: target.kind, presentation: target.presentation, provider: fallbackModel.provider, model: fallbackModel.modelId, live: settings.streamTranscription && fallbackModel.supportsLive, startedAt: Date.now() })

  let catalog: SttModel[] = []
  try {
    catalog = await fetchTranscriptionModels(settings, controller.signal)
  } catch (error) {
    if (!sessionIsCurrent(session)) return
    // A catalog failure is recoverable: attempt the explicitly saved provider-qualified model.
  }
  if (!checkRecordingOwner(session)) return
  const catalogModel = catalog.find((model) => model.id === settings.transcriptionModel)
  if (transcriptionModelUnavailable(catalog, selected.provider, settings.transcriptionModel)) {
    const error = new Error(`Saved transcription model “${settings.transcriptionModel}” is unavailable. Choose another model in Speech settings.`)
    failSession(session, error)
    throw error
  }
  if (catalogModel) session.model = catalogModel

  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  } catch (error) {
    if (!checkRecordingOwner(session)) return
    const message = error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError')
      ? 'Microphone permission was denied. Allow microphone access to use dictation.'
      : error instanceof Error ? error.message : 'Microphone access failed.'
    const failure = new Error(message)
    failSession(session, failure)
    throw failure
  }
  if (!sessionIsCurrent(session)) {
    stream.getTracks().forEach((track) => track.stop())
    return
  }
  session.stream = stream
  if (!checkRecordingOwner(session)) return

  try {
    if (settings.streamTranscription && session.model.supportsLive && session.model.provider === 'openai') await startOpenAiRealtime(session)
    else await startRecordedSession(session)
  } catch (error) {
    if (!sessionIsCurrent(session)) return
    failSession(session, error)
    throw error
  }
}

export function stopSttSession() {
  const session = active
  if (!session) return
  if (state.status === 'recording') {
    sessionState(session, 'stopping')
    try { if (session.recorder?.state === 'recording') session.recorder.stop() }
    catch (error) { failSession(session, error) }
    return
  }
  if (state.status === 'recording-live') {
    sessionState(session, 'finalizing')
    session.liveStopRequested = true
    session.stream?.getTracks().forEach((track) => track.stop())
    if (usesManualLiveCommit(session.model.modelId)) {
      // With VAD disabled, ending the media track does not commit the input buffer.
      // Keep the connection alive until the provider acknowledges and completes it.
      try {
        if (session.channel?.readyState !== 'open') throw new Error('The live dictation connection is not ready. Please try again.')
        session.liveCommitPending = true
        session.channel.send(JSON.stringify({ type: 'input_audio_buffer.commit' }))
      } catch (error) {
        failSession(session, error)
        return
      }
    }
    armLiveDeadline(session)
    scheduleLiveSettle(session)
  }
}

export function cancelSttSession() {
  const session = active
  if (!session) return
  if (session.target.kind === 'memo' && state.status === 'finalizing') return
  currentSession += 1
  session.controller.abort()
  try { if (session.recorder?.state === 'recording') session.recorder.stop() } catch { /* noop */ }
  session.target.onCancel?.()
  cleanupSession(session)
  emit({ status: 'cancelled', label: session.target.label, target: session.target.kind, presentation: session.target.presentation, provider: session.model.provider, model: session.model.modelId, live: session.model.supportsLive && session.settings.streamTranscription })
}

