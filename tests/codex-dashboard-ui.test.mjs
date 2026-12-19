import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import { transpileSourceTree } from './transpile-source-tree.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'

const dom = new JSDOM('<html><body><div id="root"></div></body></html>', { url: 'https://arc.test/', pretendToBeVisual: true })
for (const key of ['window', 'document', 'HTMLElement', 'HTMLDialogElement', 'sessionStorage', 'localStorage', 'Event', 'CustomEvent']) globalThis[key] = dom.window[key]
dom.window.HTMLElement.prototype.scrollIntoView = function () {}
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const visualViewport = new dom.window.EventTarget()
visualViewport.height = 700
visualViewport.offsetTop = 0
Object.defineProperty(dom.window, 'visualViewport', { value: visualViewport })
Object.defineProperty(dom.window.HTMLElement.prototype, 'clientWidth', { get: () => 300 })
Object.defineProperty(dom.window.HTMLElement.prototype, 'clientHeight', { get: () => 300 })
dom.window.HTMLElement.prototype.setPointerCapture = function () {}
dom.window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
dom.window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
globalThis.ResizeObserver = class { constructor(callback) { this.callback = callback } observe() { this.callback() } disconnect() {} }
const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { act } = React
const directory = mkdtempSync(new URL('../node_modules/.arc-generation-ui-test-', import.meta.url))
transpileSourceTree(directory)
const moduleAt = (name) => import(pathToFileURL(`${directory}/${name}.mjs`))
writeFileSync(`${directory}/features/chat/chat-api.mjs`, `
export let calls = [];
let mode = 'tools';
let toolsPerRound = 1;
export let beforeReturn;
export function configure(next, callback, count = 1) { calls = []; mode = next; beforeReturn = callback; toolsPerRound = count; }
export function setMode(next) { mode = next; }
export async function streamChatCompletion(request, onChunk, signal) {
  calls.push(structuredClone(request));
  if (beforeReturn) await beforeReturn(calls.length);
  signal.throwIfAborted();
  onChunk({ content: 'Round ' + calls.length });
  if (mode === 'brainstorm') { mode = 'complete'; return { toolCalls: [{ id: 'brainstorm-call', type: 'function', function: { name: 'present_brainstorm', arguments: JSON.stringify({ topic: 'The next scene', options: [{ title: 'Explore', description: 'Follow the river' }, { title: 'Wait', description: 'Watch the gate' }] }) } }] }; }
  return mode === 'complete' ? { toolCalls: [] } : { toolCalls: Array.from({ length: toolsPerRound }, (_, index) => ({ id: 'call-' + calls.length + '-' + index, type: 'function', function: { name: 'propose_note_create', arguments: JSON.stringify({ title: 'Draft ' + calls.length + '-' + index, content: 'Unapplied body' }) } })) };
}
`)
const p = await moduleAt('data/persistence')
const ai = await moduleAt('shared/ai/ai-settings')
const chatService = await moduleAt('features/chat/chat-service')
const api = await moduleAt('features/chat/chat-api')
const { ChatView } = await moduleAt('features/chat/ChatFeature')
const { normalizeChatRoundLimit, validateChatRoundLimit } = await moduleAt('features/chat/chat-round-limit')
after(async () => { (await p.database()).close(); dom.window.close(); rmSync(directory, { recursive: true, force: true }) })
const h = React.createElement
const button = text => [...document.querySelectorAll('button')].find(item => item.textContent.trim() === text || item.getAttribute('aria-label') === text)
async function click(text) { assert.ok(button(text), `Missing ${text}: ${document.body.textContent}`); await act(async () => button(text).click()) }
async function settle(predicate) { for (let i = 0; i < 500 && !predicate(); i++) await act(async () => new Promise(resolve => setTimeout(resolve, 10))); assert.ok(predicate(), document.body.textContent) }
async function send() {
  await settle(() => Boolean(document.querySelector('textarea[aria-label="Chat message"]')))
  const input = document.querySelector('textarea[aria-label="Chat message"]')
  await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(input, 'Please help'); input.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
  await click('Send')
}
async function fixture(limit) {
  const settings = ai.copyAiSettings(ai.initialAiSettings)
  settings.provider = 'fake'; settings.mainModel = 'fake/test'; settings.mainModelContextLength = 100000
  const { book } = await p.createBook(settings, 'Round test')
  let chat = await chatService.createChat(book.id)
  chat = await chatService.updateChat(chat.id, { maxModelRounds: limit, modelContextLength: 100000 })
  return { book, chat }
}
function view(f) { return h(ChatView, { bookId: f.book.id, chatId: f.chat.id, bookPromptValues: { title: f.book.title }, onChatChange() {}, onToast(message) { throw new Error(message) } }) }


for (const key of ['Element', 'Node', 'MutationObserver', 'Window', 'DOMRect', 'Range']) globalThis[key] = dom.window[key]
globalThis.getComputedStyle = dom.window.getComputedStyle
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window)
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window)
dom.window.Range.prototype.getClientRects = () => []
dom.window.Range.prototype.getBoundingClientRect = () => new dom.window.DOMRect()


const { default: Dashboard } = await moduleAt('features/codex/CodexDashboard')
test('dashboard renders one bounded page, preserves selection across views, and remembers book preferences', async () => {
  const f = await fixture(8)
  const entries = Array.from({ length: 1050 }, (_, i) => ({ id: 'entry-'+i, type: 'codexEntry', bookId: f.book.id, parentId: f.book.id, title: 'Entry '+String(i).padStart(4,'0'), category: 'Character', typeId: 'lore-character', content: 'A compact description', createdAt: i, updatedAt: i }))
  const props = { bookId: f.book.id, entries, activeId: 'entry-42', summaryStates: {}, onCreate() {}, onOpen() {}, onAutotitle() {}, onRename() {}, onArchive() {}, onRestore() {}, onDelete() {}, onBeforeChange: async () => {}, onRefresh: async () => {} }
  let root = createRoot(document.getElementById('root'))
  try {
    await act(async () => root.render(h(Dashboard, props)))
    assert.equal(document.querySelectorAll('.codex-dashboard-entry').length, 40)
    assert.equal(document.querySelectorAll('img').length, 0)
    assert.equal(button('List').getAttribute('aria-checked'), 'true')
    assert.ok(document.querySelector('.codex-dashboard-results.list'))
    assert.equal(document.querySelectorAll('.codex-dashboard-results.list .arc-resource-row').length, 40)
    assert.equal(document.querySelectorAll('.codex-dashboard-results.list .codex-dashboard-preview').length, 0)
    assert.equal(document.querySelectorAll('.codex-entry-details').length, 0)
    await click('Next page')
    assert.match(document.querySelector('.codex-dashboard-entry').textContent, /Entry 0040/)
    assert.match(document.querySelector('[aria-current="true"]').textContent, /Entry 0042/)
    await click('Cards')
    assert.equal(button('Cards').getAttribute('aria-checked'), 'true')
    assert.equal(button('List').getAttribute('aria-checked'), 'false')
    assert.ok(document.querySelector('.codex-dashboard-results.cards'))
    assert.equal(document.querySelectorAll('.codex-dashboard-entry').length, 40)
    assert.equal(document.querySelectorAll('.codex-dashboard-results.cards .codex-dashboard-preview').length, 40)
    assert.equal(document.querySelectorAll('.codex-dashboard-results.cards .codex-dashboard-entry > footer').length, 40)
    assert.match(document.querySelector('.codex-dashboard-entry').textContent, /Entry 0040/)
    assert.match(document.querySelector('[aria-current="true"]').textContent, /Entry 0042/)
    await click('List')
    assert.ok(document.querySelector('.codex-dashboard-results.list'))
    assert.match(document.querySelector('[aria-current="true"]').textContent, /Entry 0042/)
    await click('Cards')
    const search = document.querySelector('[aria-label="Search Codex"]')
    await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(search, 'Entry 1049'); search.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    assert.equal(document.querySelectorAll('.codex-dashboard-entry').length, 1)
    await act(async () => root.unmount())
    root = createRoot(document.getElementById('root'))
    await act(async () => root.render(h(Dashboard, props)))
    assert.ok(document.querySelector('.codex-dashboard-results.cards'))
    assert.equal(document.querySelector('[aria-label="Search Codex"]').value, 'Entry 1049')
    assert.equal(document.querySelectorAll('.codex-dashboard-entry').length, 1)
  } finally { await act(async () => root.unmount()) }
})

test('Codex Actions floats outside entries, selects the correct entry, and dismisses without changing selection', async () => {
  const { book } = await fixture(8)
  const entries = ['Alice', 'Bob'].map(title => ({ id: title, type: 'codexEntry', bookId: book.id, parentId: book.id, title, category: 'Character', typeId: 'lore-character', content: 'An entry', createdAt: 1, updatedAt: 1 }))
  const selected = []
  const props = { bookId: book.id, entries, activeId: 'Alice', summaryStates: {}, onCreate() {}, onOpen() {}, onAutotitle() {}, onRename(entry) { selected.push(entry.id) }, onArchive() {}, onRestore() {}, onDelete() {}, onBeforeChange: async () => {}, onRefresh: async () => {} }
  const root = createRoot(document.getElementById('root'))
  const trigger = title => document.querySelector(`button[aria-label="Actions for ${title}"]`)
  const menu = () => document.querySelector('[role="menu"]')
  const open = async title => { await act(async () => trigger(title).click()); assert.ok(menu()) }
  try {
    await act(async () => root.render(h(Dashboard, props)))
    const entryMarkup = document.querySelector('.codex-dashboard-entry').textContent
    await open('Alice')
    assert.equal(menu().parentElement, document.body, 'Overlay must be outside the scrolling cards')
    assert.equal(document.querySelector('.codex-dashboard-entry').textContent, entryMarkup, 'Opening actions must not insert content into the entry')
    assert.equal(trigger('Alice').getAttribute('aria-expanded'), 'true')
    assert.equal(document.activeElement.textContent, 'Rename')
    assert.equal(menu().querySelectorAll('.arc-action-menu__item-icon svg').length, menu().querySelectorAll('[role="menuitem"]').length)
    assert.equal([...menu().querySelectorAll('[role="menuitem"]')].some(item => /summar/i.test(item.textContent)), false)
    await act(async () => document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })))
    assert.equal(document.activeElement.textContent, 'Autotitle')
    await act(async () => document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    assert.equal(menu(), null)
    assert.equal(document.activeElement, trigger('Alice'))
    await open('Alice')
    await open('Bob')
    assert.equal(document.querySelectorAll('[role="menu"]').length, 1)
    assert.equal(trigger('Alice').getAttribute('aria-expanded'), 'false')
    await click('Rename')
    assert.deepEqual(selected, ['Bob'])
    assert.equal(menu(), null)
    assert.equal(document.activeElement, trigger('Bob'))
    await open('Alice')
    await act(async () => document.body.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true })))
    assert.equal(menu(), null)
    await open('Alice')
    await act(async () => menu().dispatchEvent(new dom.window.Event('scroll')))
    assert.ok(menu(), 'Scrolling inside a long menu should keep it open')
    await act(async () => document.getElementById('root').dispatchEvent(new dom.window.Event('scroll')))
    assert.equal(menu(), null, 'Scrolling the underlying list should dismiss the menu')
    await open('Alice')
    await click('Cards')
    assert.equal(menu(), null)
    assert.match(document.querySelector('[aria-current="true"]').textContent, /Alice/)
    await open('Bob')
    await act(async () => root.unmount())
    assert.equal(menu(), null, 'Closing the dashboard must remove its portal')
  } finally { await act(async () => root.unmount()) }
})

test('Codex Actions stays within a narrow viewport and flips above low triggers', async () => {
  const { default: ActionsMenu } = await moduleAt('features/codex/CodexActionsMenu')
  const originalRect = dom.window.HTMLElement.prototype.getBoundingClientRect
  const scrollHeight = Object.getOwnPropertyDescriptor(dom.window.HTMLElement.prototype, 'scrollHeight')
  const root = createRoot(document.getElementById('root'))
  visualViewport.width = 320
  visualViewport.height = 400
  visualViewport.offsetLeft = 0
  dom.window.HTMLElement.prototype.getBoundingClientRect = () => new dom.window.DOMRect(244, 350, 60, 44)
  Object.defineProperty(dom.window.HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 228 })
  function Harness() {
    const [open, setOpen] = React.useState(false)
    const close = React.useCallback(() => setOpen(false), [])
    return h(ActionsMenu, { title: 'Alice', open, onToggle: () => setOpen(value => !value), onClose: close, actions: ['Rename', 'Autotitle', 'Summarize baseline', 'Archive', 'Delete'].map(label => ({ label, onSelect() {} })) })
  }
  try {
    await act(async () => root.render(h(Harness)))
    await click('Actions for Alice')
    const panel = document.querySelector('[role="menu"]')
    assert.ok(parseFloat(panel.style.top) < 350, 'Low trigger should open above')
    assert.ok(parseFloat(panel.style.left) >= 8)
    assert.ok(parseFloat(panel.style.left) + parseFloat(panel.style.width) <= 312)
    visualViewport.height = 180
    dom.window.HTMLElement.prototype.getBoundingClientRect = () => new dom.window.DOMRect(4, 90, 60, 44)
    await act(async () => visualViewport.dispatchEvent(new dom.window.Event('resize')))
    assert.equal(parseFloat(panel.style.left), 8)
    assert.ok(parseFloat(panel.style.top) + parseFloat(panel.style.maxHeight) <= 172, 'Constrain tall menus to available screen space')
  } finally {
    await act(async () => root.unmount())
    dom.window.HTMLElement.prototype.getBoundingClientRect = originalRect
    if (scrollHeight) Object.defineProperty(dom.window.HTMLElement.prototype, 'scrollHeight', scrollHeight)
    else delete dom.window.HTMLElement.prototype.scrollHeight
    visualViewport.height = 700
    delete visualViewport.width
    delete visualViewport.offsetLeft
  }
})

async function discoveryBook() {
  const { book, chapter } = await p.createBook(ai.initialAiSettings, 'Crossing')
  const scene = await p.createStructuralEntity('scene', book.id, chapter.id, 'Midnight café', 'visualNovel')
  const later = await p.createStructuralEntity('scene', book.id, chapter.id, 'Back home')
  const player = await p.createCodexEntry(book.id, 'John')
  const db = await p.database()
  await db.table('entities').update(book.id, { overview: 'A meeting at the café.' })
  const { choosePlayer, readPlay } = await moduleAt('data/visual-novel')
  const { playLiveTurn } = await moduleAt('features/visual-novel/live/play')
  const key = { bookId: book.id, sceneId: scene.id, draftId: 'original' }
  const { state } = await choosePlayer((await readPlay(key)).state, player.id)
  const signal = new AbortController().signal
  const client = {
    fits: () => true,
    generate: async () => ({ raw: JSON.stringify({ schemaVersion: 1, elements: [
      { speaker: 'narrator', text: 'Emily arrives.', changes: [
        { kind: 'introduce', alias: 'guest', loreType: 'character', title: 'Emily', description: 'A violinist.' },
      ] },
    ] }) }),
    summarize: async () => JSON.stringify({ summary: 'John met Emily.' }),
  }
  const { saved } = await playLiveTurn(state, { kind: 'start' }, signal, client)
  return { book, scene, later, player, db, saved, signal, client }
}

test('a finished discovery opens as a single editable Book draft at either cutoff', async t => {
  const { book, scene, later, saved, signal, client } = await discoveryBook()
  const { finishLiveScene } = await moduleAt('features/visual-novel/live/finish')
  const finished = await finishLiveScene(saved.state, signal, client)
  const entries = await p.listEntitiesByBook(book.id, 'codexEntry')
  const guestId = finished.state.discoveryChoices[0].entryId
  assert.equal(entries.find(row => row.id === guestId).codexStatus, 'draft')
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const opened = []
  for (const currentSceneId of [later.id, scene.id]) {
    await act(async () => root.render(h(Dashboard, {
      bookId: book.id, currentSceneId, entries, summaryStates: {}, onOpen: id => opened.push(id),
    })))
    const guests = [...document.querySelectorAll('.codex-dashboard-entry')].filter(row => row.textContent.includes('Emily'))
    assert.equal(guests.length, 1)
    assert.match(guests[0].textContent, /Book-only · Draft/)
    assert.equal(document.querySelectorAll('.codex-discovery').length, 0)
    await act(async () => guests[0].querySelector('.arc-resource-row__open').click())
  }
  assert.deepEqual(opened, [guestId, guestId])
})

test('legacy read-only discoveries appear only after the selected scene and within the protected cutoff', async t => {
  const { book, scene, later, player, db, saved } = await discoveryBook()
  // Earlier Book archives have a result and no saved article or discovery choices.
  const { buildSceneResult } = await moduleAt('features/interactive-story/result')
  const finished = { ...saved.state, phase: 'finished', revision: saved.state.revision + 1 }
  delete finished.discoveryChoices
  await db.table('vnStates').put(finished)
  await db.table('vnResults').add(buildSceneResult(saved.story, 'John met Emily.'))

  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const props = { bookId: book.id, currentSceneId: later.id, entries: [player], summaryStates: {},
    onOpen: () => assert.fail('A discovery cannot open in the article editor') }
  const discovery = () => document.querySelector('.codex-discovery')
  await act(async () => root.render(h(Dashboard, props)))
  await settle(() => Boolean(discovery()))
  const search = document.querySelector('[aria-label="Search Codex"]')
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(search, 'violinist')
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  assert.equal(document.querySelectorAll('.codex-dashboard-entry').length, 1)
  assert.match(discovery().textContent, /Emily.*Midnight café.*Read only/)
  await act(async () => discovery().querySelector('summary').click())
  assert.match(discovery().textContent, /A violinist/)
  assert.ok(!discovery().querySelector('button'))
  await act(async () => root.render(h(Dashboard, { ...props, currentSceneId: scene.id })))
  assert.ok(!discovery())
  await act(async () => root.render(h(Dashboard, props)))
  await settle(() => Boolean(discovery()))
  const settings = await p.getBookContextSettings(book.id)
  await act(async () => {
    await p.saveBookContextSettings(book.id, { ...settings, lastOpenedSceneId: scene.id,
      profiles: { ...settings.profiles, codex: { ...settings.profiles.codex, loreAtCurrentScene: true } } })
  })
  await settle(() => !discovery())
})
