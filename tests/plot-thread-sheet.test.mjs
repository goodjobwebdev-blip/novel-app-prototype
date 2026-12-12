import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/' })
after(() => dom.window.close())
for (const key of ['window', 'document', 'HTMLElement', 'Event']) globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
window.HTMLDialogElement.prototype.showModal = function () { this.open = true }
window.HTMLDialogElement.prototype.close = function () { this.open = false }
const directory = mkdtempSync(new URL('../node_modules/.plot-thread-sheet-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = directory + '/ui.mjs'
buildSync({
  stdin: {
    contents: "export { default as ThreadSheet } from './ThreadSheet.tsx'; export { SceneThreadEditor } from './PlanThreads.tsx'",
    resolveDir: new URL('../src/features/plot-threads/', import.meta.url).pathname,
  },
  jsx: 'automatic', bundle: true, packages: 'external', format: 'esm', outfile, loader: { '.css': 'empty' },
})
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { ThreadSheet, SceneThreadEditor } = await import(pathToFileURL(outfile))

const thread = { id: 'm', name: 'Missing brother', description: 'Clues to his journey', color: '#1177cc', status: 'Unresolved' }
const timeline = {
  thread, gap: 4, overdue: true,
  events: [{
    scene: { id: 's', type: 'scene', title: 'Untitled Scene', planDescription: 'The letter' },
    chapterNumber: 2, chapterLabel: 'Chapter 2 · Mail', note: 'He wrote from London.',
  }],
}
const control = label => document.querySelector('[aria-label="' + label + '"]')
const click = label => act(async () => control(label).click())
const backdrop = () => act(async () => document.querySelector('dialog').click())
const cancelButton = () => act(async () => document.querySelector('form footer button[type="button"]').click())
const cancel = () => act(async () => {
  const event = new Event('cancel', { cancelable: true })
  document.querySelector('dialog').dispatchEvent(event)
  assert.ok(event.defaultPrevented, 'The browser must leave dismissal to the editor')
})
const setValue = (label, value) => act(async () => {
  const field = control(label)
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, value)
  field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
})

async function mount(t, extra = {}, Editor = ThreadSheet) {
  const props = {
    timelines: [timeline], onSave: t.mock.fn(async () => {}), onOpenScene: t.mock.fn(async () => {}),
    onClose: t.mock.fn(), ...extra,
  }
  const root = createRoot(document.querySelector('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const update = timelines => act(async () => root.render(createElement(Editor, { ...props, timelines })))
  await update(props.timelines)
  return { update, ...props }
}

const originalNote = '  Waiting for an answer.\n'
function mountLinks(t, extra = {}) {
  return mount(t, {
    scene: { ...timeline.events[0].scene, plotThreadLinks: [{ threadId: thread.id, note: originalNote }] },
    threads: [thread, { ...thread, id: 'd', name: 'Debt' }], ...extra,
  }, SceneThreadEditor)
}

test('new threads require a name and a valid color, and preserve the chosen settings', async t => {
  const { onSave, update } = await mount(t, { timelines: [] })
  assert.equal(document.activeElement.tagName, 'H2')
  await click('New thread')
  assert.equal(document.activeElement.getAttribute('aria-label'), 'Thread name')
  assert.equal(control('Thread status').value, 'Active')
  assert.deepEqual([...control('Thread status').options].map(option => option.value),
    ['Active', 'Unresolved', 'Resolved', 'Paused', 'Abandoned'])
  assert.equal(control('Thread color').value, '#c6a86b')
  await setValue('Thread name', '   ')
  assert.equal(control('Save thread').disabled, true)
  await setValue('Thread name', '  Rivalry  ')
  await setValue('Thread color hex', '#zzzzzz')
  assert.equal(control('Save thread').disabled, true)
  assert.equal(control('Thread color hex').getAttribute('aria-invalid'), 'true')
  await setValue('Thread color', '#337799')
  assert.equal(control('Thread color hex').value, '#337799')
  await setValue('Thread description', 'They both want the job.')
  await setValue('Thread status', 'Paused')
  await click('Save thread')
  assert.equal(onSave.mock.callCount(), 1)
  const [created, previous] = onSave.mock.calls[0].arguments
  assert.equal(previous, undefined)
  assert.match(created.id, /^[0-9a-f-]{36}$/)
  assert.deepEqual(created, { id: created.id, name: 'Rivalry', description: 'They both want the job.', color: '#337799', status: 'Paused' })
  await update([{ thread: created, events: [], gap: 0, overdue: false }])
  const row = control('Open thread Rivalry')
  assert.match(row.textContent, /Paused · 0 scenes/)
  assert.equal(row.querySelector('.plot-thread-color').style.backgroundColor, 'rgb(51, 119, 153)')
  await click('Open thread Rivalry')
  assert.match(document.querySelector('.plot-thread-sheet').textContent, /planning details/)
})

test('failed edits retain the form and retry against the initial thread version', async t => {
  const attempts = []
  const { update } = await mount(t, { onSave: async (next, previous) => {
    attempts.push({ next, previous })
    if (attempts.length === 1) throw new Error('Storage unavailable')
  } })
  await click('Open thread Missing brother')
  await click('Edit thread')
  assert.equal(control('Thread description').value, thread.description)
  await setValue('Thread name', 'Found brother')
  await setValue('Thread color hex', '#119933')
  await setValue('Thread status', 'Resolved')
  await click('Save thread')
  assert.equal(document.querySelector('[role="alert"]').textContent, 'Storage unavailable')
  assert.equal(control('Thread name').value, 'Found brother')
  await update([{ ...timeline, thread: { ...thread, name: 'Changed elsewhere' } }])
  await click('Save thread')
  assert.equal(attempts.length, 2)
  assert.deepEqual(attempts[1].previous, thread)
  assert.deepEqual(attempts[1].next, { ...thread, name: 'Found brother', color: '#119933', status: 'Resolved' })
  assert.ok(!document.querySelector('[role="alert"]'))
})

test('thread gaps, scene titles and notes stay visible if opening the scene fails', async t => {
  let release
  const waiting = new Promise(resolve => { release = resolve })
  t.after(() => release())
  const opened = []
  const { onClose } = await mount(t, { onOpenScene: async scene => {
    opened.push(scene.id)
    await waiting
    throw new Error('The scene moved.')
  } })
  const row = control('Open thread Missing brother')
  assert.match(row.textContent, /Unresolved · 1 scene/)
  assert.match(row.querySelector('.plot-thread-overdue').textContent, /4 chapters/)
  await click('Open thread Missing brother')
  const event = control('Open scene The letter')
  assert.ok(event.textContent.includes(timeline.events[0].chapterLabel))
  assert.ok(event.textContent.includes(timeline.events[0].note))
  await click('Open scene The letter')
  assert.equal(event.disabled, true)
  await click('Open scene The letter')
  await cancel()
  assert.equal(control('Back to threads')?.disabled, true)
  await act(async () => release())
  assert.deepEqual(opened, ['s'])
  assert.equal(document.querySelector('[role="alert"]').textContent, 'The scene moved.')
  assert.equal(control('Open scene The letter').disabled, false)
  await cancel()
  assert.equal(onClose.mock.callCount(), 0)
  assert.ok(!document.querySelector('[role="alert"]'))
  await cancel()
  assert.equal(onClose.mock.callCount(), 1)
})

test('thread edits survive cancelled dismissal from the backdrop, native cancel, close, back and Cancel', async t => {
  let discard = false
  const confirm = t.mock.method(window, 'confirm', () => discard)
  const { onClose, onSave } = await mount(t)
  await click('Open thread Missing brother')
  await click('Edit thread')
  await setValue('Thread description', 'He disappeared\nin London.')
  await backdrop()
  await setValue('Thread name', 'A new title')
  await setValue('Thread status', 'Abandoned')
  await setValue('Thread color hex', '#445566')
  await cancel()
  await click('Close threads')
  await click('Back to threads')
  await cancelButton()
  assert.equal(confirm.mock.callCount(), 5)
  assert.equal(onClose.mock.callCount(), 0)
  assert.equal(control('Thread name').value, 'A new title')
  assert.equal(control('Thread description').value, 'He disappeared\nin London.')
  assert.equal(control('Thread status').value, 'Abandoned')
  assert.equal(control('Thread color').value, '#445566')
  discard = true
  await cancel()
  assert.equal(confirm.mock.callCount(), 6)
  assert.ok(control('Open thread Missing brother'))
  assert.equal(onSave.mock.callCount(), 0)
})

test('a new description prompts, but pristine and reverted threads dismiss silently', async t => {
  const confirm = t.mock.method(window, 'confirm', () => false)
  await mount(t)
  await click('Open thread Missing brother')
  await click('Edit thread')
  await cancelButton()
  await click('New thread')
  await setValue('Thread description', 'Possible ending')
  await cancel()
  assert.equal(control('Thread description').value, 'Possible ending')
  await setValue('Thread description', '')
  await backdrop()
  assert.ok(control('New thread'))
  assert.equal(confirm.mock.callCount(), 1)
})

test('scene note and selection changes survive cancelled dismissal and can be discarded explicitly', async t => {
  let discard = false
  const confirm = t.mock.method(window, 'confirm', () => discard)
  const { onClose, onSave } = await mountLinks(t)
  await setValue('Note for Missing brother', 'The letter arrived.')
  await cancel()
  await click('Link Debt')
  await setValue('Note for Debt', 'He paid.')
  await backdrop()
  await click('Close scene threads')
  await cancelButton()
  assert.equal(confirm.mock.callCount(), 4)
  assert.equal(onClose.mock.callCount(), 0)
  assert.equal(control('Note for Missing brother').value, 'The letter arrived.')
  assert.equal(control('Note for Debt').value, 'He paid.')
  discard = true
  await backdrop()
  assert.equal(confirm.mock.callCount(), 5)
  assert.equal(onClose.mock.callCount(), 1)
  assert.equal(onSave.mock.callCount(), 0)
})

test('reverting links and notes suppresses confirmation, while a changed selection alone prompts', async t => {
  const confirm = t.mock.method(window, 'confirm', () => false)
  const { onClose } = await mountLinks(t)
  await click('Link Missing brother')
  await cancel()
  assert.equal(confirm.mock.callCount(), 1)
  assert.equal(onClose.mock.callCount(), 0)
  await click('Link Missing brother')
  await setValue('Note for Missing brother', 'Changed')
  await setValue('Note for Missing brother', originalNote)
  await cancel()
  assert.equal(confirm.mock.callCount(), 1)
  assert.equal(onClose.mock.callCount(), 1)
})

for (const links of [false, true]) {
  test((links ? 'scene links' : 'thread form') + ' cannot be dismissed during save and need no discard prompt on success', async t => {
    const confirm = t.mock.method(window, 'confirm', () => true)
    let release
    const waiting = new Promise(resolve => { release = resolve })
    t.after(() => release())
    const onSave = t.mock.fn(() => waiting)
    const { onClose } = await (links ? mountLinks : mount)(t, { onSave })
    if (links) {
      await click('Link Debt')
      await setValue('Note for Debt', 'Paid')
    } else {
      await click('New thread')
      await setValue('Thread name', 'Missing key')
    }
    await act(async () => document.querySelector('form button[type="submit"]').click())
    assert.equal(onSave.mock.callCount(), 1)
    await cancel()
    await backdrop()
    await click(links ? 'Close scene threads' : 'Close threads')
    await cancelButton()
    assert.equal(onClose.mock.callCount(), 0)
    assert.equal(document.querySelector('dialog').getAttribute('aria-busy'), 'true')
    assert.ok(document.querySelector('form'))
    await act(async () => release())
    assert.equal(confirm.mock.callCount(), 0)
    if (links) {
      assert.equal(onClose.mock.callCount(), 1)
      assert.deepEqual(onSave.mock.calls[0].arguments[1], [{ threadId: 'm', note: originalNote }, { threadId: 'd', note: 'Paid' }])
    } else assert.ok(control('New thread'))
  })
}

test('a thread named like the edit page still focuses the name and follows the mobile keyboard viewport', async t => {
  const viewport = Object.assign(new window.EventTarget(), { height: 700, offsetTop: 0 })
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport })
  t.after(() => { delete window.visualViewport })
  await mount(t, { timelines: [{ ...timeline, thread: { ...thread, name: 'Edit thread' } }] })
  await click('Open thread Edit thread')
  const sheet = document.querySelector('.plot-thread-sheet')
  sheet.scrollTop = 90
  await click('Edit thread')
  assert.equal(sheet.scrollTop, 0)
  assert.ok(document.activeElement === control('Thread name'), 'Name receives focus on entering the form')
  const dialog = document.querySelector('dialog')
  assert.equal(dialog.style.height, '700px')
  viewport.height = 310
  viewport.dispatchEvent(new Event('resize'))
  viewport.offsetTop = 55
  viewport.dispatchEvent(new Event('scroll'))
  assert.equal(dialog.style.height, '310px')
  assert.equal(dialog.style.top, '55px')
  assert.ok(document.activeElement === control('Thread name'), 'Keyboard movement preserves focus')
})
