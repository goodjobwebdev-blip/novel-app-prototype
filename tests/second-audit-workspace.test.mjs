import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { transpileSourceTree } from './transpile-source-tree.mjs'
import { assignBookTestProfiles } from './settings-profile-fixture.mjs'
const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/' })
after(() => dom.window.close())
dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true }
dom.window.HTMLDialogElement.prototype.close = function () { this.open = false }
for (const key of ['window', 'document', 'HTMLElement', 'CustomEvent', 'localStorage', 'sessionStorage']) globalThis[key] = dom.window[key]
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.requestAnimationFrame = callback => setTimeout(callback, 0)
globalThis.cancelAnimationFrame = clearTimeout
const React = await import('react'), { act } = React
const { createRoot } = await import('react-dom/client')
const dir = mkdtempSync(new URL('../node_modules/.second-workspace-', import.meta.url))
after(() => rmSync(dir, { recursive: true, force: true }))
transpileSourceTree(dir)
// Only browser layout/editor rendering is substituted. Navigation, save queues,
// summary generation, resource policy and IndexedDB remain the actual app code.
writeFileSync(`${dir}/features/editor/MarkdownEditor.mjs`, `
import React, { forwardRef, useImperativeHandle } from 'react';
export default forwardRef(function Editor({ value, onChange, ariaLabel, readOnly }, ref) {
  useImperativeHandle(ref, () => ({ getMarkdown: () => value, captureAutocompleteSnapshot: () => null,
    clearAutocompleteSuggestion() {}, setAutocompleteSuggestion: () => false }));
  return React.createElement('textarea', { 'data-test-editor': true, 'aria-label': ariaLabel, value, readOnly,
    onChange: event => onChange(event.target.value) });
});`)
const at = name => import(pathToFileURL(`${dir}/${name}.mjs`))
const p = await at('data/persistence'), ai = await at('shared/ai/ai-settings'), profiles = await at('features/settings/settings-profiles')
const { default: Workspace } = await at('app/Workspace')
after(async () => { (await p.database()).close() })
const button = text => [...document.querySelectorAll('button')].find(row => row.getAttribute('aria-label') === text || row.textContent.trim() === text)
const editor = () => document.querySelector('[data-test-editor]')
async function settle(predicate) {
  for (let i = 0; i < 200 && !predicate(); i++) await act(async () => new Promise(r => setTimeout(r, 10)))
  assert.ok(predicate(), document.body.textContent)
  // A visible editor/library can precede queued profile/summary reads. Drain
  // earlier IndexedDB work inside act rather than allowing late UI updates.
  await act(async () => { const db = await p.database(); await db.transaction('rw', db.table('entities'), async () => {}) })
}
async function click(target) { assert.ok(target, 'navigation control exists'); await act(async () => target.click()) }
async function edit(text) {
  const target = editor(); assert.ok(target && !target.readOnly, 'editor remains editable')
  await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(target, text); target.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
}
async function mount(t, beforeRender = async () => {}) {
  await p.ensurePrototypeSeed('demo')
  const settings = { ...ai.initialAiSettings, provider: 'nanogpt', apiKey: 'synthetic', baseUrl: 'https://provider.invalid/v1', supportModel: 'test', supportModelContextLength: 100000 }
  ai.saveAiSettings(settings)
  const f = await p.createBook(settings, `Audit ${crypto.randomUUID()}`)
  await assignBookTestProfiles({ persistence: p, ai, profiles }, f.book.id, settings, ['text', 'summary'])
  await p.saveDocumentContent(f.scene.id, 'Original manuscript')
  await beforeRender(f)
  const warnings = [], originalError = console.error
  t.mock.method(console, 'error', (...args) => { warnings.push(args.map(String).join(' ')); originalError(...args) })
  const root = createRoot(document.getElementById('root'))
  t.after(async () => {
    await act(async () => root.unmount())
    assert.equal(warnings.filter(message => /not wrapped in act|unmounted component/i.test(message)).length, 0, 'asynchronous Workspace completion stays inside act')
  })
  await act(async () => root.render(React.createElement(Workspace)))
  await settle(() => [...document.querySelectorAll('.library-book')].some(row => row.textContent.includes(f.book.title)))
  await click([...document.querySelectorAll('.library-book')].find(row => row.textContent.includes(f.book.title)))
  await settle(() => editor()?.value === 'Original manuscript')
  return f
}
function gate() { let release, enter; const entered = new Promise(r => enter = r), held = new Promise(r => release = r); return { entered, release, async wait() { enter(); await held } } }

test('Outline chapter numbers span Acts, collapsed chapters and standalone chapters just like Plan', async t => {
  await mount(t, async ({ book }) => {
    for (const title of ['Departure', 'Homecoming']) {
      const act = await p.createStructuralEntity('act', book.id, book.id, title)
      await p.createStructuralEntity('chapter', book.id, act.id, 'Repeated title')
    }
  })
  await click(button('Open book workspace'))
  await click([...document.querySelectorAll('.book-panel nav button')].find(item => item.textContent.trim() === 'outline'))
  await settle(() => button('Collapse Departure'))
  const chapterLabels = () => [...document.querySelectorAll('.outline-row .tree-label small')]
    .map(label => label.textContent.split(' · ')[0]).filter(label => label.startsWith('Chapter '))
  assert.deepEqual(chapterLabels(), ['Chapter 1', 'Chapter 2', 'Chapter 3'])
  await click(button('Collapse Departure'))
  assert.deepEqual(chapterLabels(), ['Chapter 2', 'Chapter 3'])
})

test('a writer can plan from a dirty draft and return to the same scene card after drafting', async t => {
  const f = await mount(t)
  await edit('The ferry leaves at dawn.')
  await click(button('Open book plan'))
  const plan = () => document.querySelector('main[aria-label="Book plan"]')
  await settle(() => plan() && !editor())
  assert.equal((await p.getEntity(f.scene.id)).content, 'The ferry leaves at dawn.')
  await click(button(`Plan ${f.scene.title}`))
  await click(button('Open draft'))
  await settle(() => editor()?.value === 'The ferry leaves at dawn.')
  await click(button('Open book plan'))
  await settle(() => plan() && !editor())
  assert.ok(button('Open draft'), 'The writer returns to the expanded scene')
  await click(button('Back to workspace'))
  await settle(() => editor()?.value === 'The ferry leaves at dawn.')
})

async function otherTabEntities(t) {
  const other = new Dexie((await p.database()).name)
  t.after(() => other.close())
  await other.open()
  return other.table('entities')
}

const thread = { id: 'key', name: 'Missing key', color: '#b67629', status: 'Unresolved', description: 'Where is it?' }
const clue = { threadId: thread.id, note: 'The key is gone.' }
const sheetAlert = () => document.querySelector('.plot-thread-sheet [role="alert"]')
const field = label => document.querySelector(`dialog [aria-label="${label}"]`)
async function writeField(label, text) {
  const input = field(label)
  assert.ok(input, 'Expected a field for ' + label)
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, text)
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
}

async function openThreadPlan(t) {
  const f = await mount(t)
  const remote = await otherTabEntities(t)
  // The other window creates a thread after this workspace opened the book.
  await remote.update(f.book.id, { plotThreads: [thread] })
  await remote.update(f.scene.id, { plotThreadLinks: [clue] })
  const next = { ...f.scene, id: crypto.randomUUID(), title: 'The attic', order: 1, content: 'Inside the trunk.',
    plotThreadLinks: [{ threadId: thread.id, note: 'The key turns up.' }] }
  await remote.put(next)
  await click(button('Open book plan'))
  await settle(() => button('Threads') && !editor())
  await click(button('Threads'))
  await click(button('Open thread Missing key'))
  return { ...f, next, remote }
}

test('Workspace keeps the selected timeline and notes after non-throwing failures, then opens the right scene on retry', async t => {
  const { scene, next, remote } = await openThreadPlan(t)
  const current = await remote.get(scene.id)
  await remote.delete(scene.id)
  await remote.delete(next.id)
  // The active scene normally takes the cached-document shortcut. Neither
  // that path nor a missing destination may count as a successful transition.
  for (const target of [scene, next]) {
    await click(button('Open scene ' + target.title))
    await settle(() => sheetAlert() && !button('Open scene ' + target.title)?.disabled)
    assert.match(sheetAlert().textContent, /Could not open this scene/)
    assert.equal(document.querySelector('dialog h2').textContent, thread.name)
    assert.deepEqual([...document.querySelectorAll('.plot-thread-note')].map(row => row.textContent),
      [clue.note, next.plotThreadLinks[0].note])
    assert.ok(!editor())
  }
  await remote.put(current)
  await remote.put({ ...next, hiddenInBook: true })
  await click(button('Open scene The attic'))
  await settle(() => sheetAlert() && !button('Open scene The attic')?.disabled)
  assert.ok(!editor())
  await remote.put(next)
  await click(button('Open scene The attic'))
  await settle(() => editor()?.value === next.content)
  assert.ok(!document.querySelector('dialog'))
  await click(button('Open book plan'))
  await settle(() => !editor() && button('Threads'))
  assert.ok(!document.querySelector('dialog'), 'A successful open clears the sheet for the next visit')
})

test('a timeline event for the active scene reopens its latest saved prose after a concurrent edit', async t => {
  const { scene, remote } = await openThreadPlan(t)
  await remote.update(scene.id, { content: 'A new ending from another tab.', updatedAt: Date.now() })
  await click(button('Open scene ' + scene.title))
  await settle(() => editor()?.value === 'A new ending from another tab.')
  assert.ok(!document.querySelector('dialog'))
})

test('a Plan conflict keeps local text when another tab moves the scene out of focus and reopens fresh data', async t => {
  const { scene, chapter } = await mount(t)
  const remote = await otherTabEntities(t)
  t.mock.method(window, 'confirm', () => true)
  await click(button('Open book plan'))
  await settle(() => button('Focus on ' + chapter.title) && !editor())
  await click(button('Focus on ' + chapter.title))
  await click(button('Plan ' + scene.title))
  await click(button('Add description'))
  const draft = () => document.querySelector('.plan-form textarea')
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(draft(), 'My description')
    draft().dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })

  const destination = { ...chapter, id: crypto.randomUUID(), title: 'The attic', order: 1 }
  await remote.put(destination)
  await remote.update(scene.id, { parentId: destination.id, title: 'Return', planDescription: 'Their description' })
  await click(button('Save description'))
  await settle(() => document.querySelector('.plan-form [role="alert"]'))
  assert.match(document.querySelector('.plan-form [role="alert"]').textContent, /changed in another editor/)
  assert.equal(draft().value, 'My description')
  assert.equal((await remote.get(scene.id)).planDescription, 'Their description')
  assert.ok(!button('Plan ' + scene.title), 'The stale card is gone')
  await click(button('Cancel'))
  await act(async () => {
    const scope = document.querySelector('select[aria-label="Planning scope"]')
    scope.value = destination.id
    scope.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  })
  await click(button('Plan Return'))
  await click(button('Edit description'))
  assert.equal(draft().value, 'Their description')
})

test('Workspace retains unsaved edits after conflicts and reopens fresh versions of threads and scene notes', async t => {
  const { book, scene, remote } = await openThreadPlan(t)
  t.mock.method(window, 'confirm', () => true)
  await click(button('Edit thread'))
  await writeField('Thread description', 'My description')
  const revised = { ...thread, description: 'Their description' }
  await remote.update(book.id, { plotThreads: [revised] })
  await click(button('Save thread'))
  await settle(() => sheetAlert())
  assert.match(sheetAlert().textContent, /changed in another editor/)
  assert.equal(field('Thread description').value, 'My description')
  assert.equal((await remote.get(book.id)).plotThreads[0].description, revised.description)
  await click(button('Back to threads'))
  await click(button('Open thread Missing key'))
  await click(button('Edit thread'))
  assert.equal(field('Thread description').value, revised.description)
  await click(button('Close threads'))
  await click(button('Plan ' + scene.title))
  await click(button('Edit scene threads'))
  await writeField('Note for Missing key', 'My note')
  await remote.update(scene.id, { plotThreadLinks: [{ ...clue, note: 'Their note' }] })
  await click(button('Save links'))
  await settle(() => sheetAlert())
  assert.match(sheetAlert().textContent, /changed in another editor/)
  assert.equal(field('Note for Missing key').value, 'My note')
  await click(button('Close scene threads'))
  await click(button('Edit scene threads'))
  assert.equal(field('Note for Missing key').value, 'Their note')
  await writeField('Note for Missing key', 'Reconciled note')
  await click(button('Save links'))
  await settle(() => !document.querySelector('dialog'))
  assert.equal((await remote.get(scene.id)).plotThreadLinks[0].note, 'Reconciled note')
})

test('export from a clean Workspace reads newer saved book and scene values without writing stale drafts', async t => {
  const f = await mount(t)
  await edit('First edit saved by this tab.')
  await settle(() => document.querySelector('.save-state.saved'))
  assert.equal((await p.getEntity(f.scene.id)).content, 'First edit saved by this tab.')
  await click(button('Open book workspace'))
  await click([...document.querySelectorAll('.book-panel nav button')].find(row => row.textContent === 'book'))
  await settle(() => button('Export manuscript'))
  const remote = await otherTabEntities(t)
  await remote.update(f.scene.id, { content: 'Latest text saved in another tab.', updatedAt: Date.now() })
  await remote.update(f.book.id, { title: 'New title from another tab', updatedAt: Date.now() })
  assert.equal(editor().value, 'First edit saved by this tab.')
  const sceneBefore = await p.getEntity(f.scene.id), bookBefore = await p.getEntity(f.book.id)
  let url
  t.mock.method(dom.window.HTMLAnchorElement.prototype, 'click', function () { url = this.href })
  t.after(() => { if (url) URL.revokeObjectURL(url) })
  await click(button('Export manuscript'))
  await settle(() => Boolean(url))
  const downloaded = await (await fetch(url)).text()
  assert.match(downloaded, /^# New title from another tab\n/)
  assert.match(downloaded, /Latest text saved in another tab\./)
  await act(async () => { window.dispatchEvent(new dom.window.Event('pagehide')) })
  await settle(() => document.querySelector('.save-state.saved'))
  const sceneAfter = await p.getEntity(f.scene.id), bookAfter = await p.getEntity(f.book.id)
  assert.equal(sceneAfter.content, sceneBefore.content)
  assert.equal(sceneAfter.updatedAt, sceneBefore.updatedAt)
  assert.equal(bookAfter.title, bookBefore.title)
  assert.equal(bookAfter.updatedAt, bookBefore.updatedAt)
})

test('export with a divergent unsaved scene keeps both drafts and reports the conflict', async t => {
  const f = await mount(t)
  await click(button('Open book workspace'))
  await click([...document.querySelectorAll('.book-panel nav button')].find(row => row.textContent === 'book'))
  await settle(() => button('Export manuscript'))
  const remote = await otherTabEntities(t)
  await edit('Uncommitted local scene')
  await remote.update(f.scene.id, { content: 'Concurrent scene from a different tab.', updatedAt: Date.now() })
  let downloaded = false
  t.mock.method(dom.window.HTMLAnchorElement.prototype, 'click', () => { downloaded = true })
  await click(button('Export manuscript'))
  await settle(() => document.querySelector('[aria-label="Document save conflict"]'))
  assert.equal(downloaded, false)
  assert.equal((await p.getEntity(f.scene.id)).content, 'Concurrent scene from a different tab.')
  assert.equal(editor().value, 'Uncommitted local scene')
})

for (const removed of ['Book', 'scene']) {
  test('a dirty scene stays recoverable when another tab removes its ' + removed, async t => {
    const { book, scene } = await mount(t)
    const remote = await otherTabEntities(t)
    const local = 'Only this editor contains **the ending**.'
    await edit(local)
    await remote.delete(scene.id)
    if (removed === 'Book') await remote.delete(book.id)
    await act(async () => { window.dispatchEvent(new dom.window.Event('focus')) })
    await settle(() => document.querySelector('[aria-label="Document unavailable"]'))
    assert.equal(editor().value, local)
    assert.equal(editor().readOnly, true)
    await click(button('Recover draft'))
    const recovered = () => document.querySelector('[aria-label="Unsaved scene draft"]')?.value
    assert.equal(recovered(), local)
    await click(button('Close unavailable document'))
    assert.ok(!editor())
    assert.equal(recovered(), local)
    assert.equal(await remote.get(scene.id), undefined)
  })
}

test('B1: edits made while loading another note are not discarded', async t => {
  let destination
  const f = await mount(t, async f => { destination = await p.createNote(f.book.id, 'Destination note') })
  await click(button('Open book workspace'))
  await click([...document.querySelectorAll('.book-panel nav button')].find(row => row.textContent === 'notes'))
  const readGate = gate(), table = (await p.database()).table('entities'), get = table.get
  let gated = false
  const spy = t.mock.method(table, 'get', async function (...args) {
    const result = await get.apply(this, args)
    if (!gated && args[0] === destination.id) { gated = true; await readGate.wait() }
    return result
  })
  t.after(async () => { await act(async () => { readGate.release(); await new Promise(r => setTimeout(r, 30)) }); spy.mock.restore() })
  await click([...document.querySelectorAll('.notes-panel .arc-resource-row__open')].find(row => row.textContent.includes(destination.title)))
  await settle(() => gated)
  await edit('Edit during destination read')
  await act(async () => readGate.release())
  await settle(() => editor()?.value !== 'Original manuscript')
  await act(async () => new Promise(r => setTimeout(r, 850)))
  assert.equal((await p.getEntity(f.scene.id)).content, 'Edit during destination read')
})

test('failed or blank summary streams keep the saved text and allow an immediate retry', async t => {
  let summary
  const f = await mount(t, async ({ scene }) => {
    summary = await p.getOrCreateSummary(await p.getEntity(scene.id))
    await p.saveDocumentContent(summary.id, 'Keep this summary')
  })
  await click(button('Open book workspace'))
  await click([...document.querySelectorAll('.book-panel nav button')].find(row => row.textContent === 'outline'))
  const row = [...document.querySelectorAll('.outline-row')].find(row => row.querySelector('strong')?.textContent === f.scene.title)
  await click(row.querySelector('.summary-status'))
  await settle(() => editor()?.value === 'Keep this summary')
  const responses = [
    'data: {"choices":[{"delta":{"content":"Only half"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"  "}}]}\n\ndata: [DONE]\n\n',
    'data: {"choices":[{"delta":{"content":"Finished summary"}}]}\n\ndata: [DONE]\n\n',
  ]
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    const response = new Response(responses[calls++])
    t.after(async () => { if (!response.body.locked) await response.body.cancel() })
    return response
  })
  for (const [index, expected] of ['Keep this summary', 'Keep this summary', 'Finished summary'].entries()) {
    await click(button('Re-summarize'))
    await settle(() => calls >= index + 1 && button('Re-summarize') && !button('Stop'))
    assert.equal(calls, index + 1)
    assert.equal(editor().value, expected)
    assert.equal((await p.getEntity(summary.id)).content, expected)
  }
})

test('B2: re-summarize retains a draft edited before autosave and keeps generated text in history', async t => {
  const f = await mount(t)
  let summary
  await act(async () => { summary = await p.getOrCreateSummary(await p.getEntity(f.scene.id)); await p.saveDocumentContent(summary.id, 'Original summary') })
  await click(button('Open book workspace'))
  await click([...document.querySelectorAll('.book-panel nav button')].find(row => row.textContent === 'outline'))
  const row = [...document.querySelectorAll('.outline-row')].find(row => row.querySelector('strong')?.textContent === f.scene.title)
  await click(row.querySelector('.summary-status'))
  await settle(() => editor()?.value === 'Original summary')
  const networkGate = gate()
  t.mock.method(globalThis, 'fetch', async () => { await networkGate.wait(); return new Response('data: {"choices":[{"delta":{"content":"Generated summary"}}]}\n\ndata: [DONE]\n\n') })
  t.after(async () => { await act(async () => { networkGate.release(); await new Promise(r => setTimeout(r, 30)) }) })
  // Attempt to leave in the same turn, before summary preparation can finish its first await.
  await act(async () => {
    button('Re-summarize').click()
    button('Open Media').click()
  })
  await settle(() => document.body.textContent.includes('Stop generation before opening Media.'))
  assert.equal(editor().value, 'Original summary')
  await act(async () => networkGate.entered)
  await settle(() => button('Stop'))
  await edit('Manual summary draft')
  await act(async () => networkGate.release())
  await settle(() => !button('Stop'))
  assert.equal(editor().value, 'Manual summary draft')
  await act(async () => new Promise(r => setTimeout(r, 850)))
  assert.equal((await p.getEntity(summary.id)).content, 'Manual summary draft')
  assert.ok((await (await p.database()).table('snapshots').where('entityId').equals(summary.id).toArray()).some(row => row.content === 'Generated summary'), 'generation remains recoverable separately')
})

test('B4: deleting the active dirty book from settings permits opening another book', async t => {
  const f = await mount(t)
  let other
  await act(async () => { other = await p.createBook(ai.initialAiSettings, 'Surviving destination') })
  await edit('Unsaved text before deletion')
  await click(button('Open book workspace'))
  await click([...document.querySelectorAll('.book-panel nav button')].find(row => row.textContent === 'book'))
  await click(button('Delete book')); await click(button('Confirm delete'))
  await settle(() => [...document.querySelectorAll('.library-book')].some(row => row.textContent.includes(other.book.title)))
  await click([...document.querySelectorAll('.library-book')].find(row => row.textContent.includes(other.book.title)))
  await settle(() => editor())
  assert.equal(await p.getEntity(f.scene.id), undefined)
  assert.equal(document.querySelector('.scene-title')?.textContent, other.scene.title)
})

const saveConflict = () => document.querySelector('[aria-label="Document save conflict"]')
const pageHide = () => act(async () => { window.dispatchEvent(new dom.window.Event('pagehide')) })

test('ordinary scene autosave keeps both divergent versions until an explicit reload', async t => {
  const { scene } = await mount(t)
  const remote = await otherTabEntities(t)
  await remote.update(scene.id, { content: 'New ending from the other tab.', updatedAt: Date.now() })
  await edit('My unsaved ending.')
  await settle(saveConflict)
  await pageHide()
  assert.equal((await remote.get(scene.id)).content, 'New ending from the other tab.')
  assert.equal(editor().value, 'My unsaved ending.')
  await click(button('Recover draft'))
  assert.equal(document.querySelector('[aria-label="Unsaved scene draft"]')?.value, 'My unsaved ending.')
  await click(button('Reload latest document'))
  await settle(() => !saveConflict() && editor()?.value === 'New ending from the other tab.')
  await edit('Merged ending.')
  await pageHide()
  await settle(() => document.querySelector('.save-state.saved'))
  assert.equal((await remote.get(scene.id)).content, 'Merged ending.')
})

test('a concurrent write after the scene pre-save read still wins inside the write lock', async t => {
  const { scene } = await mount(t)
  const remote = await otherTabEntities(t)
  const db = await p.database(), original = db.transaction
  const pause = gate()
  let held = false
  t.mock.method(db, 'transaction', function (...args) {
    // Match the document write, excluding getEntity normalization transactions.
    const scope = String(args.at(-1))
    if (!held && args[0] === 'rw' && /\bentityId\b/.test(scope) && /\bexpected\b/.test(scope)) {
      held = true
      return pause.wait().then(() => original.apply(this, args))
    }
    return original.apply(this, args)
  })
  try {
    await edit('Local change during navigation.')
    await pageHide()
    await settle(() => held)
    await remote.update(scene.id, { content: 'Saved between read and write.', updatedAt: Date.now() })
  } finally { await act(async () => pause.release()) }
  await settle(saveConflict)
  assert.equal((await remote.get(scene.id)).content, 'Saved between read and write.')
  assert.equal(editor().value, 'Local change during navigation.')
})

test('a Note lifecycle save preserves a newer body while allowing metadata-only edits', async t => {
  let note
  await mount(t, async f => { note = await p.createNote(f.book.id, 'Ferry log', 'Original log.') })
  const remote = await otherTabEntities(t)
  await click(button('Open book workspace'))
  await click([...document.querySelectorAll('.book-panel nav button')].find(row => row.textContent === 'notes'))
  await click([...document.querySelectorAll('.notes-panel .arc-resource-row__open')].find(row => row.textContent.includes(note.title)))
  await settle(() => editor()?.value === 'Original log.')
  await act(async () => { await remote.update(note.id, { title: 'Revised log', updatedAt: Date.now() }) })
  await edit('Local log.')
  await pageHide()
  await settle(() => document.querySelector('.save-state.saved'))
  // Page-hide can finish refreshing workspace metadata during these IndexedDB turns.
  await act(async () => {
    const saved = await remote.get(note.id)
    assert.equal(saved.title, 'Revised log')
    assert.equal(saved.content, 'Local log.')
    await remote.update(note.id, { content: 'Remote log.', updatedAt: Date.now() })
  })
  await edit('Local changes.')
  await pageHide()
  await settle(saveConflict)
  await act(async () => { assert.equal((await remote.get(note.id)).content, 'Remote log.') })
  assert.equal(editor().value, 'Local changes.')
})

test('a stale summary cannot overwrite a newer manual edit on page hide', async t => {
  const f = await mount(t)
  let summary
  await act(async () => {
    summary = await p.getOrCreateSummary(await p.getEntity(f.scene.id))
    await p.saveDocumentContent(summary.id, 'Saved summary.')
  })
  await click(button('Open book workspace'))
  await click([...document.querySelectorAll('.book-panel nav button')].find(row => row.textContent === 'outline'))
  const row = [...document.querySelectorAll('.outline-row')].find(row => row.querySelector('strong')?.textContent === f.scene.title)
  await click(row.querySelector('.summary-status'))
  await settle(() => editor()?.value === 'Saved summary.')
  const remote = await otherTabEntities(t)
  await remote.update(summary.id, { content: 'Remote summary.', updatedAt: Date.now() })
  await edit('Local summary.')
  await pageHide()
  await settle(saveConflict)
  assert.equal((await remote.get(summary.id)).content, 'Remote summary.')
  assert.equal(editor().value, 'Local summary.')
})

test('a lifecycle save offers recovery for a deleted scene without waiting for window focus', async t => {
  const { scene } = await mount(t)
  const remote = await otherTabEntities(t)
  const local = 'The only local version of the ending.'
  await edit(local)
  await remote.delete(scene.id)
  await pageHide()
  await settle(() => button('Recover draft'))
  assert.equal(editor().value, local)
  assert.equal(editor().readOnly, true)
  await click(button('Recover draft'))
  assert.equal(document.querySelector('[aria-label="Unsaved scene draft"]')?.value, local)
  await pageHide()
  assert.equal(await remote.get(scene.id), undefined)
})
