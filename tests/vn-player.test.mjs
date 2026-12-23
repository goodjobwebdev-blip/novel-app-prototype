import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/' })
after(() => dom.window.close())
for (const key of ['window', 'document', 'HTMLElement', 'Event', 'Node']) globalThis[key] = dom.window[key]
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
    onReview: review => render({ review }),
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

test('Back crosses turns and Next retraces revealed lines before it can advance the saved position', async t => {
  const history = [{ id: 'prior', elements: [{ text: 'At dusk.' }, { text: 'At dawn.' }] }]
  const { actions } = await mount(t, { elementIndex: 1, history })
  const line = () => find('.vn-copy p').textContent
  await click('Back')
  assert.equal(line(), turn.elements[0].text)
  await press(find('.vn-player'), 'ArrowLeft')
  assert.equal(line(), 'At dawn.')
  await click('History')
  assert.equal(find('dialog').querySelectorAll('li p').length, 4)
  assert.doesNotMatch(find('dialog').textContent, /slides|still have/)
  await press(find('dialog'), 'ArrowLeft')
  await click('Close history')
  assert.equal(line(), 'At dawn.')
  await click('Back')
  assert.equal(line(), 'At dusk.')
  assert.ok(button('Back').disabled)
  await click('Next')
  assert.equal(line(), 'At dawn.')
  await press(find('.vn-player'), 'ArrowRight')
  assert.equal(line(), turn.elements[0].text)
  await click('Read next line')
  assert.equal(line(), turn.elements[1].text)
  assert.ok(!button('Return to latest'))
  assert.deepEqual(actions, [])
  await click('Next')
  assert.deepEqual(actions, ['next'])
})

test('rereading preserves drafts, respects pending actions and works after finishing', async t => {
  const { actions, update } = await mount(t, { elementIndex: 3 })
  await click('Respond')
  await type('Keep this reply.')
  await press(find('textarea'), 'ArrowLeft')
  assert.equal(find('.vn-copy p').textContent, turn.elements[3].text)
  await click('Back')
  assert.equal(find('.vn-copy p').textContent, turn.elements[2].text)
  assert.ok(button('Send reply').disabled && button('Send reply').closest('[hidden]'))
  await click('Return to latest')
  assert.equal(find('textarea').value, 'Keep this reply.')
  assert.ok(!button('Send reply').disabled)
  await update({ status: 'pending' })
  assert.ok(button('Back').disabled)
  await update({ status: 'finished' })
  await click('Back')
  await click('Next')
  assert.ok(!button('Next') && !button('Send reply'))
  assert.match(find('.vn-controls').textContent, /Scene complete/)
  assert.deepEqual(actions, [])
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

test('reader actions inherit the shared control height, icon size and radius', async t => {
  const style = document.createElement('style')
  t.after(() => style.remove())
  style.textContent = ['shared/ui/density.css', 'shared/ui/primitives.css', 'shared/ui/action-menu.css',
    'shared/ui/generation-controls.css', 'features/visual-novel/player/player.css']
    .map(path => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8')).join('\n')
  document.head.append(style)
  await mount(t, { elementIndex: 3, live: { reply() {}, guide() {} } })
  const css = element => window.getComputedStyle(element)
  assert.match(css(button('Continue')).minHeight, /^(36px|var\(--control-height\))$/)
  assert.equal(css(button('Continue')).borderRadius, 'var(--radius)')
  assert.match(css(button('Actions for turn')).minHeight, /^(30px|var\(--icon-button-size\))$/)
  await click('Say')
  assert.match(css(button('Expand Say')).width, /^(30px|var\(--icon-button-size\))$/)
  assert.equal(css(find('.vn-composer textarea')).borderRadius, 'var(--radius)')
})

test('a reply cannot double submit and survives pending, failure, retry and cancellation', async t => {
  const { actions, update } = await mount(t, { elementIndex: 3 })
  await click('Respond')
  assert.ok(button('Expand Your words or action'))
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
  assert.ok(button('Expand Your words or action').disabled)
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
  assert.ok(find('.vn-composer .expandable-text-trigger'))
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

// JSDOM has no layout. Model the paragraph separately from the space for actions below it.
function readingLayout(height, end, controls = 80) {
  const box = find('.vn-player')
  const copy = find('.vn-copy')
  const layout = { height, end }
  Object.defineProperties(box, {
    clientHeight: { get: () => layout.height },
    scrollHeight: { get: () => Math.max(layout.height, layout.end + controls) },
  })
  box.getBoundingClientRect = () => ({ bottom: 102 + layout.height })
  copy.getBoundingClientRect = () => ({ bottom: 102 + layout.end - box.scrollTop })
  const scroll = top => act(async () => {
    box.scrollTop = top
    box.dispatchEvent(new Event('scroll'))
  })
  return { box, layout, scroll }
}

test('tap, More and keyboard page through one line before advancing once', async t => {
  const text = 'There was still time to catch the train. '.repeat(30)
  const { actions } = await mount(t, {
    turn: { ...turn, elements: [{ text }, ...turn.elements.slice(1)] },
    image: { src: '/platform.webp' },
  })
  const { box } = readingLayout(526, 1500)
  // A tap can reach the player before the first resize observer notification.
  await act(async () => find('.vn-copy p').click())
  const first = box.scrollTop
  assert.ok(first > 0 && first < box.clientHeight, 'Keep overlap between pages')
  assert.ok(button('More') && !button('Read next line'))
  await click('More')
  assert.ok(box.scrollTop > first && box.scrollTop < first + box.clientHeight)
  assert.ok(button('More'))
  await press(box, ' ')
  assert.ok(!button('More') && button('Read next line'))
  assert.ok(box.scrollTop + box.clientHeight >= 1500)
  await press(box, ' ', { repeat: true })
  assert.equal(find('.vn-copy p').textContent, text)
  assert.equal(find('img').getAttribute('src'), '/platform.webp')
  assert.match(find('.vn-progress').textContent, /Line 1 of 4/)
  assert.equal(actions.length, 0)
  await press(box, 'ArrowRight')
  assert.deepEqual(actions, ['next'])
  assert.equal(find('.vn-copy p').textContent, turn.elements[1].text)
  assert.equal(box.scrollTop, 0)
})

function observeResize(t) {
  let resize
  const previous = globalThis.ResizeObserver
  t.after(() => {
    if (previous === undefined) delete globalThis.ResizeObserver
    else globalThis.ResizeObserver = previous
    window.getSelection().removeAllRanges()
  })
  globalThis.ResizeObserver = class {
    constructor(callback) { resize = callback }
    observe() {}
    disconnect() {}
  }
  return () => act(async () => resize())
}

test('resize, manual scrolling and text selection do not consume a line', async t => {
  const resizeReader = observeResize(t)
  const { actions } = await mount(t)
  const { layout, scroll } = readingLayout(526, 619)
  await resizeReader()
  assert.ok(button('More'))
  layout.height = 730
  await resizeReader()
  assert.ok(!button('More'))
  layout.end = 830
  await resizeReader()
  assert.ok(button('More'))
  await scroll(180)
  assert.ok(!button('More'))
  await scroll(0)
  assert.ok(button('More'))
  await scroll(180)
  const words = find('.vn-copy p')
  const gesture = (type, x = 0) => words.dispatchEvent(new window.PointerEvent(type, {
    bubbles: true, clientX: x, detail: 1, pointerType: 'touch', isPrimary: true,
  }))
  await act(async () => {
    gesture('pointerdown')
    gesture('pointermove', 30)
    gesture('pointerup')
    gesture('click')
    gesture('pointerdown')
    gesture('pointercancel')
    gesture('click')
    window.getSelection().selectAllChildren(words)
    words.click()
    window.getSelection().removeAllRanges()
  })
  assert.equal(actions.length, 0)
  await act(async () => {
    gesture('pointerdown')
    gesture('pointerup')
    gesture('click')
  })
  assert.deepEqual(actions, ['next'])
})

test('the final passage pages locally and accepts a reply without any implicit generation', async t => {
  const resizeReader = observeResize(t)
  const { actions } = await mount(t, { elementIndex: 3 })
  const { box, layout, scroll } = readingLayout(526, 619, 160)
  await scroll(0)
  assert.ok(button('More'))
  await press(button('More'), 'Enter')
  assert.ok(box.scrollTop + box.clientHeight >= layout.end)
  assert.ok(!button('More') && !button('Next'))
  await press(box, 'Enter')
  await click('Respond')
  layout.height = 270
  await resizeReader()
  assert.equal(box.scrollTop + box.clientHeight, box.scrollHeight, 'Keep the focused reply and Send in view')
  await type('At the platform.')
  await press(find('textarea'), ' ')
  assert.equal(actions.length, 0)
  await click('Send reply')
  assert.deepEqual(actions, [['respond', 'At the platform.']])
})

test('double-clicking a word cancels the pending mouse tap before selection', async t => {
  const { actions } = await mount(t)
  let delayed
  t.mock.method(window, 'setTimeout', callback => { delayed = callback; return 123 })
  t.mock.method(window, 'clearTimeout', id => { if (id === 123) delayed = undefined })
  const words = find('.vn-copy p')
  const mouse = detail => {
    for (const type of ['pointerdown', 'pointerup', 'click']) {
      words.dispatchEvent(new window.PointerEvent(type, { bubbles: true, pointerType: 'mouse', isPrimary: true, detail }))
    }
  }
  await act(async () => { mouse(1); mouse(2); delayed?.() })
  assert.equal(actions.length, 0)
  await act(async () => { mouse(1); delayed?.() })
  assert.deepEqual(actions, ['next'])
})

test('the illustration stays outside the scrolling passage and a late replacement preserves the reading position', async t => {
  const { actions, update } = await mount(t, {
    turn: { ...turn, elements: [{ text: 'The train slowed. '.repeat(64) }, ...turn.elements.slice(1)] },
    image: { src: '/harbor.webp' },
  })
  const { box, scroll } = readingLayout(526, 1280)
  const still = find('.vn-still')
  assert.ok(still && still.parentElement === box.parentElement && !box.contains(still),
    'The artwork shares the reader frame, outside the scrolling text')
  await scroll(120)
  await click('More')
  const position = box.scrollTop
  assert.ok(position > 120 && find('.vn-still') === still)
  await update({ image: { src: '/harbor.webp', status: 'pending' } })
  assert.ok(find('.vn-still') === still)
  await update({ image: { src: '/ticket.webp', alt: 'A blue ticket' } })
  assert.equal(find('.vn-still').alt, 'A blue ticket')
  assert.equal(find('.vn-player').scrollTop, position)
  await click('History')
  await click('Close history')
  assert.equal(find('.vn-player').scrollTop, position)
  assert.equal(actions.length, 0)
})

test('hiding turn text pauses reading and restores the same page without changing the illustration', async t => {
  const { actions, update } = await mount(t, { image: { status: 'pending' } })
  assert.ok(!button('Hide turn text'))
  await update({ image: { src: '/harbor.webp' } })
  const { box, scroll } = readingLayout(526, 1280)
  await scroll(230)
  const still = find('.vn-still')
  const toggle = button('Hide turn text')
  assert.ok(toggle && !box.contains(toggle) && toggle.querySelector('svg'))
  assert.equal(toggle.textContent, '')
  await click('Hide turn text')
  assert.ok(box.hasAttribute('inert') && button('Show turn text') === toggle)
  await press(box, 'ArrowRight')
  await click('Show turn text')
  assert.ok(!box.hasAttribute('inert') && find('.vn-still') === still)
  assert.equal(box.scrollTop, 230)
  assert.ok(button('More'))
  await click('Hide turn text')
  await press(toggle, 'Escape')
  assert.ok(!box.hasAttribute('inert'))
  await click('Hide turn text')
  await act(async () => still.dispatchEvent(new Event('error')))
  assert.ok(!box.hasAttribute('inert') && !find('.vn-text-toggle'))
  assert.equal(actions.length, 0)
})

test('viewing artwork keeps an unsent reply and ends automatically on a new turn', async t => {
  const { actions, update } = await mount(t, { elementIndex: 3, image: { src: '/platform.webp' } })
  await click('Respond')
  await type('Which train?')
  await click('Hide turn text')
  await click('Show turn text')
  assert.equal(find('textarea').value, 'Which train?')
  await click('Hide turn text')
  await update({ turn: { ...turn, id: 'later' }, elementIndex: 0 })
  assert.ok(button('Hide turn text') && !find('.vn-player').hasAttribute('inert'))
  assert.equal(actions.length, 0)
})

for (const width of [320, 1366]) test(`Live controls at ${width}px preserve drafts and submit two parts in order`, async t => {
  const size = window.innerWidth
  t.after(() => { window.innerWidth = size })
  window.innerWidth = width
  const replies = []
  const live = { reply: (parts, editing) => replies.push({ parts, editing }), guide: () => assert.fail('Guide was not submitted') }
  const { update } = await mount(t, { elementIndex: 3, live })
  const trigger = button('Actions for reply mode')
  assert.ok(button('Say') && button('Continue') && trigger)
  await press(trigger, 'ArrowDown')
  assert.equal(document.activeElement.textContent, 'Say')
  assert.ok(parseFloat(find('[role="menu"]').style.width) <= width - 16)
  await press(document.activeElement, 'ArrowDown')
  assert.equal(document.activeElement.textContent, 'Do')
  await press(document.activeElement, 'Escape')
  assert.ok(!find('[role="menu"]') && document.activeElement === trigger)
  await click('Say')
  assert.ok(!button('Suggest replies') && document.activeElement === find('textarea'))
  await type('Wait.')
  await click('Actions for reply mode')
  await click('Guide')
  assert.ok(button('Expand Guide'))
  assert.equal(find('textarea').value, '')
  await type('Let Kate slip up')
  await click('Actions for reply mode')
  await click('Say')
  assert.equal(find('textarea').value, 'Wait.')
  await click('Actions for reply mode')
  await click('Do')
  assert.equal(find('textarea').value, '')
  await type('turn the envelope over')
  await click('+ Add speech')
  assert.ok(button('Expand Do') && button('Expand Say'))
  await act(async () => {
    const input = document.querySelectorAll('textarea')[1]
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(input, 'who else saw this')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click('Do')
  const parts = [{ kind: 'do', text: 'turn the envelope over' }, { kind: 'say', text: 'who else saw this' }]
  assert.deepEqual(replies, [{ parts, editing: false }])
  await update({ turn: { id: 'envelope', elementCount: 4, originalReply: parts, elements: [
    { text: 'You turn the envelope over.' }, { speakerLabel: 'John · You', text: 'Who else has seen this?' },
    { text: 'Kate folds the receipt into a tiny square.' }, { speakerLabel: 'Kate', text: 'The porter. He knew your name.' },
  ] }, elementIndex: 0 })
  assert.equal(find('.vn-copy p').textContent, 'You turn the envelope over.')
  await click('Edit reply')
  assert.equal(find('textarea').value, parts[0].text)
  await press(find('textarea'), 'Escape')
  await click('Next')
  assert.equal(find('.vn-copy strong').textContent, 'John · You')
  await click('History')
  assert.equal(find('dialog details summary').textContent, 'Original input')
  assert.equal(find('dialog').querySelectorAll('li p').length, 2)
  assert.doesNotMatch(find('dialog').textContent, /porter|slip up/)
  await click('Close history')
  await click('Next')
  await click('Next')
  assert.equal(find('.vn-copy strong').textContent, 'Kate')
  assert.ok(button('Say'))
})

test('suggestions are opt-in, editable and cancellable, including late responses after switching off', async t => {
  const sent = []
  const live = { reply: parts => sent.push(parts), guide: () => assert.fail() }
  const { update } = await mount(t, { elementIndex: 3, live })
  await click('Say')
  await type('My draft')
  assert.ok(!button('Suggest replies'))
  const choices = [{ kind: 'say', text: 'How?' }, { kind: 'do', text: 'Look around.' }]
  let calls = 0
  const suggest = async () => { calls++; return choices }
  await update({ live: { ...live, suggest } })
  assert.equal(calls, 0)
  await click('Suggest replies')
  assert.equal(calls, 1)
  await click('Say · How?')
  assert.equal(find('textarea').value, 'How?')
  assert.equal(sent.length, 0)
  await click('Undo suggestion')
  assert.equal(find('textarea').value, 'My draft')
  let pending
  await update({ live: { ...live, suggest: signal => new Promise(resolve => { pending = { resolve, signal } }) } })
  await click('Suggest replies')
  await update({ live })
  assert.ok(pending.signal.aborted)
  await act(async () => pending.resolve(choices))
  assert.ok(!button('Suggest replies') && !button('Say · How?'))
  await update({ live: { ...live, suggest: async () => { throw Error('offline') } } })
  await click('Suggest replies')
  assert.match(find('.vn-suggestions').textContent, /Unavailable/)
  assert.equal(find('textarea').value, 'My draft')
  await type('Edited')
  await click('Say')
  assert.deepEqual(sent, [[{ kind: 'say', text: 'Edited' }]])
})
