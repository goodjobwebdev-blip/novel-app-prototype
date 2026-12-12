import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  cancelSttSession, dismissSttState, getSttState, retryMemoTranscription, startSttSession, stopSttSession,
} from '../src/features/speech/stt-service.ts'

const settings = {
  openaiApiKey: 'test-openai', apiKey: 'test-nano', transcriptionLanguage: 'fr',
  transcriptionModel: 'openai:gpt-4o-mini-transcribe', streamTranscription: true,
}
const settle = () => new Promise(resolve => setImmediate(resolve))

function harness(t, respond) {
  const saved = [], calls = []
  const h = { saved, calls, valid: true, requests: 0, stopped: 0, cancelled: 0, audio: 'spoken idea' }
  const stream = { getTracks: () => [{ stop() { h.stopped++ } }] }
  class Recorder {
    static isTypeSupported(mime) { return mime === 'audio/webm' }
    constructor(source, options) { this.stream = source; this.mimeType = options.mimeType }
    start() { this.state = 'recording' }
    stop() {
      this.state = 'inactive'
      this.ondataavailable?.({ data: new Blob([h.audio]) })
      this.onstop?.()
    }
  }
  const navigator = { mediaDevices: { getUserMedia: async () => { h.requests++; await h.permission; return stream } } }
  for (const [key, value] of Object.entries({ navigator, MediaRecorder: Recorder })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else delete globalThis[key]
    })
  }
  t.after(() => { cancelSttSession(); dismissSttState() })
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'gpt-4o-mini-transcribe' }] })
    if (url.includes('/audio-models')) return Response.json({ data: [{ id: 'whisper', type: 'stt' }] })
    calls.push({ url, ...init })
    return respond(calls.length)
  })
  h.target = {
    kind: 'memo', label: 'Voice memo', isValid: () => h.valid,
    onFinal: text => { saved.push(text) }, onCancel: () => { h.cancelled++ },
  }
  return h
}

test('Stop uses the configured file transcription once and waits for the note save', async t => {
  const h = harness(t, () => Response.json({ text: '  La mer monte.  ' }))
  const save = Promise.withResolvers()
  h.target.onFinal = async text => { await save.promise; h.saved.push(text) }
  await startSttSession(settings, h.target)
  assert.equal(getSttState().status, 'recording')
  assert.equal(getSttState().live, false)
  assert.equal(settings.streamTranscription, true)
  assert.equal(h.calls.length, 0)
  stopSttSession()
  stopSttSession()
  try {
    await settle()
    assert.equal(h.stopped, 1)
    assert.equal(h.calls.length, 1)
    const call = h.calls[0]
    assert.equal(call.url, 'https://api.openai.com/v1/audio/transcriptions')
    assert.equal(call.headers.Authorization, 'Bearer test-openai')
    assert.equal(call.body.get('language'), 'fr')
    assert.equal(call.body.get('model'), 'gpt-4o-mini-transcribe')
    assert.equal(await call.body.get('file').text(), h.audio)
    assert.equal(getSttState().status, 'finalizing')
    cancelSttSession()
    dismissSttState()
    await retryMemoTranscription()
    await assert.rejects(startSttSession(settings, h.target), /already active/)
    assert.equal(getSttState().status, 'finalizing')
    assert.equal(h.cancelled, 0)
    assert.equal(h.saved.length, 0)
  } finally { save.resolve(); await settle() }
  assert.deepEqual(h.saved, ['La mer monte.'])
  assert.equal(getSttState().status, 'completed')
  await retryMemoTranscription()
  assert.equal(h.calls.length, 1)
})

test('NanoGPT failures and blank results retry the same audio without a second recording or duplicate note', async t => {
  const h = harness(t, attempt => {
    if (attempt === 1) return Response.json({ error: 'Busy' }, { status: 503 })
    if (attempt === 2) return new Response('  ')
    return Response.json({ transcript: 'Try the ferry.' })
  })
  await startSttSession({ ...settings, transcriptionModel: 'nanogpt:whisper', transcriptionLanguage: 'auto' }, h.target)
  stopSttSession()
  await settle()
  assert.equal(getSttState().status, 'failed')
  assert.equal(getSttState().canRetry, true)
  assert.equal(h.stopped, 1)
  await assert.rejects(startSttSession(settings, h.target), /already active/)
  await retryMemoTranscription()
  assert.equal(getSttState().canRetry, true)
  assert.match(getSttState().error, /no text/i)
  assert.equal(h.saved.length, 0)
  await Promise.all([retryMemoTranscription(), retryMemoTranscription()])
  assert.deepEqual(h.saved, ['Try the ferry.'])
  assert.equal(h.requests, 1)
  assert.equal(h.cancelled, 0)
  assert.equal(h.calls.length, 3)
  for (const call of h.calls) {
    assert.equal(call.url, 'https://nano-gpt.com/api/v1/audio/transcriptions')
    assert.equal(call.headers.Authorization, 'Bearer test-nano')
    assert.equal(call.body.has('language'), false)
    assert.equal(call.body.get('model'), 'whisper')
    assert.equal(await call.body.get('file').text(), h.audio)
  }
})

test('blank plain-text transcription cannot replace a manuscript selection or Arc instruction', async t => {
  const h = harness(t, () => new Response(' \r\n '))
  for (const kind of ['editor', 'instruction']) {
    await startSttSession({ ...settings, streamTranscription: false }, { ...h.target, kind })
    stopSttSession()
    await settle()
    assert.equal(getSttState().status, 'failed')
    assert.match(getSttState().error, /no text/i)
  }
  assert.equal(h.saved.length, 0)
  assert.equal(h.cancelled, 2)
  assert.equal(h.stopped, 2)
})

test('a failed note save retries only the transcript', async t => {
  const h = harness(t, () => Response.json({ text: 'A final twist.' }))
  let attempts = 0
  h.target.onFinal = async text => {
    if (++attempts === 1) throw new Error('Storage unavailable')
    h.saved.push(text)
  }
  await startSttSession(settings, h.target)
  stopSttSession()
  await settle()
  assert.equal(getSttState().canRetry, true)
  assert.equal(getSttState().error, 'Storage unavailable')
  await retryMemoTranscription()
  assert.equal(h.calls.length, 1)
  assert.deepEqual(h.saved, ['A final twist.'])
})

test('cancelling, dismissing or losing the book releases pending audio', async t => {
  const h = harness(t, () => Response.json({ text: '' }))
  await startSttSession(settings, h.target)
  cancelSttSession()
  h.audio = ''
  await startSttSession(settings, h.target)
  stopSttSession()
  assert.equal(getSttState().status, 'failed')
  assert.ok(!getSttState().canRetry)
  assert.equal(h.calls.length, 0)
  h.audio = 'spoken idea'
  for (const discard of [dismissSttState, cancelSttSession, () => { h.valid = false }]) {
    await startSttSession(settings, h.target)
    stopSttSession()
    await settle()
    assert.equal(getSttState().canRetry, true)
    const uploads = h.calls.length
    discard()
    await retryMemoTranscription()
    assert.ok(!getSttState().canRetry)
    assert.equal(h.calls.length, uploads)
  }
  assert.equal(h.saved.length, 0)
})

test('an owner change while permission is pending releases the late microphone', async t => {
  const h = harness(t, () => Response.json({ text: 'Ignored' }))
  const gate = Promise.withResolvers()
  h.permission = gate.promise
  const start = startSttSession(settings, h.target)
  await settle()
  h.valid = false
  gate.resolve()
  await start
  assert.equal(h.requests, 1)
  assert.equal(h.stopped, 1)
  assert.equal(h.calls.length, 0)
  assert.equal(getSttState().status, 'cancelled')
})

test('late responses cannot save into another book or reactivate a cancelled memo', async t => {
  const h = harness(t, () => h.response.promise)
  for (const cancel of [true, false]) {
    h.response = Promise.withResolvers()
    await startSttSession(settings, h.target)
    stopSttSession()
    assert.equal(getSttState().status, 'transcribing')
    if (cancel) cancelSttSession()
    else h.valid = false
    h.response.resolve(Response.json({ text: 'Late text' }))
    await settle()
    assert.equal(getSttState().status, 'cancelled')
    assert.equal(h.saved.length, 0)
  }
})

test('a save rolled back on book change does not show the old failure or retry in the new book', async t => {
  const h = harness(t, () => Response.json({ text: 'Previous book' }))
  const save = Promise.withResolvers()
  h.target.onFinal = () => save.promise
  await startSttSession(settings, h.target)
  stopSttSession()
  try {
    await settle()
    assert.equal(getSttState().status, 'finalizing')
    h.valid = false
  } finally { save.reject(new Error('Book changed')); await settle() }
  assert.equal(getSttState().status, 'cancelled')
  assert.ok(!getSttState().canRetry)
  assert.equal(getSttState().error, undefined)
})

test('ordinary recorded dictation still finishes normally and never retains failed audio for retry', async t => {
  const h = harness(t, attempt => attempt === 1 ? Response.json({ text: 'Dictated' }) : Response.json({ text: '' }))
  for (const expected of ['completed', 'failed']) {
    await startSttSession({ ...settings, streamTranscription: false }, { ...h.target, kind: 'instruction' })
    stopSttSession()
    await settle()
    assert.equal(getSttState().status, expected)
    assert.ok(!getSttState().canRetry)
  }
  assert.deepEqual(h.saved, ['Dictated'])
  assert.equal(h.cancelled, 1)
})

test('recorded editor dictation never uploads audio after losing the original editor', async t => {
  const h = harness(t, () => Response.json({ text: 'Wrong target' }))
  const editor = { ...h.target, kind: 'editor' }
  const offline = { ...settings, streamTranscription: false }
  const gate = Promise.withResolvers()
  h.permission = gate.promise
  const pending = startSttSession(offline, editor)
  try {
    await settle()
    assert.equal(h.requests, 1)
    h.valid = false
  } finally { gate.resolve(); await pending }
  assert.equal(h.stopped, 1)
  assert.equal(getSttState().status, 'cancelled')

  h.valid = true
  await startSttSession(offline, editor)
  assert.equal(getSttState().status, 'recording')
  h.valid = false
  stopSttSession()
  await settle()
  assert.equal(h.stopped, 2)
  assert.equal(h.calls.length, 0)
  assert.equal(h.saved.length, 0)
  assert.equal(getSttState().status, 'cancelled')
})
