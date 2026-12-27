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
    "export { exportManuscript } from './src/data/manuscript-export'",
    "export { buildBookPlan } from './src/features/book-plan/book-plan'",
    "export { readCharacterTimeline } from './src/features/character-timeline/character-timeline'",
    "export * as ai from './src/shared/ai/ai-settings'",
    "export * as profiles from './src/features/settings/settings-profiles'",
  ].join('\n'), resolveDir: fileURLToPath(new URL('../', import.meta.url)), loader: 'tsx' },
  bundle: true, platform: 'node', packages: 'external', format: 'esm', jsx: 'automatic',
  outfile, loader: { '.css': 'empty' }, logLevel: 'silent',
})
const { Workspace, p, ai, profiles, changeSceneDrafts, sceneDrafts, exportManuscript, buildBookPlan, readCharacterTimeline } = await import(pathToFileURL(outfile))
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

async function openStory(t, title, later = false, { responses = replies, withSummary = false } = {}) {
  const requests = []
  t.after(() => { page().scrollTop = 0 })
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (!String(url).endsWith('/chat/completions')) return Response.json({ data: [] })
    const content = responses[requests.length] ?? 'Unexpected generation.'
    requests.push(JSON.parse(init.body).messages.map(message => message.content).join('\n'))
    const response = new Response('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\ndata: [DONE]\n\n')
    t.after(async () => { if (!response.body.locked) await response.body.cancel() })
    return response
  })
  const settings = { ...ai.initialAiSettings, provider: 'nanogpt', apiKey: 'test-only', baseUrl: 'https://provider.invalid/v1', mainModel: 'test', mainModelContextLength: 100000, generationWordDelayMs: '0' }
  if (withSummary) Object.assign(settings, { supportModel: 'test', supportModelContextLength: 100000 })
  ai.saveAiSettings(settings)
  await p.ensurePrototypeSeed('demo')
  const { book, chapter, scene } = await p.createBook(settings, title)
  await assignBookTestProfiles({ persistence: p, ai, profiles }, book.id, settings, withSummary ? ['text', 'story', 'ui', 'summary'] : ['text', 'story', 'ui'])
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

const prompt = () => document.querySelector('textarea[aria-label="generation prompt"]')
async function instruct(text) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(prompt(), text)
    prompt().dispatchEvent(new Event('input', { bubbles: true }))
  })
}

test('Crossing retains its instructions through Codex, Notes, another scene and another Book', async t => {
  const other = 'Other shores'
  const { scene, requests } = await openStory(t, other)
  const sample = 'The City Beneath the Tide'
  const crossing = 'Mara studies the compass before opening the door.'
  const ready = title => waitFor(() => editor()?.contentDOM.getAttribute('aria-label') === title + ' Markdown editor', 'Opened ' + title)
  async function changeBook(title, target) {
    await click('Open current book settings')
    await click(await waitFor(() => button('Back to library'), 'Library link appears'))
    await click(await waitFor(() => [...document.querySelectorAll('.library-book')].find(item => item.textContent.includes(title)), 'Book available'))
    await ready(target)
  }
  async function openResource(tab, title) {
    await click('Open book workspace')
    await click([...document.querySelectorAll('.book-panel nav button')].find(item => item.textContent.trim() === tab))
    await click(await waitFor(() => [...document.querySelectorAll('.book-panel .arc-resource-row__open')]
      .find(item => item.textContent.includes(title)), 'Resource available: ' + title))
    await ready(title)
  }
  async function returnToScene() {
    await click('Open book workspace')
    await click('Return to Scene')
    await ready('Crossing')
    assert.equal(prompt().value, crossing)
    assert.equal(source(), '')
  }

  await instruct('Follow the ferry.')
  await changeBook(sample, 'Crossing')
  assert.equal(prompt().value, '')
  await instruct(crossing)
  await openResource('codex', 'Mara Vale')
  assert.equal(prompt().value, '')
  await returnToScene()

  await openResource('codex', 'Mara Vale')
  const article = source()
  await instruct('  Describe her map.\nKeep it brief.  ')
  await openResource('codex', 'Brass Compass')
  assert.equal(prompt().value, '')
  await instruct('Describe the dial.')
  await openResource('notes', 'Questions for Act II')
  assert.ok(!prompt())
  await openResource('codex', 'Mara Vale')
  assert.equal(prompt().value, '  Describe her map.\nKeep it brief.  ')
  assert.equal(source(), article)
  await instruct('')
  await openResource('codex', 'Brass Compass')
  assert.equal(prompt().value, 'Describe the dial.')
  await openResource('codex', 'Mara Vale')
  assert.equal(prompt().value, '')
  await returnToScene()
  await outline()
  await click(row('The voice beyond'))
  await ready('The voice beyond')
  assert.equal(prompt().value, '')
  await instruct('A different scene.')
  await changeBook(other, scene.title)
  assert.equal(prompt().value, 'Follow the ferry.')
  await changeBook(sample, 'Crossing')
  assert.equal(prompt().value, crossing)
  const target = await p.getEntity('scene-ch7-3')
  assert.equal(target.content, '')
  await outline()
  await draftsFromOutline(target)
  await createDraft('Temporary', 'blank', '')
  await instruct('Discard with this draft.')
  await openResource('codex', 'Mara Vale')
  await outline()
  await draftsFromOutline(target)
  await click('Delete draft Temporary')
  await click('Delete draft')
  await waitFor(() => !button('Open draft Temporary') && button('Close drafts')?.disabled === false, 'Return draft removed')
  await click('Close drafts')
  await click('Return to Scene')
  await ready('Crossing')
  assert.equal(prompt().value, crossing)
  assert.equal(source(), '')
  assert.equal(requests.length, 0)
})

test('Ask Chat and Generate use only the chosen draft’s instructions, even with identical prose', async t => {
  const { scene, requests, stored } = await openStory(t, 'The split tide')
  const original = 'Go south.'
  const north = 'Sail north.'
  await instruct(original)
  await outline()
  await draftsFromOutline(scene)
  await createDraft('North', 'copy', manuscript)
  assert.equal(prompt().value, '')
  await instruct(north)
  t.mock.method(editor(), 'coordsAtPos', () => new DOMRect(30, 180, 10, 18))
  await act(async () => { editor().focus(); editor().dispatch({ selection: { anchor: 0, head: manuscript.length } }) })
  await click(await waitFor(() => [...document.querySelectorAll('.selection-tools button')].find(item => item.textContent.trim() === 'Ask Chat'), 'Ask Chat available'))
  await click(await waitFor(() => [...document.querySelectorAll('.discussion-picker button')].find(item => item.textContent.trim() === 'New chat'), 'Chat picker opens'))
  await waitFor(() => document.querySelector('.passage-quote')?.textContent.includes(manuscript), 'Only selected prose is quoted')
  assert.equal(document.querySelector('textarea[aria-label="Chat message"]').value, '')
  await outline()
  await draftsFromOutline(scene)
  await openDraft('Original', manuscript)
  assert.equal(prompt().value, original)
  await header()
  await openDraft('North', manuscript)
  assert.equal(prompt().value, north)
  assert.deepEqual((await stored()).map(item => item.content), [manuscript, manuscript])
  assert.equal(requests.length, 0)

  await position(manuscript.length, 0)
  await click('Generate')
  await waitFor(() => source().includes(replies[0]) && !button('Stop generation') && document.querySelector('.save-state.saved'), 'Generated alternate saves')
  assert.equal(requests.length, 1)
  assert.ok(requests[0].includes(north) && !requests[0].includes(original))
  const saved = await stored()
  assert.equal(saved[0].content, manuscript)
  assert.ok(saved[1].content.includes(north) && !saved[1].content.includes(original))
  assert.equal(document.querySelector('.scene-arc-preview')?.textContent, 'Arc')
  await header()
  await openDraft('Original', manuscript)
  assert.equal(prompt().value, original)
  await instruct(north)
  assert.equal(button('Hide Arc instructions')?.getAttribute('aria-expanded'), 'true', 'The same words are still unsent on Original')
  await instruct('')
  await header()
  await openDraft('North', saved[1].content)
  assert.equal(prompt().value, north)
  await header()
  await click('Delete draft North')
  await click('Delete draft')
  await waitFor(() => !button('Open draft North') && button('Close drafts')?.disabled === false, 'Alternate deleted')
  await click('Close drafts')
  assert.equal(prompt().value, '')
  assert.equal(source(), manuscript)
  assert.equal(requests.length, 1)
})

test('a voice replacement follows an alternate through undo, promotion, planning, summary and export', async t => {
  const first = 'Lena said, “Run.”'
  const second = 'Lena said, “Stay.”'
  const revised = 'Lena said, “Hold fast.”'
  const summary = 'Lena asks the crew to stand firm.'
  const suggestion = JSON.stringify({ results: [{ id: 1, explanation: 'A sailor uses a nautical phrase.', alternative: 'Hold fast.' }] })
  const { scene, requests, stored } = await openStory(t, 'A change of tide', false, {
    responses: [first, second, suggestion, summary], withSummary: true,
  })
  const bookId = scene.bookId
  const lena = await p.createCodexEntry(bookId, 'Lena', 'Character')
  await p.updateCodexAutoIncludeTriggers(lena.id, ['Lena'])
  await p.saveDocumentContent(lena.id, 'A harbor pilot.')
  const timeline = () => readCharacterTimeline({ bookId, entryId: lena.id, currentSceneId: scene.id, asOf: true })
  const exported = async () => (await exportManuscript(bookId, '', 'md')).file.text()
  const control = (selector, label) => [...document.querySelectorAll(selector)].find(item => item.textContent.trim() === label)
  async function action(label) {
    const trigger = button('Open Generate actions')
    if (trigger.getAttribute('aria-expanded') !== 'true') await click(trigger)
    await click(await waitFor(() => control('.generation-action-row', label), 'Available action ' + label))
    await waitFor(() => !document.querySelector('.generation-action-popover'), 'Quick action feedback closes')
  }

  await outline()
  await draftsFromOutline(scene)
  await createDraft('Spare', 'copy', manuscript)
  await header()
  await createDraft('North', 'blank', '')
  await generate(first)
  await action('Regenerate')
  await waitFor(() => source() === second && button('Show alternatives')?.textContent === '2 / 2' &&
    document.querySelector('.save-state.saved'), 'The second continuation is saved')

  // Only selection geometry is absent in JSDOM. Keep real CodeMirror edits and history.
  t.mock.method(editor(), 'coordsAtPos', () => new DOMRect(30, 180, 10, 18))
  const anchor = second.indexOf('Stay.')
  await act(async () => editor().dispatch({ selection: { anchor, head: anchor + 'Stay.'.length } }))
  await click(await waitFor(() => control('.selection-tools button', 'Rewrite…'), 'Selection tools available'))
  await click(control('.selection-tools button', 'Check character voice'))
  await click(await waitFor(() => control('.voice-sheet button', 'Check dialogue'), 'The scene speaker is known'))
  await waitFor(() => document.querySelector('.voice-alternative')?.textContent === 'Hold fast.', 'The checker offers a replacement')
  assert.equal(requests.length, 3)
  assert.ok(requests[2].includes('Stay.') && requests[2].includes('A harbor pilot.'))
  assert.ok(!requests[2].includes(manuscript) && !requests[2].includes('Run.'))
  assert.equal(source(), second, 'Analysis alone does not edit the manuscript')
  assert.equal((await stored()).find(item => item.name === 'North').content, second)
  await click(control('.voice-sheet button', 'Replace'))
  assert.equal(source(), revised)
  await action('Undo')
  assert.equal(source(), second)
  await action('Redo')
  assert.equal(source(), revised)

  await header()
  await openDraft('Original', manuscript)
  assert.equal((await timeline()).appearances, 0)
  assert.ok(!(await exported()).includes(revised))
  await header()
  await openDraft('North', revised)
  await header()
  await click('Make main North')
  await waitFor(() => button('Make main Original')?.disabled === false, 'North is promoted')
  await click('Close drafts')
  assert.equal(source(), revised)
  assert.deepEqual((await stored()).map(item => [item.name, item.content]), [
    ['North', revised], ['Original', manuscript], ['Spare', manuscript],
  ])
  const plan = buildBookPlan(bookId, await p.listEntitiesByBook(bookId), await p.listEntitiesByBook(bookId, 'codexEntry'), lena.id)
  assert.deepEqual(plan[0].scenes[0].characters.map(item => item.entry.id), [lena.id])
  assert.deepEqual((await timeline()).events.map(item => [item.sceneId, item.preview]), [[scene.id, revised]])

  await outline()
  await click(row(scene.title).closest('.outline-row').querySelector('.summary-status'))
  await click(await waitFor(() => control('.summary-generate-wrap button', 'Summarize'), 'The promoted draft is ready to summarize'))
  await waitFor(() => source() === summary && control('.summary-generate-wrap button', 'Re-summarize'), 'Summary saved')
  assert.equal(requests.length, 4)
  assert.ok(requests[3].includes(revised) && !requests[3].includes(manuscript))
  const markdown = await exported()
  assert.ok(markdown.includes(revised))
  for (const omitted of [first, second, manuscript, summary]) assert.ok(!markdown.includes(omitted))
})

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
  const completed = alternate + '\n' + replies[0]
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
  await generate(manuscript + '\n' + replies[0])
  assert.equal(requests.length, 1)
  assert.equal(requests[0], alternate)
})
