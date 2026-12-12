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
  entryPoints: [new URL('../src/features/plot-threads/ThreadSheet.tsx', import.meta.url).pathname],
  jsx: 'automatic', bundle: true, packages: 'external', format: 'esm', outfile, loader: { '.css': 'empty' },
})
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { default: ThreadSheet } = await import(pathToFileURL(outfile))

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
const cancel = () => act(async () => {
  document.querySelector('dialog').dispatchEvent(new Event('cancel', { cancelable: true }))
})
const setValue = (label, value) => act(async () => {
  const field = control(label)
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, value)
  field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
})

async function mount(t, extra = {}) {
  const props = {
    timelines: [timeline], onSave: t.mock.fn(async () => {}), onOpenScene: t.mock.fn(async () => {}),
    onClose: t.mock.fn(), ...extra,
  }
  const root = createRoot(document.querySelector('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const update = timelines => act(async () => root.render(createElement(ThreadSheet, { ...props, timelines })))
  await update(props.timelines)
  return { update, ...props }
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
