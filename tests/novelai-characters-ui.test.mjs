import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'

test('character cards keep edits together when reordered, expose exact captions and never submit', async t => {
  const dom = new JSDOM('<div id="app"></div>', { url: 'https://arc.test/' })
  const { window } = dom
  let mounted = false
  t.after(() => { if (!mounted) window.close() })
  Object.assign(globalThis, { window, document: window.document, localStorage: window.localStorage, IS_REACT_ACT_ENVIRONMENT: true })
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true }
  window.HTMLDialogElement.prototype.close = function () { this.open = false }
  t.mock.method(globalThis, 'fetch', () => assert.fail('editing and preview stay local'))
  const { createRoot } = await import('react-dom/client')
  const compiled = await build({
    stdin: { contents: `
      export { default as Cards } from './src/features/images/NovelAiCharacters.tsx'
      export { default as Preview } from './src/features/images/RequestPreview.tsx'
      export { resolveCharacters } from './src/features/images/novelai-characters.ts'
    `, resolveDir: process.cwd() },
    bundle: true, platform: 'node', format: 'cjs', write: false, external: ['react', 'react-dom'],
    jsx: 'automatic', loader: { '.css': 'empty' },
  })
  const module = { exports: {} }
  new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports)
  const { Cards, Preview, resolveCharacters } = module.exports
  const model = 'nai-diffusion-4-5-full'
  const member = { entryId: 'm', lookId: 'winter', guidance: {} }
  const cast = [{ entry: { title: 'Mara', visualIdentity: { eyes: 'Amber' } }, member,
    look: { name: 'Winter', changes: { clothes: 'Blue coat' } } }]
  const text = ['Character — Mara · Winter\nEyes — Amber\nClothing — Blue coat']
  function Editor() {
    const [draft, change] = React.useState({ cast: [member] })
    const spec = { model, modelAlias: 'Paper', provider: 'novelai', size: { value: '1024x1024' },
      prompt: 'Pier', novelaiCharacters: resolveCharacters(draft, text) }
    return React.createElement(React.Fragment, null,
      React.createElement(Cards, { model, size: spec.size.value, bookId: 'b', draft, change, cast, suggested: [] }),
      React.createElement(Preview, { spec, cost: 'Estimate', destination: 'Book' }))
  }
  const click = async name => {
    const button = [...document.querySelectorAll('button')].reverse().find(item =>
      item.textContent.startsWith(name) || item.getAttribute('aria-label') === name)
    assert.ok(button, 'Found ' + name)
    await act(async () => button.click())
  }
  const edit = async (index, value) => act(async () => {
    const field = document.querySelectorAll('.nai-edit textarea')[index]
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(field, value)
    field.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  const root = createRoot(document.getElementById('app'))
  t.after(async () => {
    try { await act(async () => root.unmount()) } finally { window.close() }
  })
  mounted = true
  await act(async () => root.render(React.createElement(Editor)))
  await click('Character prompts')
  await click('1Mara')
  assert.match(document.querySelector('textarea').value, /Blue coat/)
  await edit(0, 'Mara, scarf')
  await edit(1, 'helmet')
  await click('Add manually')
  await edit(0, 'Ivo, hat')
  await click('Move character 2 up')
  await click('Custom')
  await act(async () => document.querySelector('.nai-map').dispatchEvent(
    new window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })))
  await click('Done')
  await click('Done')
  await click('Final prompt')
  const sections = Array.from(document.querySelectorAll('details summary'), elem => elem.textContent)
  for (const name of ['Scene and composition', 'Preset instructions', 'Book art direction', 'Characters and positions',
    'Negative prompts', 'Requested lettering', 'Final composed prompt', 'Included and excluded images', 'Advanced details']) {
    assert.ok(sections.some(title => title.startsWith(name)), name)
  }
  assert.match(document.querySelector('.nai-length').textContent, /512 T5 tokens/)
  assert.equal(document.querySelector('.nai-final').textContent, 'Pier')
  const json = JSON.parse(document.querySelector('details blockquote').textContent)
  assert.equal(json.v4_prompt.caption.base_caption, 'Pier')
  assert.deepEqual(json.v4_prompt.caption.char_captions.map(row => row.char_caption), ['Ivo, hat', 'Mara, scarf'])
  assert.deepEqual(json.v4_negative_prompt.caption.char_captions.map(row => row.char_caption), ['', 'helmet'])
  assert.deepEqual(json.v4_negative_prompt.caption.char_captions[0].centers, [{ x: 0.3, y: 0.3 }])
  assert.equal(fetch.mock.callCount(), 0)
})
