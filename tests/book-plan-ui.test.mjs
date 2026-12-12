import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import { transpileSourceTree } from './transpile-source-tree.mjs'

let dom, directory, React, createRoot, BookPlan
before(async () => {
  dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test' })
  for (const key of ['window', 'document', 'HTMLElement', 'Event']) globalThis[key] = dom.window[key]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react')
  createRoot = (await import('react-dom/client')).createRoot
  directory = mkdtempSync(new URL('../node_modules/.book-plan-test-', import.meta.url))
  transpileSourceTree(directory)
  BookPlan = (await import(pathToFileURL(`${directory}/features/book-plan/BookPlan.mjs`))).default
})
after(() => {
  try { dom?.window.close() }
  finally { if (directory) rmSync(directory, { recursive: true, force: true }) }
})

const book = { type: 'book', id: 'book', title: 'The crossing' }
const chapter = { type: 'chapter', bookId: book.id, parentId: book.id, order: 0, id: 'ch1', title: 'Departure' }
const later = { ...chapter, order: 1, id: 'ch2', title: 'Winter' }
const ferry = { type: 'scene', bookId: book.id, parentId: chapter.id, order: 0, id: 'ferry', title: 'Last ferry', planDescription: 'Mara gives up her passage.' }
const night = { ...ferry, id: 'night', title: 'Long night', parentId: later.id, content: 'The ship has gone.', planDescription: '' }
const mara = { type: 'codexEntry', category: 'Character', id: 'mara', bookId: book.id, title: 'Mara', autoIncludeTriggers: ['Mara'] }
const summary = { type: 'summary', id: 'sum', sourceEntityId: ferry.id, bookId: book.id, content: 'She lets the ship go.' }
const noop = async () => {}
function mount(t, overrides = {}) {
  const root = createRoot(document.getElementById('root'))
  t.after(() => React.act(() => root.unmount()))
  const props = { book, entities: [later, night, ferry, chapter], entries: [mara], summaries: [summary], summaryStates: { ferry: 'outdated' }, onOpenScene: noop, onBack: noop, onCreateChapter: noop, onCreateScene: noop, onSavePlan: noop, onMoveScene: noop, ...overrides }
  return React.act(() => root.render(React.createElement(BookPlan, props)))
}
async function click(label) {
  const button = [...document.querySelectorAll('button')].find(item => item.getAttribute('aria-label') === label || item.textContent.trim() === label)
  assert.ok(button, `Control exists: ${label}`)
  await React.act(async () => button.click())
}
async function fieldValue(element, value) {
  assert.ok(element, 'Field exists')
  await React.act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, value)
    element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
}

test('header shows only Plan and preserves back and add chapter actions', async t => {
  let returned = false
  await mount(t, { onBack: () => { returned = true } })
  const header = document.querySelector('.plan-header')
  assert.equal(header.querySelector('h1').textContent, 'Plan')
  assert.equal(header.textContent.includes(book.title), false)
  await click('Add chapter')
  assert.ok(document.querySelector('textarea'), 'Chapter form opens')
  await click('Back to workspace')
  assert.equal(returned, true)
})

test('character filtering keeps chapter gaps and labels on individual scenes, also in chapter focus', async t => {
  await mount(t)
  await click('Filters')
  await fieldValue(document.querySelector('select[aria-label="Filter by character"]'), mara.id)
  assert.equal(document.querySelectorAll('article[aria-label="Long night"]').length, 0)
  assert.match(document.body.textContent, /No matching scenes/i)
  assert.match(document.querySelector('article[aria-label="Last ferry"]').textContent, /Chapter 1.*Departure/)
  await click('Focus on Departure')
  assert.match(document.querySelector('article[aria-label="Last ferry"]').textContent, /Chapter 1.*Departure/)
  assert.ok(!document.querySelector('button[aria-label="Focus on Winter"]'), 'Only the focused chapter appears')
})

test('a scene opens its saved summary in place and inserts a new idea after itself', async t => {
  let inserted
  await mount(t, { onCreateScene: async (...args) => { inserted = args } })
  await click('Plan Last ferry')
  await click('Read summary')
  assert.match(document.body.textContent, /She lets the ship go\./)
  assert.match(document.body.textContent, /Outdated/)
  await click('Add scene after')
  await fieldValue(document.querySelector('textarea[aria-label="New scene description"]'), 'Mara finds the letter.')
  await click('Save scene')
  assert.deepEqual(inserted, [chapter.id, 'Mara finds the letter.', ferry.id])
})

test('removing a character under its active filter respects a pending description edit', async t => {
  let changed
  await mount(t, { onSavePlan: async (_scene, changes) => { changed = changes } })
  await click('Filters')
  await fieldValue(document.querySelector('select[aria-label="Filter by character"]'), mara.id)
  await click('Plan Last ferry')
  assert.match(document.body.textContent, /Matched “Mara” in the description/)
  await click('Edit description')
  const description = document.querySelector('textarea[aria-label="Scene description"]')
  await fieldValue(description, 'The fare doubles.')
  t.mock.method(dom.window, 'confirm', () => false)
  await click('Remove Mara from scene')
  assert.equal(description.value, 'The fare doubles.')
  assert.ok(description.isConnected, 'Draft stays on screen when the writer keeps editing')
  assert.equal(changed, undefined)
  await click('Save description')
  assert.deepEqual(changed, { planDescription: 'The fare doubles.' })
  await click('Pin Mara to scene')
  assert.deepEqual(changed, { planCharacterIds: [mara.id], planDismissedCharacterIds: [] })
  await click('Remove Mara from scene')
  assert.deepEqual(changed, { planCharacterIds: [], planDismissedCharacterIds: [mara.id] })
})

test('new chapter placement defaults to the focused act and can be changed to the book', async t => {
  let created
  const act = { type: 'act', bookId: book.id, parentId: book.id, id: 'act', order: 0, title: 'At sea' }
  await mount(t, {
    entities: [act, { ...chapter, parentId: act.id }, ferry],
    onCreateChapter: async (...args) => { created = args },
  })
  await click('Focus on Departure')
  await click('Add chapter')
  const placement = document.querySelector('select[aria-label="Chapter placement"]')
  assert.equal(placement.value, act.id)
  await fieldValue(placement, book.id)
  await fieldValue(document.querySelector('textarea[aria-label="Chapter title"]'), 'Crossing')
  await click('Save chapter')
  assert.deepEqual(created, ['Crossing', book.id])
})
