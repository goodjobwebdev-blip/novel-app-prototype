import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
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

const directory = mkdtempSync(new URL('../node_modules/.vn-player-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = directory + '/player.mjs'
buildSync({
  entryPoints: [new URL('../src/features/visual-novel/player/index.ts', import.meta.url).pathname],
  jsx: 'automatic', bundle: true, packages: 'external', format: 'esm', outfile, loader: { '.css': 'empty' },
})
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { VisualNovelPlayer } = await import(pathToFileURL(outfile))

const turn = {
  id: 'meeting', elementCount: 4, assistantJson: '{"internal":"hidden"}', direction: 'private direction',
  elements: [
    { text: 'Steam rises from a second cup.' },
    { speakerLabel: 'Kate', text: 'Hello, John.' },
    { text: 'She slides a ticket across the table.' },
    { speakerLabel: 'Kate', text: 'Do you still have yours?' },
  ],
}
const find = selector => document.querySelector(selector)
const button = name => [...document.querySelectorAll('button')]
  .find(item => (item.getAttribute('aria-label') ?? item.textContent.trim()) === name)
const click = name => act(async () => {
  const item = button(name)
  assert.ok(item, `Missing ${name} button`)
  item.click()
})
const press = (element, key, options) => act(async () => {
  element.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }))
})
const type = value => act(async () => {
  const input = find('textarea')
  Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
})

async function mount(t, extra = {}) {
  const actions = []
  const root = createRoot(find('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const props = {
    title: 'The Station', turn, elementIndex: 0, history: [],
    onNext: () => { actions.push('next'); render({ elementIndex: props.elementIndex + 1 }) },
    onRespond: text => actions.push(['respond', text]),
    onRegenerate: direction => actions.push(['regenerate', direction]),
    onContinue: () => actions.push('continue'),
    onFinish: () => actions.push('finish'),
    onDeleteFromHere: id => actions.push(['delete', id]),
    onRetry: () => actions.push('retry'),
    ...extra,
  }
  function render(changes) {
    Object.assign(props, changes)
    root.render(createElement(VisualNovelPlayer, props))
  }
  const update = changes => act(async () => render(changes))
  await update({})
  return { actions, update }
}

test('tap, keyboard and Next reveal one line each without leaking future history or controls', async t => {
  const { actions } = await mount(t)
  assert.match(find('[aria-live]').textContent, /Narrator/)
  await press(button('History'), 'ArrowRight')
  await press(find('section'), ' ', { repeat: true })
  await press(find('section'), 'Enter', { isComposing: true })
  await press(find('section'), 'ArrowRight', { altKey: true })
  assert.equal(actions.length, 0)
  await click('Read next line')
  assert.equal(find('[aria-live] p').textContent, turn.elements[1].text)
  await click('History')
  await press(find('dialog'), 'Enter')
  assert.equal(find('dialog').querySelectorAll('li p').length, 2)
  assert.doesNotMatch(document.body.textContent, /slides|still have|private direction|internal/)
  await click('Close history')
  await press(find('section'), 'ArrowRight')
  assert.equal(find('[aria-live] p').textContent, turn.elements[2].text)
  const commands = ['Respond', 'Continue', 'Regenerate', 'Finish scene']
  assert.ok(commands.every(name => !button(name)) && !find('textarea'))
  await click('Next')
  assert.equal(find('[aria-live] p').textContent, turn.elements[3].text)
  assert.ok(commands.every(name => !!button(name)) && !button('Next') && !button('Read next line'))
  await press(find('section'), 'Enter')
  assert.deepEqual(actions, ['next', 'next', 'next'])
})

test('reopening a revealed prefix on line three and changing or losing artwork never advances', async t => {
  const { actions, update } = await mount(t, {
    turn: { ...turn, elements: turn.elements.slice(0, 3) }, elementIndex: 2,
    image: { src: '/previous.webp', status: 'pending' },
  })
  assert.equal(find('img').getAttribute('src'), '/previous.webp')
  assert.ok(button('Next') && !button('Respond'))
  await update({ image: { src: '/new.webp', alt: 'Kate at the café' } })
  assert.equal(find('img').alt, 'Kate at the café')
  await act(async () => find('img').dispatchEvent(new Event('error')))
  assert.ok(!find('img'))
  assert.match(document.body.textContent, /Illustration unavailable/)
  await update({ image: undefined })
  assert.equal(find('[aria-live] p').textContent, turn.elements[2].text)
  assert.equal(actions.length, 0)
  await update({ turn, elementIndex: 4 })
  assert.ok(find('[role="alert"]') && !button('Next') && !button('Respond'))
})

test('a reply cannot double submit and survives pending, failure, retry and cancellation', async t => {
  const { actions, update } = await mount(t, { elementIndex: 3 })
  await click('Respond')
  await type('   ')
  assert.equal(button('Send reply').disabled, true)
  const text = '<i>I kept it.</i>\n[[safe text]]'
  await type(text)
  await press(find('textarea'), 'Enter')
  await press(find('textarea'), 'ArrowRight')
  assert.equal(actions.length, 0)
  await act(async () => {
    const form = find('form')
    for (let i = 0; i < 2; i++) form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  await update({ image: { status: 'pending' } })
  assert.equal(button('Send reply').disabled, true)
  await update({ status: 'pending' })
  await click('Send reply')
  assert.deepEqual(actions, [['respond', text]])
  await update({ status: 'failed' })
  assert.equal(find('textarea').value, text)
  assert.equal(find('textarea').disabled, false)
  assert.ok(find('[role="alert"]'))
  await click('Retry')
  await update({ status: 'pending' })
  await update({ status: 'idle' })
  assert.equal(find('textarea').value, text)
  assert.deepEqual(actions, [['respond', text], 'retry'])
  await update({ turn: { ...turn, id: 'replacement' } })
  assert.ok(!find('textarea'))
  await click('Respond')
  assert.equal(find('textarea').value, '')
})

test('one-time direction stays separate from replies and can be omitted', async t => {
  const { actions, update } = await mount(t, { elementIndex: 3 })
  await click('Respond')
  await type('This is a reply.')
  await press(find('textarea'), 'Escape')
  await click('Regenerate')
  assert.equal(find('textarea').value, '')
  await type('Keep the train offstage.')
  await click('Regenerate turn')
  await update({ status: 'failed' })
  assert.equal(find('textarea').value, 'Keep the train offstage.')
  await click('Cancel')
  await click('Regenerate')
  await click('Regenerate turn')
  assert.deepEqual(actions, [['regenerate', 'Keep the train offstage.'], ['regenerate', undefined]])
})

test('history confirms the selected turn and all affected versions before deleting', async t => {
  const history = [
    { id: 'opening', elements: [{ text: 'It rained.' }], deletionCount: 5 },
    { id: 'station', elements: [{ text: 'The clock stopped.' }], playerResponse: '<b>Wait</b>' },
  ]
  const { actions } = await mount(t, { history })
  await click('History')
  assert.match(find('dialog').textContent, /<b>Wait<\/b>/)
  assert.ok(!find('dialog b'))
  await click('Delete from here, turn 1')
  assert.match(find('dialog').textContent, /5 turns.*earlier versions/)
  await click('Cancel')
  await click('Delete from here, turn 3')
  assert.ok(button('Delete 1 turn'))
  await act(async () => find('dialog').dispatchEvent(new Event('cancel', { cancelable: true })))
  assert.equal(actions.length, 0)
  await click('Delete from here, turn 2')
  await click('Delete 2 turns')
  assert.ok(!find('dialog'))
  assert.deepEqual(actions, [['delete', 'station']])
  await click('History')
  assert.equal(button('Delete from here, turn 2').disabled, true)
})

test('a long line stays intact, and Continue and Finish have independent intents', async t => {
  const text = 'station'.repeat(250) + '\nLast call.'
  const { actions, update } = await mount(t, {
    turn: { id: 'last', elements: [{ text }], elementCount: 1 },
  })
  assert.equal(find('[aria-live] p').textContent, text)
  await click('Continue')
  await click('Finish scene')
  assert.deepEqual(actions, ['continue'])
  await update({ status: 'pending' })
  await update({ status: 'idle' })
  await click('Finish scene')
  await update({ status: 'finished' })
  assert.match(document.body.textContent, /Scene complete/)
  assert.ok(!button('Respond') && !button('Finish scene'))
  assert.deepEqual(actions, ['continue', 'finish'])
})
