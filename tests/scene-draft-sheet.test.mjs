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
const directory = mkdtempSync(new URL('../node_modules/.scene-draft-sheet-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = directory + '/ui.mjs'
buildSync({
  entryPoints: [new URL('../src/features/scene-drafts/DraftSheet.tsx', import.meta.url).pathname],
  jsx: 'automatic', bundle: true, packages: 'external', format: 'esm', outfile, loader: { '.css': 'empty' },
})
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { default: DraftSheet } = await import(pathToFileURL(outfile))

const drafts = [
  { id: 'one', name: 'Original', main: true, content: 'Rain fell. <!--private--> [[town name]]' },
  { id: 'two', name: 'Winter', main: false, content: 'Snow fell.' },
  { id: 'three', name: 'Summer', main: false, content: 'Sunshine.' },
]
const control = label => document.querySelector('[aria-label="' + label + '"]')
const click = label => act(async () => control(label).click())
const cancel = () => act(async () => {
  document.querySelector('dialog').dispatchEvent(new Event('cancel', { cancelable: true }))
})
const select = (label, value) => act(async () => {
  control(label).value = value
  control(label).dispatchEvent(new Event('change', { bubbles: true }))
})
const name = value => act(async () => {
  const field = control('Draft name')
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
})

async function mount(t, extra = {}) {
  const actions = []
  const props = {
    drafts, activeId: 'two', busy: false, sceneTitle: 'The Shore', ...extra,
    onAction: action => actions.push(action), onSelect: id => actions.push(id), onClose: () => actions.push('close'),
  }
  const root = createRoot(document.querySelector('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const update = changes => act(async () => {
    Object.assign(props, changes)
    root.render(createElement(DraftSheet, props))
  })
  await update({})
  return { actions, update }
}

test('active and main are distinct, and the draft counts use manuscript prose', async t => {
  const { actions, update } = await mount(t)
  assert.equal(control('Open draft Original').querySelector('b').textContent, 'Main')
  assert.match(control('Open draft Original').textContent, /2 words/)
  assert.match(control('Open draft Summer').textContent, /1 word$/)
  assert.equal(control('Open draft Winter').getAttribute('aria-current'), 'true')
  assert.ok(!control('Delete draft Original'))
  assert.ok(!control('Make main Original'))
  await click('Open draft Summer')
  await update({ activeId: 'one', drafts: [drafts[0]] })
  assert.ok(!control('Compare drafts'))
  assert.equal(control('New draft').disabled, false)
  assert.deepEqual(actions, ['three'])
})

test('creating a draft copies the active version, a blank draft has no source, and duplicate uses the chosen row', async t => {
  const { actions } = await mount(t)
  await click('New draft')
  assert.equal(document.activeElement.getAttribute('aria-label'), 'Draft name')
  await name('   ')
  assert.equal(control('Create draft').disabled, true)
  await name('  Ice  ')
  await click('Create draft')
  await click('New draft')
  await select('Start from', 'blank')
  await name('Autumn')
  await click('Create draft')
  await click('Duplicate draft Summer')
  assert.equal(control('Draft name').value, 'Summer copy')
  await click('Create draft')
  await click('Rename draft Winter')
  await name('  Frost ')
  await click('Save name')
  assert.deepEqual(actions, [
    { type: 'create', fromId: 'two', name: 'Ice' },
    { type: 'create', name: 'Autumn' },
    { type: 'create', fromId: 'three', name: 'Summer copy' },
    { type: 'rename', id: 'two', name: 'Frost' },
  ])
})

test('comparison keeps two distinct drafts without selecting a new editor draft', async t => {
  const { actions } = await mount(t, { activeId: 'one' })
  await click('Compare drafts')
  const pair = () => [control('First draft').value, control('Second draft').value]
  assert.deepEqual(pair(), ['one', 'two'])
  assert.match(document.querySelector('.draft-diff-text del').textContent, /Rain/)
  assert.match(document.querySelector('.draft-diff-text ins').textContent, /Snow/)
  await select('First draft', 'three')
  assert.deepEqual(pair(), ['three', 'two'])
  await select('Second draft', 'three')
  assert.deepEqual(pair(), ['two', 'three'])
  await click('Back to drafts')
  assert.deepEqual(actions, [])
})

test('cancellation, pending writes and promotion protect the deletion target', async t => {
  const { actions, update } = await mount(t)
  await click('Delete draft Summer')
  await cancel()
  await click('Delete draft Winter')
  await update({ busy: true })
  assert.equal(control('Delete draft').disabled, true)
  await click('Delete draft')
  await cancel()
  await update({ busy: false, drafts: drafts.map(draft => ({ ...draft, main: draft.id === 'two' })) })
  assert.ok(!control('Delete draft'))
  await click('Back to drafts')
  assert.deepEqual(actions, [])
  await click('Delete draft Summer')
  await click('Delete draft')
  await click('Make main Original')
  await cancel()
  assert.deepEqual(actions, [{ type: 'delete', id: 'three' }, { type: 'promote', id: 'one' }, 'close'])
})
