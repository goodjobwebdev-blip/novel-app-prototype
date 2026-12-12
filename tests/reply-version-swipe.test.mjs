import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import test, { after } from 'node:test'
import { pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/' })
after(() => dom.window.close())
for (const key of ['window', 'document', 'HTMLElement']) globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const directory = mkdtempSync(new URL('../node_modules/.reply-swipe-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = directory + '/ui.mjs'
buildSync({
  entryPoints: [new URL('../src/features/chat/ReplyVersions.tsx', import.meta.url).pathname],
  jsx: 'automatic', bundle: true, packages: 'external', format: 'esm', outfile, loader: { '.css': 'empty' },
})
const { act, createElement: h } = await import('react')
const { createRoot } = await import('react-dom/client')
const { ReplyVersions } = await import(pathToFileURL(outfile))

test('reply swipes survive callback changes but cancel on branch changes and competing gestures', async t => {
  const root = createRoot(document.querySelector('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const selections = []
  const render = (revision, activeId = 'a', disabled = false) => act(async () => {
    root.render(h('article', null, h('p', null, 'Reply'), h(ReplyVersions, {
      versions: ['a', 'b', 'c'].map(id => ({ id, setId: 'a', createdAt: 1, model: 'test', preview: id })),
      activeId, disabled, onSelect: id => selections.push([revision, id]),
    })))
  })
  await render(1)
  const reply = document.querySelector('p')
  const first = { identifier: 1, clientX: 120, clientY: 100 }
  const last = { ...first, clientX: 30 }
  function touch(type, touches, changed, target = reply) {
    const event = new window.Event(type, { bubbles: true })
    target.dispatchEvent(Object.assign(event, { touches, changedTouches: [changed] }))
  }
  const begin = () => touch('touchstart', [first], first)
  const end = (point = last) => touch('touchend', [], point)

  begin()
  await render(2)
  end()
  assert.deepEqual(selections, [[2, 'b']])

  begin()
  await render(3, 'b')
  end()
  begin()
  await render(4, 'b', true)
  await render(5, 'b')
  end()
  begin()
  touch('touchcancel', [], first)
  end()
  begin()
  end({ ...last, clientY: 230 })
  begin()
  const second = { ...first, identifier: 2 }
  touch('touchstart', [first, second], second, document.body)
  touch('touchend', [first], second, document.body)
  end()
  assert.equal(selections.length, 1, 'interrupted and vertical gestures leave the active version unchanged')

  begin()
  end({ ...last, clientX: 210 })
  assert.deepEqual(selections, [[2, 'b'], [5, 'a']])
})
