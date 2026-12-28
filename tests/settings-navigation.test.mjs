import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'
import { transpileSourceTree } from './transpile-source-tree.mjs'
import { assignBookTestProfiles } from './settings-profile-fixture.mjs'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/', pretendToBeVisual: true })
after(() => dom.window.close())
for (const key of ['window', 'document', 'HTMLElement', 'CustomEvent', 'localStorage', 'sessionStorage', 'Element', 'Node', 'MutationObserver', 'Window', 'DOMRect', 'Range']) globalThis[key] = dom.window[key]
globalThis.getComputedStyle = dom.window.getComputedStyle
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
dom.window.Range.prototype.getClientRects = () => []
dom.window.Range.prototype.getBoundingClientRect = () => new dom.window.DOMRect()
dom.window.HTMLElement.prototype.scrollIntoView = function () {}
dom.window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
dom.window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
window.confirm = () => true
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.requestAnimationFrame = callback => setTimeout(callback, 0)
globalThis.cancelAnimationFrame = clearTimeout
const React = await import('react')
const { act } = React
const { createRoot } = await import('react-dom/client')
const { EditorView } = await import('@codemirror/view')
const { Transaction } = await import('@codemirror/state')
const { undo } = await import('@codemirror/commands')
const directory = mkdtempSync(new URL('../node_modules/.settings-navigation-test-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
transpileSourceTree(directory)
const moduleAt = name => import(pathToFileURL(`${directory}/${name}.mjs`))
const p = await moduleAt('data/persistence')
after(async () => (await p.database()).close())
const ai = await moduleAt('shared/ai/ai-settings')
const profiles = await moduleAt('features/settings/settings-profiles')
const ui = await moduleAt('features/settings/ui-settings')
const lastBook = await moduleAt('app/last-book')
const chats = await moduleAt('features/chat/chat-service')
const { default: Workspace } = await moduleAt('app/Workspace')

// One small, shared fixture; reset storage and editable values between tests.
const settings = { ...ai.copyAiSettings(ai.initialAiSettings), provider: 'fake', mainModel: 'fake/test', supportModel: 'fake/test', generationWordDelayMs: '40' }
ai.saveAiSettings(settings)
const defaultUi = { ...structuredClone(ui.defaultUiSettings), activeThemeId: 'blue-light', editor: { ...ui.defaultUiSettings.editor, fontSize: 17 } }
ui.saveUiSettings(defaultUi)
await p.ensurePrototypeSeed('demo')
const fixture = await p.createBook(settings, 'Navigation fixture')
const selections = await assignBookTestProfiles({ persistence: p, ai, profiles }, fixture.book.id, settings, ['text', 'story', 'ui'])
const profile = id => profiles.loadSettingsProfiles().profiles.find(item => item.id === id)
const bookUi = { ...structuredClone(ui.defaultUiSettings), activeThemeId: 'warm-paper', highlightDialogue: true, sceneBeats: false, editor: { ...ui.defaultUiSettings.editor, fontSize: 24 } }
profiles.saveSettingsProfile({ ...profile(selections.ui), ui: bookUi })
for (const kind of ['image', 'video']) {
  selections[kind] = profiles.createSettingsProfile(kind, `Book ${kind} navigation`).id
}
await p.saveBookProfileSelections(fixture.book.id, selections)
const note = await p.createNote(fixture.book.id, 'Navigation note')
const chat = await chats.createChat(fixture.book.id, 'Navigation chat')
await chats.createChatMessage(chat, 'user', 'A persisted navigation message.')
const originalContext = await p.getBookContextSettings(fixture.book.id)
const sceneText = 'The original navigation scene.'
const noteText = 'The persisted navigation note.'
const savedStorage = Array.from({ length: localStorage.length }, (_, index) => {
  const key = localStorage.key(index)
  return [key, localStorage.getItem(key)]
})

beforeEach(async t => {
  localStorage.clear()
  for (const [key, value] of savedStorage) localStorage.setItem(key, value)
  sessionStorage.clear()
  window.confirm = () => true
  await p.saveDocumentContent(fixture.scene.id, sceneText)
  await p.saveDocumentContent(note.id, noteText)
  await p.saveBookContextSettings(fixture.book.id, originalContext)
  await p.saveBookProfileSelections(fixture.book.id, selections)
  // Catalog discovery must never reach a real provider in this navigation suite.
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ data: [] }), { headers: { 'Content-Type': 'application/json' } }))
})

async function settle(predicate, description = 'The requested navigation state becomes ready') {
  for (let i = 0; i < 200 && !predicate(); i++) await act(async () => new Promise(resolve => setTimeout(resolve, 10)))
  assert.ok(Boolean(predicate()), `${description}: ${document.body.textContent.slice(0, 1800)}`)
}
const ariaButton = label => [...document.querySelectorAll('button')].find(item => item.getAttribute('aria-label') === label)
const textButton = (label, scope = document) => [...scope.querySelectorAll('button')].find(item => item.textContent.trim() === label)
const field = label => [...document.querySelectorAll('label')].find(item => item.querySelector('.arc-field__label')?.textContent === label)?.querySelector('input, select, textarea')
const view = () => {
  const editor = document.querySelector('.cm-editor')
  return editor ? EditorView.findFromDOM(editor) : undefined
}
const railLabels = () => [...document.querySelectorAll('.settings-rail nav button')].map(item => item.textContent.trim())
const lastBookButton = () => textButton(`Back to last book · ${fixture.book.title}`)
async function click(element) {
  assert.ok(Boolean(element), 'The requested control exists')
  assert.equal(element.disabled, false, 'The requested control is enabled')
  await act(async () => element.click())
}
async function change(element, value) {
  assert.ok(Boolean(element), 'The requested field exists')
  const prototype = element.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : element.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value)
    element.dispatchEvent(new window.Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
}
async function mountWorkspace(t) {
  let closed = false
  const root = createRoot(document.getElementById('root'))
  t.after(close)
  async function close() {
    if (closed) return
    closed = true
    await act(async () => root.unmount())
  }
  await act(async () => root.render(React.createElement(React.StrictMode, null, React.createElement(Workspace))))
  await settle(() => ariaButton('New book') && !ariaButton('New book').disabled)
  return { close }
}
async function openBook() {
  await click([...document.querySelectorAll('.library-book')].find(item => item.textContent.includes(fixture.book.title)))
  await settle(() => view()?.state.doc.toString() === sceneText)
}
async function openBookSettings() {
  await click(ariaButton('Open current book settings'))
  await settle(() => field('UI')?.value === selections.ui)
}
async function openInlineProfile(label, id, picker = 'Profile / preset') {
  await click(ariaButton(`Edit ${label} profile`))
  await settle(() => field(picker)?.value === id && document.querySelector('.profile-usage'))
}
async function renameProfile() {
  await click(ariaButton('Actions for profile'))
  await click(textButton('Rename', document.querySelector('[role="menu"][aria-label="Actions for profile"]')))
  await settle(() => field('Profile name'))
}
async function homeFromBook() {
  await openBookSettings()
  await click(ariaButton('Back to library'))
  await settle(() => document.querySelector('.library-screen'))
}
async function openDefaultSettings() {
  await click(ariaButton('Open default settings'))
  await settle(() => document.querySelector('.settings-rail[aria-label="Global settings navigation"]'))
}
async function assertUi(expected) {
  await settle(() => document.documentElement.dataset.uiTheme === expected.activeThemeId && ui.getActiveUiSettings().editor.fontSize === expected.editor.fontSize)
  assert.equal(document.documentElement.style.getPropertyValue('--editor-font-size'), `${expected.editor.fontSize}px`)
  assert.equal(ui.getActiveUiSettings().highlightDialogue, expected.highlightDialogue)
  assert.equal(ui.getActiveUiSettings().sceneBeats, expected.sceneBeats)
}

test('library/global settings use default UI; book settings, inline UI Edit and returns switch the effective profile', async t => {
  await mountWorkspace(t)
  assert.equal(document.title, 'Arc · Library')
  await assertUi(defaultUi)
  await openBook()
  assert.equal(document.title, 'Arc · Editor')
  await assertUi(bookUi)
  await openBookSettings()
  assert.equal(document.title, 'Arc · Settings')
  assert.deepEqual(railLabels(), ['Profiles', 'Context'])
  await assertUi(bookUi)
  const legacyUi = localStorage.getItem(ui.UI_SETTINGS_STORAGE_KEY)
  const sidebar = document.querySelector('.settings-sidebar')
  sidebar.scrollTop = 500
  await openInlineProfile('UI', selections.ui, 'UI profile')
  assert.equal(sidebar.scrollTop, 0, 'The appearance tabs start in view when opening UI from the bottom of Profiles')
  assert.deepEqual(railLabels(), ['AI', 'UI', 'Application', 'Sync'])
  await assertUi(defaultUi)
  assert.equal(field('UI profile').value, selections.ui, 'Edit opens the linked book profile, not the global default')
  await click(textButton(`Back to Profiles · ${fixture.book.title}`))
  await settle(() => field('UI')?.value === selections.ui)
  await assertUi(bookUi)
  await click(ariaButton('Global Settings'))
  await settle(() => lastBookButton())
  await assertUi(defaultUi)
  await click(lastBookButton())
  await settle(() => view()?.state.doc.toString() === sceneText)
  await assertUi(bookUi)
  await homeFromBook()
  await assertUi(defaultUi)
  await openDefaultSettings()
  assert.equal(document.title, 'Arc · Settings')
  assert.ok(lastBookButton(), 'Direct Library entry still offers the last Book')
  assert.ok(!textButton('Back to Create'))
  await assertUi(defaultUi)
  assert.equal(localStorage.getItem(ui.UI_SETTINGS_STORAGE_KEY), legacyUi, 'Surface changes do not overwrite the legacy UI migration source')
})

test('Visual Novel typography previews separately and follows the selected Book UI profile through save and reset', async t => {
  await mountWorkspace(t)
  await openBook()
  await openBookSettings()
  const original = profile(selections.ui).ui
  const card = () => document.querySelector('.ui-typography-card[aria-label="Visual Novel"]')
  const css = name => document.documentElement.style.getPropertyValue(`--vn-${name}`)
  async function editNovel() {
    await openInlineProfile('UI', selections.ui, 'UI profile')
    await assertUi(defaultUi)
    await click(textButton('Typography'))
    await settle(() => card() && !card().closest('[hidden]'))
  }
  async function saveAndReturn() {
    await click(textButton(`Back to Profiles · ${fixture.book.title}`))
    await click(textButton('Save and continue'))
    await settle(() => field('UI')?.value === selections.ui)
    await assertUi(bookUi)
  }
  await editNovel()
  await click(card().querySelector('.ui-font-picker-trigger'))
  await click([...card().querySelectorAll('[role="option"]')].find(item => item.querySelector('span')?.textContent === 'Inter'))
  const [size, height, weight] = card().querySelectorAll('input[type="range"]')
  await change(size, '26')
  await change(height, '1.6')
  await change(weight, '550')
  const preview = card().querySelector('.ui-type-preview')
  assert.equal(preview.style.fontSize, '26px')
  assert.match(preview.style.fontFamily, /Inter Variable/)
  assert.equal(profile(selections.ui).ui.visualNovel, undefined)
  assert.equal(css('font-size'), '')
  await saveAndReturn()
  assert.deepEqual(profile(selections.ui).ui, { ...original, visualNovel: { fontFamily: 'Inter', fontSize: 26, lineHeight: 1.6, fontWeight: 550 } })
  assert.match(css('font-family'), /Inter Variable/)
  assert.equal(css('font-size'), '26px')
  assert.equal(css('line-height'), '1.6')
  assert.equal(css('font-weight'), '550')
  await editNovel()
  assert.equal(css('font-size'), '', 'Global UI has its own adaptive style')
  await click(textButton('Reset Visual Novel typography', card()))
  await saveAndReturn()
  assert.deepEqual(profile(selections.ui).ui, original)
  for (const name of ['font-family', 'font-size', 'line-height', 'font-weight']) assert.equal(css(name), '')
})

test('inline Story Edit guards Back to Profiles, retains failed Save drafts, and allows explicit discard or successful save', async t => {
  await mountWorkspace(t)
  await openBook()
  await openBookSettings()
  await openInlineProfile('Story prompt', selections.story)
  assert.equal(field('Edit settings').value, 'story')
  const originalName = profile(selections.story).name
  await renameProfile()
  await change(field('Profile name'), 'Unsaved story name')
  assert.equal(profile(selections.story).name, originalName)
  await click(textButton(`Back to Profiles · ${fixture.book.title}`))
  await settle(() => document.querySelector('[role="alertdialog"]'))
  await click(textButton('Keep editing'))
  assert.equal(field('Profile name').value, 'Unsaved story name')
  await click(textButton(`Back to Profiles · ${fixture.book.title}`))
  const originalSet = window.Storage.prototype.setItem
  let failSave = true
  t.mock.method(window.Storage.prototype, 'setItem', function (key, value) {
    if (failSave && key === profiles.SETTINGS_PROFILES_STORAGE_KEY) throw new Error('Navigation profile disk full')
    return originalSet.call(this, key, value)
  })
  await click(textButton('Save and continue'))
  await settle(() => document.body.textContent.includes('Navigation profile disk full') && !textButton('Save and continue').disabled)
  assert.equal(field('Profile name').value, 'Unsaved story name')
  assert.equal(profile(selections.story).name, originalName)
  assert.ok(Boolean(document.querySelector('[role="alertdialog"]')), 'Failed save does not execute the pending return')
  await click(textButton('Discard and continue'))
  await settle(() => field('Story prompt')?.value === selections.story)
  assert.equal(profile(selections.story).name, originalName)
  failSave = false
  await openInlineProfile('Story prompt', selections.story)
  await renameProfile()
  await change(field('Profile name'), 'Saved navigation story')
  await click(textButton(`Back to Profiles · ${fixture.book.title}`))
  await click(textButton('Save and continue'))
  await settle(() => field('Story prompt')?.value === selections.story)
  assert.equal(profile(selections.story).name, 'Saved navigation story')
  assert.equal((await p.getBookProfileSelections(fixture.book.id)).story, selections.story)
})

for (const destination of ['scene', 'note', 'chat']) {
  test(`last-book return restores the persisted ${destination} after Workspace remount`, async t => {
    const mounted = await mountWorkspace(t)
    await openBook()
    if (destination !== 'scene') {
      await click(ariaButton('Open book workspace'))
      await click(textButton(destination === 'note' ? 'notes' : 'chat', document.querySelector('.book-panel nav')))
      const row = () => [...document.querySelectorAll('.arc-resource-row__open')].find(item => item.textContent.includes(destination === 'note' ? note.title : chat.title))
      await settle(row)
      await click(row())
      await settle(() => destination === 'note' ? view()?.state.doc.toString() === noteText : document.querySelector('.functional-chat h1')?.textContent === chat.title)
    }
    const expected = { bookId: fixture.book.id, screen: destination === 'chat' ? 'chat' : 'editor', documentId: destination === 'note' ? note.id : fixture.scene.id, ...(destination === 'chat' ? { chatId: chat.id } : {}) }
    await settle(() => JSON.stringify(lastBook.loadLastBookLocation()) === JSON.stringify(expected))
    await homeFromBook()
    assert.deepEqual(lastBook.loadLastBookLocation(), expected, 'Visiting Home does not erase the last book location')
    await mounted.close()
    await mountWorkspace(t)
    assert.ok(Boolean(document.querySelector('.library-screen')), 'Startup stays in the library until explicitly returning')
    await openDefaultSettings()
    await settle(lastBookButton)
    await click(lastBookButton())
    await settle(() => destination === 'chat' ? document.querySelector('.functional-chat h1')?.textContent === chat.title : view()?.state.doc.toString() === (destination === 'note' ? noteText : sceneText))
    if (destination === 'chat') assert.match(document.querySelector('.functional-chat').textContent, /A persisted navigation message\./)
    assert.deepEqual(lastBook.loadLastBookLocation(), expected)
    await assertUi(bookUi)
  })
}

test('Continue writing reopens the named scene at the saved cursor and scroll after visiting a note and restarting', async t => {
  const mounted = await mountWorkspace(t)
  await openBook()
  const page = document.scrollingElement ?? document.documentElement
  t.after(() => { page.scrollTop = 0 })
  await act(async () => {
    view().dispatch({ selection: { anchor: 13 } })
    page.scrollTop = 215
    document.dispatchEvent(new window.Event('scroll', { bubbles: true }))
  })
  await click(ariaButton('Open book workspace'))
  await click(textButton('notes', document.querySelector('.book-panel nav')))
  const noteRow = () => [...document.querySelectorAll('.arc-resource-row__open')].find(item => item.textContent.includes(note.title))
  await settle(noteRow)
  await click(noteRow())
  await settle(() => view()?.state.doc.toString() === noteText)
  await mounted.close()
  // A newer version of the same scene also invalidates the editor's in-memory undo cache.
  await p.saveDocumentContent(fixture.scene.id, sceneText + ' Still here.')
  page.scrollTop = 0
  await mountWorkspace(t)
  const resumeButton = () => [...document.querySelectorAll('.library-screen button')].find(item => item.textContent.includes('Continue writing'))
  await settle(resumeButton, 'Library offers Continue writing')
  assert.ok(resumeButton().textContent.includes(fixture.book.title), 'The action names the last book')
  assert.ok(resumeButton().textContent.includes(fixture.scene.title), 'The action names the last scene')
  await click(resumeButton())
  await settle(() => view()?.state.doc.toString() === sceneText + ' Still here.')
  assert.equal(view().state.selection.main.head, 13)
  await settle(() => view().hasFocus && page.scrollTop === 215, 'The focused editor keeps the restored viewport')
})

test('resuming after a shorter CRLF scene arrives clamps its selection to editor offsets', async t => {
  const mounted = await mountWorkspace(t)
  await openBook()
  await act(async () => view().dispatch({ selection: { anchor: sceneText.length, head: 2 } }))
  await mounted.close()
  await p.saveDocumentContent(fixture.scene.id, 'ABC\r\nDEF')
  await mountWorkspace(t)
  const resume = () => [...document.querySelectorAll('.library-screen button')].find(item => item.textContent.includes('Continue writing'))
  await settle(resume)
  await click(resume())
  await settle(() => view()?.hasFocus)
  assert.equal(view().state.doc.toString(), 'ABC\nDEF')
  assert.equal(view().state.selection.main.anchor, 7)
  assert.equal(view().state.selection.main.head, 2)
})

test('a persisted deleted book is cleared and never offered as a last-book destination', async t => {
  const deleted = await p.createBook(settings, 'Deleted navigation book')
  lastBook.rememberLastBookLocation({ bookId: deleted.book.id, screen: 'editor', documentId: deleted.scene.id })
  await p.deleteEntityTree(deleted.book.id)
  await mountWorkspace(t)
  await settle(() => localStorage.getItem(lastBook.LAST_BOOK_STORAGE_KEY) === null)
  await openDefaultSettings()
  assert.equal([...document.querySelectorAll('button')].filter(item => item.textContent.startsWith('Back to last book')).length, 0)
  assert.equal(lastBook.loadLastBookLocation(), undefined)
  await click(ariaButton('Back to library'))
  await openBook()
  await settle(() => lastBook.loadLastBookLocation()?.bookId === fixture.book.id)
})

for (const scope of ['global', 'book']) {
  test(`${scope} media Settings deep-links image and video profiles and returns to the same media surface`, async t => {
    await mountWorkspace(t)
    if (scope === 'book') await openBook()
    await click(ariaButton('Open Media'))
    await settle(() => document.querySelector('.image-workspace'))
    assert.equal(document.title, 'Arc · Media · Gallery')
    await click(textButton('Create', document.querySelector('.image-tabs-wrap')))
    const prompt = () => document.querySelector('textarea[aria-label="Media prompt"]')
    const count = () => document.querySelector('select[aria-label="Output count"]')
    await change(prompt(), 'Private unfinished prompt')
    await change(count(), '4')
    for (const kind of ['image', 'video']) {
      if (kind === 'video') await click(textButton('Video', document.querySelector('[aria-label="Output"]')))
      assert.equal(document.title, 'Arc · Media · Create')
      const setup = () => textButton(`Set up ${kind} models`)
      await settle(setup)
      await click(setup())
      const expectedId = scope === 'book' ? selections[kind] : profiles.loadSettingsProfiles().defaults[kind]
      await settle(() => field('Profile / preset')?.value === expectedId)
      assert.equal(document.title, 'Arc · Settings')
      assert.ok(document.activeElement === textButton('Back to Create'), 'The primary return receives focus')
      assert.ok(!document.querySelector('.global-settings-return'), 'No competing Book links')
      const guidance = document.querySelector('.page-heading').textContent
      assert.ok(guidance.includes(`favorite ${kind} model`))
      assert.doesNotMatch(guidance, /default text connection/)
      assert.equal(field('Edit settings').value, kind)
      assert.deepEqual(railLabels(), ['AI', 'UI', 'Application', 'Sync'])
      assert.equal(document.querySelectorAll('.book-profile-rows').length, 0, 'Media deep links open the global editor, not book profile selection')
      await assertUi(defaultUi)
      await click(textButton('Connections'))
      await click(textButton('Media', document.querySelector('[aria-label="AI sections"]')))
      assert.equal(field('Profile / preset').value, expectedId, 'Connection setup keeps the selected media profile')
      await click(kind === 'image' ? textButton('Back to Create') : ariaButton('Close settings'))
      await settle(() => document.querySelector('.image-workspace'))
      assert.equal(document.title, 'Arc · Media · Create')
      assert.equal(document.activeElement?.id, 'image-tab-generate')
      assert.equal(prompt().value, 'Private unfinished prompt')
      assert.equal(count().value, '4')
      assert.equal(document.querySelector('.image-workspace-header p')?.textContent ?? '', scope === 'book' ? fixture.book.title : 'This device')
      await assertUi(scope === 'book' ? bookUi : defaultUi)
    }
    await click(ariaButton('Back'))
    await settle(() => !window.history.state?.arcMedia && !document.querySelector('.image-workspace'))
    assert.equal(document.title, scope === 'book' ? 'Arc · Editor' : 'Arc · Library')
    if (scope === 'book') assert.equal(view()?.state.doc.toString(), sceneText)
  })
}

test('Media return and browser Back guard unsaved profiles and keep one history entry', async t => {
  await mountWorkspace(t)
  await openBook()
  await click(ariaButton('Open Media'))
  await settle(() => document.querySelector('.image-workspace'))
  const entries = window.history.length
  await click(textButton('Review', document.querySelector('.image-tabs-wrap')))
  await click(ariaButton('Media settings'))
  await settle(() => textButton('Back to Review') && document.querySelector('.profile-usage'))
  const id = field('Profile / preset').value
  const original = profile(id).name
  await renameProfile()
  await change(field('Profile name'), 'Uncommitted name')
  await click(textButton('Back to Review'))
  await click(textButton('Keep editing'))
  assert.equal(field('Profile name').value, 'Uncommitted name')
  await act(async () => window.history.back())
  await settle(() => textButton('Discard and continue'))
  await click(textButton('Discard and continue'))
  await settle(() => document.title === 'Arc · Media · Review')
  assert.equal(profile(id).name, original)
  assert.equal(document.activeElement?.id, 'image-tab-review')
  await click(ariaButton('Media settings'))
  await settle(() => textButton('Back to Review'))
  await act(async () => window.history.back())
  await settle(() => document.title === 'Arc · Media · Review')
  assert.equal(window.history.length, entries)
  await act(async () => window.history.back())
  await settle(() => document.title === 'Arc · Editor')
  assert.equal(view()?.state.doc.toString(), sceneText)
})

test('sidebar opening keeps a failed manuscript draft mounted; leaving still requires a save', async t => {
  await mountWorkspace(t)
  await openBook()
  const prototype = IDBObjectStore.prototype
  const originalPut = prototype.put
  let failSave = true
  t.mock.method(prototype, 'put', function (entity, ...args) {
    if (failSave && this.name === 'entities' && entity.id === fixture.scene.id && typeof entity.content === 'string') throw new DOMException('Navigation manuscript disk full', 'QuotaExceededError')
    return originalPut.call(this, entity, ...args)
  })
  const originalError = console.error
  t.mock.method(console, 'error', (...args) => {
    if (args[0] !== 'Failed to persist document') originalError(...args)
  })
  const editor = view()
  const draft = 'Unsaved manuscript must survive Settings navigation.'
  await act(async () => editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: draft } }))
  await openBookSettings()
  assert.ok(view() === editor, 'Opening Settings retains the actual editor instance')
  assert.equal(view().state.doc.toString(), draft)
  assert.equal((await p.getEntity(fixture.scene.id)).content, sceneText)
  await click(ariaButton('Back to library'))
  await settle(() => document.body.textContent.includes('Could not save. Retry before leaving the workspace.'))
  assert.ok(Boolean(document.querySelector('.settings-sidebar')), 'Failed manuscript save keeps the sidebar and draft available')
  assert.equal(view().state.doc.toString(), draft)
  failSave = false
  await click(ariaButton('Back to library'))
  await settle(() => document.querySelector('.library-screen'))
  assert.equal((await p.getEntity(fixture.scene.id)).content, draft)
})

test('failed book Context saves block Home and Retry preserves the draft before leaving', async t => {
  await mountWorkspace(t)
  await openBook()
  await openBookSettings()
  await click(textButton('Context', document.querySelector('.settings-rail nav')))
  await settle(() => field('Previous Scenes to scan for Codex triggers'))
  const prototype = IDBObjectStore.prototype
  const originalPut = prototype.put
  let failSave = true
  t.mock.method(prototype, 'put', function (entity, ...args) {
    if (failSave && this.name === 'entities' && entity.bookId === fixture.book.id && entity.settingsType === 'context-book') throw new DOMException('Navigation Context disk full', 'QuotaExceededError')
    return originalPut.call(this, entity, ...args)
  })
  await change(field('Previous Scenes to scan for Codex triggers'), '7')
  await settle(() => document.body.textContent.includes('Context could not be saved.'))
  await click(ariaButton('Back to library'))
  await settle(() => document.querySelector('.settings-save-recovery'))
  const recovery = document.querySelector('.settings-save-recovery')
  assert.match(recovery.textContent, /Your unsaved changes are still here/)
  assert.ok(textButton('Leave without saving', recovery))
  assert.equal(document.querySelectorAll('.library-screen').length, 0)
  assert.equal(field('Previous Scenes to scan for Codex triggers').value, '7')
  assert.notEqual((await p.getBookContextSettings(fixture.book.id)).previousScenesForCodexTriggers, 7)
  failSave = false
  await click(textButton('Retry', document.querySelector('.settings-save-recovery')))
  await settle(() => document.querySelector('.library-screen'))
  assert.equal((await p.getBookContextSettings(fixture.book.id)).previousScenesForCodexTriggers, 7)
})

test('left Settings and right workspace coexist without replacing the editor or its undo history', async t => {
  await mountWorkspace(t)
  await openBook()
  const editor = view()
  const originalNode = document.querySelector('.cm-editor')
  await click(ariaButton('Open book workspace'))
  const rightPanel = document.querySelector('.book-panel')
  await openBookSettings()
  assert.ok(Boolean(document.querySelector('.settings-sidebar')), 'Settings is hosted in a left sidebar')
  assert.ok(document.querySelector('.book-panel') === rightPanel, 'Opening Settings leaves the right panel mounted')
  assert.ok(view() === editor, 'The editor instance is unchanged')
  assert.ok(document.querySelector('.cm-editor') === originalNode, 'The editor DOM stays mounted')
  assert.equal(document.querySelector('.floating-controls').inert, false)
  const draft = `${sceneText} Written while Settings is open.`
  await act(async () => editor.dispatch({ changes: { from: editor.state.doc.length, insert: ' Written while Settings is open.' } }))
  await click(ariaButton('Close settings'))
  await settle(() => !document.querySelector('.settings-sidebar'))
  assert.ok(view() === editor, 'Closing Settings does not remount the editor')
  assert.equal(editor.state.doc.toString(), draft)
  await act(async () => assert.ok(undo(editor), 'Undo still works after closing Settings'))
  assert.equal(editor.state.doc.toString(), sceneText)
  assert.ok(document.querySelector('.book-panel') === rightPanel, 'Closing Settings does not close the right panel')
})

test('Context preview follows live text, cursor and scene changes while the sidebar stays open', async t => {
  await mountWorkspace(t)
  await openBook()
  let second
  await act(async () => { second = await p.createStructuralEntity('scene', fixture.book.id, fixture.chapter.id, 'Sidebar second scene') })
  t.after(() => p.deleteEntityTree(second.id))
  await act(async () => { await p.saveDocumentContent(second.id, 'Second scene text.') })
  await openBookSettings()
  await click(textButton('Context', document.querySelector('.settings-rail nav')))
  await settle(() => document.querySelector('.context-scope-banner')?.textContent.includes(fixture.scene.title))
  const contextPanel = document.querySelector('#context-panel-scene')
  const tabs = [...document.querySelectorAll('[role="tab"][id^="context-tab-"]')]
  assert.deepEqual(tabs.map(tab => tab.textContent.trim()), ['Story', 'Codex', 'Chat'])
  assert.equal(tabs[0].getAttribute('aria-selected'), 'true')
  assert.equal(tabs[0].getAttribute('aria-controls'), contextPanel.id)
  assert.equal(contextPanel.getAttribute('aria-labelledby'), tabs[0].id)
  const picker = contextPanel.querySelector('.context-picker')
  const rules = contextPanel.querySelector('details.context-defaults-card')
  assert.ok(rules && !rules.open, 'Automatic rules start collapsed')
  assert.ok(picker.compareDocumentPosition(rules) & Node.DOCUMENT_POSITION_FOLLOWING, 'The source picker comes before automatic rules')
  assert.match(contextPanel.querySelector('h1').textContent, /Story context/i)
  assert.match(contextPanel.querySelector('.context-scope-banner').textContent, /all scenes in this book/i)
  const editor = view()
  const text = 'Live manuscript visible to the sidebar preview.'
  await act(async () => editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: text }, selection: { anchor: text.length } }))
  await settle(() => [...document.querySelectorAll('.context-preview-copy')].some(item => item.textContent.includes(text)))
  await act(async () => editor.dispatch({ selection: { anchor: 5 } }))
  await settle(() => document.querySelector('.context-inspector')?.textContent.includes(`Captured generation point: 5 of ${text.length}`))
  const sidebar = document.querySelector('.settings-sidebar')
  await click(ariaButton('Open book workspace'))
  await click(textButton('outline', document.querySelector('.book-panel nav')))
  const row = () => [...document.querySelectorAll('.outline-row .tree-label')].find(item => item.textContent.includes(second.title))
  await settle(row)
  await click(row())
  await settle(() => view()?.state.doc.toString() === 'Second scene text.' && document.querySelector('.context-scope-banner')?.textContent.includes(second.title))
  assert.ok(document.querySelector('.settings-sidebar') === sidebar, 'Scene navigation retains the sidebar')
})

test('Chat retains the unsent composer through Settings and a Media visit', async t => {
  await mountWorkspace(t)
  await openBook()
  await click(ariaButton('Open book workspace'))
  await click(textButton('chat', document.querySelector('.book-panel nav')))
  await settle(() => [...document.querySelectorAll('.arc-resource-row__open')].find(item => item.textContent.includes(chat.title)))
  await click([...document.querySelectorAll('.arc-resource-row__open')].find(item => item.textContent.includes(chat.title)))
  await settle(() => document.querySelector('.functional-chat h1')?.textContent === chat.title)
  const composer = document.querySelector('.chat-message-composer textarea')
  await change(composer, 'Unsent sidebar draft')
  const chatNode = document.querySelector('.functional-chat')
  await openBookSettings()
  assert.ok(document.querySelector('.functional-chat') === chatNode, 'Opening Settings retains Chat')
  assert.ok(document.querySelector('.chat-message-composer textarea') === composer, 'Composer stays mounted')
  assert.equal(composer.value, 'Unsent sidebar draft')
  await click(ariaButton('Close settings'))
  await settle(() => !document.querySelector('.settings-sidebar'))
  assert.equal(composer.value, 'Unsent sidebar draft')
  await click(ariaButton('Open Media'))
  await settle(() => document.querySelector('.image-workspace'))
  assert.equal(document.querySelector('[aria-label="Gallery scope"]').value, 'book')
  await click(textButton('Create', document.querySelector('.image-tabs-wrap')))
  await click(textButton('Review', document.querySelector('.image-tabs-wrap')))
  await click(ariaButton('Back'))
  await settle(() => !document.querySelector('.image-workspace'))
  assert.ok(document.querySelector('.functional-chat') === chatNode, 'The same conversation is mounted')
  assert.ok(document.querySelector('.chat-message-composer textarea') === composer, 'The composer is preserved')
  assert.equal(composer.value, 'Unsent sidebar draft')
})

function mobileViewport(t) {
  const originalWidth = window.innerWidth
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })
  t.after(() => Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth }))
}

async function openMobileManuscript(t, options = {}, typewriter = bookUi.typewriter) {
  mobileViewport(t)
  const focusMode = { ...bookUi.focusMode, ...options }
  profiles.saveSettingsProfile({ ...profile(selections.ui), ui: { ...bookUi, focusMode, typewriter } })
  await mountWorkspace(t)
  await openBook()
  await assertUi(bookUi)
  await act(async () => view().focus())
  return view()
}
const focused = () => Boolean(document.querySelector('.workspace-screen[data-focus-mode]'))
async function editAt(time, insert = ' word', userEvent = 'input.type') {
  const editor = view(), from = editor.state.doc.length
  await act(async () => editor.dispatch({
    changes: { from, insert }, selection: { anchor: from + insert.length },
    userEvent, annotations: Transaction.time.of(time),
  }))
}

test('focus-only typewriter scrolling follows scene typing and Enter, never selection or AI output', async t => {
  const editor = await openMobileManuscript(t, { mode: 'manual' }, { mode: 'focus', position: 'center' })
  const page = document.scrollingElement ?? document.documentElement
  const scene = document.querySelector('.story-editor')
  // Model a long manuscript with the caret below the screen after reading away.
  Object.defineProperty(page, 'scrollHeight', { configurable: true, value: 4000 })
  t.after(() => { delete page.scrollHeight; page.scrollTop = 0 })
  t.mock.method(editor, 'coordsAtPos', () => new DOMRect(30, window.innerHeight + 20, 1, 20))
  const measure = async () => {
    await act(async () => new Promise(resolve => editor.requestMeasure({ read: () => {}, write: () => resolve() })))
  }
  assert.equal(scene.dataset.typewriter, 'center')
  await editAt(0)
  await measure()
  assert.equal(page.scrollTop, 0)
  await click(ariaButton('Enter focus mode'))
  await measure()
  assert.equal(page.scrollTop, 0)
  await act(async () => editor.dispatch({ selection: { anchor: 2 } }))
  await editAt(500, ' generated', 'input.type.generate')
  await measure()
  assert.equal(page.scrollTop, 0)
  await editAt(1000, ' typed', 'input.type.compose')
  await measure()
  assert.equal(page.scrollTop, window.innerHeight / 2 + 30)
  page.scrollTop = 0
  await editAt(1500, '\n', 'input')
  await measure()
  assert.equal(page.scrollTop, window.innerHeight / 2 + 30)
  await act(async () => editor.contentDOM.click())
  assert.equal(focused(), false)
  assert.equal(scene.dataset.typewriter, 'center', 'Leaving focus keeps the space below the final line stable')
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 })
  await act(async () => window.dispatchEvent(new window.Event('resize')))
  assert.equal(scene.hasAttribute('data-typewriter'), false)
})

test('mobile automatic focus needs sustained typing and a fresh run after a tap', async t => {
  const editor = await openMobileManuscript(t)
  assert.equal(document.querySelector('.story-editor').hasAttribute('data-typewriter'), false)
  const instruction = '  Keep the whole draft.\n\nEven this last line.  '
  const prompt = document.querySelector('textarea[aria-label="generation prompt"]')
  await change(prompt, instruction)
  await act(async () => editor.focus())
  await editAt(0)
  await editAt(500)
  await editAt(1000, ' pasted', 'input.paste')
  await editAt(1500, ' streamed', 'input.type.generate')
  await editAt(2000, ' dictated', 'input.type.dictation')
  await editAt(2500)
  assert.equal(focused(), false)
  for (const time of [4000, 4500, 5000, 5500]) await editAt(time)
  assert.equal(focused(), false, 'A pause breaks the typing run')
  await editAt(6000, ' end', 'input.type.compose')
  assert.equal(focused(), true)
  assert.ok(!ariaButton('Session word count'), 'Automatic focus hides the counter by default')
  assert.equal(document.querySelector('.floating-control-group').hasAttribute('inert'), true)
  assert.equal(document.querySelector('.floating-controls .save-state').hasAttribute('inert'), true)
  assert.equal(Boolean(ariaButton('Generate').closest('[inert]')), true)
  assert.equal(Boolean(prompt.closest('[inert]')), true)
  await act(async () => window.dispatchEvent(new window.Event('scroll')))
  assert.equal(focused(), true)
  await act(async () => editor.contentDOM.click())
  assert.equal(focused(), false)
  assert.ok(view() === editor && document.activeElement === editor.contentDOM, 'The same manuscript keeps keyboard focus')
  assert.ok(prompt === document.querySelector('textarea[aria-label="generation prompt"]'), 'The drawer input stays mounted')
  assert.equal(prompt.value, instruction)
  assert.equal(Boolean(prompt.closest('[inert]')), false)
  for (const time of [6100, 6600, 7100, 7600]) await editAt(time)
  assert.equal(focused(), false)
  await editAt(8100)
  assert.equal(focused(), true)
  t.mock.method(editor, 'coordsAtPos', () => new DOMRect(30, 180, 10, 18))
  await act(async () => editor.dispatch({ selection: { anchor: 0, head: 3 } }))
  await settle(() => document.querySelector('.selection-tools'))
  assert.equal(focused(), true, 'Selection tools can open over the focused manuscript')
})

test('the mobile session sheet shows live totals and only resets statistics after confirmation', async t => {
  const editor = await openMobileManuscript(t, { mode: 'off' })
  const badge = () => ariaButton('Session word count')
  const totals = () => Array.from(document.querySelectorAll('.session-sheet dd'), el => el.textContent)
  assert.equal(badge().textContent, '0')
  await editAt(0, ' Two words.')
  await editAt(500, ' Generated text.', 'input.type.generate')
  assert.equal(badge().textContent, '+2')
  await click(badge())
  assert.equal(totals()[0], '+2')
  assert.equal(totals()[2], '8')
  const book = totals()[3]
  assert.ok(Number(book) >= 8)
  await click(textButton('Reset session'))
  await click(textButton('Cancel'))
  assert.equal(badge().textContent, '+2')
  await click(textButton('Reset session'))
  await click(textButton('Confirm reset'))
  assert.deepEqual(totals(), ['0', '0 min', '8', book])
  assert.equal(editor.state.doc.toString(), sceneText + ' Two words. Generated text.')
  await click(ariaButton('Close writing session'))
  assert.ok(!document.querySelector('.session-sheet'))
  assert.equal(badge().textContent, '0')
})

test('manual focus keeps chosen controls and the session count across taps and generation', async t => {
  const editor = await openMobileManuscript(t, { mode: 'manual', keepWordCount: true, keepGenerate: true })
  for (const time of [0, 500, 1000, 1500, 2000]) await editAt(time)
  assert.equal(focused(), false)
  await click(ariaButton('Enter focus mode'))
  assert.equal(focused(), true)
  assert.equal(document.querySelector('.focus-word-count').textContent, '+5')
  assert.equal(Boolean(ariaButton('Generate').closest('[inert]')), false)
  assert.equal(Boolean(ariaButton('Open Generate actions').closest('[inert]')), true)
  assert.equal(document.querySelector('.floating-controls .save-state').hasAttribute('inert'), true)
  await act(async () => editor.contentDOM.click())
  await editAt(2500, ' one <!-- private comment -->')
  await click(ariaButton('Enter focus mode'))
  assert.equal(document.querySelector('.focus-word-count').textContent, '+6')
  await editAt(3000, ' [DELAY_MS:5000]')
  await click(ariaButton('Generate'))
  await settle(() => ariaButton('Stop generation'))
  assert.ok(document.querySelector('.generation-running .generation-activity-strip'))
  assert.equal(Boolean(ariaButton('Stop generation').closest('[inert]')), false)
  assert.equal(Boolean(document.querySelector('.generate-control-shell .lucide-mic')), false)
  await click(ariaButton('Stop generation'))
  await settle(() => !ariaButton('Stop generation'))
  assert.equal(focused(), true)
})

test('a short delay keeps save status independently and resizing to desktop restores controls', async t => {
  await openMobileManuscript(t, { delaySeconds: 1, keepSaveIndicator: true })
  for (const time of [0, 500, 1000]) await editAt(time)
  assert.equal(focused(), true)
  assert.equal(document.querySelector('.floating-controls .save-state').hasAttribute('inert'), false)
  assert.equal(Boolean(ariaButton('Generate').closest('[inert]')), true)
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 })
  await act(async () => window.dispatchEvent(new window.Event('resize')))
  for (const time of [1500, 2000, 2500]) await editAt(time)
  assert.equal(focused(), false)
})

test('Off leaves mobile controls visible and has no manual entry point', async t => {
  await openMobileManuscript(t, { mode: 'off' })
  for (const time of [0, 500, 1000, 1500, 2000]) await editAt(time)
  assert.equal(focused(), false)
  assert.equal(Boolean(ariaButton('Enter focus mode')), false)
})

test('focus never conceals a sync conflict or local save failure', async t => {
  const sync = await moduleAt('features/sync/sync-persistence')
  const bookId = fixture.book.id
  await openMobileManuscript(t, { mode: 'manual' })
  await click(ariaButton('Enter focus mode'))
  const status = () => document.querySelector('.floating-controls .save-state')
  assert.equal(status().hasAttribute('inert'), true)
  t.after(() => sync.disconnectBookSync(bookId))
  await act(async () => sync.saveSyncConnection(
    { bookId, endpoint: 'https://sync.invalid', remoteBookId: bookId, createdAt: 1, updatedAt: 1 },
    { bookId, status: 'conflict', remoteETag: '', localContentHash: '', updatedAt: 1 },
  ))
  await settle(() => status().textContent.includes('Sync conflict'))
  assert.equal(status().hasAttribute('inert'), false)
  await act(async () => sync.disconnectBookSync(bookId))
  await settle(() => status().hasAttribute('inert'))
  const put = IDBObjectStore.prototype.put
  t.mock.method(IDBObjectStore.prototype, 'put', function (entity, ...args) {
    if (this.name === 'entities' && entity.id === fixture.scene.id) throw new DOMException('Disk full', 'QuotaExceededError')
    return put.call(this, entity, ...args)
  })
  await editAt(0)
  await settle(() => status().textContent.includes('Save failed'))
  assert.equal(status().hasAttribute('inert'), false)
  assert.equal(focused(), true)
})

test('the existing mobile settings controls remain intact and background focus is restored', async t => {
  mobileViewport(t)
  await mountWorkspace(t)
  await openBook()
  const opener = ariaButton('Open current book settings')
  opener.focus()
  const editor = view()
  await click(ariaButton('Open book workspace'))
  await openBookSettings()
  assert.deepEqual(railLabels(), ['Profiles', 'Context'])
  assert.equal(document.querySelectorAll('.settings-sidebar > header').length, 0, 'No new header or title is introduced')
  const close = ariaButton('Close settings')
  assert.ok(close.classList.contains('settings-close'), 'The original X control is reused')
  assert.ok(Boolean(close.querySelector('svg.lucide-x')), 'The original X icon is reused')
  assert.equal(document.querySelector('.floating-controls').inert, true)
  assert.equal(document.body.style.overflow, 'hidden')
  assert.equal(document.querySelectorAll('.book-panel').length, 0, 'Mobile keeps only one fullscreen panel visible')
  assert.ok(document.activeElement === close, `Focus moves into the mobile panel (active: ${document.activeElement?.tagName} / ${document.activeElement?.getAttribute('aria-label')})`)
  const lateControl = document.createElement('button')
  lateControl.textContent = 'Late-mounted background control'
  document.querySelector('.workspace-screen').append(lateControl)
  await settle(() => lateControl.inert === true)
  await click(close)
  await settle(() => !document.querySelector('.settings-sidebar'))
  assert.ok(view() === editor, 'Mobile closing also retains the editor instance')
  assert.equal(document.querySelector('.floating-controls').inert, false)
  assert.equal(document.body.style.overflow, '')
  assert.ok(document.activeElement === opener, 'Focus returns to the existing opener')
  lateControl.remove()
})

test('Settings can open during streaming without unmounting or stopping generation', async t => {
  await mountWorkspace(t)
  await openBook()
  const editor = view()
  // Keep the fake response in flight until the test clicks Stop after navigation.
  await act(async () => editor.dispatch({ changes: { from: editor.state.doc.length, insert: ' [DELAY_MS:5000]' } }))
  await click(ariaButton('Generate'))
  await settle(() => ariaButton('Stop generation'))
  await openBookSettings()
  assert.ok(view() === editor, 'Streaming editor remains mounted')
  assert.ok(Boolean(ariaButton('Stop generation')), 'Generation continues with Settings open')
  await click(ariaButton('Close settings'))
  await settle(() => !document.querySelector('.settings-sidebar'))
  assert.ok(view() === editor)
  await click(ariaButton('Stop generation'))
  await settle(() => !ariaButton('Stop generation'))
})

test('failed sidebar Context blocks Generate without discarding the manuscript or settings draft', async t => {
  await mountWorkspace(t)
  await openBook()
  const editor = view()
  await openBookSettings()
  await click(textButton('Context', document.querySelector('.settings-rail nav')))
  await settle(() => field('Previous Scenes to scan for Codex triggers'))
  const originalPut = IDBObjectStore.prototype.put
  let failSave = true
  t.mock.method(IDBObjectStore.prototype, 'put', function (entity, ...args) {
    if (failSave && this.name === 'entities' && entity.bookId === fixture.book.id && entity.settingsType === 'context-book') throw new DOMException('Sidebar context disk full', 'QuotaExceededError')
    return originalPut.call(this, entity, ...args)
  })
  await change(field('Previous Scenes to scan for Codex triggers'), '9')
  await settle(() => document.body.textContent.includes('Context could not be saved.'))
  await click(ariaButton('Generate'))
  await settle(() => document.body.textContent.includes('Retry saving in Settings before continuing.'))
  assert.ok(view() === editor, 'Failed settings save keeps the editor mounted')
  assert.equal(editor.state.doc.toString(), sceneText)
  assert.equal(field('Previous Scenes to scan for Codex triggers').value, '9')
  assert.equal(ariaButton('Stop generation'), undefined, 'No request starts with stale Context')
  failSave = false
  await click(textButton('Retry saving', document.querySelector('.context-save-status')))
  await settle(() => document.querySelector('.context-save-status')?.textContent === 'Saved')
  assert.equal((await p.getBookContextSettings(fixture.book.id)).previousScenesForCodexTriggers, 9)
})

test('sidebar Chat Context updates the mounted request preview and failed saves block switching chats', async t => {
  await mountWorkspace(t)
  await openBook()
  const originalProfile = (await chats.getChat(chat.id)).contextProfile
  let entry, secondChat
  await act(async () => {
    entry = await p.createCodexEntry(fixture.book.id, 'Sidebar selected article', 'Character')
    await p.saveDocumentContent(entry.id, 'SIDEBAR_PREVIEW_CONTEXT_MARKER')
    secondChat = await chats.createChat(fixture.book.id, 'Sidebar second chat')
  })
  t.after(async () => { await chats.saveChatContextProfile(chat.id, originalProfile); await p.deleteEntityTree(entry.id); await p.deleteEntityTree(secondChat.id) })
  await click(ariaButton('Open book workspace'))
  await click(textButton('chat', document.querySelector('.book-panel nav')))
  const row = title => [...document.querySelectorAll('.book-panel .arc-resource-row__open')].find(item => item.textContent.includes(title))
  await settle(() => row(chat.title))
  await click(row(chat.title))
  await settle(() => document.querySelector('.functional-chat h1')?.textContent === chat.title)
  const composer = document.querySelector('.chat-message-composer textarea')
  await change(composer, 'Chat draft retained during Context changes')
  await click(textButton('Request composition'))
  await settle(() => document.querySelector('.chat-request-preview')?.textContent.includes('Request preview'))
  assert.ok(!document.querySelector('.chat-request-preview').textContent.includes('SIDEBAR_PREVIEW_CONTEXT_MARKER'))
  await openBookSettings()
  await click(textButton('Context', document.querySelector('.settings-rail nav')))
  const sourceCheckbox = () => [...document.querySelectorAll('.settings-sidebar .context-selection-row')].find(item => item.textContent.includes(entry.title))?.querySelector('input[type="checkbox"]')
  await settle(sourceCheckbox)
  await click(sourceCheckbox())

  await settle(() => document.querySelector('.chat-request-preview')?.textContent.includes('SIDEBAR_PREVIEW_CONTEXT_MARKER'))
  await click(ariaButton('Close request composition'))
  assert.equal(composer.value, 'Chat draft retained during Context changes')
  assert.deepEqual((await chats.getChat(chat.id)).contextProfile.codexEntryIds, [entry.id])
  const originalPut = IDBObjectStore.prototype.put
  let failSave = true
  t.mock.method(IDBObjectStore.prototype, 'put', function (entity, ...args) {
    if (failSave && this.name === 'entities' && entity.id === chat.id) throw new DOMException('Sidebar chat disk full', 'QuotaExceededError')
    return originalPut.call(this, entity, ...args)
  })
  await click(sourceCheckbox())
  await settle(() => document.body.textContent.includes('Context could not be saved.'))
  await click(ariaButton('Open book workspace'))
  await settle(() => row(secondChat.title))
  await click(row(secondChat.title))
  await settle(() => document.body.textContent.includes('Retry saving in Settings before continuing.'))
  assert.equal(document.querySelector('.functional-chat h1').textContent, chat.title)
  assert.equal(sourceCheckbox().checked, false, 'Failed save retains the edited selection')
  assert.equal(composer.value, 'Chat draft retained during Context changes')
  failSave = false
  await click(row(secondChat.title))
  await settle(() => document.querySelector('.functional-chat h1')?.textContent === secondChat.title && document.querySelector('.context-scope-banner')?.textContent.includes(secondChat.title))
  assert.deepEqual((await chats.getChat(chat.id)).contextProfile.codexEntryIds, [])
  assert.deepEqual((await chats.getChat(secondChat.id)).contextProfile.codexEntryIds, [])
  assert.ok(Boolean(document.querySelector('.settings-sidebar')), 'The same sidebar follows the newly selected chat')
})

test('new chats wait for Context saves and copy the active chat selections into the sidebar', async t => {
  await mountWorkspace(t)
  await openBook()
  const originalProfile = (await chats.getChat(chat.id)).contextProfile
  const beforeIds = new Set((await chats.listChats(fixture.book.id)).map(item => item.id))
  let entry
  let failSave = false
  t.after(async () => {
    failSave = false
    await chats.saveChatContextProfile(chat.id, originalProfile)
    if (entry) await p.deleteEntityTree(entry.id)
    for (const item of await chats.listChats(fixture.book.id)) if (!beforeIds.has(item.id)) await p.deleteEntityTree(item.id)
  })
  await act(async () => {
    entry = await p.createCodexEntry(fixture.book.id, 'Inherited context article', 'Character')
  })
  await click(ariaButton('Open book workspace'))
  await click(textButton('chat', document.querySelector('.book-panel nav')))
  const row = () => [...document.querySelectorAll('.book-panel .arc-resource-row__open')].find(item => item.textContent.includes(chat.title))
  await settle(row)
  await click(row())
  await settle(() => document.querySelector('.functional-chat h1')?.textContent === chat.title)
  const copiedNotice = () => document.querySelector('.arc-toast--success p')?.textContent
  assert.equal(copiedNotice(), undefined, 'Opening an existing chat does not announce copied selections')
  await openBookSettings()
  await click(textButton('Context', document.querySelector('.settings-rail nav')))
  const sourceCheckbox = () => [...document.querySelectorAll('.settings-sidebar .context-selection-row')].find(item => item.textContent.includes(entry.title))?.querySelector('input[type="checkbox"]')
  await settle(sourceCheckbox)
  const originalPut = IDBObjectStore.prototype.put
  failSave = true
  t.mock.method(IDBObjectStore.prototype, 'put', function (entity, ...args) {
    if (failSave && this.name === 'entities' && entity.id === chat.id) throw new DOMException('Context disk full', 'QuotaExceededError')
    return originalPut.call(this, entity, ...args)
  })
  await click(sourceCheckbox())
  await settle(() => document.body.textContent.includes('Context could not be saved.'))
  await click(ariaButton('Open book workspace'))
  await settle(() => textButton('New', document.querySelector('.chat-sidebar')))
  await click(textButton('New', document.querySelector('.chat-sidebar')))
  await settle(() => document.body.textContent.includes('Retry saving in Settings before continuing.'))
  assert.equal((await chats.listChats(fixture.book.id)).length, beforeIds.size, 'A failed Context save prevents chat creation')
  failSave = false
  await click(textButton('New', document.querySelector('.chat-sidebar')))
  await settle(() => document.querySelector('.functional-chat h1')?.textContent === 'New chat' && sourceCheckbox()?.checked)
  assert.equal(copiedNotice(), `Selections copied from ${chat.title}`)
  const created = (await chats.listChats(fixture.book.id)).find(item => !beforeIds.has(item.id))
  assert.ok(Boolean(created), 'The new chat was persisted')
  assert.deepEqual(created.contextProfile.codexEntryIds, [entry.id])
  assert.deepEqual((await chats.getChat(chat.id)).contextProfile.codexEntryIds, [entry.id])
  assert.deepEqual((await p.getGenerationContextProfile(fixture.book.id, 'scene')).codexEntryIds, [])
  await click(ariaButton('Open book workspace'))
  await settle(row)
  await click(row())
  await settle(() => document.querySelector('.functional-chat h1')?.textContent === chat.title)
  assert.equal(copiedNotice(), undefined, 'The notice belongs to the newly opened chat')
})

for (const destination of ['global', 'home']) {
  test(`discarded Context reloads saved values when ${destination} navigation keeps the sidebar mounted`, async t => {
    await mountWorkspace(t)
    await openBook()
    const originalContext = await p.getBookContextSettings(fixture.book.id)
    await openBookSettings()
    await click(textButton('Context', document.querySelector('.settings-rail nav')))
    await settle(() => field('Previous Scenes to scan for Codex triggers'))
    const originalPut = IDBObjectStore.prototype.put
    let failContext = true
    t.mock.method(IDBObjectStore.prototype, 'put', function (entity, ...args) {
      if (this.name === 'entities' && (failContext && entity.settingsType === 'context-book' && entity.bookId === fixture.book.id || destination === 'home' && entity.id === fixture.scene.id)) throw new DOMException('Discard navigation disk full', 'QuotaExceededError')
      return originalPut.call(this, entity, ...args)
    })
    const originalError = console.error
    t.mock.method(console, 'error', (...args) => { if (args[0] !== 'Failed to persist document') originalError(...args) })
    await change(field('Previous Scenes to scan for Codex triggers'), '99')
    await settle(() => document.body.textContent.includes('Context could not be saved.'))
    if (destination === 'home') await act(async () => view().dispatch({ changes: { from: view().state.doc.length, insert: 'Unsaved manuscript.' } }))
    await click(ariaButton(destination === 'global' ? 'Global Settings' : 'Back to library'))
    await settle(() => document.querySelector('.settings-save-recovery'))
    await click(textButton('Leave without saving', document.querySelector('.settings-save-recovery')))
    if (destination === 'global') {
      await settle(() => textButton(`Back to Profiles · ${fixture.book.title}`))
      await click(textButton(`Back to Profiles · ${fixture.book.title}`))
      await settle(() => field('UI'))
      await click(textButton('Context', document.querySelector('.settings-rail nav')))
    } else await settle(() => document.body.textContent.includes('Could not save. Retry before leaving the workspace.'))
    await settle(() => field('Previous Scenes to scan for Codex triggers'))
    assert.equal(field('Previous Scenes to scan for Codex triggers').value, String(originalContext.previousScenesForCodexTriggers), 'Discard resets visible values to the persisted Context')
    assert.equal(document.querySelector('.context-save-status').textContent, 'Saved')
    failContext = false
    const previousScene = [...document.querySelectorAll('.context-defaults-card label')].find(item => item.textContent.includes('Previous Scene when empty'))?.querySelector('input[type="checkbox"]')
    await click(previousScene)
    await settle(() => document.querySelector('.context-save-status')?.textContent === 'Saved')
    assert.equal((await p.getBookContextSettings(fixture.book.id)).previousScenesForCodexTriggers, originalContext.previousScenesForCodexTriggers, 'A later edit cannot revive the discarded Context value')
  })
}
