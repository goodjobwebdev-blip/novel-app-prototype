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
  stdin: {
    contents: "export { default } from './DraftSheet'\nexport { NewSceneButton } from './SceneFormat'",
    resolveDir: new URL('../src/features/scene-drafts/', import.meta.url).pathname,
  },
  jsx: 'automatic', bundle: true, packages: 'external', format: 'esm', outfile, loader: { '.css': 'empty' },
})
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { default: DraftSheet, NewSceneButton } = await import(pathToFileURL(outfile))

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

const playable = { id: 'play', name: 'Station', format: 'visualNovel', main: false, content: '' }
const formatOption = label => [...document.querySelectorAll('dialog [role="radio"]')].find(item => item.textContent === label)
const chooseFormat = label => act(async () => formatOption(label).click())
function checkDemoWarning(submit) {
  const warning = document.getElementById(control(submit).getAttribute('aria-describedby'))
  assert.match(warning?.textContent ?? '', /Scripted demo.*Book backup and sync are unavailable until you remove all Visual Novel drafts/)
}

test('New scene selects the main format using the keyboard and resets after cancellation', async t => {
  const formats = []
  const root = createRoot(document.querySelector('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(createElement(NewSceneButton, { onCreate: format => formats.push(format) })))
  const open = () => act(async () => document.querySelector('#root button').click())
  await open()
  assert.equal(formatOption('Manuscript').getAttribute('aria-checked'), 'true')
  await act(async () => {
    formatOption('Manuscript').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  })
  assert.equal(formatOption('Visual Novel').getAttribute('aria-checked'), 'true')
  assert.ok(document.activeElement === formatOption('Visual Novel'), 'Arrow keys move focus with the selection')
  checkDemoWarning('Create scene')
  await cancel()
  await open()
  await click('Create scene')
  await open()
  await chooseFormat('Visual Novel')
  await click('Create scene')
  assert.deepEqual(formats, ['manuscript', 'visualNovel'])
})

test('Visual Novel starts fresh and opening a playable sibling never promotes it', async t => {
  const { actions, update } = await mount(t, { drafts: [drafts[0]], activeId: 'one' })
  await click('New draft')
  await chooseFormat('Visual Novel')
  assert.ok(!control('Start from'))
  checkDemoWarning('Create draft')
  await name(' Station ')
  await click('Create draft')
  await update({ drafts: [drafts[0], playable] })
  assert.match(control('Open draft Original').textContent, /Manuscript.*2 words/)
  assert.match(control('Open draft Station').textContent, /Visual Novel/)
  assert.doesNotMatch(control('Open draft Station').textContent, /words/)
  assert.ok(!control('Duplicate draft Station') && !control('Compare drafts'))
  await click('Open draft Station')
  assert.deepEqual(actions, [{ type: 'create', format: 'visualNovel', name: 'Station' }, 'play'])
  await click('Delete draft Station')
  assert.match(document.querySelector('dialog').textContent, /entire play history/)
  await cancel()
  await click('Make main Station')
  assert.deepEqual(actions.slice(2), [{ type: 'promote', id: 'play' }])
})

test('the character change shortcut opens a fresh playable draft and never copies a playthrough into prose', async t => {
  const { actions } = await mount(t, {
    drafts: [{ ...playable, main: true }, drafts[1], drafts[2]], activeId: 'play', initialFormat: 'visualNovel',
  })
  assert.equal(formatOption('Visual Novel').getAttribute('aria-checked'), 'true')
  checkDemoWarning('Create draft')
  await name('Kate')
  await click('Create draft')
  await click('New draft')
  await chooseFormat('Manuscript')
  assert.ok(!control('Start from'))
  await name('Prose')
  await click('Create draft')
  assert.deepEqual(actions, [{ type: 'create', name: 'Kate', format: 'visualNovel' }, { type: 'create', name: 'Prose' }])
  await click('Compare drafts')
  assert.deepEqual([...control('First draft').options].map(option => option.value), ['two', 'three'])
  assert.deepEqual([control('First draft').value, control('Second draft').value], ['two', 'three'])
})
