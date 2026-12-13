import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'
import { transpileSourceTree } from './transpile-source-tree.mjs'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/', pretendToBeVisual: true })
after(() => dom.window.close())
for (const name of ['window', 'document', 'HTMLElement', 'HTMLDialogElement', 'Element', 'Node', 'CustomEvent', 'Event', 'localStorage']) globalThis[name] = dom.window[name]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.ResizeObserver = class { observe() {} disconnect() {} }
Object.defineProperties(HTMLElement.prototype, { clientWidth: { get: () => 390 }, clientHeight: { get: () => 520 } })
HTMLDialogElement.prototype.showModal = function () { this.open = true }
HTMLDialogElement.prototype.close = function () { this.open = false }

const directory = mkdtempSync(new URL('../node_modules/.relationship-map-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
transpileSourceTree(directory)
const moduleAt = name => import(pathToFileURL(`${directory}/${name}.mjs`))
const { createElement: h, act, useState } = await import('react')
const { createRoot } = await import('react-dom/client')
const p = await moduleAt('data/persistence')
after(async () => (await p.database()).delete())
const { initialAiSettings } = await moduleAt('shared/ai/ai-settings')
const { default: Dashboard } = await moduleAt('features/codex/CodexDashboard')
const { createWorld, setBookWorld, setWorldEntryHidden } = await moduleAt('features/worlds/world-service')

const find = selector => document.querySelector(selector)
const node = id => find(`button[data-map-node="${id}"]`)
const edge = id => find(`button[data-map-edge="${id}"]`)
const map = () => find('dialog[aria-label="Relationship map"][open]')
const control = name => [...(map() ?? document).querySelectorAll('button')].find(button =>
  button.getAttribute('aria-label') === name || button.textContent.trim() === name)
async function settle(predicate, description) {
  for (let i = 0; i < 160 && !predicate(); i++) await act(async () => new Promise(resolve => setTimeout(resolve, 10)))
  assert.ok(predicate(), description)
}
async function click(target) {
  const button = typeof target === 'string' ? control(target) : target
  assert.ok(button && !button.disabled, typeof target === 'string' ? target : 'Expected an enabled control')
  await act(async () => button.click())
}
async function change(name, value) {
  const field = find(`[aria-label="${name}"]`)
  assert.ok(field, name)
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, value)
    field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
}
function touch(element, type, x = 120, y = 150) {
  element.dispatchEvent(new window.PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: 'touch', button: 0, clientX: x, clientY: y }))
}
async function mount(t, owner, entries, activeId, dependencies) {
  const opened = []
  function Browser() {
    const [links, setLinks] = useState(dependencies)
    return h(Dashboard, { ownerKind: owner.type, bookId: owner.id, entries, activeId, dependencies: links, summaryStates: {},
      onOpen: id => opened.push(id), onBeforeChange: async () => {},
      onRefresh: async () => setLinks(await p.listCodexDependencies(owner.id)),
    })
  }
  const root = createRoot(find('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(h(Browser)))
  await settle(() => control('Map')?.disabled === false, 'Map enabled after ownership loads')
  await click('Map')
  await settle(map, 'Fullscreen map opened')
  return opened
}

test('phone dashboard shows scoped portraits and arrows, expands a selected neighbor, searches, filters and navigates', async t => {
  const { book } = await p.createBook(initialAiSettings)
  const john = await p.createCodexEntry(book.id, 'John')
  const ada = await p.createCodexEntry(book.id, 'Ada')
  const town = await p.createCodexEntry(book.id, 'Haven', 'Place')
  const company = await p.createCodexEntry(book.id, 'The Company', 'Group')
  const old = await p.createCodexEntry(book.id, 'Old')
  const knows = await p.createCodexDependency(book.id, ada.id, john.id, 'Knows')
  await p.createCodexDependency(book.id, ada.id, town.id, 'Lives in')
  await p.createCodexDependency(book.id, john.id, old.id)
  await p.archiveCodexEntry(old.id)
  const urls = [], revoked = []
  t.mock.method(URL, 'createObjectURL', blob => { urls.push(blob.size); return 'blob:portrait-' + urls.length })
  t.mock.method(URL, 'revokeObjectURL', url => revoked.push(url))
  await p.saveIllustration(john.id, { image: new Blob(['original']), thumbnail: new Blob(['tiny']), width: 10, height: 10 },
    { cropX: 50, cropY: 50, caption: '', alt: '' })
  const opened = await mount(t, book, await p.listEntitiesByBook(book.id, 'codexEntry'), john.id, await p.listCodexDependencies(book.id))
  await settle(() => node(john.id)?.querySelector('img'), 'Existing portrait loaded')
  assert.equal(node(john.id).getAttribute('aria-pressed'), 'true')
  assert.equal(node(ada.id).querySelector('.map-portrait').textContent, 'A')
  assert.equal(urls[0], 4)
  assert.equal(edge(knows.id).getAttribute('aria-label'), 'Edit relationship: Ada → Knows → John')
  assert.ok(find(`g[data-map-edge="${knows.id}"] path[transform*="rotate"]`))
  assert.equal(map().querySelectorAll('[data-map-node]').length, 2)
  assert.equal(node(ada.id).querySelector('.map-more').textContent, '+1')
  await click(node(ada.id))
  assert.equal(node(ada.id).getAttribute('aria-pressed'), 'true')
  await click('Expand +1')
  assert.ok(node(town.id))
  assert.ok(!node(ada.id).querySelector('.map-more'))
  assert.ok(!node(company.id))
  await click('Show all')
  assert.equal(map().querySelectorAll('[data-map-node]').length, 4)
  await click('List')
  assert.match(find('.map-list').textContent, /AdaCharacterKnowsJohnCharacter/)
  assert.match(find('.map-list').textContent, /The Company/)
  await change('Filter by category', 'Group')
  assert.equal(find('.map-list').querySelectorAll('li').length, 1)
  await click('Show all')
  await change('Find a Codex entry', 'havEN')
  await click(find('.map-search-result'))
  await click('Graph')
  assert.equal(node(town.id).getAttribute('aria-pressed'), 'true')
  const target = node(ada.id)
  await act(async () => {
    for (let i = 0; i < 2; i++) { touch(target, 'pointerdown'); touch(target, 'pointerup') }
  })
  assert.deepEqual(opened, [ada.id])
  assert.ok(!map())
  assert.equal(revoked.length, urls.length)
})

test('touch pan, zoom and viewport survive reopening, and map writes refresh the dashboard snapshot', async t => {
  const { book } = await p.createBook(initialAiSettings)
  const from = await p.createCodexEntry(book.id, 'Rin')
  const to = await p.createCodexEntry(book.id, 'Port', 'Place')
  await mount(t, book, [from, to], from.id, [])
  assert.match(map().textContent, /first relationship/)
  await click('Zoom in')
  const transform = () => find('.map-layer').style.transform
  const zoomed = transform()
  await act(async () => {
    const surface = find('.map-surface')
    touch(surface, 'pointerdown')
    touch(surface, 'pointermove', 168)
    touch(surface, 'pointerup', 168)
  })
  const panned = transform()
  assert.notEqual(panned, zoomed)
  await click('Close relationship map')
  await click('Map')
  assert.equal(transform(), panned)
  await click('Fit graph')
  assert.notEqual(transform(), panned)
  let hold
  const timer = window.setTimeout.bind(window)
  const clock = t.mock.method(window, 'setTimeout', (callback, ms, ...args) => {
    if (ms === 500) { hold = callback; return 100000 }
    return timer(callback, ms, ...args)
  })
  await act(async () => { touch(node(from.id), 'pointerdown'); hold() })
  clock.mock.restore()
  assert.equal(find('[aria-label="Relationship source"]').value, from.id)
  await change('Relationship target', to.id)
  await change('Relationship label', 'Visits')
  await change('Relationship color', '#778899')
  await click(find('.image-modal-sheet button[type="submit"]'))
  await settle(() => !find('.image-modal-sheet') && node(to.id), 'New target visible after save')
  const [created] = await p.listCodexDependencies(book.id)
  assert.equal(created.includeWithSource, false)
  assert.equal(edge(created.id).textContent, 'Visits')
  assert.equal(edge(created.id).style.getPropertyValue('--map-color'), '#778899')
  await click(edge(created.id))
  await change('Relationship label', 'Owns')
  await change('Relationship color', '#558877')
  await click(find('.image-modal-sheet button[type="submit"]'))
  await settle(() => edge(created.id)?.textContent === 'Owns', 'Edited edge refreshed')
  const [updated] = await p.listOutgoingCodexDependencies(book.id, from.id)
  assert.equal(updated.color, '#558877')
  assert.equal(updated.includeWithSource, false)
  await click('Open Codex article')
  assert.ok(!map())
})

test('Book map omits hidden World entries even when a stale snapshot still contains the edge', async t => {
  const { book } = await p.createBook(initialAiSettings)
  const world = await createWorld('Canon')
  await setBookWorld(book.id, world.id)
  const shared = await p.createCodexEntry(world.id, 'Aria')
  const hidden = await p.createCodexEntry(world.id, 'Castle', 'Place')
  const link = await p.createCodexDependency(world.id, shared.id, hidden.id, 'Lives in')
  await setWorldEntryHidden(book.id, hidden.id, true)
  await mount(t, book, [shared, hidden], shared.id, [link])
  await click('Show all')
  assert.ok(node(shared.id))
  assert.ok(!node(hidden.id) && !edge(link.id))
  await click('Close relationship map')
  assert.ok(localStorage.getItem('arc-relationship-map-book-' + book.id))
  assert.equal(localStorage.getItem('arc-relationship-map-world-' + world.id), null)
})

test('a World has its own viewport and can open a shared relationship without a Book', async t => {
  const world = await createWorld('Other world')
  const shared = await p.createCodexEntry(world.id, 'Ray')
  const port = await p.createCodexEntry(world.id, 'Harbor', 'Place')
  const link = await p.createCodexDependency(world.id, shared.id, port.id, 'Sails from')
  await mount(t, world, [shared, port], shared.id, [link])
  await click(edge(link.id))
  assert.match(find('.relationship-editor').textContent, /every linked Book/)
  await click(find('[aria-label="Close edit relationship"]'))
  await click('Zoom out')
  await click('Close relationship map')
  assert.ok(localStorage.getItem('arc-relationship-map-world-' + world.id))
})

test('switching owners with a relationship sheet open releases both scroll locks', async t => {
  const style = document.documentElement.style
  const before = style.overflow
  t.after(() => { style.overflow = before })
  style.overflow = 'auto'
  const world = await createWorld('Map owner')
  const first = await p.createCodexEntry(world.id, 'First')
  const second = await p.createCodexEntry(world.id, 'Second')
  const root = createRoot(find('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const dashboard = (bookId, entries) => h(Dashboard, { ownerKind: 'world', bookId, entries, activeId: null, dependencies: [], summaryStates: {} })
  await act(async () => root.render(dashboard(world.id, [first, second])))
  await click('Map')
  await click('Connect')
  assert.equal(document.querySelectorAll('dialog[open]').length, 2)
  await click(find('[aria-label="Close new relationship"]'))
  assert.equal(style.overflow, 'hidden')
  await click('Connect')
  assert.equal(document.querySelectorAll('dialog[open]').length, 2)
  const other = await createWorld('Next owner')
  await act(async () => root.render(dashboard(other.id, [])))
  assert.equal(document.querySelectorAll('dialog[open]').length, 0)
  assert.equal(style.overflow, 'auto')
})

test('empty map routes back to the Codex without a dangling editor', async t => {
  const { book } = await p.createBook(initialAiSettings)
  await mount(t, book, [], null, [])
  assert.match(map().textContent, /Start with a Codex entry/)
  assert.ok(!control('Connect'))
  await click('Back to Codex')
  assert.ok(!map())
})

test('list pages keep isolated entries reachable without mounting the entire graph', async t => {
  const { book } = await p.createBook(initialAiSettings)
  const entries = Array.from({ length: 85 }, (_, i) => ({
    id: 'list-' + i, bookId: book.id, title: 'Person ' + i, type: 'codexEntry',
    category: 'Character', content: '', createdAt: i, updatedAt: i,
  }))
  const opened = await mount(t, book, entries, entries[0].id, [])
  await click('List')
  await click('Show all')
  assert.equal(map().querySelectorAll('li').length, 40)
  await click('Next')
  await click('Next')
  assert.equal(map().querySelectorAll('li').length, 5)
  await click(find('.map-entry-link'))
  await click('Open Codex article')
  assert.deepEqual(opened, ['list-80'])
})

test('the issue example fits a phone with three immediate neighbors and no overlapping labels', async t => {
  const { book } = await p.createBook(initialAiSettings)
  const entries = ['John', 'Michael', 'Sarah', 'The Company', 'Robert'].map((title, i) => ({
    id: String(i), type: 'codexEntry', bookId: book.id, title, category: i === 3 ? 'Group' : 'Character',
    content: '', createdAt: i, updatedAt: i,
  }))
  const links = [[0, 1, 'Brother of'], [0, 2, 'In love with'], [0, 3, 'Works for'],
    [2, 4, 'Daughter of'], [4, 3, 'Owns'], [1, 4, 'Enemy of']].map(([from, to, relationLabel], i) => ({
    id: 'edge-' + i, bookId: book.id, sourceId: String(from), targetId: String(to), relationLabel,
  }))
  await mount(t, book, entries, '0', links)
  const portraits = map().querySelectorAll('[data-map-node]')
  assert.equal(portraits.length, 4)
  const [x, y, zoom] = find('.map-layer').style.transform.match(/-?[0-9.]+/g).map(Number)
  for (const portrait of portraits) {
    const centerX = x + parseFloat(portrait.style.left) * zoom
    const centerY = y + parseFloat(portrait.style.top) * zoom
    assert.ok(centerX >= 63 * zoom && centerX <= 390 - 63 * zoom, 'node fits horizontally')
    assert.ok(centerY >= 47 * zoom && centerY <= 520 - 47 * zoom, 'node fits vertically')
  }
  const labels = [...map().querySelectorAll('button[data-map-edge]')]
  assert.deepEqual(labels.map(el => el.textContent), ['Brother of', 'In love with', 'Works for'])
  for (const a of labels) for (const b of labels) {
    if (a === b) continue
    const dx = Math.abs(parseFloat(a.style.left) - parseFloat(b.style.left))
    const dy = Math.abs(parseFloat(a.style.top) - parseFloat(b.style.top))
    assert.ok(dy >= 42 || dx >= (parseFloat(a.style.width) + parseFloat(b.style.width)) / 2, 'separate tap targets')
  }
  await click('Show all')
  assert.equal(map().querySelectorAll('[data-map-node]').length, 5)
  assert.equal(map().querySelectorAll('g[data-map-edge]').length, 6)
})
