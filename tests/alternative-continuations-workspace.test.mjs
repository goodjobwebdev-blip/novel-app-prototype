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

const directory = mkdtempSync(new URL('../node_modules/.workspace-alternatives-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = directory + '/workspace.mjs'
buildSync({
  stdin: { contents: [
    "export { default as Workspace } from './src/app/Workspace'",
    "export * as p from './src/data/persistence'",
    "export * as ai from './src/shared/ai/ai-settings'",
    "export * as profiles from './src/features/settings/settings-profiles'",
  ].join('\n'), resolveDir: fileURLToPath(new URL('../', import.meta.url)), loader: 'tsx' },
  bundle: true, platform: 'node', packages: 'external', format: 'esm', jsx: 'automatic',
  outfile, loader: { '.css': 'empty' }, logLevel: 'silent',
})
const { Workspace, p, ai, profiles } = await import(pathToFileURL(outfile))
after(async () => (await p.database()).close())
const React = await import('react')
const { act } = React
const { createRoot } = await import('react-dom/client')
const { EditorView } = await import('@codemirror/view')
const button = label => document.querySelector('button[aria-label="' + label + '"]')
const prompt = () => document.querySelector('textarea[aria-label="generation prompt"]')
const counter = () => button('Show alternatives')?.textContent
const source = () => editor()?.state.doc.toString()
function editor() {
  const element = document.querySelector('.story-editor .cm-editor')
  return element && EditorView.findFromDOM(element)
}
async function waitFor(check, description) {
  for (let attempt = 0; attempt < 250; attempt++) {
    const value = await check()
    if (value) return value
    await act(async () => new Promise(resolve => setTimeout(resolve, 10)))
  }
  assert.fail(description)
}
async function click(control) {
  const element = typeof control === 'string' ? button(control) : control
  assert.ok(element && !element.disabled, 'Expected enabled control ' + (typeof control === 'string' ? control : 'in the workspace'))
  await act(async () => element.click())
}
async function menuItem(label) {
  const trigger = button('Open Generate actions')
  if (trigger.getAttribute('aria-expanded') !== 'true') await click(trigger)
  return waitFor(() => [...document.querySelectorAll('.generation-action-row')].find(item => item.textContent.trim() === label), 'Missing action ' + label)
}
async function instruction(text) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(prompt(), text)
    prompt().dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const before = 'The bridge was empty.'
const afterBridge = 'At midnight the watch changed.'
const manuscript = before + '\n\n' + afterBridge
const versions = ['A bell rang twice.', 'White smoke crossed the river.', 'Three ravens circled.', 'The gate swung open.']
const replies = [...versions, 'A patrol crossed the bridge.']
const instructions = ['Mention sound.', 'Mention smoke.', 'Mention birds.', 'Mention the city.']

async function openStory(t, title) {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (!String(url).endsWith('/chat/completions')) return Response.json({ data: [] })
    const content = replies[requests.length] ?? 'Unexpected generation.'
    requests.push(JSON.parse(init.body).messages.map(message => message.content))
    const response = new Response('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\ndata: [DONE]\n\n')
    t.after(async () => { if (!response.body.locked) await response.body.cancel() })
    return response
  })
  const settings = { ...ai.initialAiSettings, provider: 'nanogpt', apiKey: 'test-only', baseUrl: 'https://provider.invalid/v1', mainModel: 'test', mainModelContextLength: 100000, generationWordDelayMs: '0' }
  ai.saveAiSettings(settings)
  await p.ensurePrototypeSeed('demo')
  const { book, scene } = await p.createBook(settings, title)
  await assignBookTestProfiles({ persistence: p, ai, profiles }, book.id, settings, ['text', 'story', 'ui'])
  await p.saveDocumentContent(scene.id, manuscript)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { try { await act(async () => root.unmount()) } finally { host.remove() } })
  await act(async () => root.render(React.createElement(Workspace)))
  await click(await waitFor(() => [...host.querySelectorAll('.library-book')].find(row => row.textContent.includes(title)), 'Book appears'))
  await waitFor(() => source() === manuscript && prompt(), 'Story opens with the saved manuscript')
  await act(async () => editor().dispatch({ selection: { anchor: before.length } }))

  async function generate(action) {
    const index = requests.length
    await click(action === 'Regenerate' ? await menuItem(action) : action)
    await waitFor(() => requests.length === index + 1 && !button('Stop generation') && source().includes(replies[index]), 'Completed ' + action)
    await waitFor(async () => {
      let saved
      await act(async () => { saved = await p.getEntity(scene.id) })
      return saved.content === source() && document.querySelector('.save-state.saved')
    }, 'Only the current text is saved')
  }
  return { requests, generate }
}

test('Story alternatives retain each Arc, switch only the generated range locally and continue from the chosen prose', async t => {
  const { requests, generate } = await openStory(t, 'Crossing at dusk')
  await instruction(instructions[0])
  await generate('Generate')
  const original = source()
  assert.ok(original.startsWith(before) && original.endsWith(afterBridge))
  assert.equal(counter(), undefined)
  for (const index of [1, 2]) {
    await instruction(instructions[index])
    await generate('Regenerate')
    assert.equal(source(), original.replace(versions[0], versions[index]), 'Surrounding prose and automatic beat anchors are unchanged')
    assert.equal(counter(), (index + 1) + ' / ' + (index + 1))
  }
  await click('Previous continuation')
  assert.equal(source(), original.replace(versions[0], versions[1]))
  assert.equal(counter(), '2 / 3')
  assert.equal(prompt().value, instructions[1])
  await click('Next continuation')
  assert.equal(counter(), '3 / 3')
  const bar = document.querySelector('.alternatives-bar')
  await act(async () => {
    for (const [type, clientX] of [['pointerdown', 40], ['pointerup', 120]]) {
      bar.dispatchEvent(new window.PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, clientX, clientY: 40 }))
    }
  })
  assert.equal(counter(), '2 / 3')
  assert.equal(requests.length, 3)
  await instruction(instructions[3])
  await click('Next continuation')
  assert.equal(prompt().value, instructions[3], 'A new, unsent instruction survives switching')
  await generate('Generate another alternative')
  assert.equal(counter(), '4 / 4')
  assert.equal(source(), original.replace(versions[0], versions[3]))
  assert.deepEqual(requests.map(messages => messages.at(-1)), instructions)
  await click('Show alternatives')
  for (const [index, version] of versions.entries()) {
    const preview = button('Use alternative ' + (index + 1))
    assert.ok(preview?.textContent.includes(version), 'Passage preview ' + (index + 1))
    assert.ok(preview.textContent.includes(instructions[index]), 'Associated Arc ' + (index + 1))
  }
  await click('Use alternative 1')
  assert.equal(source(), original)
  assert.equal(counter(), '1 / 4')
  assert.equal(prompt().value, instructions[0])
  assert.equal(requests.length, 4)
  assert.equal(button('Session word count').textContent, '0', 'Switching versions is not manual writing')

  const at = original.indexOf(versions[0]) + versions[0].length
  const addition = ' She counted the echoes.'
  await act(async () => editor().dispatch({ changes: { from: at, insert: addition }, selection: { anchor: at + addition.length } }))
  assert.equal(counter(), undefined)
  await generate('Generate')
  const context = requests[4].join('\n')
  assert.ok(context.includes(versions[0]) && context.includes(addition.trim()))
  for (const discarded of versions.slice(1)) assert.ok(!context.includes(discarded), 'Inactive prose stays out of the next request')
  assert.equal(counter(), undefined, 'A different passage starts with one version')
})

test('editing a generated passage makes alternatives read-only and prevents regeneration from replacing the edit', async t => {
  const { requests, generate } = await openStory(t, 'Crossing at dawn')
  await generate('Generate')
  await generate('Regenerate')
  const from = source().indexOf('White')
  await act(async () => editor().dispatch({ changes: { from, to: from + 5, insert: 'Blue' } }))
  const edited = source()
  assert.ok(edited.includes('Blue smoke'))
  assert.equal(counter(), undefined)
  await click(await menuItem('Alternatives'))
  assert.equal(button('Use alternative 1')?.disabled, true)
  await click('Close alternatives')
  const regenerate = await menuItem('Regenerate')
  if (!regenerate.disabled) {
    await click(regenerate)
    await waitFor(() => document.body.textContent.includes('latest generated passage is unchanged'), 'The writer is warned about the edit')
  }
  assert.equal(requests.length, 2)
  assert.equal(source(), edited)
})

for (const [change, connection] of [
  ['endpoint', { baseUrl: 'https://other.invalid/v1' }],
  ['provider', { provider: 'litellm' }],
]) {
  test(`Regenerate never replays to the old connection after changing the ${change}`, async t => {
    const { requests, generate } = await openStory(t, 'Connection change ' + change)
    await generate('Generate')
    const original = ai.loadAiSettings()
    const saved = source()
    await instruction('Keep the river in view.')
    await act(async () => { ai.saveAiSettings({ ...original, ...connection, apiKey: 'replacement-test-only' }) })
    await click(await menuItem('Regenerate'))
    await waitFor(() => document.body.textContent.includes('The AI connection changed'), 'Explain how to retry safely')
    assert.equal(requests.length, 1)
    assert.equal(source(), saved)
    assert.equal(prompt().value, 'Keep the river in view.')
    await act(async () => { ai.saveAiSettings(original) })
    await generate('Regenerate')
    assert.equal(requests.length, 2)
    assert.equal(requests[1].at(-1), 'Keep the river in view.')
    assert.equal(source(), saved.replace(versions[0], versions[1]))
  })
}
