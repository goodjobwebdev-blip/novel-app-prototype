import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://arc.test/', pretendToBeVisual: true })
after(() => dom.window.close())
for (const key of ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'Node', 'Element', 'Event', 'CustomEvent']) globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window)
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window)
window.HTMLDialogElement.prototype.showModal = function () { this.open = true }
window.HTMLDialogElement.prototype.close = function () { this.open = false }
window.HTMLElement.prototype.scrollIntoView = () => {}
Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })

const directory = mkdtempSync(new URL('../node_modules/.plan-threads-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = directory + '/plan.mjs'
buildSync({
  entryPoints: [fileURLToPath(new URL('../src/features/book-plan/BookPlan.tsx', import.meta.url))],
  bundle: true, platform: 'node', packages: 'external', format: 'esm', jsx: 'automatic',
  outfile, loader: { '.css': 'empty' }, logLevel: 'silent',
})
const { default: BookPlan } = await import(pathToFileURL(outfile))
const { createElement, useState, act } = await import('react')
const { createRoot } = await import('react-dom/client')

const mystery = { id: 'm', name: 'Disappearance', color: '#dd6633', description: 'Find the missing sailor.', status: 'Unresolved' }
const debt = { id: 'd', name: 'Debt', color: '#1177cc', description: 'Who paid?', status: 'Active' }
const chapters = ['Departure', 'Harbor', 'Crossing', 'Winter', 'Spring', 'Home'].map((title, order) => ({
  type: 'chapter', id: 'ch' + order, title, bookId: 'book', parentId: 'book', order,
}))
const mara = { type: 'codexEntry', id: 'mara', title: 'Mara', category: 'Character', bookId: 'book', autoIncludeTriggers: ['Mara'] }
const pier = { type: 'scene', id: 'pier', title: 'The pier', bookId: 'book', parentId: 'ch0', order: 0,
  planCharacterIds: [mara.id], plotThreadLinks: [{ threadId: mystery.id, note: 'The sailor vanishes.' }] }
const gate = { type: 'scene', id: 'gate', title: 'Red gate', bookId: 'book', parentId: 'ch1', order: 0, content: 'A letter for Mara.' }
const pact = { type: 'scene', id: 'pact', title: 'The pact', bookId: 'book', parentId: 'ch2', order: 0,
  plotThreadLinks: [{ threadId: debt.id, note: 'The lender arrives.' }] }
const hills = { type: 'scene', id: 'hills', title: 'Green hills', bookId: 'book', parentId: 'ch5', order: 0 }
const firstClue = 'A letter arrives.'
const payment = 'A purse is missing.'
const noop = async () => {}

async function mount(t, { catalog = [mystery, debt], opening = pier } = {}) {
  const calls = { links: [], threads: [], moves: [], opened: [] }
  function Harness() {
    const [plotThreads, setThreads] = useState(catalog)
    const [entities, setEntities] = useState([...chapters, hills, pact, gate, opening])
    return createElement(BookPlan, {
      book: { id: 'book', type: 'book', title: 'The crossing', plotThreads },
      entities, entries: [mara], summaries: [], summaryStates: {},
      onBack: noop, onCreateChapter: noop, onCreateScene: noop, onSavePlan: noop,
      onOpenScene: async scene => { calls.opened.push(scene.id); return true },
      onSaveThread: async (thread, previous) => {
        calls.threads.push({ thread, previous })
        setThreads(items => previous ? items.map(item => item.id === previous.id ? thread : item) : [...items, thread])
      },
      onSaveThreadLinks: async (scene, links) => {
        calls.links.push({ scene: scene.id, links })
        setEntities(items => items.map(item => item.id === scene.id ? { ...item, plotThreadLinks: links } : item))
      },
      onMoveScene: async (scene, chapter, beforeId) => {
        calls.moves.push([scene.id, chapter.id, beforeId])
        setEntities(items => items.map(item => item.id === scene.id
          ? { ...item, parentId: chapter.id, order: beforeId ? -1 : 1 } : item))
      },
    })
  }
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(createElement(Harness)))
  return calls
}

const labeled = (label, parent = document) => parent.querySelector('[aria-label="' + label + '"]')
const cards = () => [...document.querySelectorAll('article.plan-scene')].map(card => card.getAttribute('aria-label'))
const timeline = () => [...document.querySelectorAll('.plot-thread-event')].map(button => button.getAttribute('aria-label'))
async function click(label, parent = document) {
  const control = labeled(label, parent) ?? [...parent.querySelectorAll('button')].find(item => item.textContent.trim() === label)
  assert.ok(control && !control.disabled, 'Expected an enabled control for ' + label)
  await act(async () => control.click())
}
async function setValue(label, value) {
  const field = typeof label === 'string' ? labeled(label) : label
  assert.ok(field, 'Expected a plan form field')
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, value)
    field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
}
async function linkBoth() {
  await click('Plan Red gate')
  await click('Edit scene threads')
  await click('Link Disappearance')
  await setValue('Note for Disappearance', firstClue)
  await click('Link Debt')
  await setValue('Note for Debt', payment)
  await click('Save links')
}

test('scene details save distinct notes and colors, then thread filters combine with the existing character filter', async t => {
  const calls = await mount(t)
  await linkBoth()
  assert.equal(calls.links.length, 1)
  assert.equal(calls.links[0].scene, gate.id)
  assert.deepEqual(Object.fromEntries(calls.links[0].links.map(link => [link.threadId, link.note])), { m: firstClue, d: payment })
  const dots = [...labeled('Plan Red gate').querySelectorAll('.plan-thread-dot')]
  assert.equal(dots.length, 2)
  assert.deepEqual(Object.fromEntries(dots.map(dot => [dot.title, dot.style.backgroundColor])), {
    Debt: 'rgb(17, 119, 204)', Disappearance: 'rgb(221, 102, 51)',
  })

  await click('Filters')
  await click('Filter by thread Disappearance')
  assert.deepEqual(cards(), [pier.title, gate.title])
  await click('Filter by thread Debt')
  assert.deepEqual(cards(), [pier.title, gate.title, pact.title], 'Both selections include their union without duplicate scenes')
  await setValue('Filter by character', mara.id)
  assert.deepEqual(cards(), [pier.title, gate.title])
  const progress = document.querySelector('.plan-filters option[value="drafted"]').closest('select')
  await setValue(progress, 'drafted')
  assert.deepEqual(cards(), [gate.title])
  await click('Clear filters')
  assert.equal(progress.value, 'all')
  assert.deepEqual(cards(), [pier.title, gate.title, pact.title, hills.title])
  assert.equal(labeled('Filter by character').value, '')
  assert.ok(!labeled('Filter by thread Debt').checked && !labeled('Filter by thread Disappearance').checked)
})

test('thread events reflect manuscript order after a move, open the exact scene and show only the selected storyline', async t => {
  const calls = await mount(t)
  await linkBoth()
  await click('Filters')
  await click('Filter by thread Debt')
  assert.deepEqual(cards(), [gate.title, pact.title])
  await click('Threads')
  const row = labeled('Open thread Disappearance')
  assert.ok(row.textContent.includes('2 scenes') && row.textContent.includes('Unresolved'))
  assert.ok(row.querySelector('.plot-thread-overdue'))
  await click('Open thread Disappearance')
  assert.deepEqual(timeline(), ['Open scene The pier', 'Open scene Red gate'], 'Plan filters do not truncate the timeline')
  assert.ok(labeled('Open scene The pier').textContent.includes(pier.plotThreadLinks[0].note))
  assert.ok(labeled('Open scene Red gate').textContent.includes(firstClue))
  assert.ok(!labeled('Open scene Red gate').textContent.includes(payment))
  await click('Close threads')
  if (labeled('Filters').getAttribute('aria-expanded') !== 'true') await click('Filters')
  if (labeled('Filter by thread Debt').checked) await click('Clear filters')

  if (labeled('Plan Red gate').getAttribute('aria-expanded') !== 'true') await click('Plan Red gate')
  await click('Move scene')
  await setValue('Destination chapter', chapters[0].id)
  await setValue('Scene position', pier.id)
  await click('Move scene', document.querySelector('dialog'))
  assert.deepEqual(calls.moves, [[gate.id, chapters[0].id, pier.id]])
  await click('Threads')
  await click('Open thread Disappearance')
  assert.deepEqual(timeline(), ['Open scene Red gate', 'Open scene The pier'])
  await click('Open scene Red gate')
  assert.deepEqual(calls.opened, [gate.id])
  assert.ok(!document.querySelector('dialog'), 'A successful navigation closes the sheet')
})

test('editing an unresolved thread updates its status and clears the gap indicator', async t => {
  const calls = await mount(t)
  await click('Threads')
  assert.ok(labeled('Open thread Disappearance').querySelector('.plot-thread-overdue'))
  await click('Open thread Disappearance')
  await click('Edit thread')
  await setValue('Thread status', 'Resolved')
  await click('Save thread')
  assert.equal(calls.threads.length, 1)
  assert.equal(calls.threads[0].previous.id, mystery.id)
  assert.equal(calls.threads[0].thread.status, 'Resolved')
  const row = labeled('Open thread Disappearance')
  assert.ok(row.textContent.includes('Resolved'))
  assert.ok(!row.querySelector('.plot-thread-overdue'))
})

test('a missing thread is visible and kept by default while valid notes remain editable', async t => {
  const missing = { threadId: 'lost', note: '  A clue from the backup.\n' }
  const opening = { ...pier, plotThreadLinks: [missing, ...pier.plotThreadLinks] }
  const calls = await mount(t, { opening })
  await click('Plan The pier')
  assert.ok(document.querySelector('.plan-details').textContent.includes(missing.note))
  assert.equal(labeled('Plan The pier').querySelectorAll('.plan-thread-dot').length, 1)
  await click('Edit scene threads')
  assert.ok(labeled('Keep missing thread lost').checked)
  assert.ok(labeled('Note for missing thread lost').readOnly)
  assert.equal(labeled('Note for missing thread lost').value, missing.note)
  await setValue('Note for Disappearance', firstClue)
  await click('Save links')
  const revised = { threadId: mystery.id, note: firstClue }
  assert.deepEqual(calls.links[0].links, [missing, revised])

  await click('Edit scene threads')
  await click('Keep missing thread lost')
  const confirm = t.mock.method(window, 'confirm', () => false)
  await click('Close scene threads')
  assert.equal(confirm.mock.callCount(), 1)
  assert.ok(!labeled('Keep missing thread lost').checked)
  assert.equal(labeled('Note for missing thread lost').value, missing.note)
  await click('Save links')
  assert.deepEqual(calls.links[1].links, [revised])
  assert.ok(!document.querySelector('.plan-details').textContent.includes(missing.note))
})

test('orphaned links remain recoverable when an imported book has no threads at all', async t => {
  const calls = await mount(t, { catalog: [] })
  await click('Plan The pier')
  await click('Edit scene threads')
  assert.equal(labeled('Note for missing thread m').value, pier.plotThreadLinks[0].note)
  await click('Keep missing thread m')
  await click('Save links')
  assert.deepEqual(calls.links, [{ scene: pier.id, links: [] }])
})
