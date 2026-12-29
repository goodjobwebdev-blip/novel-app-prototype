import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'
import { transpileSourceTree } from './transpile-source-tree.mjs'

const dom = new JSDOM('<html><body><div id="root"></div></body></html>', { url: 'https://arc.test/', pretendToBeVisual: true })
after(() => dom.window.close())
for (const key of ['window', 'document', 'HTMLElement', 'HTMLDialogElement', 'Element', 'Node', 'MutationObserver', 'Event', 'CustomEvent', 'localStorage', 'sessionStorage']) globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.getComputedStyle = dom.window.getComputedStyle
globalThis.requestAnimationFrame = callback => setTimeout(callback, 0)
globalThis.cancelAnimationFrame = clearTimeout
dom.window.HTMLElement.prototype.scrollIntoView = function () {}
dom.window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
dom.window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
globalThis.ResizeObserver = class { observe() {} disconnect() {} }

const directory = mkdtempSync(new URL('../node_modules/.world-workspace-ui-test-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
transpileSourceTree(directory)
// Keep Workspace, metadata, menus and persistence real; CodeMirror needs browser layout.
writeFileSync(`${directory}/features/editor/MarkdownEditor.mjs`, `
import React, { forwardRef, useImperativeHandle } from 'react';
export default forwardRef(function Editor({ value, onChange, ariaLabel, bookId, historyKey, readOnly, onArticleLink }, ref) {
  const textarea = React.useRef(null)
  useImperativeHandle(ref, () => ({
    focus: () => textarea.current?.focus(),
    getMarkdown: () => value,
    captureSelection: () => {
      const { selectionStart: from, selectionEnd: to, selectionDirection } = textarea.current
      return { document: value, from, to, backward: selectionDirection === 'backward' }
    },
    replaceRange: ({ from, to }, text) => onChange(value.slice(0, from) + text + value.slice(to)),
    restoreSelection: snapshot => {
      if (snapshot.document !== value) return false
      textarea.current.focus()
      textarea.current.setSelectionRange(snapshot.from, snapshot.to, snapshot.backward ? 'backward' : 'forward')
      return true
    },
    getInsertionPosition: () => value.length,
    captureGenerationContext: () => ({ sceneText: value, insertionPosition: value.length }),
    captureAutocompleteSnapshot: () => null,
    isAutocompleteSnapshotCurrent: () => false,
    setAutocompleteSuggestion: () => false,
    clearAutocompleteSuggestion() {},
    acceptAutocompleteSuggestion: () => false,
  }));
  return React.createElement('textarea', {
    ref: node => { textarea.current = node; if (node) node.openInline = onArticleLink },
    'aria-label': ariaLabel,
    'data-workspace-editor': '',
    'data-book-id': bookId,
    'data-history-key': historyKey,
    value, readOnly,
    onChange: event => onChange(event.target.value),
  });
});
`)
const moduleAt = name => import(pathToFileURL(`${directory}/${name}.mjs`))
const React = await import('react')
const { act } = React
const { createRoot } = await import('react-dom/client')
const p = await moduleAt('data/persistence')
const db = await p.database()
after(() => db.close())
// Startup intentionally resets this database once. Commit that marker BEFORE fixtures.
await p.ensurePrototypeSeed('demo')
const w = await moduleAt('features/worlds/world-service')
const { initialAiSettings } = await moduleAt('shared/ai/ai-settings')
const { buildContextValues } = await moduleAt('shared/context/context-service')
const { default: Workspace } = await moduleAt('app/Workspace')
const links = await moduleAt('features/codex/codex-article-links')
const chatService = await moduleAt('features/chat/chat-service')
const worldArchive = await moduleAt('data/world-archive')
const bookArchive = await moduleAt('data/book-archive')

beforeEach(async () => {
  // Preserve startup markers while isolating all fixture entities, media and snapshots.
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) if (table.name !== 'meta') await table.clear()
  })
  window.confirm = () => true
  localStorage.clear()
  sessionStorage.clear()
})

const button = text => [...document.querySelectorAll('button')].find(item => item.textContent.trim() === text)
const labeledButton = label => [...document.querySelectorAll('button')].find(item => item.getAttribute('aria-label') === label)
const menuItem = text => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent.trim() === text)
const editor = () => document.querySelector('textarea[data-workspace-editor]')
const articleOwner = () => document.querySelector('.codex-article-owner')?.textContent
const triggerInput = () => document.querySelector('textarea[aria-label="Automatic Codex triggers"]')
const codexRow = title => [...document.querySelectorAll('.codex-dashboard-entry')].find(row => row.querySelector('strong')?.textContent === title)
const titleIs = title => document.querySelector('.document-titlebar h1')?.textContent === title

async function settle(predicate, description = 'Workspace reaches the expected state') {
  for (let index = 0; index < 200; index++) {
    let ready = false
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 10))
      ready = Boolean(await predicate())
    })
    if (ready) return
  }
  assert.fail(`${description}\n${document.body.textContent.slice(0, 2500)}`)
}
async function click(target, description = 'The requested control exists') {
  assert.ok(target, description)
  assert.ok(target.disabled !== true, `${description}: enabled`)
  await act(async () => target.click())
}
async function setTextarea(target, value) {
  assert.ok(target, 'The editable textarea exists')
  assert.equal(target.readOnly, false)
  await act(async () => {
    target.focus()
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(target, value)
    target.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  assert.equal(target.value, value)
}
const bookWorld = () => document.querySelector('select[aria-label="Book World"]')
const existingBook = () => document.querySelector('select[aria-label="Connect existing Book"]')
const linkReview = () => document.querySelector('.link-review')
const linkCounts = () => [...document.querySelectorAll('.link-review-counts dd')].map(item => Number(item.textContent))
async function chooseLink(field, id) {
  await settle(() => field() && !field().disabled && [...field().options].some(option => option.value === id), 'Link option is available')
  await act(async () => {
    field().value = id
    field().dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  })
  await settle(() => linkCounts().length === 3, 'Review shows the service counts')
}
async function selectWorld(worldId) {
  const action = !bookWorld().value ? 'Connect Book' : worldId ? 'Move Book' : 'Disconnect Book'
  await chooseLink(bookWorld, worldId)
  assert.equal(Boolean(linkReview().closest('dialog')), action !== 'Connect Book')
  await click(button(action))
  await settle(() => !linkReview() && !bookWorld().disabled && bookWorld().value === worldId, 'World link update finishes')
}
async function panelTab(tab) {
  if (!document.querySelector('.book-panel')) await click(labeledButton('Open World workspace') ?? labeledButton('Open book workspace'))
  await click([...document.querySelectorAll('.book-panel nav button')].find(item => item.textContent.trim() === tab), `Book panel ${tab} tab exists`)
}
async function openEntry(entry) {
  if (document.querySelector('.workspace-screen.world-building')) await worldTab('Codex')
  else await panelTab('codex')
  await settle(() => codexRow(entry.title), `Codex lists ${entry.title}`)
  const row = codexRow(entry.title)
  await click(row.querySelector('.arc-resource-row__open, .codex-dashboard-open'))
  await settle(() => titleIs(entry.title) && editor()?.getAttribute('data-history-key')?.endsWith(`:${entry.id}`), 'The canonical entry opens')
}
async function entryActions(entry, action) {
  await panelTab('codex')
  await settle(() => codexRow(entry.title) && labeledButton(`Actions for ${entry.title}`), `Codex actions for ${entry.title} are available`)
  await click(labeledButton(`Actions for ${entry.title}`))
  await settle(() => menuItem(action) && !menuItem(action).disabled, `${action} passes preflight`)
  await click(menuItem(action))
}
async function mount(t) {
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(React.createElement(Workspace)))
  await settle(() => labeledButton('New book') && !labeledButton('New book').disabled, 'Home library finishes startup')
  return root
}
async function libraryTab(name, container = document) {
  const tab = [...container.querySelectorAll('.library-navigation [role="tab"]')].find(item => item.textContent === name)
  assert.ok(tab, `Library has a ${name} tab`)
  if (tab.getAttribute('aria-selected') !== 'true') await click(tab)
}
async function openBook(book) {
  await libraryTab('Books')
  const target = () => [...document.querySelectorAll('.library-book')].find(item => item.querySelector('strong')?.textContent === book.title)
  await settle(target, `Home lists ${book.title}`)
  await click(target())
  await settle(() => editor()?.getAttribute('data-book-id') === book.id && Boolean(document.querySelector('.scene-title')), 'Book opens its scene')
}
async function homeViaSidebar() {
  await click(labeledButton('Open current World settings') ?? labeledButton('Open current book settings'))
  await settle(() => labeledButton('Back to library'), 'The left sidebar exposes Home')
  await click(labeledButton('Back to library'))
  await settle(() => document.querySelector('.library-screen'))
}
async function homeViaWorldBuilding() {
  await panelTab('book')
  await settle(() => button('Open World Building') && !button('Open World Building').disabled)
  await click(button('Open World Building'))
  await settle(() => document.querySelector('.workspace-screen.world-building, .worlds-home-section'))
  if (document.querySelector('.workspace-screen.world-building')) await homeViaSidebar()
  await libraryTab('Books')
}
test('empty World has no Home or unavailable Story banner and returns Home through the sidebar', async t => {
  const world = await w.createWorld('Banner-free World')
  await mount(t)
  await openWorldRow(world)
  assert.ok(!document.querySelector('[aria-label="World navigation"]'), 'World has no redundant navigation banner')
  assert.ok(!document.getElementById('world-story-unavailable'))
  assert.ok(!button('Home'))
  assert.ok(button('Create first article'))
  await homeViaSidebar()
})

async function fixture({ linked = true, books = 1 } = {}) {
  const world = await w.createWorld('Shared skies')
  const created = []
  for (let index = 0; index < books; index++) {
    const next = await p.createBook(initialAiSettings, `Voyage ${index + 1}`)
    if (linked) next.book = await w.setBookWorld(next.book.id, world.id)
    created.push(next)
  }
  return { world, books: created, ...created[0] }
}
async function addEntry(ownerId, title, triggers = [title], content = `${title} body`) {
  const entry = await p.createCodexEntry(ownerId, title, 'Place')
  await p.updateCodexAutoIncludeTriggers(entry.id, triggers)
  await p.saveDocumentContent(entry.id, content)
  return p.getEntity(entry.id)
}
function assertEmptyEditor(entry) {
  assert.ok(editor() === null, 'Unavailable entry has no mounted editor')
  assert.ok(document.querySelector('.codex-article-tools') === null, 'Unavailable entry has no stale metadata controls')
  assert.ok(document.querySelector('.codex-owner-notice') === null, 'Unavailable entry has no stale ownership notice')
  assert.ok(document.querySelector('.empty-editor'), 'Workspace shows its empty document state')
  assert.equal(titleIs(entry.title), false)
}

test('World without Books opens its canonical article in the shared workspace editor', async t => {
  const f = await fixture({ books: 0 })
  const shared = await addEntry(f.world.id, 'Sky city', ['Sky city'], 'WORLD_CANONICAL_BODY')
  await mount(t)
  await libraryTab('Worlds')
  const homeRow = () => [...document.querySelectorAll('.worlds-home-section .arc-resource-row')].find(row => row.querySelector('strong')?.textContent === f.world.title)
  await settle(homeRow)
  assert.match(homeRow().textContent, /1 article.*0 linked Books/)
  await click(homeRow().querySelector('.arc-resource-row__open'))
  await settle(() => editor()?.getAttribute('data-book-id') === f.world.id, 'World with no Books mounts the shared editor')
  assert.equal(editor().value, shared.content)
  assert.equal(titleIs(shared.title), true)
  await setTextarea(editor(), 'Canonical edit from World without a Book')
  await settle(async () => (await p.getEntity(shared.id))?.content === 'Canonical edit from World without a Book', 'World article edits persist to the canonical identity')
  assert.equal((await p.listBooks()).length, 0)
  assert.deepEqual((await w.listWorldEntries(f.world.id)).map(entry => entry.id), [shared.id])
})

test('standalone World labels its fixed lore scope and confirms archive and delete without sharing warnings', async t => {
  const { world } = await fixture({ books: 0 })
  const entry = await addEntry(world.id, 'Sky city')
  await mount(t)
  await openWorldRow(world)
  await settle(() => articleOwner() === 'Shared skies · No linked Books')
  assert.doesNotMatch(document.querySelector('.codex-owner-notice').textContent, /shared article|all linked|every linked/i)
  await worldTab('Codex')
  await settle(() => document.querySelector('.lore-types-owner'))
  const manager = document.querySelector('.lore-types-manager')
  assert.equal(manager.querySelector('strong.lore-types-owner').textContent, 'World · Shared skies')
  assert.ok(!manager.querySelector('select'), 'A standalone World offers no Book scope')
  assert.ok(!document.querySelector('.codex-sharing-note'))
  const messages = []
  window.confirm = message => { messages.push(message); return false }
  for (const action of ['Archive', 'Delete']) {
    await click(labeledButton(`Actions for ${entry.title}`))
    await click(menuItem(`${action} in World`))
    await settle(() => messages.at(-1)?.startsWith(action))
    assert.match(messages.at(-1), /“Sky city” (in|from) World “Shared skies”/)
    assert.doesNotMatch(messages.at(-1), /linked Book/)
  }
  assert.match(messages[0], /excluded from AI context.*until restored/)
  assert.match(messages[1], /Dependencies.*cannot be undone/)
  assert.equal((await p.getEntity(entry.id)).archivedAt, undefined)
})

test('Book editing keeps one shared article and discloses hidden Books, Draft and Archived status', async t => {
  const { world, book, books } = await fixture({ books: 2 })
  const other = books[1].book
  const entry = await addEntry(world.id, 'Bell Quay')
  const local = await addEntry(book.id, 'Private quay')
  await p.setCodexEntryStatus(entry.id, 'draft')
  await w.setWorldEntryHidden(other.id, entry.id, true)
  await mount(t)
  await openBook(book)
  await openEntry(local)
  assert.equal(articleOwner(), 'Book-only')
  await openEntry(entry)
  await settle(() => articleOwner() === 'Shared skies · 2 linked Books')
  assert.match(document.querySelector('.codex-article-context').textContent, /Draft/)
  assert.match(document.querySelector('.codex-owner-notice').textContent, /Draft · Not automatically included in AI context/)
  await click(document.querySelector('.codex-article-owner'))
  const visibility = () => [...document.querySelectorAll('.codex-sharing-details li')].map(row => [row.querySelector('span').textContent, row.querySelector('small').textContent])
  assert.deepEqual(visibility(), [['Voyage 1', 'In Codex'], ['Voyage 2', 'Hidden in this Book']])
  await click(labeledButton('Close article sharing'))
  await setTextarea(editor(), 'One shared quay.')
  await settle(async () => (await p.getEntity(entry.id)).content === 'One shared quay.')
  assert.deepEqual((await w.listWorldEntries(world.id)).map(item => item.id), [entry.id])
  assert.equal((await p.getEntity(local.id)).content, local.content)
  assert.equal((await w.listBookCodexEntries(other.id)).length, 0)
  const messages = []
  window.confirm = message => { messages.push(message); return message.startsWith('Archive') }
  await entryActions(entry, 'Delete in World')
  await settle(() => messages.length === 1)
  assert.match(messages[0], /Delete “Bell Quay” from World “Shared skies”.*2 linked Books.*cannot be undone/)
  await entryActions(entry, 'Archive in World')
  await settle(() => editor()?.readOnly)
  assert.match(messages[1], /Archive “Bell Quay” in World “Shared skies”.*2 linked Books.*until restored/)
  assert.match(document.querySelector('.archived-document-note').textContent, /excluded from AI context.*until restored/)
  await click(labeledButton('Close book workspace'))
  await click(document.querySelector('.codex-article-owner'))
  assert.deepEqual(visibility(), [['Voyage 1', 'In archive'], ['Voyage 2', 'Hidden in this Book']])
})

test('linked Book keeps both type scopes and supplies only its own Notes for local and shared articles', async t => {
  const { world, book } = await fixture()
  const shared = await p.createCodexEntry(world.id, 'World harbor', 'Place')
  const local = await p.createCodexEntry(book.id, 'Book harbor', 'Place')
  const { setNoteTemplateOptions } = await moduleAt('features/codex/codex-templates')
  for (const owner of [book, world]) {
    const note = await p.createNote(owner.id, owner.title + ' guide')
    await p.saveDocumentContent(note.id, owner.title + ' outline')
    await setNoteTemplateOptions(owner.id, note.id, { useAsCodexTemplate: true })
  }
  await mount(t)
  await openBook(book)
  await panelTab('codex')
  await settle(() => document.querySelector('.lore-types-manager select')?.options.length === 2)
  const scope = document.querySelector('.lore-types-manager select')
  assert.deepEqual([...scope.options].map(option => option.textContent), ['Book-only · Voyage 1', 'World · Shared skies'])
  for (const entry of [local, shared]) {
    await openEntry(entry)
    await settle(() => document.querySelector('.codex-templates select')?.options.length === 2)
    const picker = document.querySelector('.codex-templates')
    const select = picker.querySelector('select')
    assert.equal(select.options[1].textContent, 'Voyage 1 guide')
    assert.match(picker.textContent, entry.worldId
      ? /Note in Book “Voyage 1” into the shared article in World “Shared skies”/
      : /Note in Book “Voyage 1” into this Book-only article/)
    await act(async () => {
      select.selectedIndex = 1
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    assert.equal(picker.querySelector('pre').textContent, 'Voyage 1 outline')
  }
})

test('Book settings link a World, the local menu moves the same edited ID, and another Book edits the canonical entry', async t => {
  const f = await fixture({ linked: false, books: 2 })
  await w.setBookWorld(f.books[1].book.id, f.world.id)
  const local = await addEntry(f.book.id, 'Local harbor')
  await mount(t)
  await openBook(f.book)
  await panelTab('book')
  await settle(() => document.querySelector('select[aria-label="Book World"]'))
  assert.equal(document.querySelector('select[aria-label="Book World"]').value, '')
  await selectWorld(f.world.id)
  assert.equal((await p.getEntity(f.book.id)).worldId, f.world.id)
  await openEntry(local)
  assert.match(document.querySelector('.codex-owner-notice').textContent, /Book-only entry/)
  await setTextarea(editor(), 'Edited locally before linking')
  await entryActions(local, 'Link to World')
  await settle(async () => (await p.getEntity(local.id))?.worldId === f.world.id && titleIs(local.title) && editor()?.getAttribute('data-book-id') === f.world.id)
  const moved = await p.getEntity(local.id)
  assert.equal(moved.id, local.id)
  assert.equal(moved.bookId, f.world.id)
  assert.equal(moved.parentId, f.world.id)
  assert.equal(moved.content, 'Edited locally before linking', 'Transfer flushes the dirty document before changing ownership')
  await settle(() => articleOwner() === 'Shared skies · 2 linked Books')
  assert.match(document.querySelector('.codex-owner-notice').textContent, /World “Shared skies” · 2 linked Books.*one shared article/)
  await panelTab('codex')
  await settle(() => codexRow(local.title)?.textContent.includes('World · Active'), 'Codex refreshes the moved entry’s World scope')
  assert.match(codexRow(local.title).textContent, /World · Active/)
  assert.equal(editor().getAttribute('data-history-key'), `${f.book.id}:${local.id}`, 'History is scoped to the viewing Book; media ownership remains World')
  await setTextarea(editor(), 'Canonical body edited from first Book')
  await settle(async () => (await p.getEntity(local.id))?.content === 'Canonical body edited from first Book' && document.querySelector('.save-state')?.textContent.trim() === 'Saved', 'World edit autosaves')
  assert.deepEqual((await w.listWorldEntries(f.world.id)).map(entry => entry.id), [local.id])
  await homeViaWorldBuilding()
  await openBook(f.books[1].book)
  await openEntry(local)
  assert.equal(editor().value, 'Canonical body edited from first Book')
  assert.equal(editor().getAttribute('data-book-id'), f.world.id, 'World media lookup does not use the viewing Book ID')
  assert.equal(editor().getAttribute('data-history-key'), `${f.books[1].book.id}:${local.id}`)
  await setTextarea(editor(), 'Canonical body edited from second Book')
  await panelTab('codex')
  await settle(() => labeledButton('Return to Scene'))
  await click(labeledButton('Return to Scene'))
  await settle(async () => Boolean(document.querySelector('.scene-title')) && (await p.getEntity(local.id))?.content === 'Canonical body edited from second Book')
  for (const { book } of f.books) {
    const entries = await w.listBookCodexEntries(book.id)
    assert.equal(entries.length, 1)
    assert.equal(entries[0].id, local.id)
    assert.equal(entries[0].content, 'Canonical body edited from second Book')
  }
})

test('inline Codex naming and suggested triggers save independently without losing manuscript edits', async t => {
  const f = await fixture()
  const entry = await addEntry(f.world.id, 'Untitled Entry', [], 'Original body')
  await mount(t)
  await openBook(f.book)
  await openEntry(entry)
  assert.equal(triggerInput().value, '')
  assert.equal(document.querySelector('[aria-label="Suggested automatic triggers"]'), null)
  assert.equal(document.querySelector('.codex-article-details').open, false)
  assert.ok(!editor().closest('details'), 'The editor is independent of Details')

  await setTextarea(editor(), 'Unsaved body beside the title')
  const table = db.table('entities')
  const rejectRename = (changes, id) => { if (id === entry.id && 'title' in changes) throw new Error('Cannot save name') }
  table.hook('updating').subscribe(rejectRename)
  t.after(() => table.hook('updating').unsubscribe(rejectRename))
  await click(labeledButton('Edit entry name: Untitled Entry'))
  const input = document.querySelector('input[aria-label="Codex entry name"]')
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, 'Dr. Nicholas Cage')
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  await act(async () => input.blur())
  await settle(() => document.getElementById('codex-title-error')?.textContent === 'Cannot save name', 'Failed rename retains the draft')
  assert.equal(input.value, 'Dr. Nicholas Cage')
  assert.equal((await p.getEntity(entry.id)).title, 'Untitled Entry')
  table.hook('updating').unsubscribe(rejectRename)
  await act(async () => {
    input.focus()
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await settle(async () => (await p.getEntity(entry.id))?.title === 'Dr. Nicholas Cage' && titleIs('Dr. Nicholas Cage'), 'Retry saves the canonical name with Enter')
  assert.equal(triggerInput().value, '', 'Rename does not add an automatic trigger')
  assert.equal(editor().value, 'Unsaved body beside the title', 'Metadata completion does not replace the editor draft')
  assert.deepEqual([...document.querySelectorAll('.codex-trigger-suggestions button')].map(item => item.textContent), ['Nicholas', 'Cage', 'Nicholas Cage', 'Dr. Nicholas Cage'])
  await click(document.querySelector('.codex-article-details > summary'))
  await setTextarea(triggerInput(), 'Existing alias')
  await click(labeledButton('Add trigger: Nicholas'))
  await click(labeledButton('Add trigger: Cage'))
  await settle(async () => JSON.stringify((await p.getEntity(entry.id))?.autoIncludeTriggers) === JSON.stringify(['Existing alias', 'Nicholas', 'Cage']), 'Suggestion clicks preserve drafts and persist one trigger per line')
  assert.equal(triggerInput().value, 'Existing alias\nNicholas\nCage')
  assert.equal(labeledButton('Add trigger: Nicholas'), undefined)
  await panelTab('codex')
  await settle(() => codexRow('Dr. Nicholas Cage'), 'Codex sidebar reflects the new title')
  await click(labeledButton('Return to Scene'))
  await settle(async () => Boolean(document.querySelector('.scene-title')) && (await p.getEntity(entry.id))?.content === 'Unsaved body beside the title', 'Navigation saves the body after metadata edits')
  const renamed = await p.getEntity(entry.id)
  await openEntry(renamed)
  assert.equal(triggerInput().value, 'Existing alias\nNicholas\nCage')
  assert.equal(editor().value, 'Unsaved body beside the title')
})

test('shared trigger uniqueness marks the editor invalid, cites even a hidden sibling, and does not persist the rejected draft', async t => {
  const f = await fixture()
  const shared = await addEntry(f.world.id, 'Sky city', ['Sky city'])
  const reserved = await addEntry(f.world.id, 'Reserved beacon', ['North Tower'])
  await w.setWorldEntryHidden(f.book.id, reserved.id, true)
  await mount(t)
  await openBook(f.book)
  await openEntry(shared)
  await settle(() => triggerInput())
  assert.ok(codexRow(reserved.title) === undefined, 'The reserving entry is not visible in this Book')
  const details = document.querySelector('.codex-article-details')
  await click(details.querySelector('summary'))
  const before = await p.getEntity(shared.id)
  await setTextarea(triggerInput(), '  NORTH\tTOWER  ')
  await settle(() => triggerInput()?.getAttribute('aria-invalid') === 'true' && document.getElementById('codex-trigger-validation')?.textContent.includes(reserved.title))
  const validation = document.getElementById('codex-trigger-validation')
  assert.equal(validation.getAttribute('role'), 'alert')
  assert.equal(triggerInput().getAttribute('aria-describedby'), validation.id)
  assert.match(validation.textContent, /North Tower.*already used.*Reserved beacon/)
  assert.equal(validation.classList.contains('codex-trigger-error'), true)
  await act(async () => triggerInput().blur())
  const rejected = await p.getEntity(shared.id)
  assert.deepEqual(rejected.autoIncludeTriggers, before.autoIncludeTriggers)
  assert.equal(rejected.updatedAt, before.updatedAt, 'Blur does not save a duplicate trigger')
  assert.equal(rejected.sourceRevision, before.sourceRevision)
  assert.equal(triggerInput().value, '  NORTH\tTOWER  ', 'Invalid draft remains available to correct')
  await click(details.querySelector('summary'))
  assert.equal(details.open, false)
  assert.ok(!validation.closest('details'), 'The conflict remains visible outside collapsed controls')
  await click(button('Fix triggers'))
  assert.equal(details.open, true)
  assert.ok(document.activeElement === triggerInput(), 'Fix triggers focuses the rejected draft')
  await setTextarea(triggerInput(), 'Sky city\nUnique alias')
  await act(async () => triggerInput().blur())
  await settle(async () => (await p.getEntity(shared.id))?.autoIncludeTriggers?.includes('Unique alias') && triggerInput()?.getAttribute('aria-invalid') === 'false')
  assert.ok(document.getElementById('codex-trigger-validation') === null, 'No inline trigger error remains')
})

test('a local trigger overlapping World is accepted with a warning and wins automatic context priority', async t => {
  const f = await fixture()
  const local = await addEntry(f.book.id, 'Book tower', ['Local name'])
  const shared = await addEntry(f.world.id, 'World tower', ['North Tower'])
  await p.saveDocumentContent(f.scene.id, 'The North Tower rises above the harbor.')
  await mount(t)
  await openBook(f.book)
  await openEntry(local)
  await click(document.querySelector('.codex-article-details > summary'))
  await setTextarea(triggerInput(), 'North Tower')
  assert.equal(triggerInput().getAttribute('aria-invalid'), 'false', 'Different owners do not reserve each other’s triggers')
  assert.ok(document.getElementById('codex-trigger-validation') === null, 'Cross-owner overlap is not a validation error')
  await act(async () => triggerInput().blur())
  await settle(async () => (await p.getEntity(local.id))?.autoIncludeTriggers?.[0] === 'North Tower', 'Local trigger overlap saves successfully')
  await panelTab('codex')
  await settle(() => codexRow(local.title)?.textContent.includes('Active Book-only entries take automatic priority') && codexRow(shared.title), 'Reopened Codex shows the local-priority conflict warning')
  assert.match(codexRow(local.title).textContent, /Trigger conflict:.*North Tower.*World tower/)
  assert.match(codexRow(shared.title).textContent, /World · Active/)
  const context = await buildContextValues({ bookId: f.book.id, type: 'scene', currentSceneId: f.scene.id, profile: { ...p.defaultGenerationContextProfile } })
  assert.deepEqual(context.automaticCodex.map(entry => entry.entryId), [local.id])
  assert.equal(context.automaticCodexContext.includes(shared.title), false)
  assert.deepEqual((await p.getEntity(shared.id)).autoIncludeTriggers, ['North Tower'], 'Accepted local overlap never rewrites World')
})

test('hiding, changing and disconnecting World clear the opened unavailable document; restore preserves its canonical ID', async t => {
  const f = await fixture()
  const otherWorld = await w.createWorld('Other skies')
  const shared = await addEntry(f.world.id, 'Hidden harbor')
  const other = await addEntry(otherWorld.id, 'Other harbor')
  await mount(t)
  await openBook(f.book)
  await openEntry(shared)
  await setTextarea(editor(), 'Dirty World edit flushed before hiding')
  await entryActions(shared, 'Hide in this Book')
  await settle(() => Boolean(document.querySelector('.empty-editor')) && !codexRow(shared.title) && button(`Restore ${shared.title} in this Book`))
  assertEmptyEditor(shared)
  assert.equal((await p.getEntity(shared.id)).content, 'Dirty World edit flushed before hiding')
  assert.ok((await p.getEntity(f.book.id)).hiddenWorldEntryIds.includes(shared.id))
  assert.ok(labeledButton(`Actions for ${shared.title}`) === undefined, 'Hidden entries cannot open an actions/editor menu')
  const disclosure = [...document.querySelectorAll('summary')].find(item => item.textContent.includes('Hidden World entries'))
  await click(disclosure, 'Hidden World entries disclosure exists')
  assert.equal(disclosure.closest('details').open, true, 'Hidden entries are disclosed before clicking Restore')
  await settle(() => button(`Restore ${shared.title} in this Book`) && !button(`Restore ${shared.title} in this Book`).disabled)
  await click(button(`Restore ${shared.title} in this Book`))
  await settle(() => codexRow(shared.title) && !button(`Restore ${shared.title} in this Book`))
  assertEmptyEditor(shared)
  assert.equal((await p.getEntity(f.book.id)).hiddenWorldEntryIds.includes(shared.id), false)
  await openEntry(shared)
  assert.equal(editor().value, 'Dirty World edit flushed before hiding')
  assert.equal(editor().getAttribute('data-book-id'), f.world.id)
  await panelTab('book')
  await chooseLink(bookWorld, otherWorld.id)
  assert.deepEqual(linkCounts(), [1, 1, 0])
  await click(button('Cancel'))
  assert.equal(bookWorld().value, f.world.id)
  assert.equal(titleIs(shared.title), true)
  await selectWorld(otherWorld.id)
  await settle(() => Boolean(document.querySelector('.empty-editor')))
  assertEmptyEditor(shared)
  assert.match(document.body.textContent, /Article closed.*This Book no longer has access/)
  assert.equal((await p.getEntity(f.book.id)).worldId, otherWorld.id)
  await panelTab('codex')
  await settle(() => codexRow(other.title))
  assert.ok(codexRow(shared.title) === undefined, 'The previous World entry is no longer listed')
  await openEntry(other)
  await settle(() => articleOwner() === 'Other skies · 1 linked Book')
  assert.doesNotMatch(document.querySelector('.codex-owner-notice').textContent, /Shared skies/)
  await panelTab('book')
  await selectWorld('')
  await settle(() => Boolean(document.querySelector('.empty-editor')))
  assertEmptyEditor(other)
  assert.equal((await p.getEntity(f.book.id)).worldId, undefined)
  await panelTab('codex')
  await settle(() => document.querySelector('.codex-dashboard') && !document.querySelector('.codex-dashboard-entry'))
  assert.ok(codexRow(other.title) === undefined, 'Disconnected World entries are no longer listed')
  for (const [entry, owner] of [[shared, f.world], [other, otherWorld]]) {
    const canonical = await p.getEntity(entry.id)
    assert.equal(canonical.id, entry.id)
    assert.equal(canonical.bookId, owner.id)
    assert.equal(canonical.worldId, owner.id, 'Changing Book links never localizes or deletes World canonicals')
  }
})

test('World article navigation is durable independently of localStorage and handles a deleted remembered article', async t => {
  const world = await w.createWorld('Durable navigation')
  await addEntry(world.id, 'A first article')
  const last = await addEntry(world.id, 'Z remembered article')
  await p.saveOwnerWorkspaceState(world.id, { lastOpenedCodexEntryId: last.id })
  localStorage.clear()
  await mount(t)
  await openWorldRow(world)
  await settle(() => titleIs(last.title), 'Durable owner state restores the last article')
  await homeViaSidebar()
  await settle(() => document.querySelector('.library-screen'))
  await p.deleteEntityTree(last.id)
  await openWorldRow(world)
  await settle(() => titleIs('A first article'), 'Deleted remembered article falls back within its own World')
})

test('World deletion outside the workspace navigates away without a stale owner', async t => {
  const world = await w.createWorld('Deleted World')
  await mount(t)
  await openWorldRow(world)
  await act(async () => w.deleteWorld(world.id))
  await settle(() => document.querySelector('.library-screen'), 'Deleted World returns to the library')
  assert.ok(!document.querySelector('.book-panel'))
  assert.ok(!editor())
})

async function openWorldRow(world) {
  await libraryTab('Worlds')
  const row = () => [...document.querySelectorAll('.worlds-home-section .arc-resource-row')].find(item => item.querySelector('strong')?.textContent === world.title)
  await settle(row)
  await click(row().querySelector('.arc-resource-row__open'))
  await settle(() => Boolean(document.querySelector('.workspace-screen.world-building')))
}
async function worldTab(label) {
  if (!document.querySelector('.book-panel')) await click(labeledButton('Open World workspace') ?? labeledButton('Open book workspace'))
  await click([...document.querySelectorAll('.book-panel nav button')].find(item => item.textContent.trim() === label))
}

test('World tabs reuse editor tools without a navigation banner and restore each World’s last canonical article', async t => {
  const first = await w.createWorld('First World')
  const second = await w.createWorld('Second World')
  await addEntry(first.id, 'First article')
  const last = await addEntry(first.id, 'Last article')
  const other = await addEntry(second.id, 'Other article')
  await mount(t)
  await openWorldRow(first)
  await worldTab('Codex')
  assert.deepEqual([...document.querySelectorAll('.book-panel nav button span')].map(item => item.textContent), ['World', 'Books', 'Notes', 'Codex', 'Chat'])
  assert.ok(!document.querySelector('[aria-label="World navigation"]'), 'World has no redundant navigation banner')
  assert.ok(!document.getElementById('world-story-unavailable'), 'World editor has no unavailable Story notice')
  assert.ok(!button('Home'), 'Home is available through the sidebar, not duplicated in the editor')
  await click(codexRow(last.title).querySelector('.arc-resource-row__open'))
  await settle(() => titleIs(last.title))
  await setTextarea(editor(), 'Saved before switching Worlds')
  await homeViaSidebar()
  await settle(() => Boolean(document.querySelector('.library-screen')))
  await openWorldRow(second)
  await settle(() => titleIs(other.title) && articleOwner() === 'Second World · No linked Books')
  assert.equal(editor().value, other.content)
  await homeViaSidebar()
  await settle(() => Boolean(document.querySelector('.library-screen')))
  await openWorldRow(first)
  await settle(() => titleIs(last.title) && articleOwner() === 'First World · No linked Books')
  assert.equal(editor().value, 'Saved before switching Worlds')
  await worldTab('Codex')
  await click(labeledButton(`Actions for ${last.title}`))
  assert.ok(!menuItem('Hide in this Book'), 'World does not expose Book hiding')
  assert.ok(!menuItem('Copy to Book'), 'World does not expose current-Book transfer')
})

test('the article-link plus inserts a permanent link that survives rename and exposes backlinks', async t => {
  const world = await w.createWorld('Linked articles')
  const source = await addEntry(world.id, 'Source', [], '')
  const target = await addEntry(world.id, 'Target [north]')
  const markdown = links.articleLink(target.id, target.title)
  await mount(t)
  await openWorldRow(world)
  await worldTab('Codex')
  await click(codexRow(source.title).querySelector('.arc-resource-row__open'))
  await settle(() => titleIs(source.title))
  const card = document.querySelector('.codex-article-links')
  assert.equal(card.open, false)
  await click(card.querySelector('summary'))
  const select = card.querySelector('select[aria-label="Link to article"]')
  const insert = labeledButton('Insert article link')
  assert.equal(insert.disabled, true)
  await act(async () => { select.value = target.id; select.dispatchEvent(new dom.window.Event('change', { bubbles: true })) })
  await click(insert)
  await settle(async () => (await p.getEntity(source.id)).content === markdown, 'The plus inserts and saves the selected article link')
  await act(async () => p.renameEntity(target.id, 'Renamed target'))
  await settle(() => document.querySelector('[aria-label="Linked articles"] button')?.textContent === 'Renamed target')
  const forward = document.querySelector('[aria-label="Linked articles"] button')
  await click(forward)
  await settle(() => titleIs('Renamed target'))
  await click(document.querySelector('.codex-article-links > summary'))
  const backlink = document.querySelector('[aria-label="Article backlinks"] button')
  assert.equal(backlink.textContent, source.title)
  await click(backlink)
  await settle(() => titleIs(source.title))
  assert.equal(editor().value, markdown)
})

const linkPanel = () => document.querySelector('.reference-panel')
const previewLink = async entry => {
  await click(labeledButton(`Preview ${entry.title}`))
  await settle(() => linkPanel()?.getAttribute('aria-label') === entry.title && !button('Open article')?.disabled)
}

function mobileArticle(t) {
  const original = window.matchMedia
  const media = Object.assign(new window.EventTarget(), { matches: true })
  window.matchMedia = query => query === '(max-width: 720px)' ? media : Object.assign(new window.EventTarget(), { matches: false })
  t.after(() => { window.matchMedia = original; document.documentElement.scrollTop = 0 })
  return media
}

test('mobile Links shares the scrolled shortcut, previews a live draft and inserts at the restored selection', async t => {
  mobileArticle(t)
  const previous = globalThis.IntersectionObserver
  t.after(() => {
    if (previous) globalThis.IntersectionObserver = previous
    else delete globalThis.IntersectionObserver
  })
  let moveTrigger
  globalThis.IntersectionObserver = class {
    constructor(callback) { this.callback = callback }
    observe(node) {
      if (node.dataset.tool === 'links') moveTrigger = top => this.callback([{ boundingClientRect: { top } }])
    }
    disconnect() {}
  }
  const world = await w.createWorld('The Salt Reach')
  const quay = await addEntry(world.id, 'Bell Quay')
  const tower = await addEntry(world.id, 'Clock Tower')
  const source = await addEntry(world.id, 'Iona Vale', [], 'The water rose.\n'.repeat(32))
  const backlink = await addEntry(world.id, 'The ferryman', [], links.articleLink(source.id, source.title))
  await p.saveOwnerWorkspaceState(world.id, { lastOpenedCodexEntryId: source.id })
  await mount(t)
  await openWorldRow(world)
  await settle(() => titleIs(source.title) && moveTrigger)
  const original = editor()
  const draft = [source.content, links.articleLink(quay.id, quay.title), links.articleLink(tower.id, tower.title), 'Tides turn.'].join('\n')
  await setTextarea(original, draft)
  original.setSelectionRange(draft.length - 11, draft.length, 'backward')
  document.documentElement.scrollTop = 1250
  const shortcut = () => document.querySelector('.article-links-shortcut')
  const sheet = () => document.querySelector('.article-tool-sheet[open]')
  assert.ok(!shortcut())
  await act(async () => moveTrigger(-1100))
  await click(shortcut())
  assert.equal(sheet().getAttribute('aria-label'), 'Links')
  assert.equal(sheet().id, shortcut().getAttribute('aria-controls'))
  assert.equal(sheet().querySelectorAll('[aria-label="Linked articles"] li').length, 2)
  assert.equal(sheet().querySelector('[aria-label="Article backlinks"] button').textContent, backlink.title)
  assert.equal(sheet().querySelector('.article-dependencies').open, false)
  assert.equal(document.documentElement.scrollTop, 1250)
  await previewLink(tower)
  assert.ok(!sheet(), 'The modal is closed before handing focus to Preview')
  assert.ok(document.activeElement === button('Open article'))
  await click(button('Close'))
  await settle(() => document.activeElement === original && !linkPanel())
  assert.equal(editor().value, draft)
  assert.equal(editor().selectionDirection, 'backward')
  assert.equal(document.documentElement.scrollTop, 1250)
  await click(shortcut())
  const select = sheet().querySelector('select[aria-label="Link to article"]')
  await act(async () => { select.value = backlink.id; select.dispatchEvent(new window.Event('change', { bubbles: true })) })
  await click(button('Add link'))
  assert.ok(!sheet() && editor() === original)
  assert.equal(editor().value, draft.slice(0, -11) + links.articleLink(backlink.id, backlink.title))
  assert.equal((await p.listCodexDependencies(world.id)).length, 0)
  await act(async () => moveTrigger(140))
  assert.ok(!shortcut(), 'The visible title area needs no second opener')
})

test('mobile Details keeps voice drafts across dismissal and resizing and reopens invalid triggers', async t => {
  const media = mobileArticle(t)
  const world = await w.createWorld('The Salt Reach')
  await addEntry(world.id, 'Beacon', ['North Tower'])
  const source = await p.createCodexEntry(world.id, 'Iona Vale', 'Character')
  await p.saveOwnerWorkspaceState(world.id, { lastOpenedCodexEntryId: source.id })
  await mount(t)
  await openWorldRow(world)
  const details = () => document.querySelector('.article-tool-trigger[data-tool="details"]')
  await settle(() => titleIs(source.title) && details())
  const original = editor()
  await click(details())
  const sheet = document.querySelector('.article-tool-sheet[open]')
  assert.equal(sheet.querySelector('.article-triggers').open, false)
  await click(sheet.querySelector('.voice-profile > summary'))
  const voice = () => document.querySelector('textarea[aria-label="Speaking style"]')
  await setTextarea(voice(), 'Short sentences')
  await click(labeledButton('Close details'))
  assert.equal(sheet.open, false)
  await click(details())
  assert.equal(voice().value, 'Short sentences')
  await click(sheet.querySelector('.article-triggers > summary'))
  await setTextarea(triggerInput(), 'North Tower')
  await settle(() => sheet.querySelector('[role="alert"]')?.textContent.includes('Beacon'))
  await click(labeledButton('Close details'))
  await click(button('Fix triggers'))
  assert.ok(sheet.open && document.activeElement === triggerInput())
  assert.equal(triggerInput().value, 'North Tower')
  await act(async () => { media.matches = false; media.dispatchEvent(new window.Event('change')) })
  assert.ok(!document.querySelector('.article-tool-sheet'))
  assert.equal(document.querySelector('.codex-article-details').open, false)
  assert.equal(voice().value, 'Short sentences')
  assert.equal(triggerInput().value, 'North Tower')
  assert.ok(editor() === original)
})

test('linked preview keeps the live editor and preference, then returns a backward selection after rename', async t => {
  const world = await w.createWorld('The Salt Reach')
  const place = await addEntry(world.id, 'Bell Quay', [], 'The bell above the pier.')
  const source = await addEntry(world.id, 'Iona Vale', [], 'Iona keeps the tide clock.')
  await p.saveOwnerWorkspaceState(world.id, { lastOpenedCodexEntryId: source.id })
  await mount(t)
  await openWorldRow(world)
  await settle(() => titleIs(source.title))
  const original = editor()
  const draft = `Iona keeps the tide clock at ${links.articleLink(place.id, place.title)}.`
  await setTextarea(original, draft)
  original.setSelectionRange(15, 25, 'backward')
  await click(document.querySelector('.codex-article-links > summary'))
  document.documentElement.scrollTop = 275
  await previewLink(place)
  assert.match(linkPanel().textContent, /bell above the pier/)
  assert.ok(editor() === original, 'Preview retains the same editor')
  assert.equal((await p.getOwnerWorkspaceState(world.id)).lastOpenedCodexEntryId, source.id)
  assert.ok(document.activeElement === button('Open article'), 'Keyboard focus enters the preview')
  document.documentElement.scrollTop = 10
  await act(async () => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  await settle(() => !linkPanel() && document.activeElement === original)
  assert.equal(original.value, draft)
  assert.equal(document.documentElement.scrollTop, 275)
  assert.equal(original.selectionDirection, 'backward')

  await previewLink(place)
  await act(async () => p.renameEntity(place.id, 'The Old Quay'))
  await settle(() => linkPanel()?.getAttribute('aria-label') === 'The Old Quay')
  await click(button('Open article'))
  await settle(() => titleIs('The Old Quay') && button('Back to Iona Vale'))
  assert.equal(document.documentElement.scrollTop, 0)
  assert.equal((await p.getEntity(source.id)).content, draft)
  assert.equal((await p.listCodexDependencies(world.id)).length, 0)
  assert.deepEqual((await p.getEntity(source.id)).autoIncludeTriggers, [])
  await click(document.querySelector('.codex-article-links > summary'))
  await previewLink(source)
  await click(button('Close'))
  await settle(() => !linkPanel() && document.activeElement === editor())
  await act(async () => p.renameEntity(source.id, 'Keeper Iona'))
  await settle(() => button('Back to Keeper Iona'))
  await click(button('Back to Keeper Iona'))
  await settle(() => titleIs('Keeper Iona') && document.activeElement === editor())
  assert.equal(editor().value, draft)
  assert.deepEqual([editor().selectionStart, editor().selectionEnd, editor().selectionDirection], [15, 25, 'backward'])
  assert.equal(document.documentElement.scrollTop, 275)
  assert.equal((await p.getOwnerWorkspaceState(world.id)).lastOpenedCodexEntryId, source.id)
  await openEntry({ ...place, title: 'The Old Quay' })
  assert.equal(document.documentElement.scrollTop, 0, 'Ordinary opening still starts at the title')
  assert.ok(!document.querySelector('.codex-article-back'))
})

test('a linked preview restores a pinned reference and the latest direct link wins', async t => {
  const world = await w.createWorld('Connected lore')
  const first = await addEntry(world.id, 'Bell Quay')
  const last = await addEntry(world.id, 'Clock Tower')
  const source = await addEntry(world.id, 'A keeper', [], [first, last].map(item => links.articleLink(item.id, item.title)).join(' '))
  await mount(t)
  await openWorldRow(world)
  await settle(() => titleIs(source.title))
  await worldTab('Codex')
  await click(labeledButton('Actions for Bell Quay'))
  await click(menuItem('Preview'))
  await settle(() => labeledButton('Pin reference'))
  await click(labeledButton('Pin reference'))
  await click(document.querySelector('.codex-article-links > summary'))
  await previewLink(last)
  await click(button('Close'))
  await settle(() => linkPanel()?.getAttribute('aria-label') === first.title && document.activeElement === editor())
  assert.ok(document.querySelector('.reference-panel--pinned'))
  await click(labeledButton('Close reference'))

  const draft = source.content + ' An edit before both taps.'
  await setTextarea(editor(), draft)
  await act(async () => {
    editor().openInline(first.id)
    editor().openInline(last.id)
  })
  await settle(() => titleIs(last.title))
  assert.equal((await p.getOwnerWorkspaceState(world.id)).lastOpenedCodexEntryId, last.id)
  await click(button('Back to A keeper'))
  await settle(() => titleIs(source.title) && editor()?.value === draft)
})

test('a later preview wins, a deleted link cannot open, and another World gets no return action', async t => {
  const world = await w.createWorld('First harbour')
  const other = await w.createWorld('Second harbour')
  const stranger = await addEntry(other.id, 'Another keeper')
  const a = await addEntry(world.id, 'Bell Quay')
  const b = await addEntry(world.id, 'Clock Tower')
  const source = await addEntry(world.id, 'A keeper', [], [a, b].map(item => links.articleLink(item.id, item.title)).join(' '))
  await mount(t)
  await openWorldRow(world)
  await settle(() => titleIs(source.title))
  await click(document.querySelector('.codex-article-links > summary'))

  // Hold only the first completed preview, outside its read transaction.
  const gate = Promise.withResolvers(), original = db.transaction
  t.after(() => gate.resolve())
  let held = false
  t.mock.method(db, 'transaction', function (...args) {
    const result = original.apply(this, args)
    if (args[0] !== 'r' || held) return result
    return result.then(async value => {
      if (value?.entryId === a.id) { held = true; await gate.promise }
      return value
    })
  })
  await click(labeledButton('Preview Bell Quay'))
  await settle(() => held)
  await previewLink(b)
  await act(async () => gate.resolve())
  await storageBarrier()
  assert.equal(linkPanel()?.getAttribute('aria-label'), b.title)
  await click(labeledButton('Pin reference'))
  assert.ok(document.querySelector('.writing-surfaces.is-pinned .reference-panel'))
  await act(async () => p.deleteEntityTree(b.id))
  await settle(() => linkPanel()?.getAttribute('aria-label') === 'Unavailable article')
  assert.equal(button('Open article').disabled, true)
  assert.ok(!linkPanel().textContent.includes(b.content))
  await click(button('Close'))
  await previewLink(a)
  // Another tab can remove a target without a local change notification.
  await db.table('entities').delete(a.id)
  await click(button('Open article'))
  await settle(() => !linkPanel() && !labeledButton('Preview Bell Quay'))
  assert.equal(titleIs(source.title), true)
  assert.equal(document.querySelectorAll('[aria-label="Linked articles"] button:disabled').length, 2)
  await act(async () => db.table('entities').put(a))
  await settle(() => labeledButton('Preview Bell Quay'))
  await click(document.querySelector('[aria-label="Linked articles"] button'))
  await settle(() => button('Back to A keeper'))
  await homeViaSidebar()
  await openWorldRow(other)
  await settle(() => titleIs(stranger.title))
  assert.ok(!linkPanel() && !document.querySelector('.codex-article-back'))
})

test('shared articles in a Book cannot expose a private target, backlink or inline destination', async t => {
  const f = await fixture()
  const shared = await addEntry(f.world.id, 'Shared place')
  const local = await addEntry(f.book.id, 'Secret keeper', [], links.articleLink(shared.id, shared.title))
  await p.saveDocumentContent(shared.id, links.articleLink(local.id, 'Unknown'))
  await p.createCodexDependency(f.book.id, local.id, shared.id)
  await mount(t)
  await openBook(f.book)
  await openEntry(shared)
  await click(document.querySelector('.codex-article-links > summary'))
  assert.ok(!document.querySelector('.codex-article-links').textContent.includes(local.title))
  assert.equal(document.querySelector('[aria-label="Linked articles"] button:disabled')?.textContent, 'Unavailable article')
  await act(async () => editor().openInline(local.id))
  assert.equal(titleIs(shared.title), true)
  assert.ok(!linkPanel())
  await openEntry(local)
  await click(document.querySelector('.codex-article-links > summary'))
  await previewLink(shared)
  await click(button('Open article'))
  await settle(() => titleIs(shared.title) && button('Back to previous article'))
  assert.ok(!document.querySelector('.story-editor').textContent.includes(local.title))
  await click(button('Back to previous article'))
  await settle(() => titleIs(local.title))
})

test('failed article autosave keeps focus and offers one retry for the latest editable draft', async t => {
  const { world } = await fixture({ books: 0 })
  const article = await addEntry(world.id, 'Iona Vale')
  await mount(t)
  await openWorldRow(world)
  await settle(() => editor()?.value === article.content)
  const field = editor()
  const writes = []
  let blocked = true
  const updates = db.table('entities').hook('updating')
  const intercept = (changes, id) => {
    if (id !== article.id || !('content' in changes)) return
    writes.push(changes.content)
    if (blocked) throw new Error('Injected article write failure')
  }
  updates.subscribe(intercept)
  t.after(() => updates.unsubscribe(intercept))
  const canUnload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
  const draft = 'Iona keeps the tide clock.'
  assert.ok(!button('Retry save') && !button('Recover draft'))
  await setTextarea(field, draft)
  await settle(() => button('Retry save'), 'Debounced autosave reports the storage failure')
  assert.ok(document.activeElement === field, 'The alert does not steal focus')
  assert.equal(canUnload(), false)
  const retry = button('Retry save')
  await click(retry)
  await settle(() => writes.length === 2 && !retry.disabled)
  assert.equal((await p.getEntity(article.id)).content, article.content)
  const edited = draft + ' Wind.'
  await setTextarea(field, edited)
  assert.ok(button('Retry save') === retry, 'Typing leaves the action in place')
  field.setSelectionRange(15, 25, 'backward')
  await recoverDraft(document, edited)
  field.setSelectionRange(0, 0)
  await click(button('Close draft recovery'))
  await settle(() => document.activeElement === field && field.selectionStart === 15 && field.selectionEnd === 25)
  assert.equal(field.selectionDirection, 'backward')
  assert.ok(editor() === field, 'Recovery keeps the same editor mounted')

  blocked = false
  const pause = pauseNextDocumentWrite(t)
  try {
    await act(async () => { retry.click(); retry.click() })
    await settle(pause.entered)
    assert.equal(retry.disabled, true)
    await lifecycleSave()
    assert.equal(canUnload(), false)
    await setTextarea(field, edited + ' Waves.')
  } finally { await act(async () => pause.release()) }
  await settle(() => document.querySelector('.save-state.saved'))
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 850)) })
  assert.deepEqual(writes, [draft, draft, edited, edited + ' Waves.'], 'No duplicate retry, lifecycle or late debounce write')
  assert.equal((await p.getEntity(article.id)).content, edited + ' Waves.')
  assert.equal(canUnload(), true)
  assert.ok(!button('Retry save') && !button('Recover draft'))
  await homeViaSidebar()
  await openWorldRow(world)
  await settle(() => editor()?.value === edited + ' Waves.')
})

test('retry after a snapshot failure finishes history without rewriting the committed article', async t => {
  const { world } = await fixture({ books: 0 })
  const article = await addEntry(world.id, 'Bell Quay')
  await mount(t)
  await openWorldRow(world)
  await settle(() => editor()?.value === article.content)
  const snapshots = db.table('snapshots').hook('creating')
  const fail = () => { throw new Error('Injected snapshot failure') }
  snapshots.subscribe(fail)
  t.after(() => snapshots.unsubscribe(fail))
  const draft = 'Three ferries leave at dawn.'
  await setTextarea(editor(), draft)
  await lifecycleSave()
  await settle(() => button('Retry save'))
  const committed = await p.getEntity(article.id)
  assert.equal(committed.content, draft)
  snapshots.unsubscribe(fail)
  await click(button('Retry save'))
  await settle(() => document.querySelector('.save-state.saved'))
  assert.equal((await p.getEntity(article.id)).updatedAt, committed.updatedAt)
  assert.equal((await p.listSnapshots(article.id))[0]?.content, draft)
})

test('failed save blocks article links and World-to-Book navigation, and retry preserves the dirty text', async t => {
  const f = await fixture()
  const source = await addEntry(f.world.id, 'A linked source')
  const target = await addEntry(f.world.id, 'Z link target')
  await p.saveDocumentContent(source.id, links.articleLink(target.id, target.title))
  await mount(t)
  await openWorldRow(f.world)
  await settle(() => titleIs(source.title))
  const table = db.table('entities')
  const rejectSave = (changes, key) => { if (key === source.id && 'content' in changes) throw new Error('Injected article save failure') }
  table.hook('updating').subscribe(rejectSave)
  t.after(() => table.hook('updating').unsubscribe(rejectSave))
  const dirty = `${links.articleLink(target.id, target.title)}\nUnsaved World prose`
  await setTextarea(editor(), dirty)
  await click(document.querySelector('.codex-article-links > summary'))
  await previewLink(target)
  await click(button('Open article'))
  await settle(() => document.querySelector('.save-state')?.textContent.includes('Save failed') && document.querySelector('.arc-toast--fixed'))
  assert.ok(document.activeElement === editor(), 'Blocked navigation returns focus to the retained draft')
  assert.ok(button('Retry save')?.closest('.floating-controls'), 'Retry is available directly in the header')
  assert.ok(button('Recover draft')?.closest('.floating-controls'))
  assert.match(document.querySelector('.arc-toast--fixed').textContent, /before switching documents/)
  assert.ok(!document.querySelector('.article-save-issue'), 'A failed write adds no block above the article')
  assert.equal(document.querySelector('.codex-article-details').open, false)
  assert.equal(titleIs(source.title), true)
  assert.equal(editor().value, dirty)
  assert.equal((await p.getEntity(source.id)).content.includes('Unsaved World prose'), false)
  await worldTab('Books')
  await settle(() => document.querySelector('[aria-label="Linked Books"] .arc-resource-row__open'))
  await click(document.querySelector('[aria-label="Linked Books"] .arc-resource-row__open'))
  await settle(() => document.body.textContent.includes('Fix the save problem before switching books.'))
  assert.equal(editor().getAttribute('data-book-id'), f.world.id)
  assert.equal(editor().value, dirty)
  table.hook('updating').unsubscribe(rejectSave)
  await click(document.querySelector('[aria-label="Linked articles"] button'))
  await settle(() => titleIs(target.title))
  assert.equal((await p.getEntity(source.id)).content, dirty)
  assert.equal((await p.getOwnerWorkspaceState(f.world.id)).lastOpenedCodexEntryId, target.id)
  const rejectReturn = (changes, key) => { if (key === target.id && 'content' in changes) throw new Error('Rejected return') }
  table.hook('updating').subscribe(rejectReturn)
  t.after(() => table.hook('updating').unsubscribe(rejectReturn))
  await setTextarea(editor(), 'Dirty destination')
  await click(button('Back to A linked source'))
  await settle(() => button('Retry save'))
  assert.equal(editor().value, 'Dirty destination')
  assert.equal(titleIs(target.title), true)
  table.hook('updating').unsubscribe(rejectReturn)
  await click(button('Retry save'))
  await settle(() => !button('Retry save'))
  assert.ok(!document.querySelector('.arc-toast--fixed'), 'Recovery clears the stale navigation warning quietly')
  await click(button('Back to A linked source'))
  await settle(() => titleIs(source.title))
  assert.equal((await p.getEntity(target.id)).content, 'Dirty destination')
})

async function uploadArchive(label, file) {
  const input = document.querySelector(`input[aria-label="${label}"]`)
  assert.ok(input)
  Object.defineProperty(input, 'files', { configurable: true, value: [file] })
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
}

test('library archive import opens its canonical World and later Book restore resolves pending references', async t => {
  const f = await fixture({ linked: false })
  const article = await addEntry(f.world.id, 'Imported canonical article', [], 'Archive body')
  const worldData = await worldArchive.readWorldArchive(f.world.id)
  worldData.bookReferences = [f.book.id]
  const worldFile = worldArchive.encodeWorldArchive(worldData)
  const canonicalBookData = await p.readBookArchive(f.book.id)
  const bookFile = bookArchive.encodeBookArchive(canonicalBookData)
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) if (table.name !== 'meta') await table.clear()
  })
  const root = await mount(t)
  await libraryTab('Worlds')
  await uploadArchive('Import World archive', worldFile)
  await settle(() => titleIs(article.title) && editor()?.getAttribute('data-history-key') === `${f.world.id}:${article.id}`, 'World archive imports without an existing owner and opens its canonical article')
  assert.equal((await p.listBooks()).length, 0, 'Pending reference never creates a phantom Book')
  await homeViaSidebar()
  await settle(() => document.querySelector('.library-screen'))
  await libraryTab('Books')
  await uploadArchive('Import book backup file', bookFile)
  await settle(async () => Boolean(document.querySelector('.scene-title')) && (await p.listBooks()).length === 1)
  const copiedBook = (await p.listBooks())[0]
  assert.notEqual(copiedBook.id, f.book.id, 'Book backup preserves its existing new-copy identity contract')
  assert.ok(!copiedBook.worldId, 'An independent backup copy must not consume the canonical pending reference')
  assert.equal(await p.getEntity(f.book.id), undefined)
  // A canonical identity becomes available through restoration/sync, unlike a
  // detached backup copy. Opening it reconciles the pending reference.
  const canonicalRoot = canonicalBookData.entities.find(row => row.id === f.book.id)
  canonicalRoot.title = 'Restored canonical Book'
  await settle(() => editor()?.getAttribute('data-book-id') === copiedBook.id, 'Imported backup finishes opening its Book workspace')
  await homeViaWorldBuilding()
  // Raw restoration models a canonical archive becoming available while this
  // client is closed. Reload so the library discovers it through startup reads.
  await act(async () => root.unmount())
  await p.writeBookArchive(canonicalBookData)
  await mount(t)
  await openBook(canonicalRoot)
  await settle(async () => (await p.getEntity(f.book.id))?.worldId === f.world.id, 'Canonical Book availability reconciles the pending World reference before opening')
  assert.equal((await w.listBookCodexEntries(f.book.id))[0].id, article.id)
})

test('empty World library offers creation, archive import, cloud setup and pending recovery without a Book', async t => {
  const removed = await w.createWorld('Removed')
  await worldArchive.deleteWorldWithTombstone(removed.id)
  const stateKey = `world-sync:state:${removed.id}`
  t.after(async () => db.table('meta').bulkDelete([stateKey, `world-archive:tombstone:${removed.id}`]))
  await db.table('meta').put({ key: stateKey, value: { worldId: removed.id, status: 'error', message: 'Offline deletion' } })
  await mount(t)
  await libraryTab('Worlds')
  await settle(() => document.querySelector('.world-library-empty') && document.querySelector('[aria-label="Deleted Worlds cloud sync"] summary'))
  assert.match(document.body.textContent, /Books are optional/)
  assert.doesNotMatch(document.body.textContent, /Select a World/)
  assert.ok(document.querySelector('.world-library-import').open)
  assert.ok(button('Set up cloud sync'))
  assert.ok(document.querySelector('input[aria-label="Import World archive"]'))
  await click(document.querySelector('[aria-label="Deleted Worlds cloud sync"] summary'))
  await settle(() => button('Retry sync'))
  assert.equal(button('Retry sync').disabled, true)
  assert.ok(button('Disconnect'))
  await click(button('New World'))
  await settle(() => document.querySelector('.workspace-screen.world-building'))
  assert.equal((await w.listWorlds()).length, 1)
  assert.equal((await p.listBooks()).length, 0)
})

test('Library keeps two World resumes and Continue writing independent across reload with many Books', async t => {
  const { book, scene } = await fixture({ books: 12, linked: false })
  const first = await w.createWorld('North')
  const second = await w.createWorld('South')
  await addEntry(first.id, 'A first article')
  const quay = await addEntry(first.id, 'Bell Quay')
  const clock = await addEntry(second.id, 'Tide Clock')
  await p.saveOwnerWorkspaceState(first.id, { lastOpenedCodexEntryId: quay.id })
  await p.saveOwnerWorkspaceState(second.id, { lastOpenedCodexEntryId: clock.id })
  await p.saveDocumentContent(scene.id, 'Last scene text')
  const root = await mount(t)
  assert.equal(document.querySelectorAll('.library-book').length, 12)
  assert.ok(document.querySelector('.library-navigation').compareDocumentPosition(document.querySelector('.library-grid')) & Node.DOCUMENT_POSITION_FOLLOWING)
  await openBook(book)
  await homeViaSidebar()
  await act(async () => root.unmount())
  await mount(t)
  await settle(() => document.querySelector('.continue-writing'))
  const booksTab = document.querySelector('#books-tab')
  await act(async () => booksTab.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })))
  await settle(() => document.activeElement?.id === 'worlds-tab' && document.querySelectorAll('.world-library-resume').length === 2)
  assert.deepEqual([...document.querySelectorAll('.world-library-resume')].map(item => item.textContent), ['Continue with Bell Quay', 'Continue with Tide Clock'])
  for (const [world, target] of [[first, quay], [second, clock]]) {
    await openWorldRow(world)
    await settle(() => titleIs(target.title))
    assert.equal(editor().value, target.content)
    await homeViaSidebar()
    assert.equal(document.querySelector('#worlds-tab').getAttribute('aria-selected'), 'true')
  }
  await libraryTab('Books')
  await settle(() => document.querySelector('.continue-writing'))
  await click(document.querySelector('.continue-writing'))
  await settle(() => editor()?.getAttribute('data-book-id') === book.id && document.activeElement === editor(), 'Continue writing focuses the saved scene')
  assert.equal(editor().value, 'Last scene text')
})

test('a foreign last article shows no cue and falls back to this World’s own article', async t => {
  const owner = await w.createWorld('Local World')
  const other = await w.createWorld('Other World')
  const local = await addEntry(owner.id, 'Local article')
  const foreign = await addEntry(other.id, 'Private article')
  await p.saveOwnerWorkspaceState(owner.id, { lastOpenedCodexEntryId: local.id })
  await db.table('entities').update(`settings-workspace-${owner.id}`, { value: { lastOpenedCodexEntryId: foreign.id } })
  await mount(t)
  await libraryTab('Worlds')
  await settle(() => document.querySelectorAll('.worlds-home-section .arc-resource-row').length === 2)
  assert.ok(!document.querySelector('.world-library-resume'))
  assert.doesNotMatch(document.body.textContent, /Private article/)
  await openWorldRow(owner)
  await settle(() => titleIs(local.title))
  assert.equal(editor().value, local.content)
})

test('standalone Last article survives World to Book to World without Book labels', async t => {
  const f = await fixture()
  await addEntry(f.world.id, 'A article')
  const last = await addEntry(f.world.id, 'Last article')
  await mount(t)
  await openWorldRow(f.world)
  await worldTab('Codex')
  await click(codexRow(last.title).querySelector('.arc-resource-row__open'))
  await settle(() => titleIs(last.title))
  assert.ok(labeledButton('Open World workspace'))
  assert.ok(labeledButton('Open current World settings'))
  assert.ok(!labeledButton('Open book workspace'))
  assert.ok(!labeledButton('Open current book settings'))
  assert.equal(document.body.textContent.includes('Open Book Workspace'), false)
  await worldTab('Books')
  await settle(() => document.querySelector('[aria-label="Linked Books"] .arc-resource-row__open'))
  await click(document.querySelector('[aria-label="Linked Books"] .arc-resource-row__open'))
  await settle(() => editor()?.getAttribute('data-book-id') === f.book.id)
  await homeViaWorldBuilding()
  await openWorldRow(f.world)
  await settle(() => titleIs(last.title))
  assert.equal((await p.getOwnerWorkspaceState(f.world.id)).lastOpenedCodexEntryId, last.id)
})

test('blank World articles expose the body first and only offer compatible templates', async t => {
  const world = await w.createWorld('The Salt Reach')
  const character = await p.createCodexEntry(world.id, 'Iona Vale', 'Character')
  const place = await p.createCodexEntry(world.id, 'Bell Quay', 'Place')
  const note = await p.createNote(world.id, 'Harbour guide')
  await p.saveDocumentContent(note.id, '## Landmarks')
  const { setNoteTemplateOptions } = await moduleAt('features/codex/codex-templates')
  await setNoteTemplateOptions(world.id, note.id, { useAsCodexTemplate: true, compatibleLoreTypeIds: [place.typeId] })
  await mount(t)
  await openWorldRow(world)
  await openEntry(place)
  await settle(() => document.querySelector('.codex-templates select')?.options.length === 2)
  const picker = document.querySelector('.codex-templates')
  assert.equal(picker.open, false)
  await click(picker.querySelector('summary'))
  assert.equal(picker.querySelector('select').options[1].textContent, note.title)
  assert.match(picker.textContent, /Note in World “The Salt Reach” into this article/)
  assert.doesNotMatch(picker.textContent, /this book|shared article/i)
  await openEntry(character)
  await settle(() => document.querySelector('.codex-article-context select')?.value === character.typeId)
  assert.ok(!document.querySelector('.codex-templates'), 'No empty picker on a Character')
  await settle(() => articleOwner() === 'The Salt Reach · No linked Books')
  assert.ok(document.querySelector('.codex-article-details .voice-profile'))
  assert.ok(document.querySelector('.codex-article-details .visual-references'))
  assert.ok(document.querySelector('.codex-article-links .codex-dependencies-metadata'))
  assert.equal(document.querySelector('.codex-article-links').open, false)
  assert.equal(document.querySelector('.codex-article-details').open, false)
  assert.equal(editor().readOnly, false)
  const fields = [...document.querySelectorAll('.story-editor textarea')].filter(field => !field.closest('details:not([open])'))
  assert.ok(fields[0] === editor(), 'The first exposed writing field is the Markdown editor')
})

const articleTitle = () => document.querySelector('input[aria-label="Codex entry name"]')
async function fillInput(input, value) {
  await act(async () => {
    input.focus()
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function press(input, key, isComposing = false) {
  await act(async () => { input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, isComposing, bubbles: true })) })
}
async function chooseArticleType(name, twice = false) {
  const option = () => [...document.querySelectorAll('dialog[open] button')].find(item => item.textContent === name)
  await settle(option, `Picker offers ${name}`)
  const choice = option()
  await act(async () => { choice.click(); if (twice) choice.click() })
}

test('empty World keeps a failed name for retry and cancelling the type picker leaves no stub', async t => {
  const world = await w.createWorld()
  await mount(t)
  await openWorldRow(world)
  const input = document.querySelector('.world-start input')
  assert.ok(input && !document.querySelector('.book-panel'))
  assert.match(document.body.textContent, /Books are optional/)
  assert.doesNotMatch(document.body.textContent, /No document selected|Open World Workspace|Clear search and filters/)
  assert.ok(button('Notes') && button('Chat'))
  await fillInput(input, 'Abandoned')
  await press(input, 'Escape')
  assert.equal(input.value, '')
  await fillInput(input, 'The Salt Reach')
  await press(input, 'Enter', true)
  assert.equal((await w.getWorld(world.id)).title, 'Untitled World')

  // A concurrent rename must not silently rebase the local edit.
  await act(async () => { await w.renameWorld(world.id, 'Another title') })
  await act(async () => { input.blur(); button('Create first article').click() })
  await settle(() => button('Retry') && !button('Retry').disabled && document.body.textContent.includes('Another title'))
  assert.match(document.body.textContent, /This World changed/)
  assert.equal(input.value, 'The Salt Reach')
  assert.ok(!document.querySelector('dialog[open]'))
  assert.equal((await w.getWorld(world.id)).title, 'Another title')
  await worldTab('Codex')
  await click(button('New'))
  await settle(() => !document.querySelector('.book-panel'))
  assert.ok(!document.querySelector('dialog[open]'), 'New cannot bypass a failed name save')
  assert.equal(input.value, 'The Salt Reach')
  await click(button('Retry'))
  await settle(async () => !button('Retry') && input.value === 'The Salt Reach' && (await w.getWorld(world.id)).title === 'The Salt Reach')
  await fillInput(input, 'Salt Reach')
  await press(input, 'Enter')
  await settle(async () => input.getAttribute('aria-busy') === 'false' && (await w.getWorld(world.id)).title === 'Salt Reach')
  assert.ok(document.activeElement === button('Create first article'), 'Enter advances without a duplicate blur save')
  await click(button('Create first article'))
  await settle(() => labeledButton('Close article type'))
  await click(labeledButton('Close article type'))
  assert.equal((await w.listWorldEntries(world.id)).length, 0)
  assert.ok(!document.querySelector('dialog[open]'))
})

test('one Place opens for naming, keeps failed edits and resumes the saved prose without focus', async t => {
  const world = await w.createWorld()
  await mount(t)
  await openWorldRow(world)
  const name = document.querySelector('.world-start input')
  await fillInput(name, ' The Salt Reach ')
  await act(async () => { name.blur(); button('Create first article').click() })
  await chooseArticleType('Place', true)
  await settle(() => articleTitle() && document.activeElement === articleTitle())
  assert.equal(articleTitle().selectionEnd, articleTitle().value.length)
  assert.equal(articleTitle().selectionStart, 0)
  const entries = await w.listWorldEntries(world.id)
  assert.equal(entries.length, 1)
  const [place] = entries
  assert.equal(place.category, 'Place')
  assert.equal(place.typeId, 'lore-place')
  assert.equal(place.bookId, world.id)
  assert.equal(place.worldId, world.id)
  const input = articleTitle()
  await fillInput(input, 'Bell Quay')
  await press(input, 'Enter', true)
  assert.equal((await p.getEntity(place.id)).title, 'Untitled Entry')
  const reject = (changes, id) => { if (id === place.id && 'title' in changes) throw new Error('Cannot save title') }
  const hook = db.table('entities').hook('updating')
  hook.subscribe(reject)
  t.after(() => hook.unsubscribe(reject))
  await press(input, 'Enter')
  await settle(() => document.getElementById('codex-title-error')?.textContent === 'Cannot save title')
  assert.equal(input.value, 'Bell Quay')
  assert.ok(document.activeElement === input, 'Failed Enter stays on the title')
  hook.unsubscribe(reject)
  await press(input, 'Enter')
  await settle(() => titleIs('Bell Quay') && document.activeElement === editor(), 'Successful Enter moves to prose')
  await setTextarea(editor(), 'Iona keeps the tide clock at Bell Quay.')
  await homeViaSidebar()
  const saved = await w.getWorld(world.id)
  assert.equal(saved.title, 'The Salt Reach')
  await openWorldRow(saved)
  await settle(() => titleIs('Bell Quay'))
  assert.equal(editor().value, 'Iona keeps the tide clock at Bell Quay.')
  assert.ok(!articleTitle() && document.activeElement !== editor() && !button('Create first article'))
  assert.deepEqual((await p.getEntity(place.id)).autoIncludeTriggers, [])
  assert.equal((await p.listBooks()).length, 0)
})

test('World New keeps the current article when its prose cannot be saved', async t => {
  const world = await w.createWorld()
  const source = await addEntry(world.id, 'Iona Vale')
  await mount(t)
  await openWorldRow(world)
  const hook = db.table('entities').hook('updating')
  const reject = (changes, id) => { if (id === source.id && 'content' in changes) throw new Error('Storage full') }
  hook.subscribe(reject)
  t.after(() => hook.unsubscribe(reject))
  await setTextarea(editor(), 'Unsaved sentence')
  await worldTab('Codex')
  await click(button('New'))
  await chooseArticleType('Place')
  await settle(() => document.body.textContent.includes('Save the current document before changing shared lore.'))
  assert.equal(editor().value, 'Unsaved sentence')
  assert.equal((await w.listWorldEntries(world.id)).length, 1)
  hook.unsubscribe(reject)
  await click(button('New'))
  await chooseArticleType('Place')
  await settle(() => articleTitle() && document.activeElement === articleTitle())
  assert.equal((await p.getEntity(source.id)).content, 'Unsaved sentence')
  assert.equal((await w.listWorldEntries(world.id)).length, 2)
})

test('archive-only World opens the existing archive recovery instead of first use', async t => {
  const world = await w.createWorld()
  const archived = await addEntry(world.id, 'Lost island')
  await p.archiveCodexEntry(archived.id)
  await mount(t)
  await openWorldRow(world)
  await settle(() => button('View archive'))
  assert.ok(!button('Create first article'))
  await click(button('View archive'))
  await settle(() => codexRow(archived.title))
  await fillInput(document.querySelector('input[aria-label="Search Codex"]'), 'absent')
  await settle(() => button('Clear search and filters'))
  await click(button('Clear search and filters'))
  await settle(() => codexRow(archived.title))
})

test('creation opens the new canonical article and Note even when mutation events supersede the list refresh', async t => {
  const world = await w.createWorld('Creation race')
  await mount(t)
  await openWorldRow(world)
  assert.doesNotMatch(document.querySelector('.story-editor').textContent, /Outline/)
  assert.ok(labeledButton('Open World workspace'))
  await click(button('Create first article'))
  await chooseArticleType('Character')
  await settle(async () => (await w.listWorldEntries(world.id)).length === 1, 'Article is persisted')
  const [article] = await w.listWorldEntries(world.id)
  await settle(() => editor()?.getAttribute('data-history-key') === `${world.id}:${article.id}`, 'Persisted article is also opened')
  assert.deepEqual(article.autoIncludeTriggers, [])
  assert.equal(triggerInput().value, '')
  assert.equal(document.querySelector('[aria-label="Suggested automatic triggers"]'), null)
  await worldTab('Notes')
  await click([...document.querySelectorAll('.notes-panel button')].find(item => item.textContent.trim() === 'New'))
  await settle(async () => (await p.listEntitiesByBook(world.id, 'note')).length === 1, 'Note is persisted')
  const [note] = await p.listEntitiesByBook(world.id, 'note')
  await settle(() => editor()?.getAttribute('data-history-key') === `${world.id}:${note.id}`, 'Persisted Note is also opened')
})

test('a refresh which read A cannot replace B after a newer edit and navigation save', async t => {
  const world = await w.createWorld('Refresh race')
  const article = await addEntry(world.id, 'Race article', [], 'A')
  await mount(t)
  await openWorldRow(world)
  await settle(() => editor()?.value === 'A')
  const table = db.table('entities'), originalGet = table.get
  let release, captured = false
  const gate = new Promise(resolve => { release = resolve })
  table.get = async function (id) {
    const result = await originalGet.call(this, id)
    if (id === article.id && !captured) {
      captured = true
      table.get = originalGet
      await gate
    }
    return result
  }
  t.after(() => { table.get = originalGet; release() })
  await act(async () => window.dispatchEvent(new Event('focus')))
  await settle(() => captured, 'Refresh reads the old canonical body')
  await setTextarea(editor(), 'B')
  await worldTab('Books')
  await settle(() => button('New Book in this World') && !button('New Book in this World').disabled)
  await click(button('New Book in this World'))
  await settle(async () => (await p.getEntity(article.id)).content === 'B' && (await p.listBooks()).length === 1 && !button('New Book in this World').disabled, 'Required save makes B durable and clears dirty state')
  await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 100)) })
  assert.equal(editor().value, 'B', 'Obsolete refresh never replaces the saved editor body')
  assert.equal((await p.getEntity(article.id)).content, 'B')
})

test('empty World creates articles, Notes and a summary through the shared editor without creating a Book', async t => {
  const world = await w.createWorld()
  const { createLoreType } = await moduleAt('features/codex/lore-types-service')
  const type = await createLoreType(world.id, 'Seafaring guild')
  await mount(t)
  await openWorldRow(world)
  await click(button('Create first article'))
  await chooseArticleType('Character')
  await settle(() => articleTitle() && document.activeElement === articleTitle())
  assert.equal((await w.getWorld(world.id)).title, 'Untitled World')
  await press(articleTitle(), 'Enter')
  await settle(() => titleIs('Untitled Entry') && document.activeElement === editor())
  const [first] = await w.listWorldEntries(world.id)
  assert.equal(first.worldId, world.id)
  await setTextarea(editor(), 'First canonical article body')
  await worldTab('Codex')
  await click([...document.querySelectorAll('.codex-dashboard button')].find(item => item.textContent.trim() === 'New'))
  await chooseArticleType(type.name)
  await settle(() => articleTitle() && document.activeElement === articleTitle())
  assert.equal((await w.listWorldEntries(world.id)).length, 2)
  assert.notEqual(editor().getAttribute('data-history-key'), `${world.id}:${first.id}`)
  assert.equal((await p.getEntity(first.id)).content, 'First canonical article body')
  const second = (await w.listWorldEntries(world.id)).find(item => item.id !== first.id)
  assert.equal(second.typeId, type.id)
  assert.equal(second.category, type.name)
  assert.equal(second.worldId, world.id)
  await fillInput(articleTitle(), 'Discard this title')
  await press(articleTitle(), 'Escape')
  assert.equal(titleIs(second.title), true)
  await setTextarea(editor(), 'Second canonical article body')
  await click(document.querySelector('.document-titlebar button[title^="No summary"]'))
  await settle(async () => (await p.listEntitiesByBook(world.id, 'summary')).length === 1 && editor()?.getAttribute('data-history-key')?.includes('summary'))
  assert.equal(document.querySelector('.page-number')?.textContent, 'Σ')
  const [summary] = await p.listEntitiesByBook(world.id, 'summary')
  assert.equal(summary.sourceEntityId, second.id)
  assert.equal(summary.worldId, world.id)
  await setTextarea(editor(), 'Independent World summary')
  await worldTab('Notes')
  await click([...document.querySelectorAll('.notes-panel button')].find(item => item.textContent.trim() === 'New'))
  await settle(async () => (await p.listEntitiesByBook(world.id, 'note')).length === 1 && document.querySelector('.document-titlebar small')?.textContent === 'Note')
  const [note] = await p.listEntitiesByBook(world.id, 'note')
  assert.equal(note.worldId, world.id)
  assert.equal((await p.getEntity(summary.id)).content, 'Independent World summary')
  await setTextarea(editor(), 'World-owned note body')
  await homeViaSidebar()
  await settle(() => document.querySelector('.library-screen'))
  assert.equal((await p.getEntity(note.id)).content, 'World-owned note body')
  assert.equal((await p.listBooks()).length, 0)
})

test('World creates a linked Book and the Home library refreshes without a reload', async t => {
  const world = await w.createWorld('Book creation World')
  await mount(t)
  await openWorldRow(world)
  await worldTab('Books')
  await settle(() => button('New Book in this World') && !button('New Book in this World').disabled)
  await click(button('New Book in this World'))
  await settle(async () => (await p.listBooks()).length === 1 && document.querySelector('[aria-label="Linked Books"] .arc-resource-row'))
  const [book] = await p.listBooks()
  assert.equal(book.worldId, world.id)
  await homeViaSidebar()
  await libraryTab('Books')
  await settle(() => document.querySelector('.library-book strong')?.textContent === book.title)
  await openBook(book)
  assert.equal(editor().getAttribute('data-book-id'), book.id)
})

test('World Books panel confirms detach impact and cleans only unavailable dependencies', async t => {
  const f = await fixture()
  const shared = await addEntry(f.world.id, 'Shared dependency')
  const local = await addEntry(f.book.id, 'Local source')
  const localTarget = await addEntry(f.book.id, 'Local target')
  const lost = await p.createCodexDependency(f.book.id, local.id, shared.id)
  const kept = await p.createCodexDependency(f.book.id, local.id, localTarget.id)
  await mount(t)
  await openWorldRow(f.world)
  await worldTab('Books')
  const disconnect = async () => {
    await settle(() => labeledButton(`Actions for ${f.book.title}`)?.disabled === false)
    assert.ok(!button('Disconnect Book'), 'Disconnect stays off the row')
    await click(labeledButton(`Actions for ${f.book.title}`))
    await click(menuItem('Disconnect Book'))
    await settle(() => button('Disconnect Book') && linkCounts().length)
  }
  await disconnect()
  assert.deepEqual(linkCounts(), [0, 1, 1])
  assert.match(linkReview().textContent, /Shared skies.*No World/)
  assert.ok(!linkReview().textContent.includes(local.title))
  await click(button('Cancel'))
  assert.equal((await p.getEntity(f.book.id)).worldId, f.world.id)
  assert.equal((await p.listCodexDependencies(f.book.id)).length, 2)
  await disconnect()
  await click(button('Disconnect Book'))
  await settle(() => !linkReview() && articleOwner() === 'Shared skies · No linked Books')
  assert.equal(titleIs(shared.title), true)
  assert.equal((await p.getEntity(f.book.id)).worldId, undefined)
  assert.deepEqual((await p.listCodexDependencies(f.book.id)).map(edge => edge.id), [kept.id])
  assert.ok(!(await p.listCodexDependencies(f.book.id)).some(edge => edge.id === lost.id))
  assert.equal((await p.getEntity(shared.id)).worldId, f.world.id)
  assert.ok(await p.getEntity(f.scene.id), 'Detach retains the manuscript')
  assert.ok(await p.getEntity(local.id), 'Detach retains private lore')
})

test('deleting an article while its summary is open returns the editor to the scene', async t => {
  const f = await fixture()
  const article = await addEntry(f.book.id, 'Temporary article')
  await mount(t)
  await openBook(f.book)
  const sceneKey = editor().getAttribute('data-history-key')
  assert.ok(sceneKey)
  await openEntry(article)
  await click(document.querySelector('.document-titlebar button[title^="No summary"]'))
  await settle(() => editor()?.getAttribute('data-history-key')?.includes('summary'))
  const [summary] = await p.listEntitiesByBook(f.book.id, 'summary')
  assert.equal(summary.sourceEntityId, article.id)
  await entryActions(article, 'Delete')
  await settle(() => editor()?.getAttribute('data-history-key') === sceneKey)
  assert.equal(await p.getEntity(article.id), undefined)
  assert.equal(await p.getEntity(summary.id), undefined)
})

test('a canonical World article viewed from Book never offers private Book dependencies', async t => {
  const f = await fixture()
  const source = await addEntry(f.world.id, 'Canonical source')
  const target = await addEntry(f.world.id, 'Canonical target')
  const privateEntry = await addEntry(f.book.id, 'Private Book candidate')
  const incoming = await addEntry(f.world.id, 'Referring article')
  await p.createCodexDependency(f.world.id, incoming.id, source.id)
  await mount(t)
  await openBook(f.book)
  await openEntry(source)
  assert.equal(document.querySelector('.document-path').textContent, 'Codex / ' + source.category + ' / ' + source.title)
  assert.ok(!document.querySelector('.page-number'))
  await settle(() => document.querySelector('.codex-needed-by-row')?.textContent.includes(incoming.title))
  assert.ok(!document.querySelector('.needed-by input'))
  assert.equal(document.querySelectorAll('.needed-by button').length, 1)
  await click(document.querySelector('.codex-article-links > summary'))
  const disclosure = [...document.querySelectorAll('.codex-dependencies-metadata summary')].find(item => item.textContent.includes('Dependencies'))
  await click(disclosure)
  await click(button('Add dependency'))
  const choices = [...document.querySelectorAll('.codex-dependency-picker button strong')].map(item => item.textContent)
  assert.ok(choices.includes(target.title))
  assert.ok(!choices.includes(privateEntry.title))
  assert.ok(!choices.includes(source.title))
})

test('World Books reviews only visible changes and preserves the second Book and private prose', async t => {
  const f = await fixture({ books: 2 })
  const nextWorld = await w.createWorld('Destination World')
  const shared = await addEntry(f.world.id, 'Original shared article')
  const hidden = await addEntry(f.world.id, 'Hidden article')
  await w.setWorldEntryHidden(f.book.id, hidden.id, true)
  const local = await addEntry(f.book.id, 'Private source')
  await p.createCodexDependency(f.book.id, local.id, shared.id)
  await p.saveDocumentContent(f.scene.id, 'Private scene prose')
  await addEntry(nextWorld.id, 'Old lighthouse')
  await addEntry(nextWorld.id, 'New lighthouse')
  await mount(t)
  await openWorldRow(nextWorld)
  await worldTab('Books')
  await chooseLink(existingBook, f.book.id)
  assert.deepEqual(linkCounts(), [2, 1, 1])
  assert.match(linkReview().textContent, /Voyage 1.*Shared skies.*Destination World/)
  assert.match(linkReview().textContent, /manuscript and local lore stay/)
  assert.doesNotMatch(document.body.textContent, /Private source|Private scene prose|Hidden article/)
  await click(button('Cancel'))
  assert.equal(existingBook().value, '')
  assert.equal((await p.getEntity(f.book.id)).worldId, f.world.id)
  await chooseLink(existingBook, f.book.id)
  await click(button('Move Book'))
  await settle(() => !linkReview() && articleOwner() === 'Destination World · 1 linked Book')
  assert.equal((await p.getEntity(f.book.id)).worldId, nextWorld.id)
  assert.equal((await p.listCodexDependencies(f.book.id)).length, 0)
  assert.equal((await p.getEntity(local.id)).content, local.content)
  assert.equal((await p.getEntity(f.scene.id)).content, 'Private scene prose')
  assert.deepEqual((await w.listBookCodexEntries(f.books[1].book.id)).map(entry => entry.id).sort(), [shared.id, hidden.id].sort())
})

test('first connection is an inline decision and a changed impact requires a new click', async t => {
  const f = await fixture({ linked: false })
  await mount(t)
  await openWorldRow(f.world)
  await worldTab('Books')
  await chooseLink(existingBook, f.book.id)
  assert.ok(!linkReview().closest('dialog'))
  assert.deepEqual(linkCounts(), [0, 0, 0])
  assert.match(linkReview().textContent, /Only the World link changes/)
  assert.equal((await p.getEntity(f.book.id)).worldId, undefined)
  await act(async () => { await addEntry(f.world.id, 'New arrival') })
  await settle(() => !existingBook().disabled)
  await click(button('Connect Book'))
  await settle(() => linkCounts()[0] === 1 && button('Connect Book')?.disabled === false)
  assert.match(linkReview().textContent, /impact changed/i)
  assert.equal((await p.getEntity(f.book.id)).worldId, undefined)
  await click(button('Connect Book'))
  await settle(() => !linkReview() && document.querySelector('.linked-books .arc-resource-row__open'))
  assert.equal((await p.getEntity(f.book.id)).worldId, f.world.id)
})

test('Book settings refuse another tab’s changed link and retain an accessible local article', async t => {
  const f = await fixture()
  const local = await addEntry(f.book.id, 'Private notes')
  const other = await w.createWorld('Another World')
  const destination = await w.createWorld('Destination')
  await mount(t)
  await openBook(f.book)
  await openEntry(local)
  await panelTab('book')
  await chooseLink(bookWorld, destination.id)
  // A different tab commits without dispatching a local DOM event.
  await db.table('entities').update(f.book.id, { worldId: other.id })
  await click(button('Move Book'))
  await settle(() => linkReview()?.querySelector('[role="alert"]') && button('Close')?.disabled === false)
  assert.ok(!button('Move Book'))
  assert.equal((await p.getEntity(f.book.id)).worldId, other.id)
  await click(button('Close'))
  assert.equal(bookWorld().value, other.id)
  await setTextarea(editor(), 'Keep this edit')
  await selectWorld(destination.id)
  assert.equal((await p.getEntity(local.id)).content, 'Keep this edit')
  assert.equal(titleIs(local.title), true)
  assert.equal(articleOwner(), 'Book-only')
})

test('World deletion UI counts Notes and Chats even without articles', async t => {
  const world = await w.createWorld('Occupied by Notes and Chat')
  await p.createNote(world.id, 'Standalone note')
  await chatService.createChat(world.id, 'Standalone chat')
  await mount(t)
  await openWorldRow(world)
  await worldTab('World')
  await settle(() => document.querySelector('[aria-label="World settings"]')?.textContent.includes('1 Notes, 1 Chats'))
  await click(labeledButton(`Actions for ${world.title}`))
  assert.equal(menuItem('Delete World').disabled, true)
  assert.ok(await p.getEntity(world.id))
})

// QUESTION-01 contract: revision conflict, draft recovery and explicit reload.
// The two roots have independent Workspace save queues/baselines, but share real
// IndexedDB. Only the first document-content write is held, BEFORE its lock.
// getEntity also opens rw normalization transactions; holding one of those lets
// another lifecycle/autosave attempt commit the supposed loser before the winner.
function pauseNextDocumentWrite(t) {
  const original = db.transaction
  let entered = false, release
  const gate = new Promise(resolve => { release = resolve })
  db.transaction = function (...args) {
    const tables = args.slice(1, -1).flat()
    const scope = args.at(-1)
    // Match saveDocumentContent's transaction, not getEntity's normalization,
    // metadata writes or snapshot bookkeeping. The transpiler preserves names.
    const isDocumentWrite = typeof scope === 'function'
      && /\bentityId\b/.test(scope.toString()) && /\bexpected\b/.test(scope.toString())
    if (!entered && isDocumentWrite && args[0] === 'rw' && tables.some(table => table?.name === 'entities')) {
      entered = true
      db.transaction = original
      return gate.then(() => original.apply(this, args))
    }
    return original.apply(this, args)
  }
  t.after(() => { db.transaction = original; release() })
  return { entered: () => entered, release, restore: () => { db.transaction = original } }
}
const scopedButton = (container, label) => [...container.querySelectorAll('button')].find(item => item.textContent.trim() === label || item.getAttribute('aria-label') === label)
const scopedEditor = container => container.querySelector('textarea[data-workspace-editor]')
async function mountArticleTab(t, owner, article, mode) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  t.after(async () => { await act(async () => root.unmount()); container.remove() })
  await act(async () => root.render(React.createElement(Workspace)))
  if (mode === 'world') await libraryTab('Worlds', container)
  const ownerRow = () => [...container.querySelectorAll(mode === 'world' ? '.worlds-home-section .arc-resource-row' : '.library-book')].find(row => row.querySelector('strong')?.textContent === owner.title)
  await settle(ownerRow, `${mode} tab discovers its owner`)
  await click(mode === 'world' ? ownerRow().querySelector('.arc-resource-row__open') : ownerRow())
  if (mode === 'book') {
    await settle(() => scopedEditor(container)?.getAttribute('data-book-id') === owner.id)
    await click(scopedButton(container, 'Open book workspace'))
    await click([...container.querySelectorAll('.book-panel nav button')].find(item => item.textContent.trim().toLowerCase() === 'codex'))
    const row = () => [...container.querySelectorAll('.codex-dashboard-entry')].find(item => item.querySelector('strong')?.textContent === article.title)
    await settle(row)
    await click(row().querySelector('.arc-resource-row__open, .codex-dashboard-open'))
  }
  await settle(() => scopedEditor(container)?.getAttribute('data-history-key') === `${owner.id}:${article.id}` && scopedEditor(container)?.value === article.content, `${mode} tab opens the same canonical baseline`)
  return container
}
async function lifecycleSave() {
  await act(async () => window.dispatchEvent(new Event('pagehide')))
}
async function storageBarrier() {
  await act(async () => { await db.transaction('rw', db.table('entities'), async () => {}) })
}
async function recoverDraft(container, draft) {
  await click(scopedButton(container, 'Recover draft'), 'Unsaved Markdown can be recovered explicitly')
  await settle(() => document.querySelector('textarea[aria-label="Unsaved article draft"]')?.value === draft, 'Recovery exposes the exact unsaved Markdown for copying')
}

for (const modes of [['world', 'book'], ['book', 'world']]) {
  test(`QUESTION-01 ${modes[0]} and ${modes[1]} simultaneous canonical editors reject the stale save and preserve draft until explicit reload`, async t => {
    const f = await fixture()
    const article = await addEntry(f.world.id, 'Concurrent canonical article', [], 'BASELINE')
    const firstOwner = modes[0] === 'world' ? f.world : f.book
    const secondOwner = modes[1] === 'world' ? f.world : f.book
    const loser = await mountArticleTab(t, firstOwner, article, modes[0])
    const winner = await mountArticleTab(t, secondOwner, article, modes[1])
    const draft = `${modes[0]} UNSAVED DRAFT`
    const authoritative = `${modes[1]} COMMITTED ARTICLE`
    const pause = pauseNextDocumentWrite(t)
    try {
      await setTextarea(scopedEditor(loser), draft)
      await lifecycleSave()
      await settle(pause.entered, 'First editor reaches its save before acquiring the IndexedDB lock')
      await setTextarea(scopedEditor(winner), authoritative)
      await lifecycleSave()
      await settle(async () => (await p.getEntity(article.id))?.content === authoritative && winner.querySelector('.save-state')?.textContent.trim() === 'Saved', 'Competing editor commits its real save first')
      await act(async () => pause.release())
      await settle(() => loser.querySelector('[role="alert"][aria-label="Article save conflict"]') || ['Saved', 'Save failed'].includes(loser.querySelector('.save-state')?.textContent.trim()), 'The released stale save finishes or reports conflict')
      assert.equal((await p.getEntity(article.id)).content, authoritative, 'Stale autosave cannot overwrite canonical content')
      await settle(() => loser.querySelector('[role="alert"][aria-label="Article save conflict"]'), 'Stale editor reports a revision conflict, not Saved or a silent overwrite')
      assert.ok(!scopedButton(loser, 'Retry save'), 'A conflict must be resolved explicitly')
      assert.equal(scopedEditor(loser).value, draft, 'Incoming refresh does not replace the unsaved draft')
      assert.notEqual(loser.querySelector('.save-state')?.textContent.trim(), 'Saved')
      await lifecycleSave()
      await storageBarrier()
      assert.equal((await p.getEntity(article.id)).content, authoritative, 'Lifecycle retries do not implicitly rebase/overwrite a conflict')
      await recoverDraft(loser, draft)
      assert.equal((await p.getEntity(article.id)).content, authoritative, 'Recovery is not a save choice')
      await click(scopedButton(loser, 'Reload latest article'), 'Reload requires a deliberate choice')
      await settle(() => scopedEditor(loser)?.value === authoritative && !loser.querySelector('[aria-label="Article save conflict"]'), 'Explicit reload installs the latest baseline')
      // Reload is read-only with respect to canonical storage. The recovered text
      // was presented before that deliberate discard, never silently lost.
      assert.equal((await p.getEntity(article.id)).content, authoritative)
      await setTextarea(scopedEditor(loser), 'Edit made after explicit reload')
      await lifecycleSave()
      await settle(async () => (await p.getEntity(article.id))?.content === 'Edit made after explicit reload' && loser.querySelector('.save-state')?.textContent.trim() === 'Saved', 'Reload rebases future edits onto the accepted revision')
    } finally { pause.restore(); pause.release(); await storageBarrier() }
  })
}

for (const loss of ['disconnect', 'hide', 'change World']) {
  test(`QUESTION-01 dirty canonical draft survives linked Book ${loss} without saving through lost access`, async t => {
    const f = await fixture()
    const article = await addEntry(f.world.id, 'Article losing Book context', [], 'CANONICAL BEFORE ACCESS LOSS')
    const replacement = loss === 'change World' ? await w.createWorld('Replacement context') : null
    await mount(t)
    await openBook(f.book)
    await openEntry(article)
    const draft = `LOCAL DRAFT DURING ${loss}`
    const pause = pauseNextDocumentWrite(t)
    try {
      await setTextarea(editor(), draft)
      await lifecycleSave()
      await settle(pause.entered, 'Save waits before entering its write transaction')
      await act(async () => {
        if (loss === 'hide') await w.setWorldEntryHidden(f.book.id, article.id, true)
        else await w.setBookWorld(f.book.id, replacement?.id ?? '')
      })
      await act(async () => pause.release())
      await settle(() => document.querySelector('[role="alert"][aria-label="Article access lost"]') || ['Saved', 'Save failed'].includes(document.querySelector('.save-state')?.textContent.trim()), 'The queued lost-access save finishes or reports unavailable')
      assert.equal((await p.getEntity(article.id)).content, article.content, 'Commit-time Book access check blocks the queued canonical write')
      await settle(() => document.querySelector('[role="alert"][aria-label="Article access lost"]'), 'Availability is checked even while the document is dirty')
      assert.ok(!editor() || editor().readOnly, 'Lost-context canonical editor cannot continue accepting editable input')
      await recoverDraft(document, draft)
      assert.equal((await p.getEntity(article.id)).content, article.content)
      assert.ok(!button('Retry save'), 'Lost access cannot be retried as a failed write')
      assert.ok(!button('Overwrite latest article'), 'Lost Book access must not offer a force-overwrite escape hatch')
      await lifecycleSave()
      await storageBarrier()
      assert.equal((await p.getEntity(article.id)).content, article.content, 'Further lifecycle saves remain blocked after context loss')
    } finally { pause.restore(); pause.release(); await storageBarrier() }
  })
}

test('World Notes and Chat remain owner-local and World context rejects explicit private Book IDs', async t => {
  const f = await fixture()
  const privateLore = await addEntry(f.book.id, 'PRIVATE_BOOK_LORE', [], 'PRIVATE_BOOK_SECRET')
  const worldLore = await addEntry(f.world.id, 'World lore', [], 'WORLD_LORE_CONTEXT')
  const note = await p.createNote(f.world.id, 'World note')
  const chat = await chatService.createChat(f.world.id, 'World conversation')
  await chatService.createChatMessage(chat, 'user', 'World message')
  assert.equal((await p.listEntitiesByBook(f.book.id, 'note')).some(item => item.id === note.id), false)
  assert.equal((await chatService.listChats(f.book.id)).some(item => item.id === chat.id), false)
  const profile = { ...p.defaultGenerationContextProfile, includeLastScene: true, structuralIds: [f.scene.id], codexEntryIds: [privateLore.id, worldLore.id], noteIds: [note.id] }
  const context = await buildContextValues({ bookId: f.world.id, type: 'chat', currentSceneId: f.scene.id, profile })
  assert.equal(context.currentSceneText, '')
  assert.equal(context.lastSceneText, '')
  assert.equal(context.additionalContext.includes('PRIVATE_BOOK_SECRET'), false)
  assert.equal(context.additionalContext.includes('WORLD_LORE_CONTEXT'), true)
  await mount(t)
  await openWorldRow(f.world)
  await worldTab('Notes')
  await settle(() => [...document.querySelectorAll('.arc-resource-row')].some(item => item.querySelector('strong')?.textContent === note.title))
  await click([...document.querySelectorAll('.arc-resource-row')].find(item => item.querySelector('strong')?.textContent === note.title)?.querySelector('.arc-resource-row__open'))
  await settle(() => titleIs(note.title))
  await setTextarea(editor(), 'Independent World note edit')
  await worldTab('Chat')
  await settle(() => [...document.querySelectorAll('.arc-resource-row')].some(item => item.querySelector('strong')?.textContent === chat.title))
  await click([...document.querySelectorAll('.arc-resource-row')].find(item => item.querySelector('strong')?.textContent === chat.title).querySelector('.arc-resource-row__open'))
  await settle(() => document.querySelector('.functional-chat h1')?.textContent === chat.title)
  assert.match(document.querySelector('.functional-chat').textContent, /World message/)
  assert.equal((await p.getEntity(note.id)).content, 'Independent World note edit')
})

test('the Outline moves an edited scene before another scene and reveals its destination chapter', async t => {
  const { book, scene, books } = await fixture({ books: 2 })
  const actEntity = await p.createStructuralEntity('act', book.id, book.id, 'Second act')
  const destination = await p.createStructuralEntity('chapter', book.id, actEntity.id, 'The return')
  const ending = await p.createPlannedScene(book.id, destination.id, 'The ferryman brings the letter back.')
  await mount(t)
  await openBook(book)
  await setTextarea(editor(), 'Edited before moving')
  await panelTab('outline')
  await click(labeledButton('Collapse The return'))
  await click(labeledButton('Collapse Second act'))
  await click(labeledButton(`Actions for ${scene.title}`))
  await click(menuItem('Move to…'), 'The scene menu offers a destination picker')
  await click(button('Cancel'))
  assert.equal((await p.getEntity(scene.id)).parentId, scene.parentId)

  await click(labeledButton(`Actions for ${scene.title}`))
  await click(menuItem('Move to…'))
  const chapter = document.querySelector('select[aria-label="Destination chapter"]')
  assert.ok(chapter, 'The picker offers chapters')
  assert.equal([...chapter.options].some(item => item.value === books[1].chapter.id), false)
  async function choose(select, id) {
    await act(async () => {
      select.value = id
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
  }
  await choose(chapter, destination.id)
  const position = document.querySelector('select[aria-label="Scene position"]')
  assert.ok(position, 'The picker offers an insertion point')
  assert.equal([...position.options].find(option => option.value === ending.id)?.textContent,
    'Before scene 1 · The ferryman brings the letter back.')
  await choose(position, ending.id)
  await click(button('Move scene'))
  await settle(() => labeledButton('Collapse The return') && labeledButton('Collapse Second act') && !button('Move scene'))
  const siblings = (await p.listEntitiesByBook(book.id, 'scene')).filter(item => item.parentId === destination.id).sort((a, b) => a.order - b.order)
  assert.deepEqual(siblings.map(item => item.id), [scene.id, ending.id])
  assert.equal(siblings[0].content, 'Edited before moving')
  assert.equal(editor().value, 'Edited before moving')
  assert.match(document.querySelector('.document-path').textContent, /Second act \/ The return/)
})

test('archiving a shared article preserves edits made while the archive transaction waits', async t => {
  const f = await fixture()
  const article = await addEntry(f.world.id, 'The coast', [], 'Original coastline.')
  await mount(t)
  await openBook(f.book)
  await openEntry(article)

  const original = db.transaction
  const gate = Promise.withResolvers()
  let held = false
  t.mock.method(db, 'transaction', function (...args) {
    if (!held && args[0] === 'rw' && String(args.at(-1)).includes('Cannot archive missing Codex entry')) {
      held = true
      return gate.promise.then(() => original.apply(this, args))
    }
    return original.apply(this, args)
  })
  const draft = 'A **new island** appears.'
  try {
    await entryActions(article, 'Archive in World')
    await settle(() => held, 'The archive write has not acquired its lock yet')
    await click(labeledButton('Close book workspace'))
    await setTextarea(editor(), draft)
  } finally { await act(async () => gate.resolve()) }
  await settle(() => document.querySelector('[aria-label="Article save conflict"]') && editor()?.readOnly)
  assert.equal(editor().value, draft)
  await lifecycleSave()
  await storageBarrier()
  const archived = await p.getEntity(article.id)
  assert.ok(p.isCodexEntryArchived(archived))
  assert.equal(archived.content, article.content)
  await recoverDraft(document, draft)
  await click(button('Reload latest article'))
  await settle(() => editor()?.value === article.content && editor()?.readOnly)
  assert.equal(document.querySelector('[aria-label="Unsaved article draft"]')?.value, draft)
  await click(button('Restore'))
  await settle(() => editor() && !editor().readOnly)
  assert.equal(editor().value, article.content)
})
