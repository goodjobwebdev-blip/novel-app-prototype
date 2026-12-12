import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/' })
after(() => dom.window.close())
for (const name of ['window', 'document', 'HTMLElement', 'Event', 'localStorage', 'sessionStorage']) globalThis[name] = dom.window[name]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true }
dom.window.HTMLDialogElement.prototype.close = function () { this.open = false }

const directory = mkdtempSync(new URL('../node_modules/.writing-history-ui-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = directory + '/sheet.mjs'
buildSync({
  stdin: {
    contents: "export { default as SessionWordCount } from './SessionWordCount'; export { createWritingSession } from './writing-session'",
    resolveDir: new URL('../src/features/editor/', import.meta.url).pathname,
  },
  jsx: 'automatic', bundle: true, packages: 'external', format: 'esm', outfile, loader: { '.css': 'empty' },
})
const { createElement, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { SessionWordCount, createWritingSession } = await import(pathToFileURL(outfile))

test('resetting Session keeps daily totals and per-scene history across calendar months', async t => {
  const today = new Date(2026, 0, 12, 12).getTime()
  t.mock.method(Date, 'now', () => today)
  let now = new Date(2025, 11, 21, 12).getTime()
  const tracker = createWritingSession('book', () => now)
  tracker.record('', 'December snow', 'writer', 'arrival')
  now = today
  tracker.record('', 'A long way home', 'writer', 'arrival')
  tracker.record('The old gate', 'The gate', 'writer', 'gate')
  const root = createRoot(document.querySelector('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(createElement(SessionWordCount, {
    tracker, includeAI: false, sceneId: 'gate', markdown: 'The gate',
    outline: [
      { type: 'scene', id: 'arrival', title: 'Arrival', content: 'A long way home' },
      { type: 'scene', id: 'gate', title: 'Gateway', content: 'The gate' },
    ],
  })))

  const selectedTab = () => document.querySelector('[role="radio"][aria-checked="true"]')?.textContent
  const figures = () => [...document.querySelectorAll('.writing-history-day dd')].map(item => item.textContent)
  async function click(label) {
    const target = [...document.querySelectorAll('button')].find(item =>
      item.getAttribute('aria-label') === label || item.textContent.trim() === label || item.dataset.date === label)
    assert.ok(target, 'Missing button ' + label)
    await act(async () => target.click())
  }
  await click('Session word count')
  assert.equal(selectedTab(), 'Session')
  assert.equal(document.querySelector('.session-sheet dd')?.textContent, '+3')
  await click('Reset session')
  await click('Confirm reset')
  assert.equal(document.querySelector('.session-sheet dd')?.textContent, '0')
  await click('History')
  assert.equal(selectedTab(), 'History')
  assert.deepEqual([...document.querySelectorAll('.writing-history-totals strong')].map(el => el.textContent), ['+3', '+3', '+3'])
  assert.deepEqual(figures().slice(0, 3), ['+3', '4', '1'])
  const details = document.querySelector('.writing-history-day details')
  assert.ok(details, 'Daily scene breakdown')
  await act(async () => details.querySelector('summary').click())
  assert.equal(details.open, true)
  const scenes = Object.fromEntries([...details.querySelectorAll('li')].map(item =>
    [item.querySelector('span').textContent, item.querySelector('strong').textContent]))
  assert.deepEqual(scenes, { Arrival: '+4', Gateway: '-1' })
  await click('Previous month')
  await click('2025-12-21')
  assert.equal(document.querySelector('[data-date="2025-12-21"]').getAttribute('aria-pressed'), 'true')
  assert.equal(figures()[0], '+2')
  await click('Next month')
  assert.equal(figures()[0], '+3')
  await click('Session')
  assert.equal(document.querySelector('.session-sheet dd')?.textContent, '0')
})
