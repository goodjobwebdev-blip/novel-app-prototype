import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'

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

const directory = mkdtempSync(new URL('../node_modules/.vn-workspace-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = directory + '/workspace.mjs'
buildSync({
  stdin: { contents: [
    "export { default as Workspace } from './src/app/Workspace'",
    "export { changeSceneDrafts, sceneDraftKey, sceneDrafts } from './src/features/scene-drafts/drafts'",
    "export { createPlaytestBook, addDiscoveryDraft } from './scripts/vn-playtest.mjs'",
    "export * as p from './src/data/persistence'",
    "export { readPlay } from './src/data/visual-novel'",
    "export { initialAiSettings } from './src/shared/ai/ai-settings'",
  ].join('\n'), resolveDir: fileURLToPath(new URL('../', import.meta.url)), loader: 'tsx' },
  bundle: true, platform: 'node', packages: 'external', format: 'esm', jsx: 'automatic',
  outfile, loader: { '.css': 'empty' }, logLevel: 'silent',
})
const { Workspace, p, createPlaytestBook, addDiscoveryDraft, changeSceneDrafts, initialAiSettings, readPlay, sceneDrafts, sceneDraftKey } = await import(pathToFileURL(outfile))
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

const control = (selector, label) => [...document.querySelectorAll(selector)].find(node => node.textContent.trim() === label)
const setup = () => document.querySelector('.vn-setup')
const sheet = () => document.querySelector('dialog.scene-drafts-dialog')
const line = () => document.querySelector('.vn-copy p')?.textContent
const trigger = () => setup()?.querySelector('[aria-haspopup="listbox"]')
const manuscript = 'The train arrived early.'

async function type(input, value) {
  assert.ok(input, 'Input is available')
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function press(element, key) {
  await act(async () => {
    element.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  })
}

async function openBook(t, width = 1280) {
  await p.ensurePrototypeSeed('demo')
  const { book, scene, chapter } = await p.createBook(initialAiSettings, t.name)
  await p.updateEntityAtomically(scene.id, row => ({ ...row, content: manuscript, pov: 'Third person limited' }))
  const mounted = await mountBook(t, width, book)
  await waitFor(() => source() === manuscript, 'Existing manuscript opens')
  return { book, chapter, scene, ...mounted }
}

async function mountBook(t, width, book) {
  window.innerWidth = width
  window.matchMedia = query => ({
    matches: width <= Number(query.match(/max-width:\s*(\d+)px/)?.[1]), addEventListener() {}, removeEventListener() {},
  })
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected request in the offline demo') })
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { try { await act(async () => root.unmount()) } finally { host.remove() } })
  async function reopen() {
    await act(async () => root.render(React.createElement(Workspace)))
    await click(await waitFor(() => [...host.querySelectorAll('.library-book')].find(row => row.textContent.includes(book.title)), 'Book appears'))
  }
  await reopen()
  return {
    fetch,
    reload: async () => { await act(async () => root.render(null)); await reopen() },
  }
}

async function outline() {
  await click('Open book workspace')
  await click(control('.book-panel nav button', 'outline'))
  await waitFor(() => document.querySelector('.outline-tree'), 'Outline opens')
}

async function openDraft(name) {
  await click('Scene drafts')
  await click(await waitFor(() => {
    const target = button('Open draft ' + name)
    return target && !target.disabled && target
  }, 'Can open draft ' + name))
}

async function newDraft(name) {
  await type(document.querySelector('input[aria-label="Draft name"]'), name)
  await click('Create draft')
  await waitFor(() => !sheet() && setup() && button('Scene drafts')?.textContent.includes(name), 'Playable sibling opens')
}

test('a scripted alternate survives authoring trips, a failed cursor save, a reload and a prose edit', async t => {
  const { book, chapter, scene, reload, fetch } = await openBook(t)
  const text = manuscript + ' Rain fell.'
  await act(async () => editor().dispatch({ changes: { from: manuscript.length, insert: ' Rain fell.' }, selection: { anchor: 6 } }))
  await outline()
  await click('Actions for ' + scene.title)
  await click(control('[role="menuitem"]', 'Drafts'))
  await waitFor(() => sheet() && !button('New draft')?.disabled, 'Draft menu ready')
  await click('New draft')
  await click(control('dialog [role="radio"]', 'Visual Novel'))
  await newDraft('Platform')
  assert.ok(!editor() && !document.querySelector('[aria-label="generation prompt"]'))
  assert.match(setup().textContent, /Third person limited/)
  const row = await p.getEntity(scene.id)
  assert.equal(row.content, text)
  const [main, alternate] = sceneDrafts(row)
  assert.equal(main.id, 'original')
  assert.equal(alternate.format, 'visualNovel')
  const key = sceneDraftKey(row, alternate.id)
  const snapshots = await p.listSnapshots(scene.id)

  await click(control('.vn-setup button', 'Book settings'))
  const overview = 'John is waiting at the station.'
  // Leave via Return immediately, while the independent Overview debounce is still pending.
  await type(await waitFor(() => document.querySelector('textarea[aria-label="Book overview"]'), 'Book metadata ready'), overview)
  await click('Return to Scene')
  await waitFor(() => !document.querySelector('.book-panel') && setup()?.querySelector('details p')?.textContent === overview, 'Saved Overview restored')
  assert.equal((await p.getEntity(book.id)).overview, overview)
  await click(control('.vn-setup button', 'Create character'))
  await click(await waitFor(() => document.querySelector('.story-editor .codex-entry-title__button'), 'New Codex character'))
  const name = document.querySelector('input[aria-label="Codex entry name"]')
  await type(name, 'John')
  await press(name, 'Enter')
  await waitFor(() => control('.codex-entry-title__button', 'John'), 'Name saved')
  await click('Return to Visual Novel')
  await click(await waitFor(trigger, 'Picker reopens on the alternate'))
  await click([...document.querySelectorAll('[role="option"]')].find(node => node.textContent.includes('John')))
  const generate = () => control('.vn-setup button', 'Generate')
  await waitFor(() => generate()?.disabled === false, 'Selected character persisted')
  await click(generate())
  await waitFor(() => line()?.startsWith('The last train'), 'Scripted turn starts')
  assert.equal((await p.listEntitiesByBook(book.id, 'codexEntry')).length, 1, 'The guest is local')
  assert.equal(button('Scene drafts').textContent.includes('Platform'), true)

  // JSDOM may not reflect inert back to the attribute like a browser does.
  const player = document.querySelector('.vn-workspace')
  if (!('inert' in player)) Object.defineProperty(player, 'inert', {
    get() { return this.hasAttribute('inert') },
    set(value) { this.toggleAttribute('inert', Boolean(value)) },
  })
  await click('Open current book settings')
  await waitFor(() => document.querySelector('.settings-sidebar') && player.inert, 'Settings suspend the player')
  await click('Open current book settings')
  await waitFor(() => !document.querySelector('.settings-sidebar'), 'Settings closed')
  assert.equal(player.inert, false, 'The player accepts input again')

  // A clean prose editor must still wait for the pending cursor write.
  const db = await p.database()
  const original = db.transaction
  let failCursor
  const pause = t.mock.method(db, 'transaction', function (mode, tables, ...rest) {
    if (!failCursor && mode === 'rw' && Array.isArray(tables) && tables.some(table => table.name === 'vnStates')) {
      return new Promise((_, reject) => { failCursor = () => reject(new Error('Cursor write failed')) })
    }
    return original.call(this, mode, tables, ...rest)
  })
  t.after(() => failCursor?.())
  await press(document.querySelector('.vn-player'), 'ArrowRight')
  await waitFor(() => failCursor, 'Cursor write begins')
  await click('Scene drafts')
  assert.ok(!sheet())
  await act(async () => { failCursor() })
  pause.mock.restore()
  await waitFor(() => control('.vn-player button', 'Retry') && !button('Scene drafts')?.disabled, 'Failed position is retryable')
  assert.ok(!sheet() && line()?.startsWith('The last train'))
  await click(control('.vn-player button', 'Retry'))
  await waitFor(() => line()?.includes('waves from a booth'), 'Retry advances once')
  const midway = await readPlay(key)
  assert.equal(midway.state.cursor.elementIndex, 1)
  assert.equal(midway.state.playerLocked, true)
  await p.createStructuralEntity('scene', book.id, chapter.id, 'Later')
  await reload()
  await waitFor(() => line()?.includes('waves from a booth'), 'Opening the Book resumes the saved playable draft')
  await click(control('.vn-player button', 'History'))
  const history = document.querySelector('.vn-history')
  assert.equal(history.querySelectorAll('li').length, 1)
  assert.doesNotMatch(history.textContent, /two sugars|envelope/)
  await click('Close history')
  assert.deepEqual((await readPlay(key)).state, midway.state)
  assert.deepEqual(await p.listSnapshots(scene.id), snapshots)

  await openDraft('Original')
  await waitFor(() => source() === text && editor().state.selection.main.head === 6, 'The original prose and cursor return')
  await act(async () => editor().dispatch({ changes: { from: text.length, insert: ' At last.' } }))
  await openDraft('Platform')
  await waitFor(() => line()?.includes('waves from a booth'), 'The same line returns after writing prose')
  const latest = await p.getEntity(scene.id)
  assert.equal(sceneDrafts(latest)[0].id, main.id)
  assert.equal(latest.content, text + ' At last.')
  assert.equal(latest.pov, row.pov)
  assert.equal((await readPlay(key)).story.turns.length, 1)
  await click(document.querySelector('.vn-play-toggle'))
  await click(control('.vn-play-panel button', 'Play as someone else'))
  await waitFor(() => document.querySelector('input[aria-label="Draft name"]'), 'The new draft form is ready')
  await newDraft('Elsewhere')
  assert.match(trigger().textContent, /Choose a character/)
  assert.deepEqual((await readPlay(key)).state, midway.state)
  assert.equal(fetch.mock.callCount(), 0)
})

test('phone-width Outline creates a new playable main and keeps one row per scene', async t => {
  const { book, scene, fetch } = await openBook(t, 390)
  await p.createCodexEntry(book.id, 'John')
  await p.updateEntityAtomically(book.id, row => ({ ...row, overview: 'At the station.' }))
  await outline()
  await click(document.querySelector('.outline-add-item button'))
  await click(control('dialog [role="radio"]', 'Visual Novel'))
  await click('Create scene')
  await waitFor(trigger, 'New scene opens setup')
  assert.ok(!editor())
  const rows = await p.listEntitiesByBook(book.id, 'scene')
  assert.equal(rows.length, 2)
  const next = rows.find(row => row.id !== scene.id)
  const [main] = sceneDrafts(next)
  const snapshots = await p.listSnapshots(next.id)
  assert.equal(main.format, 'visualNovel')
  await click(trigger())
  await click(await waitFor(() => [...document.querySelectorAll('dialog[open] [role="option"]')]
    .find(node => node.textContent.includes('John')), 'Mobile character picker'))
  await waitFor(() => control('.vn-setup button', 'Generate')?.disabled === false, 'Character persisted')
  await click(control('.vn-setup button', 'Generate'))
  await waitFor(() => line()?.startsWith('The last train'), 'Player replaces setup')
  for (let index = 1; index < 4; index++) {
    const before = line()
    await click('Read next line')
    await waitFor(() => line() && line() !== before, 'Next line revealed')
  }
  await click(control('.vn-player button', 'Continue'))
  await waitFor(() => document.querySelector('.vn-progress') && button('Read next line'), 'Second scripted turn')
  assert.doesNotMatch(line(), /detective/i)
  assert.equal((await readPlay(sceneDraftKey(next, main.id))).story.turns.length, 2)
  await outline()
  const labels = [...document.querySelectorAll('.outline-row .tree-leaf-node + .tree-label')]
  assert.equal(labels.length, 2)
  assert.ok(labels.some(item => item.textContent.includes('Visual Novel')))
  await click(labels.find(item => item.querySelector('strong').textContent === scene.title))
  await waitFor(() => source() === manuscript, 'Prose remains intact')
  assert.deepEqual(await p.listSnapshots(next.id), snapshots)
  assert.equal(fetch.mock.callCount(), 0)
})

test('with legacy discoveries the open Play as menu, Codex search and a locked reader follow a change of ending', async t => {
  await p.ensurePrototypeSeed('demo')
  const id = await createPlaytestBook(t.name, { legacy: true })
  const { fetch, reload } = await mountBook(t, 390, await p.getBook(id))
  await waitFor(() => editor(), 'Manuscript opens')
  await outline()
  await click([...document.querySelectorAll('.outline-row .tree-label')].find(row => row.querySelector('strong')?.textContent === 'Platform'))
  await waitFor(() => source() === 'Kate waited on the platform.', 'Third scene opens')
  let cafe = (await p.listEntitiesByBook(id, 'scene')).find(row => row.title === 'Café')
  // Simulate an earlier promotion in another tab without remounting the active surface.
  async function promote(name) {
    const draft = sceneDrafts(cafe).find(row => row.name === name)
    await act(async () => { cafe = await changeSceneDrafts(cafe, { type: 'promote', id: draft.id }) })
  }
  await openDraft('Casting')
  await click(await waitFor(trigger, 'Play as is available'))
  const names = () => [...document.querySelectorAll('dialog[open] [role="option"] strong')].map(node => node.textContent)
  const suggestion = () => document.querySelector('dialog[open] [role="option"] em')?.closest('button')?.textContent
  await waitFor(() => names().includes('Emily'), 'Emily is a selectable discovery')
  assert.deepEqual(names(), ['John', 'Emily', 'Kate'])
  assert.match(suggestion(), /John.*Previous player/)
  await promote('Quiet')
  await waitFor(() => names().length === 2, 'The same open dropdown removes Emily')
  assert.deepEqual(names(), ['Kate', 'John'])
  assert.match(suggestion(), /Kate.*Previous player/)
  await promote('Original')
  await waitFor(() => names().includes('Emily'), 'Restoring the ending restores the choice')
  assert.deepEqual(names(), ['John', 'Emily', 'Kate'])
  assert.ok(!document.querySelector('dialog[open] [role="option"][aria-selected="true"]'))
  await press(document.querySelector('dialog[open] input[type="search"]'), 'Escape')

  await openDraft('Night watch')
  await waitFor(() => line() === 'The porter waved.', 'Selected player resumes the third element')
  await reload()
  await waitFor(() => line() === 'The porter waved.', 'Restart keeps the current element')
  assert.ok(!trigger() && !control('.vn-player button', 'Respond') && !document.querySelector('.vn-still'))
  await promote('Quiet')
  await waitFor(() => document.querySelector('.vn-demo')?.textContent.includes('draft that introduced'), 'Explain how to restore a discovery')
  assert.ok(!document.querySelector('.vn-continuity'), 'A changed ending does not require review')
  assert.ok(!control('.vn-demo button', 'Restore character in Codex'))
  await click(control('.vn-player button', 'History'))
  const history = document.querySelector('.vn-history')
  assert.match(history.textContent, /I will return it/)
  assert.doesNotMatch(history.textContent, /Discarded departure|ticket changed hands/)
  await click('Close history')
  await promote('Original')
  await waitFor(() => document.querySelector('.vn-demo-bar')?.textContent.includes('Playing as Emily')
    && !document.querySelector('.vn-continuity'), 'The original player returns without losing position')
  assert.equal(line(), 'The porter waved.')

  await click('Open book workspace')
  await click(control('.book-panel nav button', 'codex'))
  await type(await waitFor(() => document.querySelector('[aria-label="Search Codex"]'), 'Codex search opens'), 'Emily')
  const discoveries = () => document.querySelectorAll('.codex-discovery')
  await waitFor(() => discoveries().length === 1, 'One search result')
  assert.match(discoveries()[0].textContent, /From Café · Read only/)
  await promote('Letter')
  await waitFor(() => document.querySelector('.codex-results-count')?.textContent.startsWith('0 entries'), 'Prose removes Emily')
  await promote('Original')
  await waitFor(() => discoveries().length === 1, 'The same search restores one result')
  assert.equal(fetch.mock.callCount(), 0)
})

test('restoring an archived discovery returns to the same line without an error or obscured controls', async t => {
  await p.ensurePrototypeSeed('demo')
  const id = await createPlaytestBook(t.name)
  const key = await addDiscoveryDraft(id)
  const { fetch } = await mountBook(t, 390, await p.getBook(id))
  await waitFor(() => editor(), 'Manuscript opens')
  await outline()
  await click([...document.querySelectorAll('.outline-row .tree-label')].find(row => row.querySelector('strong')?.textContent === 'Platform'))
  await waitFor(() => source() === 'Kate waited on the platform.', 'Third scene opens')
  await openDraft('Last train')
  await click(await waitFor(() => control('.vn-player button', 'Next'), 'Reveal Ada'))
  await waitFor(() => line() === 'Last train to the coast!', 'Ada speaks')
  const openDiscoveries = async () => {
    await click(document.querySelector('.vn-play-toggle'))
    await click(document.querySelector('.vn-discoveries summary'))
  }
  await openDiscoveries()
  await click('Save now · Ada')
  await waitFor(() => button('Open Codex · Ada') && !button('Open Codex · Ada').disabled, 'Ada saved')
  const saved = await readPlay(key)
  const entryId = saved.state.discoveryChoices.find(choice => choice.entryId).entryId
  await act(async () => { await p.archiveCodexEntry(entryId) })
  await waitFor(() => document.querySelector('.vn-discoveries').textContent.includes('Archived in Codex'), 'Archived link')
  await click('Open Codex · Ada')
  await click(await waitFor(() => control('button', 'Restore'), 'Restore available on the article'))
  await waitFor(() => document.querySelector('.arc-toast--success')?.textContent.includes('Restored'), 'Successful restore')
  await click('Return to Visual Novel')
  await waitFor(() => line() === 'Last train to the coast!', 'Original passage restored')
  assert.ok(!document.querySelector('.arc-toast--fixed'))
  await openDiscoveries()
  await waitFor(() => document.querySelector('.vn-discoveries').textContent.includes('Saved to Codex'), 'Restored link')
  assert.deepEqual((await readPlay(key)).state, saved.state)
  assert.equal(fetch.mock.callCount(), 0)
})
