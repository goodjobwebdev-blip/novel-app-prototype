import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import { transpileSourceTree } from './transpile-source-tree.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'

const dom = new JSDOM('<html><body><div id="root"></div></body></html>', { url: 'https://arc.test/', pretendToBeVisual: true })
after(() => dom.window.close())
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
after(() => rmSync(directory, { recursive: true, force: true }))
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
after(async () => { (await p.database()).close() })
const ai = await moduleAt('shared/ai/ai-settings')
const chatService = await moduleAt('features/chat/chat-service')
const api = await moduleAt('features/chat/chat-api')
const { ChatView } = await moduleAt('features/chat/ChatFeature')
const { normalizeChatRoundLimit, validateChatRoundLimit } = await moduleAt('features/chat/chat-round-limit')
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
test('dashboard renders one bounded page, preserves selection across views, and remembers book preferences', async t => {
  const f = await fixture(8)
  const entries = Array.from({ length: 1050 }, (_, i) => ({ id: 'entry-'+i, type: 'codexEntry', bookId: f.book.id, parentId: f.book.id, title: 'Entry '+String(i).padStart(4,'0'), category: 'Character', typeId: 'lore-character', content: 'A compact description', createdAt: i, updatedAt: i }))
  const props = { bookId: f.book.id, entries, activeId: 'entry-42', summaryStates: {}, onCreate() {}, onOpen() {}, onAutotitle() {}, onRename() {}, onArchive() {}, onRestore() {}, onDelete() {}, onBeforeChange: async () => {}, onRefresh: async () => {} }
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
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
  await act(async () => root.render(null))
  await act(async () => root.render(h(Dashboard, props)))
  assert.ok(document.querySelector('.codex-dashboard-results.cards'))
  assert.equal(document.querySelector('[aria-label="Search Codex"]').value, 'Entry 1049')
  assert.equal(document.querySelectorAll('.codex-dashboard-entry').length, 1)
})

test('Codex Actions floats outside entries, selects the correct entry, and dismisses without changing selection', async t => {
  const { book } = await fixture(8)
  const entries = ['Alice', 'Bob'].map(title => ({ id: title, type: 'codexEntry', bookId: book.id, parentId: book.id, title, category: 'Character', typeId: 'lore-character', content: 'An entry', createdAt: 1, updatedAt: 1 }))
  const selected = []
  const props = { bookId: book.id, entries, activeId: 'Alice', summaryStates: {}, onCreate() {}, onOpen() {}, onAutotitle() {}, onRename(entry) { selected.push(entry.id) }, onArchive() {}, onRestore() {}, onDelete() {}, onBeforeChange: async () => {}, onRefresh: async () => {} }
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const trigger = title => document.querySelector(`button[aria-label="Actions for ${title}"]`)
  const menu = () => document.querySelector('[role="menu"]')
  const open = async title => { await act(async () => trigger(title).click()); assert.ok(menu()) }
  await act(async () => root.render(h(Dashboard, props)))
  const entryMarkup = document.querySelector('.codex-dashboard-entry').textContent
  await open('Alice')
  assert.ok(menu().parentElement === document.body, 'Overlay must be outside the scrolling cards')
  assert.equal(document.querySelector('.codex-dashboard-entry').textContent, entryMarkup, 'Opening actions must not insert content into the entry')
  assert.equal(trigger('Alice').getAttribute('aria-expanded'), 'true')
  assert.equal(document.activeElement.textContent, 'Rename')
  assert.equal(menu().querySelectorAll('.arc-action-menu__item-icon svg').length, menu().querySelectorAll('[role="menuitem"]').length)
  assert.equal([...menu().querySelectorAll('[role="menuitem"]')].some(item => /summar/i.test(item.textContent)), false)
  await act(async () => document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })))
  assert.equal(document.activeElement.textContent, 'Autotitle')
  await act(async () => document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  assert.ok(menu() === null)
  assert.ok(document.activeElement === trigger('Alice'), 'Escape returns focus to Alice')
  await open('Alice')
  await open('Bob')
  assert.equal(document.querySelectorAll('[role="menu"]').length, 1)
  assert.equal(trigger('Alice').getAttribute('aria-expanded'), 'false')
  await click('Rename')
  assert.deepEqual(selected, ['Bob'])
  assert.ok(menu() === null)
  assert.ok(document.activeElement === trigger('Bob'), 'Rename returns focus to Bob')
  await open('Alice')
  await act(async () => document.body.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true })))
  assert.ok(menu() === null)
  await open('Alice')
  await act(async () => menu().dispatchEvent(new dom.window.Event('scroll')))
  assert.ok(menu(), 'Scrolling inside a long menu should keep it open')
  await act(async () => document.getElementById('root').dispatchEvent(new dom.window.Event('scroll')))
  assert.ok(menu() === null, 'Scrolling the underlying list should dismiss the menu')
  await open('Alice')
  await click('Cards')
  assert.ok(menu() === null)
  assert.match(document.querySelector('[aria-current="true"]').textContent, /Alice/)
  await open('Bob')
  await act(async () => root.render(null))
  assert.ok(menu() === null, 'Closing the dashboard must remove its portal')
})

test('Codex Actions stays within a narrow viewport and flips above low triggers', async t => {
  const { default: ActionsMenu } = await moduleAt('features/codex/CodexActionsMenu')
  const originalRect = dom.window.HTMLElement.prototype.getBoundingClientRect
  const scrollHeight = Object.getOwnPropertyDescriptor(dom.window.HTMLElement.prototype, 'scrollHeight')
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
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

function worldRows(bookId, length) {
  return Array.from({ length }, (_, i) => ({
    bookId, worldId: bookId, parentId: bookId, type: 'codexEntry', id: 'place-' + i,
    title: 'Pier ' + String(i).padStart(3, '0'), category: 'Place', typeId: 'lore-place',
    content: 'Harbor district', createdAt: i, updatedAt: i,
  }))
}

async function searchCodex(query) {
  const input = document.querySelector('[aria-label="Search Codex"]')
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, query)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const results = () => document.querySelector('.codex-dashboard-scroll')
const count = () => document.querySelector('.codex-results-count').textContent
const current = () => document.querySelector('.codex-dashboard [aria-current="true"]')
const pagePicker = () => document.querySelector('select[aria-label="Codex results page"]')

async function jumpTo(page) {
  const picker = pagePicker()
  assert.ok(picker, 'Missing Codex page picker')
  await act(async () => {
    picker.focus()
    picker.value = String(page)
    picker.dispatchEvent(new Event('change', { bubbles: true }))
  })
  assert.ok(document.activeElement === picker, 'Arrow keys can continue to change the page')
  assert.equal(picker.value, String(page))
  assert.equal(results().scrollTop, 0)
}

test('both page controls appear at 41 matches and follow archive and restore', async t => {
  const bookId = 'world-boundary'
  const entries = worldRows(bookId, 41)
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const render = rows => act(async () => root.render(h(Dashboard, { bookId, ownerKind: 'world', entries: rows, summaryStates: {} })))
  for (const size of [0, 1, 40]) {
    await render(entries.slice(0, size))
    assert.equal(document.querySelectorAll('.codex-dashboard-entry').length, size)
    assert.ok(!pagePicker() && !document.querySelector('.codex-pagination'))
  }
  await render(entries)
  assert.equal(pagePicker().options.length, 2)
  assert.ok(button('Previous page').disabled)
  await jumpTo(2)
  assert.ok(button('Next page').disabled)
  assert.equal(results().querySelector('strong').textContent, 'Pier 040')
  await render([...entries.slice(0, 40), { ...entries[40], archivedAt: 1 }])
  assert.equal(count(), '40 entries')
  assert.ok(!pagePicker() && !document.querySelector('.codex-pagination'))
  await render(entries)
  assert.equal(pagePicker().value, '1')
  await jumpTo(2)
  await searchCodex('Pier 001')
  assert.equal(count(), '1 entry')
  assert.ok(!pagePicker() && !document.querySelector('.codex-pagination'))
})

test('direct jumps preserve sorting, search and view while the bottom buttons still focus results', async t => {
  const bookId = 'world-large'
  const entries = worldRows(bookId, 201)
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(h(Dashboard, { bookId, ownerKind: 'world', entries, summaryStates: {} })))
  assert.deepEqual(Array.from(pagePicker().options, option => option.textContent),
    ['Page 1 of 6', 'Page 2 of 6', 'Page 3 of 6', 'Page 4 of 6', 'Page 5 of 6', 'Page 6 of 6'])
  results().scrollTop = 600
  await jumpTo(6)
  assert.equal(results().querySelector('strong').textContent, 'Pier 200')
  assert.equal(count(), '201 entries · Page 6 of 6')
  await searchCodex('Harbor')
  assert.equal(pagePicker().value, '1')
  await click('Cards')
  await click('Filters and sort')
  const sort = document.querySelector('[aria-label="Codex sort"]')
  await act(async () => {
    sort.value = 'edited'
    sort.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await jumpTo(3)
  assert.equal(button('Filters and sort').getAttribute('aria-expanded'), 'false')
  assert.equal(document.querySelector('[aria-label="Search Codex"]').value, 'Harbor')
  assert.equal(results().querySelector('.cards strong').textContent, 'Pier 120')
  await click('Previous page')
  assert.equal(pagePicker().value, '2')
  assert.ok(document.activeElement === results().querySelector('.codex-dashboard-open'), 'Focus follows bottom navigation')
  await click('Next page')
  assert.equal(pagePicker().value, '3')
})

test('Cards retain the authored label after a rename, with full titles, ownership and actions', async t => {
  const bookId = 'world-card-labels'
  const [source, target] = worldRows(bookId, 2)
  const content = 'Visit **the** [Bell Quay](arc-codex:' + target.id + '), then [北門](arc-codex:gone).'
  Object.assign(source, { title: 'Atlas of ' + 'the outer islands '.repeat(8).trim(), content, codexStatus: 'draft' })
  Object.assign(target, { title: 'Bell Quay', content: '![map](image.jpg)' })
  let opened
  const props = { ownerKind: 'world', bookId, entries: [source, target], activeId: source.id, summaryStates: {}, onOpen: id => { opened = id } }
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(h(Dashboard, props)))
  await click('Cards')
  assert.equal(document.querySelectorAll('.codex-dashboard-preview')[1].textContent, 'No body yet')
  await act(async () => root.render(h(Dashboard, { ...props, entries: [source, { ...target, title: 'West Bell Quay' }] })))
  await searchCodex('the   bell quay')
  assert.equal(count(), '1 entry')
  assert.equal(current().querySelector('strong').textContent, source.title)
  assert.equal(current().querySelector('small').textContent, 'Current · Place · World · Draft')
  assert.ok(current().querySelector('.codex-dashboard-thumbnail'))
  assert.equal(current().querySelector('.codex-dashboard-preview').textContent, 'Visit the Bell Quay, then 北門.')
  assert.equal(current().querySelector('mark').textContent, 'the Bell Quay')
  assert.ok(button('Actions for ' + source.title))
  await act(async () => current().click())
  assert.equal(opened, source.id)
  await searchCodex('北門')
  assert.equal(current().querySelector('mark').textContent, '北門')
  await searchCodex('arc-codex')
  assert.equal(count(), '0 entries')
  assert.equal(source.content, content)
})

test('tide clock survives New, reveal, closing the panel, return and one-step recovery', async t => {
  const bookId = 'world-tide'
  const [iona, quay] = worldRows(bookId, 2)
  Object.assign(iona, { title: 'Iona Vale', content: 'Opening. '.repeat(75) + 'Iona keeps the tide clock at Bell Quay.' })
  quay.title = 'Bell Quay'
  const props = { ownerKind: 'world', bookId, entries: [iona], activeId: iona.id, summaryStates: {},
    onCreate: () => root.render(h(Dashboard, { ...props, entries: [iona, quay], activeId: quay.id })) }
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(h(Dashboard, props)))
  await click('Cards')
  await searchCodex('tide clock')
  assert.equal(document.querySelector('.codex-dashboard-preview mark').textContent, 'tide clock')
  await click('New')
  assert.match(document.body.textContent, /Bell Quay is outside these results/)
  assert.equal(count(), '1 entry')
  assert.ok(!document.querySelector('.codex-pagination'))
  await click('Show article')
  assert.equal(current().querySelector('strong').textContent, 'Bell Quay')
  assert.ok(document.activeElement === current(), 'Focus follows the revealed article')
  await act(async () => root.render(null))
  await act(async () => root.render(h(Dashboard, { ...props, entries: [iona, quay], activeId: quay.id })))
  await click('Back to results')
  assert.ok(document.activeElement === button('Show article'), 'Focus returns to the reveal control')
  assert.equal(document.querySelector('[aria-label="Search Codex"]').value, 'tide clock')
  assert.equal(document.querySelector('.codex-dashboard-entry strong').textContent, 'Iona Vale')
  await searchCodex('no matches')
  assert.equal(count(), '0 entries')
  await click('Clear search and filters')
  assert.equal(count(), '2 entries')
  assert.equal(button('Cards').getAttribute('aria-checked'), 'true')
})

test('81 entries restore page and scroll, reveal through filters and clamp after removal', async t => {
  const bookId = 'world-piers'
  const entries = worldRows(bookId, 81)
  entries[80].title = 'Wharf ' + 'long'.repeat(50)
  entries[80].content = 'Fishing'
  entries[80].category = 'Guild'
  entries[80].typeId = 'custom'
  const props = { bookId, ownerKind: 'world', entries, activeId: entries[80].id, summaryStates: {} }
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const render = async (changes = {}) => act(async () => root.render(h(Dashboard, { ...props, ...changes })))
  await render()
  assert.match(count(), /81 entries · Page 1 of 3/)
  assert.match(document.querySelector('.codex-dashboard-outside').textContent, /on page 3/)
  await searchCodex('Harbor')
  await jumpTo(2)
  results().scrollTop = 421
  await act(async () => root.render(null))
  await render()
  assert.match(count(), /80 entries · Page 2 of 2/)
  assert.equal(results().scrollTop, 421)
  await click('Show article')
  assert.match(count(), /Page 3 of 3/)
  assert.equal(current().querySelector('strong').textContent, entries[80].title)
  assert.match(current().textContent, /Current · Guild · World · Active/)
  await jumpTo(1)
  await click('Back to results')
  assert.equal(results().scrollTop, 421)
  assert.match(count(), /Page 2 of 2/)
  await click('Show article')
  await render({ entries: entries.slice(0, 80) })
  assert.match(count(), /Page 2 of 2/)
  assert.equal(pagePicker().value, '2')
  assert.equal(pagePicker().options.length, 2)
  assert.ok(!button('Show article'), 'Deleted target cannot be revealed')
  await render()
  assert.match(count(), /Page 2 of 3/, 'Clamped page stays put when another article arrives')
  await render({ entries: [...entries.slice(0, 80), { ...entries[80], archivedAt: 1 }] })
  await click('Show article')
  assert.equal(count(), '1 entry')
  assert.match(current().textContent, /Archived/)
  assert.match(document.querySelector('.codex-dashboard-applied').textContent, /Archived/)
  assert.ok(!document.querySelector('.codex-pagination'))
})

test('hidden and unrelated articles never supply a reveal target, and a World cannot inherit Book search', async t => {
  const { book } = await fixture(8)
  const [local, hidden, unrelated] = worldRows(book.id, 3)
  delete local.worldId
  hidden.hiddenInBook = true
  unrelated.bookId = unrelated.worldId = 'another-world'
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const props = { bookId: book.id, entries: [local, hidden, unrelated], summaryStates: {} }
  for (const active of [hidden, unrelated]) {
    await act(async () => root.render(h(Dashboard, { ...props, activeId: active.id })))
    await searchCodex('No such article')
    assert.ok(!button('Show article'))
    assert.ok(!document.body.textContent.includes(active.title))
  }
  await act(async () => root.render(h(Dashboard, { ...props, ownerKind: 'world', activeId: unrelated.id })))
  assert.equal(document.querySelector('[aria-label="Search Codex"]').value, '')
  assert.equal(count(), '0 entries')
  assert.ok(!button('Show article'))
})

test('thumbnail reads start at intersection, use only the small blob and recover from decode errors', async t => {
  const { book } = await fixture(8)
  const article = await p.createCodexEntry(book.id, 'Portrait')
  await p.saveIllustration(article.id, { image: new Blob(['original']), thumbnail: new Blob(['tiny']), width: 10, height: 10 },
    { cropX: 50, cropY: 50, caption: '', alt: '' })
  const urls = [], revoked = []
  t.mock.method(URL, 'createObjectURL', blob => { urls.push(blob.size); return 'blob:thumbnail' })
  t.mock.method(URL, 'revokeObjectURL', url => revoked.push(url))
  const original = globalThis.IntersectionObserver
  t.after(() => { if (original) globalThis.IntersectionObserver = original; else delete globalThis.IntersectionObserver })
  let intersect
  globalThis.IntersectionObserver = class {
    constructor(callback) { intersect = () => callback([{ isIntersecting: true }]) }
    observe() {}
    disconnect() {}
  }
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(h(Dashboard, { bookId: book.id, entries: [article], summaryStates: {} })))
  assert.equal(urls.length, 0)
  await act(async () => intersect())
  await settle(() => Boolean(document.querySelector('.codex-dashboard-thumbnail img')))
  assert.deepEqual(urls, [4])
  await act(async () => document.querySelector('.codex-dashboard-thumbnail img').dispatchEvent(new Event('error')))
  assert.ok(document.querySelector('.codex-dashboard-thumbnail svg'))
  await searchCodex('elsewhere')
  assert.deepEqual(revoked, ['blob:thumbnail'])
})
