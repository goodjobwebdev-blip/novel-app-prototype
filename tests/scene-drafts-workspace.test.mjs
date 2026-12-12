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

const directory = mkdtempSync(new URL('../node_modules/.workspace-drafts-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = directory + '/workspace.mjs'
buildSync({
  stdin: { contents: [
    "export { default as Workspace } from './src/app/Workspace'",
    "export { changeSceneDrafts, sceneDrafts } from './src/features/scene-drafts/drafts'",
    "export * as p from './src/data/persistence'",
    "export * as ai from './src/shared/ai/ai-settings'",
    "export * as profiles from './src/features/settings/settings-profiles'",
  ].join('\n'), resolveDir: fileURLToPath(new URL('../', import.meta.url)), loader: 'tsx' },
  bundle: true, platform: 'node', packages: 'external', format: 'esm', jsx: 'automatic',
  outfile, loader: { '.css': 'empty' }, logLevel: 'silent',
})
const { Workspace, p, ai, profiles, changeSceneDrafts, sceneDrafts } = await import(pathToFileURL(outfile))
after(async () => (await p.database()).close())
const React = await import('react')
const { act } = React
const { createRoot } = await import('react-dom/client')
const { EditorView } = await import('@codemirror/view')
const button = label => document.querySelector('button[aria-label="' + label + '"]')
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

const manuscript = 'Rain came.'
const replies = ['Nobody came ashore.', 'Morning came slowly.', 'Bells rang.']
const sheet = () => document.querySelector('dialog.scene-drafts-dialog')
const page = () => document.scrollingElement ?? document.documentElement
const row = title => [...document.querySelectorAll('.outline-row .tree-label')].find(label => label.querySelector('strong').textContent === title)

async function openStory(t, title, later = false) {
  const requests = []
  t.after(() => { page().scrollTop = 0 })
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (!String(url).endsWith('/chat/completions')) return Response.json({ data: [] })
    const content = replies[requests.length] ?? 'Unexpected generation.'
    requests.push(JSON.parse(init.body).messages.map(message => message.content).join('\n'))
    const response = new Response('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\ndata: [DONE]\n\n')
    t.after(async () => { if (!response.body.locked) await response.body.cancel() })
    return response
  })
  const settings = { ...ai.initialAiSettings, provider: 'nanogpt', apiKey: 'test-only', baseUrl: 'https://provider.invalid/v1', mainModel: 'test', mainModelContextLength: 100000, generationWordDelayMs: '0' }
  ai.saveAiSettings(settings)
  await p.ensurePrototypeSeed('demo')
  const { book, chapter, scene } = await p.createBook(settings, title)
  await assignBookTestProfiles({ persistence: p, ai, profiles }, book.id, settings, ['text', 'story', 'ui'])
  await p.saveDocumentContent(scene.id, manuscript)
  if (later) await p.createStructuralEntity('scene', book.id, chapter.id, 'The return')
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { try { await act(async () => root.unmount()) } finally { host.remove() } })
  await act(async () => root.render(React.createElement(Workspace)))
  await click(await waitFor(() => [...host.querySelectorAll('.library-book')].find(row => row.textContent.includes(title)), 'Book appears'))
  await waitFor(() => source() === (later ? '' : manuscript) && button('Generate'), 'Story opens at the last scene')
  return { scene, chapter, requests, stored: async () => sceneDrafts(await p.getEntity(scene.id)) }
}

async function outline() {
  await click('Open book workspace')
  await click([...document.querySelectorAll('.book-panel nav button')].find(item => item.textContent.trim() === 'outline'))
  await waitFor(() => document.querySelector('.outline-tree'), 'Outline opens')
}
async function draftsFromOutline(scene) {
  await click('Actions for ' + scene.title)
  await click([...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent.trim() === 'Drafts'))
  await waitFor(() => sheet() && button('New draft')?.disabled === false, 'Drafts open for ' + scene.title)
}
async function header() {
  await click('Scene drafts')
  await waitFor(() => sheet() && button('New draft')?.disabled === false, 'Drafts are ready')
}
function draftReady(name, text) {
  const selector = button('Scene drafts')
  return !sheet() && selector && !selector.disabled && selector.textContent.includes(name) && source() === text
}
async function openDraft(name, text) {
  await click('Open draft ' + name)
  await waitFor(() => draftReady(name, text), 'Opens draft ' + name)
}
async function createDraft(name, start, expected) {
  await click('New draft')
  await act(async () => {
    const field = sheet().querySelector('input[aria-label="Draft name"]')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, name)
    field.dispatchEvent(new Event('input', { bubbles: true }))
    const select = sheet().querySelector('select[aria-label="Start from"]')
    select.value = start
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await click('Create draft')
  await waitFor(() => !document.querySelector('.book-panel') && draftReady(name, expected), 'Opens new draft ' + name)
}
async function overwrite(text) {
  await act(async () => editor().dispatch({ changes: { from: 0, to: editor().state.doc.length, insert: text }, selection: { anchor: text.length } }))
}
async function position(anchor, scrollTop) {
  await act(async () => {
    editor().dispatch({ selection: { anchor } })
    page().scrollTop = scrollTop
    page().dispatchEvent(new Event('scroll'))
  })
}
async function checkPosition(anchor, scrollTop) {
  await waitFor(() => page().scrollTop === scrollTop, 'Restores draft scroll ' + scrollTop)
  assert.equal(editor().state.selection.main.head, anchor)
}
async function generate(expected) {
  await click('Generate')
  await waitFor(() => source() === expected && !button('Stop generation') && document.querySelector('.save-state.saved'), 'Generated text saves in this draft')
}

test('copy and blank drafts share one Outline row, restore individual positions and retain the former main on promotion', async t => {
  const { scene, chapter, stored } = await openStory(t, 'Tide tables')
  const copy = 'A boat appeared on the horizon.'
  const blank = 'The harbor froze.'
  assert.ok(!button('Scene drafts'))
  await position(4, 41)
  await outline()
  await draftsFromOutline(scene)
  assert.match(button('Open draft Original').textContent, /Main.*2 words/)
  await createDraft('Across', 'copy', manuscript)
  await overwrite(copy)
  await position(13, 118)
  await outline()
  assert.equal(document.querySelectorAll('.outline-row .tree-leaf-node').length, 1)
  assert.match(row(scene.title).querySelector('small').textContent, /· 2 words$/)
  assert.match(row(chapter.title).querySelector('small').textContent, /· 2 words$/)
  await draftsFromOutline(scene)
  await createDraft('Winter', 'blank', '')
  await overwrite(blank)
  await position(8, 201)
  await header()
  await openDraft('Original', manuscript)
  await checkPosition(4, 41)
  await header()
  await openDraft('Winter', blank)
  await checkPosition(8, 201)
  await header()
  await openDraft('Across', copy)
  await checkPosition(13, 118)

  await header()
  assert.match(button('Open draft Across').textContent, /6 words/)
  await click('Make main Across')
  await waitFor(() => button('Make main Original')?.disabled === false, 'Previous main is now an alternate')
  const saved = await stored()
  assert.equal(saved[0].name, 'Across')
  assert.equal(saved[0].content, copy)
  assert.equal(saved.find(item => item.name === 'Original').content, manuscript)
  assert.equal(saved.find(item => item.name === 'Winter').content, blank)
  for (const name of ['Winter', 'Original']) {
    await click('Delete draft ' + name)
    await click('Delete draft')
    await waitFor(() => !button('Open draft ' + name) && button('Close drafts')?.disabled === false, 'Removed ' + name)
  }
  await click('Close drafts')
  assert.ok(!button('Scene drafts'))
  assert.equal(source(), copy)
  assert.equal((await stored()).length, 1)
  await outline()
  assert.match(row(chapter.title).querySelector('small').textContent, /· 6 words$/)
})

test('an alternate supplies its own Story context and autosaves without entering a subsequent scene’s request', async t => {
  const { scene, requests, stored } = await openStory(t, 'Two crossings', true)
  const alternate = 'The ferry docked.'
  await outline()
  await draftsFromOutline(scene)
  assert.equal(source(), '', 'Opening Drafts alone leaves the later scene in place')
  await createDraft('Docks', 'blank', '')
  await overwrite(alternate)
  await waitFor(() => document.querySelector('.save-state.saved'), 'Autosaves the alternate before generation')
  assert.equal((await stored()).find(item => item.name === 'Docks').content, alternate)
  const completed = alternate + '\n\n' + replies[0]
  await generate(completed)
  assert.equal(requests.length, 1)
  assert.ok(requests[0].includes(alternate))
  assert.ok(!requests[0].includes(manuscript))
  assert.equal((await p.getEntity(scene.id)).content, manuscript)
  assert.equal((await stored()).find(item => item.name === 'Docks').content, completed)

  await outline()
  assert.match(row(scene.title).querySelector('small').textContent, /· 2 words$/)
  await click(row('The return'))
  await waitFor(() => source() === '' && !button('Scene drafts'), 'Opens the empty following scene')
  await generate(replies[1])
  assert.equal(requests.length, 2)
  assert.ok(requests[1].includes(manuscript), 'Previous scene contributes its main version')
  assert.ok(!requests[1].includes(alternate) && !requests[1].includes(replies[0]))

  await outline()
  await draftsFromOutline(scene)
  await click('Make main Docks')
  await waitFor(() => button('Make main Original')?.disabled === false, 'Promotes the first scene’s alternate')
  await click('Close drafts')
  if (document.querySelector('.book-panel')) await click('Close book workspace')
  assert.equal(source(), replies[1], 'Promoting a draft in another scene leaves the current editor untouched')
  await overwrite('')
  await generate(replies[2])
  assert.ok(requests[2].includes(alternate) && requests[2].includes(replies[0]))
  assert.ok(!requests[2].includes(manuscript), 'The former main version stays out of later requests')
})

test('renaming a scene keeps alternative continuations usable only in their original draft', async t => {
  const { scene, requests, stored } = await openStory(t, 'Harbor lights')
  await outline()
  await draftsFromOutline(scene)
  await createDraft('North', 'blank', '')
  await generate(replies[0])
  await click('Open Generate actions')
  await click([...document.querySelectorAll('.generation-action-row')].find(item => item.textContent.trim() === 'Regenerate'))
  await waitFor(() => source() === replies[1] && button('Show alternatives')?.textContent === '2 / 2' &&
    document.querySelector('.save-state.saved'), 'Both continuations are ready')
  await click('Edit scene title: ' + scene.title)
  const field = document.querySelector('input[aria-label="Scene title"]')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'Lanterns')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => field.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })))
  await waitFor(() => editor()?.contentDOM.getAttribute('aria-label') === 'Lanterns Markdown editor', 'The new title is accessible')
  await click('Previous continuation')
  assert.equal(source(), replies[0])
  assert.equal(requests.length, 2, 'Switching remains local')
  await header()
  assert.equal((await stored())[0].content, manuscript)
  await createDraft('Identical', 'copy', replies[0])
  assert.ok(!button('Show alternatives'), 'A new draft with identical prose never inherits the passage')
  assert.equal((await stored()).find(item => item.name === 'North').content, replies[0])
})

test('reopening the current alternate keeps regeneration attached to the same passage', async t => {
  const { scene, requests } = await openStory(t, 'Quiet sea')
  await outline()
  await draftsFromOutline(scene)
  await createDraft('North', 'blank', '')
  await generate(replies[0])
  await header()
  await openDraft('North', replies[0])
  await click('Open Generate actions')
  await click([...document.querySelectorAll('.generation-action-row')].find(item => item.textContent.trim() === 'Regenerate'))
  await waitFor(() => source() === replies[1] && button('Show alternatives')?.textContent === '2 / 2', 'Same-draft navigation retains the saved request')
  assert.equal(requests.length, 2)
  assert.equal((await p.getEntity(scene.id)).content, manuscript)
})

test('opening the active scene from a plot thread keeps its selected alternate draft', async t => {
  const { scene } = await openStory(t, 'Hidden crossing')
  await outline()
  await draftsFromOutline(scene)
  await createDraft('Northern route', 'blank', '')
  await overwrite('The ferry takes the northern route.')
  const thread = { id: 'route', name: 'Detour', description: '', status: 'Active', color: '#6677bb' }
  await p.updateEntityAtomically(scene.bookId, book => ({ ...book, plotThreads: [thread] }))
  await p.updateEntityAtomically(scene.id, row => ({ ...row, plotThreadLinks: [{ threadId: thread.id, note: 'Fog.' }] }))
  await click('Open book plan')
  await click(await waitFor(() => button('Threads'), 'Plan opens with the draft saved'))
  await click('Open thread Detour')
  await click('Open scene ' + scene.title)
  await waitFor(() => draftReady('Northern route', 'The ferry takes the northern route.'), 'The timeline reopens the selected draft')
  assert.equal((await p.getEntity(scene.id)).content, manuscript)
})

test('renaming the active scene from Outline updates the editor title without replacing the draft', async t => {
  const { scene, stored } = await openStory(t, 'Island crossing')
  await outline()
  await draftsFromOutline(scene)
  await createDraft('North', 'blank', '')
  await overwrite('Unfinished alternate.')
  await outline()
  t.mock.method(window, 'prompt', () => 'North passage')
  await click('Actions for ' + scene.title)
  await click([...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent.trim() === 'Rename'))
  await waitFor(() => row('North passage') && button('Edit scene title: North passage'), 'The editor and Outline show the new name')
  assert.equal(source(), 'Unfinished alternate.')
  await waitFor(async () => (await stored())[1]?.content === 'Unfinished alternate.', 'The alternate is saved')
  assert.equal((await p.getEntity(scene.id)).title, 'North passage')
  assert.deepEqual((await stored()).map(draft => draft.content), [manuscript, 'Unfinished alternate.'])
})

test('renaming a scene cannot adopt a deleted alternate as the main document', async t => {
  const { scene, stored } = await openStory(t, 'Safe harbor')
  await outline()
  await draftsFromOutline(scene)
  await createDraft('Lost', 'blank', '')
  await overwrite('Alternate prose.')
  await waitFor(() => document.querySelector('.save-state.saved'), 'Alternate saved')
  const baseline = await p.getEntity(scene.id)
  await changeSceneDrafts(baseline, { type: 'delete', id: sceneDrafts(baseline)[1].id })
  await click('Edit scene title: ' + scene.title)
  const field = document.querySelector('input[aria-label="Scene title"]')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'Safe landing')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => field.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })))
  await waitFor(() => document.querySelector('[aria-label="Document save conflict"]'), 'Stale draft metadata is rejected')
  assert.equal(source(), 'Alternate prose.')
  assert.equal((await stored()).length, 1)
  assert.equal((await p.getEntity(scene.id)).content, manuscript)
})

test('Story preview and generation both exclude main summaries on an alternate with identical text', async t => {
  const { scene, requests } = await openStory(t, 'Two currents')
  const main = await p.getEntity(scene.id)
  const summary = await p.getOrCreateSummary(main)
  await p.saveSummaryContent(summary.id, 'Main-only ending', main.updatedAt)
  const settings = await p.getBookContextSettings(scene.bookId)
  settings.profiles.scene.summaryRange = 'all'
  await p.saveBookContextSettings(scene.bookId, settings)

  async function inspectStory() {
    await click('Open current book settings')
    await click(await waitFor(() => [...document.querySelectorAll('.settings-rail nav button')]
      .find(item => item.textContent.trim() === 'Context'), 'Context tab is available'))
    const preview = await waitFor(() => {
      const value = [...document.querySelectorAll('.context-inspector section:not(.omitted) > .context-preview-copy')]
        .map(item => item.textContent).join('\n')
      return value.includes(manuscript) && value
    }, 'Story message preview includes the live prose')
    await click('Close settings')
    await waitFor(() => !document.querySelector('.settings-sidebar'), 'Settings closed')
    return preview
  }

  assert.match(await inspectStory(), /Main-only ending/)
  await outline()
  await draftsFromOutline(scene)
  await createDraft('Across', 'copy', manuscript)
  await position(manuscript.length, 0)
  const alternate = await inspectStory()
  assert.doesNotMatch(alternate, /Main-only ending/)
  await generate(manuscript + '\n\n' + replies[0])
  assert.equal(requests.length, 1)
  assert.equal(requests[0], alternate)
})
