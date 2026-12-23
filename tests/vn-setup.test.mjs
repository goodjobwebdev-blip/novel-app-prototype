import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'

let dom, directory, act, createElement, createRoot, VisualNovelSetup, resolveVisualNovelSetup
after(() => {
  try { dom?.window.close() }
  finally { if (directory) rmSync(directory, { recursive: true, force: true }) }
})
before(async () => {
  dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/', pretendToBeVisual: true })
  for (const key of ['window', 'document', 'HTMLElement', 'Event']) globalThis[key] = dom.window[key]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true }
  window.HTMLDialogElement.prototype.close = function () { this.open = false }
  directory = mkdtempSync(new URL('../node_modules/.vn-setup-', import.meta.url))
  const outfile = directory + '/setup.mjs'
  buildSync({
    entryPoints: [fileURLToPath(new URL('../src/features/visual-novel/setup/index.ts', import.meta.url))],
    jsx: 'automatic', bundle: true, packages: 'external', format: 'esm', outfile, loader: { '.css': 'empty' },
  })
  ;({ act, createElement } = await import('react'))
  ;({ createRoot } = await import('react-dom/client'))
  ;({ VisualNovelSetup, resolveVisualNovelSetup } = await import(pathToFileURL(outfile)))
})

const book = Object.freeze({ type: 'book', id: 'book', worldId: 'sea', hiddenWorldEntryIds: ['hidden'],
  overview: 'The last boat leaves at midnight.', pointOfView: 'Second person' })
const scene = Object.freeze({ id: 'pier', pov: 'Third person limited', planCharacterIds: ['kate'] })
const draft = { bookId: book.id, sceneId: scene.id, draftId: 'original' }
const kate = Object.freeze({ type: 'codexEntry', id: 'kate', bookId: book.id, title: 'Kate', category: 'Character',
  codexStatus: 'draft', autoIncludeTriggers: ['Captain Winter'], content: 'The ferry captain.' })
const john = { type: 'codexEntry', id: 'john', bookId: 'sea', worldId: 'sea', typeId: 'lore-character',
  title: 'John', aliases: ['Red Jack'], content: 'The lighthouse keeper.' }
const setup = { book, scene, draftId: draft.draftId, entries: [kate, john], previousPlayerEntryId: john.id,
  playerEntryId: null, playerLocked: false }

const trigger = () => document.querySelector('[aria-haspopup="listbox"]')
const options = () => [...document.querySelectorAll('[role="option"]')]
const search = () => document.querySelector('input[type="search"]')
const button = label => [...document.querySelectorAll('button')].find(item => item.textContent === label)
const click = element => act(async () => element.click())
const frame = () => new Promise(resolve => window.requestAnimationFrame(resolve))
const key = (element, value) => act(async () => {
  element.dispatchEvent(new window.KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }))
})
const filter = value => act(async () => {
  const field = search()
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
})

async function mount(t, overrides = {}, mobile = false) {
  window.matchMedia = query => ({ matches: mobile && query === '(max-width: 720px)', addEventListener() {}, removeEventListener() {} })
  const actions = []
  const record = action => (...args) => actions.push([action, ...args])
  const props = { ...setup, onPlayerChange: record('select'), onOpenBookSettings: record('settings'),
    onCreateCharacter: record('create'), onOpenBookChat: record('chat'), onOpenCodex: record('codex'),
    onNewDraft: record('new'), onGenerate: record('generate'), ...overrides }
  const root = createRoot(document.querySelector('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const update = changes => act(async () => {
    Object.assign(props, changes)
    root.render(createElement(VisualNovelSetup, props))
  })
  await update({})
  return { actions, update }
}

test('only visible Book and linked World characters rank, without selecting a suggestion', () => {
  const entries = [
    { ...kate, id: 'player', title: 'Player Character' }, { ...kate, id: 'ada', title: 'Ada' }, kate, john,
    { ...john, id: 'hidden' }, { ...john, id: 'detached', worldId: 'elsewhere', bookId: 'elsewhere' },
    { ...kate, id: 'other', bookId: 'other-book' }, { ...kate, id: 'archived', archivedAt: 1 },
    { ...kate, id: 'place', typeId: 'lore-place' }, { ...kate, id: 'invisible', hiddenInBook: true },
  ]
  const result = resolveVisualNovelSetup({ ...setup, entries })
  assert.deepEqual(result.options.map(option => option.value), ['john', 'kate', 'ada', 'player'])
  assert.equal(result.selected?.value, undefined)
  assert.equal(result.canGenerate, false)
  for (const id of ['hidden', 'archived', 'missing', 'detached', 'place', 'invisible']) {
    const invalid = resolveVisualNovelSetup({ ...setup, entries, playerEntryId: id })
    assert.equal(invalid.unavailable, true)
    assert.equal(invalid.canGenerate, false)
  }
})

test('aliases, triggers and duplicate names are searchable, with distinct details for identical profiles', async t => {
  const twin = { ...kate, id: 'book-one', content: '<!--private-->The cartographer.' }
  const { actions } = await mount(t, { entries: [kate, { ...john, title: kate.title }, twin, { ...twin, id: 'book-two' }] })
  await click(trigger())
  const labels = options().map(option => option.querySelector('small').textContent)
  assert.match(labels[0], /World · The lighthouse keeper/)
  assert.match(labels[1], /Book · Draft · The ferry captain/)
  assert.match(labels[2], /The cartographer/)
  assert.notEqual(labels[2], labels[3])
  assert.doesNotMatch(document.body.textContent, /private/)
  await filter(' RED jack ')
  assert.equal(options().length, 1)
  assert.match(options()[0].textContent, /World/)
  await filter('captain winter')
  assert.equal(options().length, 3)
  await filter('nobody')
  assert.equal(options().length, 0)
  assert.match(document.body.textContent, /No matching characters/)
  await filter('kate')
  assert.equal(options().length, 4)
  await click(options()[0])
  assert.deepEqual(actions, [['select', draft, john.id]])
  assert.match(trigger().textContent, /Choose a character/)
})

test('missing setup blocks only generation and all shortcuts identify the same return draft', async t => {
  const { actions, update } = await mount(t, { book: { ...book, overview: '  ' }, entries: [] })
  assert.match(document.querySelector('[role="status"]').textContent, /Book Overview.*Choose a character/)
  assert.ok(button('Generate').disabled)
  for (const label of ['Generate', 'New draft', 'Book settings', 'Create character', 'Book Chat']) await click(button(label))
  assert.deepEqual(actions, [['new', draft], ['settings', draft], ['create', draft], ['chat', draft]])
  await update({ entries: [kate], playerEntryId: kate.id })
  assert.ok(button('Generate').disabled)
  await update({ book })
  await click(button('Generate'))
  assert.deepEqual(actions.at(-1), ['generate', draft, kate.id])
})

test('opening direction is optional, editable after cancellation and never submitted in the demo', async t => {
  const { actions, update } = await mount(t, { playerEntryId: kate.id })
  const field = () => document.querySelector('.vn-setup textarea')
  const type = value => act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(field(), value)
    field().dispatchEvent(new Event('input', { bubbles: true }))
  })
  assert.ok(!field())
  await update({ live: true })
  assert.equal(field().labels[0].textContent, 'Opening direction (optional)')
  assert.match(document.getElementById(field().getAttribute('aria-describedby')).textContent, /first turn only/)
  assert.equal(field().value, '')
  await type('  \n  ')
  await click(button('Generate'))
  assert.deepEqual(actions.pop(), ['generate', draft, kate.id])

  await type('  Start at dusk.\nLeave the door open.  ')
  await click(button('Generate'))
  assert.deepEqual(actions.pop(), ['generate', draft, kate.id, 'Start at dusk.\nLeave the door open.'])
  await update({ generating: true })
  assert.ok(field().disabled)
  await update({ generating: false, generationError: 'Generation cancelled.' })
  assert.equal(field().disabled, false)
  assert.equal(field().value, '  Start at dusk.\nLeave the door open.  ')
  await type('Try dawn.')
  await update({ live: false })
  assert.ok(!field())
  await click(button('Generate'))
  assert.deepEqual(actions, [['generate', draft, kate.id]])
})

test('keyboard selection preserves POV and draft status, and a failed first request keeps the field editable', async t => {
  const { actions, update } = await mount(t)
  await key(trigger(), 'ArrowDown')
  await frame()
  assert.ok(document.activeElement === search(), 'Search receives focus')
  await key(search(), 'ArrowUp')
  assert.ok(document.activeElement === options()[1], 'Up wraps to the last option')
  await click(document.activeElement)
  assert.deepEqual(actions, [['select', draft, kate.id]])
  await update({ playerEntryId: kate.id })
  assert.match(trigger().textContent, /Kate.*Draft/)
  assert.match(document.body.textContent, /Third person limited/)
  await click(button('Generate'))
  await update({ generating: true })
  assert.ok(trigger().disabled && button('Generate').disabled)
  await update({ generating: false, generationError: 'The first request failed.' })
  assert.equal(trigger().disabled, false)
  assert.match(document.querySelector('[role="alert"]').textContent, /request failed/)
  await click(trigger())
  await click(options()[0])
  assert.deepEqual(actions.at(-1), ['select', draft, john.id])
  await update({ playerEntryId: john.id, scene: { ...scene, pov: ' ' } })
  assert.match(document.body.textContent, /Narration · Second person/)
  assert.equal(kate.codexStatus, 'draft')
})

test('a reopened lock needs no turns, follows a rename by ID and never substitutes an unavailable discovery', async t => {
  const discovery = { ...kate, id: 'vn-discovery' }
  const { actions, update } = await mount(t, { entries: [discovery], playerEntryId: discovery.id, playerLocked: true })
  assert.ok(!trigger(), 'The locked player is read-only')
  assert.match(document.body.textContent, /Kate.*Draft/)
  const renamed = { ...discovery, title: 'Katherine' }
  await update({ entries: [renamed] })
  assert.match(document.body.textContent, /Katherine/)
  // The earlier result is now inactive or later in the outline. Its discovery
  // is absent from the scene-start snapshot, even if a namesake remains.
  await update({ entries: [{ ...kate, title: renamed.title }], previousPlayerEntryId: kate.id, playerRecovery: 'inactive' })
  assert.doesNotMatch(document.body.textContent, /Katherine/)
  assert.match(document.body.textContent, /Character unavailable.*draft that introduced/)
  assert.ok(!button('Open Codex'), 'Discoveries have no editable article')
  assert.ok(!trigger() && button('Generate').disabled)
  await click(button('New draft'))
  assert.deepEqual(actions, [['new', draft]])
  await update({ playerEntryId: 'old-import-without-a-prefix', playerRecovery: undefined })
  assert.match(document.body.textContent, /Restore an earlier backup or start a new draft/)
  assert.doesNotMatch(document.body.textContent, /Make main/)
  assert.ok(!button('Open Codex') && button('Generate').disabled)
  await update({ playerEntryId: john.id, playerRecovery: 'article' })
  assert.match(document.body.textContent, /Restore the original Codex entry/)
  await click(button('Open Codex'))
  assert.deepEqual(actions.at(-1), ['codex', draft, john.id])
  await update({ entries: [renamed], playerEntryId: renamed.id })
  assert.ok(!trigger() && !button('Generate').disabled)
})

test('the mobile dialog cancels without changing the player and returns focus after choosing', async t => {
  const { actions } = await mount(t, {}, true)
  await click(trigger())
  assert.ok(document.querySelector('dialog[open] [role="listbox"]'), 'Mobile uses the shared modal')
  await key(search(), 'Escape')
  await frame()
  assert.ok(!document.querySelector('dialog') && document.activeElement === trigger(), 'Escape restores trigger focus')
  assert.equal(actions.length, 0)
  await click(trigger())
  await filter('red jack')
  await click(options()[0])
  await frame()
  assert.ok(!document.querySelector('dialog') && document.activeElement === trigger(), 'Selection closes the modal')
  assert.deepEqual(actions, [['select', draft, john.id]])
})
