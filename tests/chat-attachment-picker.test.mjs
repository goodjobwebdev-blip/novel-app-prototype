import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'
import { transpileSourceTree } from './transpile-source-tree.mjs'

test('Chat picker routes device, camera, book gallery and reference actions, and updates individual thumbnails', async t => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/' })
  t.after(() => dom.window.close())
  for (const key of ['window', 'document', 'HTMLElement', 'HTMLDialogElement', 'sessionStorage', 'localStorage', 'Event', 'CustomEvent']) globalThis[key] = dom.window[key]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  globalThis.createImageBitmap = async () => ({ width: 3, height: 2, close() {} })
  const { act, createElement: h, Fragment, useState } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const directory = mkdtempSync(new URL('../node_modules/.arc-chat-picker-', import.meta.url))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  transpileSourceTree(directory)
  const moduleAt = name => import(pathToFileURL(`${directory}/${name}.mjs`))
  const { database } = await moduleAt('data/persistence')
  const db = await database()
  t.after(() => db.close())
  const { ChatAttachmentPicker, ChatAttachmentStrip } = await moduleAt('features/images/ChatAttachmentPicker')
  const image = new Blob([Buffer.from('89504e470d0a1a0a00000000', 'hex')], { type: 'image/png' })
  const asset = { image, thumbnail: image, width: 3, height: 2, createdAt: 1, kept: true, bookId: 'book' }
  await db.table('galleryImages').bulkAdd([
    { ...asset, id: 'one', prompt: 'Shore' },
    { ...asset, id: 'two', prompt: 'Clouds', bookId: 'elsewhere' },
    { ...asset, id: 'three', prompt: 'Waterfall', kind: 'video' },
  ])
  let requests = 0
  function Composer() {
    const [items, setItems] = useState([])
    return h(Fragment, null,
      h(ChatAttachmentPicker, { bookId: 'book', items,
        onBookReferences: () => { requests++ },
        onAdd: async sources => setItems([...items, ...sources.map(source => ({ source, pinned: false, mode: 'discuss' }))]),
      }),
      h(ChatAttachmentStrip, { items, onChange: async next => setItems(next) }))
  }
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(h(Composer)))

  const button = label => [...document.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') || item.textContent.trim()) === label)
  async function click(label) {
    const target = button(label)
    assert.ok(target && !target.disabled, `Expected enabled ${label}`)
    await act(async () => target.click())
  }
  async function waitFor(predicate) {
    for (let i = 0; i < 100 && !predicate(); i++) await act(async () => new Promise(resolve => setTimeout(resolve, 10)))
    assert.ok(Boolean(predicate()), 'Expected the picker to update')
  }

  await click('Add attachments')
  const upload = document.querySelector('input[type=file][multiple]')
  const camera = document.querySelector('input[type=file][capture=environment]')
  let picked = ''
  upload.onclick = () => { picked = 'upload' }
  camera.onclick = () => { picked = 'camera' }
  await click('Camera')
  assert.equal(picked, 'camera')
  assert.equal(camera.multiple, false)
  await click('Upload')
  assert.equal(picked, 'upload')
  Object.defineProperty(upload, 'files', { value: ['A.png', 'B.png'].map(name => new File([image], name, { type: 'image/png' })) })
  await act(async () => upload.dispatchEvent(new Event('change', { bubbles: true })))
  await waitFor(() => button('Remove B.png'))
  assert.equal(document.querySelectorAll('.chat-attachment-strip img').length, 2)
  await click('Remove B.png')
  assert.ok(!button('Remove B.png'))
  await click('A.png, Discuss. Choose image action')
  await click('Modify')
  await click('A.png, Modify. Choose image action')
  await click('Reference')
  await click('A.png, Reference. Choose image action')
  await click('Pin as reference')
  assert.ok(button('A.png, Reference, pinned. Choose image action'))

  await click('Add attachments')
  await click('Gallery')
  await waitFor(() => button('Shore'))
  assert.ok(!button('Clouds') && !button('Waterfall'), 'Only still images from this book are visible')
  await click('Shore')
  await click('Attach images')
  await waitFor(() => button('Remove Shore'))
  assert.ok(button('A.png, Reference, pinned. Choose image action'))
  await click('Add attachments')
  await click('Book references')
  assert.equal(requests, 1)
  assert.ok(!document.querySelector('dialog[open]'))
})
