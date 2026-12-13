import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'
import { assignBookTestProfiles } from './settings-profile-fixture.mjs'

const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://arc.test/', pretendToBeVisual: true })
after(() => dom.window.close())
for (const key of ['window', 'document', 'localStorage', 'sessionStorage', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'Element', 'Node', 'Text', 'MutationObserver', 'Window', 'DOMRect', 'Range', 'Event', 'CustomEvent']) globalThis[key] = dom.window[key]
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window)
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window)
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window)
dom.window.Range.prototype.getClientRects = () => []
dom.window.Range.prototype.getBoundingClientRect = () => new dom.window.DOMRect()
dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true }
dom.window.HTMLDialogElement.prototype.close = function () { this.open = false }
dom.window.HTMLElement.prototype.scrollIntoView = () => {}

const directory = mkdtempSync(new URL('../node_modules/.workspace-voice-memo-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = `${directory}/workspace.mjs`
buildSync({
  stdin: { contents: `
    export { default as Workspace } from './src/app/Workspace'
    export * as p from './src/data/persistence'
    export * as ai from './src/shared/ai/ai-settings'
    export * as profiles from './src/features/settings/settings-profiles'
    export * as stt from './src/features/speech/stt-service'
  `, resolveDir: fileURLToPath(new URL('../', import.meta.url)), loader: 'tsx' },
  bundle: true, platform: 'node', packages: 'external', format: 'esm', jsx: 'automatic',
  outfile, loader: { '.css': 'empty' }, logLevel: 'silent',
})
const { Workspace, p, ai, profiles, stt } = await import(pathToFileURL(outfile))
after(async () => (await p.database()).close())
const React = await import('react')
const { act } = React
const { createRoot } = await import('react-dom/client')
const { EditorView } = await import('@codemirror/view')

const button = label => [...document.querySelectorAll('button')].find(item => item.getAttribute('aria-label') === label || item.textContent.trim() === label)
const prompt = () => document.querySelector('textarea[aria-label="generation prompt"]')
const editor = () => {
  const element = document.querySelector('.story-editor .cm-editor')
  return element && EditorView.findFromDOM(element)
}
const source = () => editor()?.state.doc.toString()
async function waitFor(check, description) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const value = check()
    if (value) return value
    await act(async () => new Promise(resolve => setTimeout(resolve, 10)))
  }
  assert.fail(description)
}
async function click(label) {
  const control = await waitFor(() => {
    const item = button(label)
    return item && !item.disabled && item
  }, `Missing enabled control: ${label}`)
  await act(async () => control.click())
}

function mockSpeech(t, replies) {
  const tracks = []
  const uploads = []
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
    async getUserMedia() {
      const track = { stopped: false, stop() { this.stopped = true } }
      tracks.push(track)
      return { token: `take-${tracks.length}`, getTracks: () => [track] }
    },
  } })
  globalThis.MediaRecorder = class {
    static isTypeSupported(type) { return type.startsWith('audio/webm') }
    constructor(stream, options) { this.stream = stream; this.mimeType = options.mimeType; this.state = 'inactive' }
    start() { this.state = 'recording' }
    stop() {
      this.state = 'inactive'
      queueMicrotask(() => {
        this.ondataavailable?.({ data: new Blob([this.stream.token], { type: this.mimeType }) })
        this.onstop?.()
      })
    }
  }
  t.after(async () => {
    try { await act(async () => { stt.cancelSttSession(); stt.dismissSttState() }) }
    finally {
      for (const track of tracks) track.stop()
      delete navigator.mediaDevices
      delete globalThis.MediaRecorder
    }
  })
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === 'https://api.openai.com/v1/models') return Response.json({ data: [{ id: 'whisper-1' }] })
    if (url !== 'https://api.openai.com/v1/audio/transcriptions') return Response.json({ data: [] })
    uploads.push({
      audio: await init.body.get('file').text(), model: init.body.get('model'),
      language: init.body.get('language'), key: init.headers.Authorization,
    })
    const text = replies.shift()
    return text ? Response.json({ text }) : Response.json({ error: 'Temporary outage' }, { status: 503 })
  })
  return { tracks, uploads }
}

const manuscript = 'Mira waited on the pier.'
const instruction = 'Keep the lighthouse in shadow.'
const memo = 'Harbor bells announce the return of the missing ship before dawn.'
async function openStory(t, title, replies) {
  const speech = mockSpeech(t, replies)
  await p.ensurePrototypeSeed('demo')
  const { book, scene } = await p.createBook(ai.initialAiSettings, title)
  const settings = ai.copyAiSettings(ai.initialAiSettings)
  Object.assign(settings.speech, { openaiApiKey: 'fixture', transcriptionModel: 'openai:whisper-1', transcriptionLanguage: 'en', streamTranscription: false })
  await assignBookTestProfiles({ persistence: p, ai, profiles }, book.id, settings, ['stt'])
  // The selected book profile supplies the language even if global defaults change.
  ai.saveAiSettings({ ...settings, speech: { ...settings.speech, transcriptionLanguage: 'fr' } })
  await p.saveDocumentContent(scene.id, manuscript)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { try { await act(async () => root.unmount()) } finally { host.remove() } })
  await act(async () => root.render(React.createElement(Workspace)))
  const row = await waitFor(() => [...host.querySelectorAll('.library-book')].find(item => item.textContent.includes(title)), 'Book appears')
  await act(async () => row.click())
  await waitFor(() => source() === manuscript && prompt(), 'Story opens with Arc instructions')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(prompt(), instruction)
    prompt().dispatchEvent(new Event('input', { bubbles: true }))
    editor().dispatch({ selection: { anchor: 5 } })
  })
  return { ...speech, scene, notes: () => p.listEntitiesByBook(book.id, 'note') }
}

async function pressStoryMic(hold) {
  const mic = button('Dictate into editor')
  assert.ok(mic, 'Story mic available')
  const pointer = type => new window.PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0 })
  await act(async () => { mic.dispatchEvent(pointer('pointerdown')) })
  if (hold) await waitFor(() => button('Stop voice memo'), 'Holding the mic starts a memo before release')
  await act(async () => {
    mic.dispatchEvent(pointer('pointerup'))
    mic.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
  })
}

test('Story tap dictates at the caret, long press retries the same recording and opens only on request', async t => {
  const { notes, tracks, uploads } = await openStory(t, 'Harbor take', ['quietly', null, memo])
  await pressStoryMic(false)
  await click('Stop dictation')
  await waitFor(() => source() === 'Mira quietly waited on the pier.', 'Short tap inserts into the editor')
  assert.equal((await notes()).length, 0)
  await act(async () => editor().dispatch({ selection: { anchor: 8 } }))

  await pressStoryMic(true)
  assert.equal(stt.getSttState().target, 'memo')
  assert.match(button('Stop voice memo').closest('[role="status"]').textContent, /Recording · (?:\d+s|\d+:\d\d)/)
  assert.equal(uploads.length, 1, 'No memo upload before Stop')
  await click('Stop voice memo')
  await waitFor(() => button('Retry transcription'), 'Failed transcription is retryable')
  assert.equal(tracks[1].stopped, true)
  assert.equal((await notes()).length, 0, 'Failure creates no empty note')
  await click('Retry transcription')
  const toast = await waitFor(() => [...document.querySelectorAll('.arc-toast')].find(item => item.textContent.includes('Memo saved')), 'Memo saved confirmation')
  assert.equal(tracks.length, 2, 'Retry does not reopen the microphone')
  assert.equal(uploads.length, 3)
  assert.deepEqual(uploads[1], { audio: 'take-2', model: 'whisper-1', language: 'en', key: 'Bearer fixture' })
  assert.deepEqual(uploads[2], uploads[1])
  const saved = await notes()
  assert.equal(saved.length, 1)
  assert.equal(saved[0].content, memo)
  assert.equal(saved[0].title, 'Harbor bells announce the return of')
  assert.equal(Object.keys(saved[0]).some(key => /audio|recording|blob/i.test(key)), false)
  assert.equal(source(), 'Mira quietly waited on the pier.')
  assert.equal(editor().state.selection.main.head, 8)
  assert.equal(prompt().value, instruction)
  const open = toast.querySelector('.arc-toast__action')
  assert.equal(open?.textContent, 'Open')
  await act(async () => open.click())
  await waitFor(() => source() === memo && document.querySelector('.note-editor-actions'), 'Open loads the saved Note')
})

test('Story menu cancellation discards audio and Notes can save in place without editing Story or Arc', async t => {
  const { scene, notes, tracks, uploads } = await openStory(t, 'Harbor panel', [memo])
  await click('Open Generate actions')
  await click('Voice memo')
  await waitFor(() => button('Stop voice memo'), 'Menu starts recording')
  await click('Cancel voice memo')
  assert.equal(tracks[0].stopped, true)
  assert.equal(uploads.length, 0)
  assert.equal((await notes()).length, 0)
  await click('Open book workspace')
  await click('notes')
  assert.ok(document.querySelector('.notes-panel header [aria-label="Record voice memo"]'), 'Mic is in the Notes header')
  await click('Record voice memo')
  await click('Stop voice memo')
  await waitFor(() => document.querySelector('.notes-panel')?.textContent.includes('Harbor bells'), 'New memo is listed in the open Notes panel')
  assert.equal((await notes()).length, 1)
  assert.equal(uploads.length, 1)
  assert.equal(uploads[0].audio, 'take-2')
  assert.equal(source(), manuscript)
  assert.equal((await p.getEntity(scene.id)).content, manuscript)
  assert.equal(editor().state.selection.main.head, 5)
  assert.equal(prompt().value, instruction)
})

for (const target of ['editor', 'instruction']) {
  test('refreshing the same scene cancels ' + target + ' recording without uploading audio', async t => {
    const { scene, tracks, uploads } = await openStory(t, 'Refresh during ' + target, ['quietly'])
    if (target === 'editor') await pressStoryMic(false)
    else {
      await click('Open Generate actions')
      await click('Dictate instruction')
    }
    await waitFor(() => stt.getSttState().status === 'recording', 'Recording started')
    assert.equal(stt.getSttState().target, target)
    const refreshed = 'Another writer revised the scene.'
    await act(async () => {
      await p.saveDocumentContent(scene.id, refreshed)
      window.dispatchEvent(new Event('focus'))
    })
    await waitFor(() => source() === refreshed, 'Same scene reopens with the new text')
    assert.equal(stt.getSttState().status, 'cancelled')
    assert.equal(tracks[0].stopped, true)
    await act(async () => stt.stopSttSession())
    assert.equal(uploads.length, 0)
    assert.equal(source(), refreshed)
    assert.equal(prompt().value, instruction)
    await pressStoryMic(false)
    await click('Stop dictation')
    await waitFor(() => stt.getSttState().status === 'completed', 'New editor accepts retry')
    assert.equal(uploads.length, 1)
    assert.equal(uploads[0].audio, 'take-2')
    assert.match(source(), /quietly/)
  })
}
