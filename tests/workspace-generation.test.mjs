import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import { transpileSourceTree } from './transpile-source-tree.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'
import { assignBookTestProfiles } from './settings-profile-fixture.mjs'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/', pretendToBeVisual: true })
after(() => dom.window.close())
for (const key of ['window', 'document', 'HTMLElement', 'CustomEvent', 'localStorage', 'sessionStorage', 'Element', 'Node', 'MutationObserver', 'Window', 'DOMRect', 'Range']) globalThis[key] = dom.window[key]
globalThis.getComputedStyle = dom.window.getComputedStyle
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
dom.window.Range.prototype.getClientRects = () => []
dom.window.Range.prototype.getBoundingClientRect = () => new dom.window.DOMRect()
dom.window.HTMLElement.prototype.scrollIntoView = function () {}
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.requestAnimationFrame = callback => setTimeout(callback, 0)
globalThis.cancelAnimationFrame = clearTimeout
const React = await import('react')
const { act } = React
const { createRoot } = await import('react-dom/client')
const directory = mkdtempSync(new URL('../node_modules/.workspace-generation-test-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
transpileSourceTree(directory)
const moduleAt = name => import(pathToFileURL(`${directory}/${name}.mjs`))
const p = await moduleAt('data/persistence')
after(async () => (await p.database()).close())
const ai = await moduleAt('shared/ai/ai-settings')
const { initialAiSettings } = ai
const profiles = await moduleAt('features/settings/settings-profiles')
const { default: Workspace } = await moduleAt('app/Workspace')
const { proseText, encodeDocumentBlock } = await moduleAt('features/editor/document-projection')

async function settle(predicate) {
  for (let i = 0; i < 200 && !predicate(); i++) await act(async () => new Promise(resolve => setTimeout(resolve, 10)))
  assert.ok(predicate(), document.body.textContent)
}
async function click(element) { assert.ok(element, 'The requested control exists'); await act(async () => element.click()) }
const button = label => document.querySelector(`button[aria-label="${label}"]`)

const encoder = new TextEncoder()
const event = delta => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`
const generateButton = () => button('Generate')
const stopButton = () => button('Stop generation')
const { EditorView } = await import('@codemirror/view')
const { undo, redo } = await import('@codemirror/commands')
const view = () => EditorView.findFromDOM(document.querySelector('.cm-editor'))
async function openWorkspace(t, settings, beforeRender) {
  ai.saveAiSettings(settings)
  await p.ensurePrototypeSeed('demo')
  const { book, scene } = await p.createBook(settings, `Generation test ${crypto.randomUUID()}`)
  await assignBookTestProfiles({ persistence: p, ai, profiles }, book.id, settings, ['text', 'story', 'ui'])
  await p.saveDocumentContent(scene.id, 'Original scene.')
  if (beforeRender) await beforeRender(book)
  const root = await mountBook(t, book)
  return { root, scene, book }
}
async function mountBook(t, book) {
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(React.createElement(React.StrictMode, null, React.createElement(Workspace))))
  const bookButton = () => [...document.querySelectorAll('.library-book')].find(item => item.textContent.includes(book.title))
  await settle(bookButton)
  await click(bookButton())
  await settle(() => document.querySelector('.cm-editor') && generateButton())
  await act(async () => view().dispatch({ selection: { anchor: view().state.doc.length } }))
  return root
}
async function waitSaved(sceneId, content) {
  for (let i = 0; i < 100; i++) {
    let saved
    await act(async () => { saved = await p.getEntity(sceneId); if (saved.content !== content) await new Promise(resolve => setTimeout(resolve, 10)) })
    if (saved.content === content && document.querySelector('.save-state.saved')) return
    await act(async () => new Promise(resolve => setTimeout(resolve, 10)))
  }
  assert.fail('The editor content was not saved')
}
function settings() {
  return { ...initialAiSettings, provider: 'nanogpt', apiKey: 'test-only', baseUrl: 'https://provider.invalid/v1', mainModel: 'test', mainModelContextLength: 100000, generationWordDelayMs: '0' }
}

test('Generate streams into the real scene editor and becomes ready again', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(event({ content: '\r\n\r\nNew paragraph.\r\n\r\nAnother paragraph.\n\n' }) + 'data: [DONE]\n\n'))
  const { root, scene } = await openWorkspace(t, settings())
  try {
    const input = document.querySelector('textarea[aria-label="generation prompt"]')
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(input, 'Open the door.')
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
    await click(generateButton())
    await settle(() => view().state.doc.toString().includes('Another paragraph.'))
    await settle(() => !stopButton())
    assert.doesNotMatch(document.body.textContent, /scene changed while generation/)
    const generated = view().state.doc.toString()
    assert.equal(proseText(generated), 'Original scene.\nNew paragraph.\n\nAnother paragraph.')
    await waitSaved(scene.id, generated)
    assert.equal(document.querySelector('.editor-block-beat')?.dataset.beatState, 'linked')
    assert.equal(document.querySelector('.scene-arc-toggle').getAttribute('aria-expanded'), 'false')
    assert.equal(document.querySelector('.scene-arc-preview').textContent, 'Arc')
    await click(button('Show current Arc'))
    assert.equal(input.value, 'Open the door.')
    assert.equal(button('Session word count').textContent, '0')
    await act(async () => { undo(view()) })
    assert.equal(proseText(view().state.doc.toString()).trim(), 'Original scene.')
    assert.ok(document.querySelector('.editor-block-beat[data-beat-state="pending"] .beat-generate'))
    assert.equal(button('Session word count').textContent, '0')
    await act(async () => { redo(view()) })
    assert.equal(view().state.doc.toString(), generated)
    assert.equal(button('Session word count').textContent, '0')
    await waitSaved(scene.id, generated)
  } finally { await act(async () => root.unmount()) }
})

test('compact beat actions edit, link a selection, hide and remove without losing the prose', async t => {
  await openWorkspace(t, settings())
  const instruction = 'John and Clara play tennis. '.repeat(8).trim()
  const block = encodeDocumentBlock({ type: 'beat', id: 'match', text: instruction })
  const source = block + '\nThe match began.'
  await act(async () => view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: source } }))
  const beat = () => document.querySelector('.editor-block-beat')
  const menu = () => beat().querySelector('.beat-menu')
  const action = name => [...document.querySelectorAll('[role="menuitem"], .generation-action-row')].find(el => el.textContent.trim() === name)
  assert.equal(beat().dataset.beatState, 'pending')
  assert.equal(beat().querySelector('.beat-generate').textContent, 'Generate')
  assert.doesNotMatch(beat().textContent, /planning visible|Bind selected|Edit beat/)
  await click(beat().querySelector('.beat-instruction'))
  assert.equal(document.querySelector('textarea[aria-label="Scene beat"]').value, instruction)
  await click(button('Close block editor'))
  await act(async () => view().dispatch({ selection: { anchor: block.length + 1, head: source.length } }))
  await click(menu())
  assert.ok(action('Generate prose'))
  await click(action('Link selected prose'))
  assert.equal(beat().dataset.beatState, 'linked')
  assert.ok(!beat().querySelector('.beat-generate'))
  const linked = view().state.doc.toString()
  assert.equal(proseText(linked), proseText(source))
  await click(menu())
  assert.ok(action('Regenerate prose'))
  assert.equal(menu().getAttribute('aria-expanded'), 'true')
  await act(async () => action('Edit beat').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  assert.ok(document.activeElement === menu(), 'Escape returns focus to the beat menu button')
  for (const label of ['Hide scene beats', 'Show scene beats']) {
    await click(button('Open Generate actions'))
    await click(action(label))
    await settle(() => !document.querySelector('.generation-action-popover'))
    assert.equal(Boolean(beat()), label === 'Show scene beats')
    assert.equal(view().state.doc.toString(), linked)
  }
  t.mock.method(dom.window, 'confirm', () => true)
  await click(menu())
  await click(action('Remove beat'))
  assert.ok(!beat())
  assert.equal(view().state.doc.toString(), proseText(linked))
  await act(async () => { undo(view()) })
  assert.equal(view().state.doc.toString(), linked)
})

test('NovelAI output cap trims only the generated inline prose before saving, with no beat or retry', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url, body: JSON.parse(init.body) })
    const last = { choices: [{ delta: { content: ' Next the' }, finish_reason: 'length' }] }
    const response = new Response(event({ content: ' The bell rang.' }) + 'data: ' + JSON.stringify(last) + '\n\ndata: [DONE]\n\n')
    t.after(async () => { if (!response.body.locked) await response.body.cancel() })
    return response
  })
  const novel = { ...settings(), provider: 'novelai', mainModel: 'glm-4-6', novelaiMaxTokens: 256 }
  const { scene } = await openWorkspace(t, novel, async book => {
    const selection = await p.getBookProfileSelections(book.id)
    const profile = profiles.loadSettingsProfiles().profiles.find(item => item.id === selection.ui)
    profiles.saveSettingsProfile({ ...profile, ui: { ...profile.ui, saveArcAsBeat: true, sceneGeneration: { startOnNewLine: false, trim: 'sentence' } } })
  })
  const input = document.querySelector('textarea[aria-label="generation prompt"]')
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(input, 'Ring the bell.')
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  await click(generateButton())
  await settle(() => requests.length && !stopButton())
  assert.equal(document.querySelector('.scene-arc-toggle').getAttribute('aria-expanded'), 'true')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, 'https://text.novelai.net/oa/v1/chat/completions')
  assert.equal(requests[0].body.max_tokens, 256)
  assert.equal(requests[0].body.messages.at(-1).content, 'Ring the bell.')
  assert.match(requests[0].body.messages.at(-2).content, /Continue directly/)
  const expected = 'Original scene. The bell rang.'
  assert.equal(view().state.doc.toString(), expected)
  await waitSaved(scene.id, expected)
  await act(async () => { undo(view()) })
  assert.equal(view().state.doc.toString(), 'Original scene.')
  await act(async () => { redo(view()) })
  assert.equal(view().state.doc.toString(), expected)
})

test('Story retains its request snapshot when profiles and the global connection change during catalog lookup', async t => {
  const original = ai.withPromptSystemPrompt({
    ...settings(), mainModel: 'original-story-model', mainModelContextLength: undefined,
    mainThinkingEffort: 'high', mainEffectiveContextLimit: '32k', generationWordDelayMs: '1',
    responseLengths: { ...initialAiSettings.responseLengths, story: 'Original story response length.' },
  }, 'story', 'Original Story snapshot prompt.')
  let resolveCatalog, resolveCompletion, catalogRequest, completionRequest
  let catalogCalls = 0, completionCalls = 0, catalogReleased = false, completionReleased = false
  const catalog = new Promise(resolve => { resolveCatalog = resolve })
  const completion = new Promise(resolve => { resolveCompletion = resolve })
  function releaseCatalog() {
    if (catalogReleased) return
    catalogReleased = true
    resolveCatalog(Response.json({ data: [
      { id: 'unrelated-model', context_length: 777000 },
      { id: original.mainModel, context_length: 96000 },
      { id: 'edited-story-model', context_length: 120000 },
    ] }))
  }
  function finish() {
    if (completionReleased) return
    completionReleased = true
    resolveCompletion(new Response(event({ content: 'Snapshot passage.' }) + 'data: [DONE]\n\n'))
  }
  t.after(async () => { await act(async () => {
    releaseCatalog()
    finish()
    await new Promise(resolve => setImmediate(resolve))
  }) })
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (String(url).includes('/models?')) {
      catalogCalls++
      catalogRequest = { url: String(url), authorization: new Headers(init.headers).get('Authorization') }
      return catalog
    }
    completionCalls++
    completionRequest = { url: String(url), method: init.method, authorization: new Headers(init.headers).get('Authorization'), body: JSON.parse(init.body) }
    return completion
  })
  const { scene, book } = await openWorkspace(t, original)
  const selections = await p.getBookProfileSelections(book.id)
  const byId = id => profiles.loadSettingsProfiles().profiles.find(profile => profile.id === id)
  await click(generateButton())
  await settle(() => catalogCalls === 1)
  assert.equal(completionCalls, 0, 'The profile edits happen before the Story request is sent')
  assert.equal(catalogRequest.url, `${original.baseUrl}/models?detailed=true&sort=favorites`)
  assert.equal(catalogRequest.authorization, `Bearer ${original.apiKey}`)
  await act(async () => {
    const text = byId(selections.text), story = byId(selections.story)
    profiles.saveSettingsProfile({ ...text, settings: { ...text.settings, mainModel: 'edited-story-model', mainModelContextLength: 120000, mainThinkingEffort: 'low', mainEffectiveContextLimit: '128k' } })
    profiles.saveSettingsProfile({ ...story, settings: {
      ...ai.withPromptSystemPrompt(story.settings, 'story', 'Edited Story snapshot prompt.'),
      responseLengths: { ...story.settings.responseLengths, story: 'Edited story response length.' },
    } })
    ai.saveAiSettings({ ...ai.loadAiSettings(), provider: 'litellm', baseUrl: 'https://edited-provider.invalid/v1', apiKey: 'edited-story-key' })
  })
  await act(async () => releaseCatalog())
  await settle(() => completionCalls === 1 && stopButton())
  assert.equal(completionRequest.url, `${original.baseUrl}/chat/completions`)
  assert.equal(completionRequest.method, 'POST')
  assert.equal(completionRequest.authorization, `Bearer ${original.apiKey}`)
  assert.equal(completionRequest.body.model, original.mainModel)
  assert.equal(completionRequest.body.stream, true)
  assert.equal(completionRequest.body.reasoning?.enabled, true)
  assert.equal(completionRequest.body.reasoning?.effort, 'high')
  assert.equal(completionRequest.body.reasoning?.delta_field, 'reasoning_content', 'The original NanoGPT provider formats the request')
  assert.equal(completionRequest.body.reasoning_effort, undefined)
  const requestText = completionRequest.body.messages.map(message => message.content).join('\n')
  assert.equal(completionRequest.body.messages[0].content, 'Original Story snapshot prompt.')
  assert.match(requestText, /Original scene\./)
  assert.match(requestText, /Original story response length\./)
  assert.doesNotMatch(requestText, /Edited Story snapshot prompt|Edited story response length/)
  assert.equal(document.querySelectorAll('.scene-arc .generation-activity-strip').length, 1)
  assert.ok(!document.querySelector('.scene-arc .collapsed-dictation-button'), 'Only activity and Stop remain during generation')
  await click(document.querySelector('.scene-arc .generation-activity-strip'))
  const detail = label => [...document.querySelectorAll('.generation-metadata dt')].find(item => item.textContent === label)?.nextElementSibling?.textContent
  assert.equal(detail('Provider'), 'NanoGPT')
  assert.equal(detail('Requested model'), original.mainModel)
  assert.equal(detail('Context window'), `${(96000).toLocaleString()} tokens`)
  await click(button('Close generation details'))
  await act(async () => finish())
  await settle(() => !stopButton() && view().state.doc.toString().includes('Snapshot passage.'))
  await waitSaved(scene.id, 'Original scene.\nSnapshot passage.')
  const live = await p.getBookAiSettings(book.id, [])
  assert.equal(live.mainModel, 'edited-story-model')
  assert.equal(live.mainModelContextLength, 120000)
  assert.equal(live.mainThinkingEffort, 'low')
  assert.equal(live.mainEffectiveContextLimit, '128k')
  assert.equal(live.provider, 'litellm')
  assert.equal(live.baseUrl, 'https://edited-provider.invalid/v1')
  assert.equal(live.apiKey, 'edited-story-key')
  assert.equal(live.promptCompositions.story.systemPrompt, 'Edited Story snapshot prompt.')
  assert.equal(live.responseLengths.story, 'Edited story response length.')
  const metadata = (await (await p.database()).table('entities').get(`settings-profiles-book-${book.id}`)).modelMetadata
  assert.equal(Object.keys(metadata ?? {}).length, 0, 'Late metadata for the original provider/model is not cached against the edited profile')
  assert.equal(catalogCalls, 1)
  assert.equal(completionCalls, 1)
})

for (const stalled of ['headers', 'body']) {
  test(`Story Stop during catalog ${stalled} releases the editor before a late response and allows retry`, async t => {
    const gate = Promise.withResolvers()
    let catalogCalls = 0, completions = 0, cancelled = 0, firstSignal
    const lateCatalog = new Response(new ReadableStream({
      start(controller) { controller.enqueue(encoder.encode('{"data":[{"id":"test","context_length":4096}]}')) },
      cancel() { cancelled++ },
    }))
    t.after(async () => {
      gate.resolve(lateCatalog)
      if (!lateCatalog.body.locked) await lateCatalog.body.cancel().catch(() => {})
    })
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      if (String(url).includes('/models?')) {
        if (++catalogCalls === 1) {
          firstSignal = init.signal
          // Ignore abort to verify that the caller can still stop and immediately retry.
          return stalled === 'headers' ? gate.promise : lateCatalog
        }
        return Response.json({ data: [{ id: 'test', context_length: 96000 }] })
      }
      completions++
      const response = new Response(event({ content: 'Fresh passage.' }) + 'data: [DONE]\n\n')
      t.after(async () => { if (!response.body.locked) await response.body.cancel() })
      return response
    })
    const { scene, book } = await openWorkspace(t, { ...settings(), mainModelContextLength: undefined })
    await click(generateButton())
    await settle(() => catalogCalls === 1 && stopButton() && (stalled === 'headers' || lateCatalog.body.locked))
    await click(stopButton())
    await settle(() => generateButton() && !stopButton())
    assert.equal(firstSignal.aborted, true)
    assert.equal(completions, 0)
    assert.equal(view().state.doc.toString(), 'Original scene.')
    await click(generateButton())
    await settle(() => !stopButton() && view().state.doc.toString().includes('Fresh passage.'))
    await waitSaved(scene.id, 'Original scene.\nFresh passage.')
    await act(async () => { gate.resolve(lateCatalog); await new Promise(resolve => setImmediate(resolve)) })
    assert.equal(lateCatalog.body.locked, false)
    assert.equal(cancelled, 1)
    assert.equal(catalogCalls, 2)
    assert.equal(completions, 1)
    assert.equal((await p.getBookAiSettings(book.id, [])).mainModelContextLength, 96000)
    assert.equal(view().state.doc.toString(), 'Original scene.\nFresh passage.')
  })
}

for (const phase of ['sending', 'thinking', 'writing', 'buffered']) {
  test(`Scene Stop during ${phase} releases a stalled provider, preserves text and allows Generate again`, async t => {
    let requests = 0, cancelled = 0, releaseHeaders, source, finishCancellation
    const pendingHeaders = new Promise(resolve => { releaseHeaders = resolve })
    const response = new Response(new ReadableStream({
      start(controller) {
        source = controller
        if (phase === 'thinking') controller.enqueue(encoder.encode(event({ reasoning_content: 'Partial thought' })))
        if (phase === 'writing') controller.enqueue(encoder.encode(event({ content: 'Partial.\r\n' })))
        if (phase === 'buffered') {
          controller.enqueue(encoder.encode(event({ content: 'Partial. ' + 'Queued words. '.repeat(100) }) + 'data: [DONE]\n\n'))
          controller.close()
        }
      },
      // Cancellation stays stalled until teardown; Stop must not await the provider.
      cancel() { cancelled++; return new Promise(resolve => { finishCancellation = resolve }) },
    }))
    t.after(async () => { await act(async () => {
      releaseHeaders(response)
      source.error(new Error('Test stream cleanup'))
      finishCancellation?.()
    }) })
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      assert.equal(url, 'https://provider.invalid/v1/chat/completions')
      assert.equal(init.method, 'POST')
      requests++
      if (requests === 1) return phase === 'sending' ? pendingHeaders : response
      return new Response(event({ content: 'Next passage.' }) + 'data: [DONE]\n\n')
    })
    const { root, scene } = await openWorkspace(t, { ...settings(), generationWordDelayMs: phase === 'buffered' ? '50' : '0' })
    try {
      await click(generateButton())
      await settle(() => requests === 1 && stopButton() && (!['writing', 'buffered'].includes(phase) || view().state.doc.toString().includes('Partial.')))
      await act(async () => new Promise(resolve => setImmediate(resolve)))
      const partial = view().state.doc.toString()
      if (phase === 'sending') {
        await click(button('Open Media'))
        await settle(() => document.body.textContent.includes('Stop generation before opening Media.'))
        assert.ok(stopButton() && !document.querySelector('.image-workspace'))
      }
      await click(stopButton())
      await settle(() => generateButton() && !stopButton())
      assert.equal(view().state.doc.toString(), partial)
      assert.doesNotMatch(document.body.textContent, /Stopping|scene changed while generation/)
      await click(generateButton())
      await settle(() => requests === 2 && !stopButton() && view().state.doc.toString().includes('Next passage.'))
      const completed = view().state.doc.toString()
      assert.equal(completed, partial + (partial.endsWith('\n') ? '' : '\n') + 'Next passage.')
      await act(async () => { releaseHeaders(response); await new Promise(resolve => setImmediate(resolve)) })
      assert.equal(view().state.doc.toString(), completed)
      assert.equal(cancelled, phase === 'buffered' ? 0 : 1)
      assert.equal(response.body.locked, false)
      // The next completed generation also persists the stopped partial passage.
      await waitSaved(scene.id, completed)
      if (phase === 'sending') {
        await click(button('Open Media'))
        await settle(() => document.querySelector('.image-workspace'))
      }
    } finally {
      releaseHeaders(response)
      await act(async () => root.unmount())
    }
  })
}

test('scrolling and moving the cursor during streaming preserve generation and its original insertion point', async t => {
  let source
  t.after(async () => { await act(async () => source?.error(new Error('Test stream cleanup'))) })
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    start(controller) { source = controller; controller.enqueue(encoder.encode(event({ content: 'First passage. ' }))) },
  })))
  const { root, scene } = await openWorkspace(t, settings())
  try {
    await click(generateButton())
    await settle(() => view().state.doc.toString().includes('First passage.'))
    await act(async () => {
      view().dispatch({ selection: { anchor: 0 }, scrollIntoView: true })
      window.dispatchEvent(new dom.window.Event('scroll'))
      document.querySelector('.cm-scroller').dispatchEvent(new dom.window.Event('scroll', { bubbles: true }))
    })
    assert.equal(view().state.selection.main.head, 0)
    await act(async () => source.enqueue(encoder.encode(event({ content: 'Second passage. ' }))))
    await settle(() => view().state.doc.toString().includes('Second passage.'))
    await act(async () => {
      view().dispatch({ selection: { anchor: 0, head: 8 } })
      source.enqueue(encoder.encode(event({ content: 'Third passage.' }) + 'data: [DONE]\n\n'))
      source.close()
    })
    await settle(() => !stopButton())
    const expected = 'Original scene.\nFirst passage. Second passage. Third passage.'
    assert.equal(view().state.doc.toString(), expected)
    assert.doesNotMatch(document.body.textContent, /scene changed while generation/)
    await waitSaved(scene.id, expected)
  } finally { await act(async () => root.unmount()) }
})

test('a real edit during streaming stops the old run without losing the edit or leaving Stop stuck', async t => {
  let source, requests = 0, finishCancellation
  t.after(async () => { await act(async () => { source?.error(new Error('Test stream cleanup')); finishCancellation?.() }) })
  t.mock.method(globalThis, 'fetch', async () => {
    requests++
    if (requests > 1) return new Response(event({ content: 'Fresh passage.' }) + 'data: [DONE]\n\n')
    return new Response(new ReadableStream({
      start(controller) { source = controller; controller.enqueue(encoder.encode(event({ content: 'Old generated passage. ' }))) },
      cancel() { return new Promise(resolve => { finishCancellation = resolve }) },
    }))
  })
  const { root, scene } = await openWorkspace(t, settings())
  try {
    await click(generateButton())
    await settle(() => view().state.doc.toString().includes('Old generated passage.'))
    await act(async () => {
      view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: 'My edit.' }, selection: { anchor: 8 } })
      source.enqueue(encoder.encode(event({ content: 'Obsolete continuation. ' })))
    })
    await settle(() => generateButton() && !stopButton())
    assert.equal(view().state.doc.toString(), 'My edit.')
    assert.match(document.body.textContent, /scene changed while generation/)
    await click(generateButton())
    await settle(() => requests === 2 && !stopButton() && view().state.doc.toString().includes('Fresh passage.'))
    assert.equal(view().state.doc.toString(), 'My edit.\nFresh passage.')
    await waitSaved(scene.id, view().state.doc.toString())
  } finally { await act(async () => root.unmount()) }
})

test('Stop releases the UI even if the final editor transaction throws', async t => {
  let requests = 0, source, finishCancellation
  t.after(async () => { await act(async () => { source?.error(new Error('Test stream cleanup')); finishCancellation?.() }) })
  t.mock.method(globalThis, 'fetch', async () => {
    requests++
    if (requests > 1) return new Response(event({ content: 'Retry.' }) + 'data: [DONE]\n\n')
    return new Response(new ReadableStream({
      start(controller) { source = controller; controller.enqueue(encoder.encode(event({ content: 'Partial. ' }))) },
      cancel() { return new Promise(resolve => { finishCancellation = resolve }) },
    }))
  })
  const { root, scene } = await openWorkspace(t, settings())
  try {
    await click(generateButton())
    await settle(() => view().state.doc.toString().includes('Partial.'))
    const editor = view(), originalDispatch = editor.dispatch
    let failCleanup = true
    t.mock.method(editor, 'dispatch', function (...specs) {
      // Simulate the cursor/history transaction failure that previously left
      // Workspace stuck in Stopping; all streaming still uses the real editor.
      if (failCleanup && specs.some(spec => spec.selection && !spec.changes)) {
        failCleanup = false
        throw new RangeError('Selection points outside of document')
      }
      return originalDispatch.apply(this, specs)
    })
    const partial = editor.state.doc.toString()
    await click(stopButton())
    await settle(() => generateButton() && !stopButton())
    assert.equal(failCleanup, false)
    assert.equal(editor.state.doc.toString(), partial)
    assert.match(document.body.textContent, /Selection points outside of document/)
    await click(generateButton())
    await settle(() => requests === 2 && !stopButton() && view().state.doc.toString().includes('Retry.'))
    await waitSaved(scene.id, view().state.doc.toString())
  } finally { await act(async () => root.unmount()) }
})

test('Arc preserves drafts across collapse, saves presets, and inserts without generating or changing the saved copy', async t => {
  const { book } = await openWorkspace(t, settings())
  const calls = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected generation') })
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  dom.window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  const input = document.querySelector('textarea[aria-label="generation prompt"]')
  const toggle = () => document.querySelector('.scene-arc-toggle')
  const sheet = () => document.querySelector('.arc-preset-sheet')
  const action = label => [...sheet().querySelectorAll('button')].find(item => item.textContent.trim() === label)
  async function typeInto(field, value) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, value)
      field.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
  }
  await typeInto(input, 'Use short sentences.')
  await click(toggle())
  assert.equal(toggle().getAttribute('aria-expanded'), 'false')
  assert.equal(document.querySelector('.scene-arc-preview').textContent, input.value)
  assert.ok(!button('Arc presets'))
  assert.ok(button('Dictate into editor'))
  assert.ok(generateButton())
  await click(toggle())
  assert.equal(input.value, 'Use short sentences.')
  await click(button('Arc presets'))
  await settle(() => action('Save current Arc')?.disabled === false)
  await click(action('Save current Arc'))
  await typeInto(sheet().querySelector('input'), 'Rhythm')
  await click(action('Save'))
  await settle(() => sheet().querySelector('.arc-preset-pick'))
  await click(button('Close Arc presets'))
  await typeInto(input, 'Stay outside.')
  await click(button('Arc presets'))
  await settle(() => sheet().querySelector('.arc-preset-pick'))
  await click(sheet().querySelector('.arc-preset-pick'))
  await click(action('Append'))
  assert.equal(input.value, 'Stay outside.\nUse short sentences.')
  await typeInto(input, 'Changed draft')
  await click(button('Arc presets'))
  await settle(() => sheet().querySelector('.arc-preset-pick'))
  await click(sheet().querySelector('.arc-preset-pick'))
  await click(action('Replace'))
  assert.equal(input.value, 'Use short sentences.')
  await typeInto(input, '')
  await click(button('Arc presets'))
  await settle(() => sheet().querySelector('.arc-preset-pick'))
  assert.ok(!action('Save current Arc'))
  await click(sheet().querySelector('.arc-preset-pick'))
  assert.equal(input.value, 'Use short sentences.')
  assert.equal((await p.getEntity(book.id)).arcPresets[0].title, 'Rhythm')
  assert.equal(view().state.doc.toString(), 'Original scene.')
  assert.equal(calls.mock.callCount(), 0)
})

async function selectArticle(entry) {
  await click(button('Open book workspace'))
  await click([...document.querySelectorAll('.book-panel nav button')].find(item => item.textContent.trim() === 'codex'))
  const row = () => [...document.querySelectorAll('.codex-dashboard-entry')].find(item => item.querySelector('strong')?.textContent === entry.title)
  await settle(row)
  await click(row().querySelector('.arc-resource-row__open, .codex-dashboard-open'))
}
async function openArticle(entry) {
  await selectArticle(entry)
  await settle(() => document.querySelector('.document-titlebar h1')?.textContent === entry.title && generateButton())
}

test('mobile article instructions reopen without generating and keep a failed request accessible', async t => {
  let entry
  await openWorkspace(t, settings(), async book => { entry = await p.createCodexEntry(book.id, 'Iona Vale') })
  const media = Object.assign(new window.EventTarget(), { matches: true })
  const originalMedia = window.matchMedia
  window.matchMedia = query => query === '(max-width: 720px)' ? media : Object.assign(new window.EventTarget(), { matches: false })
  t.after(() => { window.matchMedia = originalMedia })
  const requests = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Provider unavailable') })
  await selectArticle(entry)
  const toggle = () => document.querySelector('.article-instructions')
  await settle(toggle)
  const field = document.getElementById(toggle().getAttribute('aria-controls'))
  const input = field.querySelector('textarea')
  assert.equal(toggle().getAttribute('aria-expanded'), 'false')
  assert.ok(field.hidden && !generateButton())
  await click(toggle())
  assert.equal(toggle().getAttribute('aria-expanded'), 'true')
  assert.ok(!field.hidden && generateButton())
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(input, 'Describe the quay.')
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  await click(toggle())
  assert.ok(field.hidden && !generateButton())
  await act(async () => { media.matches = false; media.dispatchEvent(new window.Event('change')) })
  assert.ok(!toggle() && !field.hidden && generateButton(), 'Desktop still uses its own drawer state')
  await act(async () => { media.matches = true; media.dispatchEvent(new window.Event('change')) })
  assert.ok(field.hidden)
  await click(toggle())
  assert.equal(input.value, 'Describe the quay.')
  assert.equal(requests.mock.callCount(), 0)
  await click(generateButton())
  const result = () => document.querySelector('.article-generation-result')
  await settle(() => result()?.textContent === 'Failed')
  await click(toggle())
  assert.ok(field.hidden)
  await click(result())
  assert.ok(document.querySelector('.generation-details-dialog'))
  assert.equal(requests.mock.callCount(), 1)
})

test('article Details preserves the CodeMirror view, selection and undo history', async t => {
  let entry
  await openWorkspace(t, settings(), async book => { entry = await p.createCodexEntry(book.id, 'Bell Quay', 'Place') })
  await openArticle(entry)
  const editor = view()
  const details = document.querySelector('.codex-article-details')
  const text = 'Iona keeps the tide clock.'
  await act(async () => editor.dispatch({ changes: { from: 0, insert: text }, selection: { anchor: 10, head: 4 } }))
  for (const open of [true, false]) {
    await click(details.querySelector('summary'))
    assert.equal(details.open, open)
    assert.ok(view() === editor, 'Toggling article tools keeps the editor mounted')
    assert.equal(view().state.selection.main.anchor, 10)
    assert.equal(view().state.selection.main.head, 4)
  }
  await act(async () => assert.equal(undo(editor), true))
  assert.equal(editor.state.doc.length, 0)
  await act(async () => assert.equal(redo(editor), true))
  await waitSaved(entry.id, text)
})

test('the focused article caret clears both a panned visual viewport and the composer', async t => {
  const viewport = Object.assign(new window.EventTarget(), { height: 400, width: 390, offsetTop: 50, offsetLeft: 0 })
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport })
  t.after(() => { delete window.visualViewport; document.documentElement.scrollTop = 0 })
  let entry
  await openWorkspace(t, settings(), async book => { entry = await p.createCodexEntry(book.id, 'Iona Vale') })
  await openArticle(entry)
  const editor = view()
  const page = document.scrollingElement ?? document.documentElement
  const composer = document.querySelector('.workspace-composer')
  t.mock.method(composer, 'getBoundingClientRect', () => new DOMRect(0, 330, 390, 120))
  t.mock.method(editor, 'coordsAtPos', () => new DOMRect(20, 420 - page.scrollTop, 1, 24))
  await act(async () => { editor.focus(); viewport.dispatchEvent(new window.Event('resize')) })
  await settle(() => page.scrollTop > 0)
  assert.equal(editor.coordsAtPos(0).bottom, 322)
  const workspace = editor.dom.closest('[data-article-editor]')
  assert.equal(workspace.style.getPropertyValue('--article-keyboard'), `${window.innerHeight - 450}px`)
  await act(async () => { viewport.height = 240; viewport.dispatchEvent(new window.Event('resize')) })
  await settle(() => editor.coordsAtPos(0).bottom === 282)
  assert.equal(editor.state.doc.length, 0)
})

const originalArticle = 'A coastal village.'
const partialArticle = originalArticle + '\n\nFog rolls in. '
async function startCodexStream(t, withOutput = true) {
  let stream, entry, other
  t.after(async () => { await act(async () => stream?.error(new Error('Test stream cleanup'))) })
  const requests = t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    start(controller) { stream = controller },
  })))
  const { book, root } = await openWorkspace(t, settings(), async book => {
    entry = await p.createCodexEntry(book.id, 'Salt Harbor', 'Place')
    await p.saveDocumentContent(entry.id, originalArticle)
    other = await p.createCodexEntry(book.id, 'The lighthouse', 'Place')
  })
  await openArticle(entry)
  assert.equal(view().state.doc.toString(), originalArticle)
  assert.ok(document.querySelector('.save-state.saved'))
  await act(async () => view().dispatch({ selection: { anchor: view().state.doc.length } }))
  await click(generateButton())
  await settle(() => stream && stopButton())
  if (withOutput) {
    for (const content of ['Fog ', 'rolls in. ']) {
      await act(async () => stream.enqueue(encoder.encode(event({ content }))))
      await settle(() => view().state.doc.toString().endsWith(content))
    }
    assert.equal(view().state.doc.toString(), partialArticle)
  }
  return { book, root, entry, other, stream, requests }
}

for (const end of ['Stop', 'disconnect', 'premature EOF']) {
  test(`Codex ${end} keeps both chunks through immediate navigation and a fresh Workspace`, async t => {
    const { book, root, entry, other, stream, requests } = await startCodexStream(t)
    const savedWhileStreaming = Boolean(document.querySelector('.save-state.saved'))
    if (end === 'Stop') await click(stopButton())
    else if (end === 'disconnect') await act(async () => stream.error(new Error('Simulated disconnect')))
    else await act(async () => stream.close())
    await settle(() => !stopButton())
    const status = document.querySelector('.workspace-composer-header [role="status"]')?.textContent
    assert.equal(view().state.doc.toString(), partialArticle)
    // Leave as soon as Stop clears, without waiting for autosave.
    await openArticle(other)
    const stored = (await p.getEntity(entry.id)).content
    await openArticle(entry)
    const reopened = view().state.doc.toString()
    await act(async () => root.unmount())
    await mountBook(t, book)
    await openArticle(entry)
    const reloaded = view().state.doc.toString()
    assert.deepEqual({ stored, reopened, reloaded }, { stored: partialArticle, reopened: partialArticle, reloaded: partialArticle })
    assert.equal(savedWhileStreaming, false)
    assert.match(status, end === 'Stop' ? /^Stopped · Partial output/ : /^Failed · Partial output/)
    assert.equal(requests.mock.callCount(), 1)
  })
}

test('Codex Stop before any output leaves content, revision, history and snapshots unchanged', async t => {
  const { entry, other } = await startCodexStream(t, false)
  const before = await p.getEntity(entry.id)
  const snapshots = await p.listSnapshots(entry.id)
  await click(stopButton())
  await settle(() => !stopButton())
  assert.equal(view().state.doc.toString(), originalArticle)
  assert.ok(document.querySelector('.save-state.saved'))
  await act(async () => assert.equal(undo(view()), false))
  await openArticle(other)
  const after = await p.getEntity(entry.id)
  assert.equal(after.content, originalArticle)
  assert.equal(after.updatedAt, before.updatedAt)
  assert.equal(after.sourceRevision, before.sourceRevision)
  assert.equal((await p.listSnapshots(entry.id)).length, snapshots.length)
})

test('a stopped Codex append saves without navigation and remains a single undoable edit', async t => {
  const { entry } = await startCodexStream(t)
  await click(stopButton())
  await settle(() => !stopButton())
  await waitSaved(entry.id, partialArticle)
  await act(async () => assert.equal(undo(view()), true))
  assert.equal(view().state.doc.toString(), originalArticle)
  await waitSaved(entry.id, originalArticle)
  await act(async () => assert.equal(redo(view()), true))
  assert.equal(view().state.doc.toString(), partialArticle)
  await waitSaved(entry.id, partialArticle)
})

const actionButton = label => [...document.querySelectorAll('button')].find(item => item.textContent.trim() === label)
async function checkRecovery() {
  assert.ok(document.querySelector('.save-state.error'))
  assert.equal(view().state.doc.toString(), partialArticle)
  await click(actionButton('Recover draft'))
  assert.equal(document.querySelector('textarea[aria-label="Unsaved article draft"]')?.value, partialArticle)
  await click(actionButton('Close draft recovery'))
}

test('a competing Codex revision blocks navigation and leaves the stopped draft recoverable', async t => {
  const { entry, other } = await startCodexStream(t)
  const winner = await p.saveDocumentContent(entry.id, 'A newer tab edit.')
  await click(stopButton())
  await settle(() => !stopButton())
  await selectArticle(other)
  await settle(() => document.body.textContent.includes('Fix the save problem before switching documents.'))
  assert.ok(document.querySelector('[aria-label="Article save conflict"]'))
  await checkRecovery()
  assert.equal((await p.getEntity(entry.id)).content, winner.content)
  await click(actionButton('Reload latest article'))
  await settle(() => view().state.doc.toString() === winner.content && document.querySelector('.save-state.saved'))
  assert.equal((await p.getEntity(entry.id)).updatedAt, winner.updatedAt)
})

test('a failed Codex save after a disconnect offers recovery and retry without another generation', async t => {
  const { entry, stream, requests } = await startCodexStream(t)
  const updates = (await p.database()).table('entities').hook('updating')
  const failWrite = (changes, id) => {
    if (id === entry.id && 'content' in changes) throw new Error('Simulated storage failure')
  }
  updates.subscribe(failWrite)
  t.after(() => updates.unsubscribe(failWrite))
  await act(async () => stream.error(new Error('Simulated disconnect')))
  await settle(() => !stopButton() && document.querySelector('.save-state.error'))
  await checkRecovery()
  assert.equal((await p.getEntity(entry.id)).content, originalArticle)
  updates.unsubscribe(failWrite)
  await click(actionButton('Retry save'))
  await waitSaved(entry.id, partialArticle)
  assert.equal(requests.mock.callCount(), 1)
})

for (const dedicated of [true, false]) {
  test(`Codex generation uses the ${dedicated ? 'dedicated' : 'fallback Main'} model's own context length`, async t => {
    const config = {
      ...settings(), codexModel: dedicated ? 'lore' : '', codexModelContextLength: dedicated ? undefined : 12000,
      mainThinkingEffort: 'low', codexThinkingEffort: 'high',
    }
    const requests = []
    let catalogCalls = 0
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      if (String(url).includes('/models?')) {
        catalogCalls++
        return Response.json({ data: [{ id: 'lore', context_length: 32000 }] })
      }
      requests.push(JSON.parse(init.body))
      const response = new Response(event({ content: 'New lore.' }) + 'data: [DONE]\n\n')
      t.after(async () => { if (!response.body.locked) await response.body.cancel() })
      return response
    })
    let entry
    const { book } = await openWorkspace(t, config, async book => {
      entry = await p.createCodexEntry(book.id, 'Salt Harbor', 'Place')
      await p.saveDocumentContent(entry.id, 'A coastal village.')
    })
    await openArticle(entry)
    await click(generateButton())
    await settle(() => requests.length && !stopButton() && view().state.doc.toString().includes('New lore.'))
    await waitSaved(entry.id, view().state.doc.toString())
    assert.equal(catalogCalls, dedicated ? 1 : 0)
    assert.equal(requests.length, 1)
    assert.equal(requests[0].model, dedicated ? 'lore' : config.mainModel)
    assert.equal(requests[0].reasoning?.effort, 'high')
    const live = await p.getBookAiSettings(book.id, [])
    assert.equal(live.mainModelContextLength, config.mainModelContextLength)
    if (dedicated) assert.equal(live.codexModelContextLength, 32000)
  })
}
