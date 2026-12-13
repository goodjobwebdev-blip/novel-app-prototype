import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/' })
after(() => dom.window.close())
for (const key of ['window', 'document', 'HTMLElement', 'Event']) globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
window.HTMLDialogElement.prototype.showModal = function () { this.open = true }
window.HTMLDialogElement.prototype.close = function () { this.open = false }

const directory = mkdtempSync(new URL('../node_modules/.relationship-editor-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = directory + '/editor.mjs'
// Intercept only the two storage calls to check the exact patches from the sheet.
await build({
  entryPoints: [new URL('../src/features/relationship-map/RelationshipEditor.tsx', import.meta.url).pathname],
  jsx: 'automatic', bundle: true, packages: 'external', format: 'esm', outfile, loader: { '.css': 'empty' },
  plugins: [{ name: 'editor-storage', setup(builder) {
    builder.onResolve({ filter: /data\/persistence$/ }, () => ({ path: 'storage', namespace: 'stub' }))
    builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: `
      export const createCodexDependency = (...args) => globalThis.createEdge(...args)
      export const updateCodexDependency = (...args) => globalThis.updateEdge(...args)
    ` }))
  } }],
})
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { default: Editor } = await import(pathToFileURL(outfile))
const entries = [
  { id: 'm', category: 'Character', title: 'Michael', bookId: 'book' },
  { id: 'j', category: 'Character', title: 'John', bookId: 'book' },
  { id: 'c', category: 'Faction', title: 'The Company', worldId: 'w', bookId: 'w' },
  { id: 'p', category: 'Location', title: 'Port', worldId: 'w', bookId: 'w' },
]
const edge = { id: 'edge', bookId: 'book', sourceId: 'j', targetId: 'm', relationLabel: 'Brother of', color: '#31709a', includeWithSource: true }
const field = name => document.querySelector(`[aria-label="${name}"]`)
const save = () => document.querySelector('button[type="submit"]')
const submit = () => act(async () => save().click())
const change = (name, value) => act(async () => {
  const control = field(name)
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), 'value').set.call(control, value)
  control.dispatchEvent(new Event(control.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
})
async function mount(t, extra = {}) {
  const root = createRoot(document.querySelector('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const create = globalThis.createEdge = t.mock.fn(async () => ({ id: 'created' }))
  const update = globalThis.updateEdge = t.mock.fn(async () => edge)
  t.after(() => { delete globalThis.createEdge; delete globalThis.updateEdge })
  const props = { bookId: 'book', entries, dependencies: [edge], sourceId: 'j', onBeforeChange: async () => {},
    onClose: t.mock.fn(), onSaved: async () => {}, ...extra }
  const render = patch => act(async () => root.render(createElement(Editor, { ...props, ...patch })))
  await render({})
  return { create, update, render, ...props }
}

test('the sheet excludes self and duplicates, allows the reverse direction, and starts with AI inclusion off', async t => {
  const { create } = await mount(t)
  const target = field('Relationship target')
  assert.ok(!target.querySelector('[value="j"]'))
  assert.ok(target.querySelector('[value="m"]').disabled)
  assert.ok(save().disabled)
  await change('Relationship source', 'm')
  await change('Relationship target', 'j')
  await change('Relationship label', 'Brother of')
  await change('Relationship color', '#579dbf')
  await submit()
  assert.equal(create.mock.callCount(), 1)
  assert.deepEqual(create.mock.calls[0].arguments, ['book', 'm', 'j', 'Brother of', { includeWithSource: false, color: '#579dbf', expectedSourceOwnerId: 'book' }])
})

test('a refreshed World source cannot silently publish the private draft of a Book relationship', async t => {
  const { render, create } = await mount(t)
  await change('Relationship target', 'c')
  await change('Relationship label', 'Private lead')
  assert.ok(!save().disabled)
  await render({ entries: entries.map(entry => entry.id === 'j' ? { ...entry, bookId: 'w', worldId: 'w' } : entry) })
  assert.equal(field('Relationship label').value, 'Private lead')
  assert.ok(save().disabled)
  assert.match(document.querySelector('[role="alert"]').textContent, /changed owner/)
  await submit()
  assert.equal(create.mock.callCount(), 0)
})

test('World sources only offer same-World targets and warn that the edit is shared', async t => {
  const { render } = await mount(t, { sourceId: 'c' })
  assert.deepEqual([...field('Relationship target').options].map(option => option.value), ['', 'p'])
  assert.match(document.querySelector('form').textContent, /every linked Book/)
  await change('Relationship target', 'p')
  assert.ok(!save().disabled)
  await render({ entries: entries.filter(entry => entry.id !== 'p') })
  assert.ok(save().disabled)
  assert.match(document.querySelector('[role="alert"]').textContent, /no longer available/)
})

test('only changed style fields are patched, and a failed refresh retries without writing twice', async t => {
  let refreshes = 0
  const { update } = await mount(t, { edge, onSaved: async () => { if (!refreshes++) throw new Error('Refresh failed') } })
  assert.equal(field('Relationship label').value, 'Brother of')
  assert.equal(field('Relationship color').value, '#31709a')
  await act(async () => field('Use default color').click())
  await submit()
  assert.match(document.querySelector('[role="alert"]').textContent, /Relationship saved/)
  await submit()
  assert.equal(refreshes, 2)
  assert.equal(update.mock.callCount(), 1)
  assert.deepEqual(update.mock.calls[0].arguments, ['edge', { color: null }, { workspaceId: 'book', expected: edge, from: 'map' }])
})

test('a failed preflight preserves the draft and removing an edge never turns an edit into a create', async t => {
  const { create, update, render } = await mount(t, { edge, onBeforeChange: async () => { throw new Error('Stop generation') } })
  await change('Relationship label', 'Ally')
  await submit()
  assert.match(document.querySelector('[role="alert"]').textContent, /Stop generation/)
  assert.equal(field('Relationship label').value, 'Ally')
  await render({ edge: undefined, dependencies: [], onBeforeChange: async () => {} })
  assert.ok(save().disabled)
  await submit()
  assert.equal(create.mock.callCount(), 0)
  assert.equal(update.mock.callCount(), 0)
})

test('pending saves block dismissal and a workspace switch during preflight aborts the write', async t => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  t.after(() => release())
  const { create, onClose, render } = await mount(t, { onBeforeChange: () => gate })
  await change('Relationship target', 'c')
  await submit()
  assert.ok(save().disabled)
  await act(async () => document.querySelector('dialog').dispatchEvent(new Event('cancel', { cancelable: true })))
  assert.equal(onClose.mock.callCount(), 0)
  await act(async () => { document.querySelector('dialog').click() })
  assert.equal(onClose.mock.callCount(), 0)
  await render({ key: 'other', bookId: 'other', entries: [], dependencies: [] })
  await act(async () => release())
  assert.equal(create.mock.callCount(), 0)
})
