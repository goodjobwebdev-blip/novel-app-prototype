import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'
import { transpileSourceTree } from './transpile-source-tree.mjs'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/' })
after(() => dom.window.close())
for (const key of ['window', 'document', 'HTMLElement', 'HTMLDialogElement', 'sessionStorage', 'localStorage', 'Event', 'CustomEvent']) globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.ResizeObserver = class { observe() {} disconnect() {} }
HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} })
dom.window.HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {} })
dom.window.HTMLCanvasElement.prototype.toBlob = callback => callback(new Blob(['thumb'], { type: 'image/webp' }))

const directory = mkdtempSync(new URL('../node_modules/.arc-chat-image-actions-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
transpileSourceTree(directory)
const moduleAt = name => import(pathToFileURL(`${directory}/${name}.mjs`))
const { createElement, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { database, createBook } = await moduleAt('data/persistence')
const db = await database()
after(() => db.close())
const { initialAiSettings } = await moduleAt('shared/ai/ai-settings')
const { default: SentChatImages } = await moduleAt('features/images/SentChatImages')
const { default: ImageJobs } = await moduleAt('features/images/ImageResults')
const { listGalleryImages } = await moduleAt('features/images/image-store')
const png = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6AAAAAElFTkSuQmCC', 'base64')], { type: 'image/png' })

async function render(t, element) {
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(element))
}
const viewer = () => document.querySelector('dialog[open][aria-label="Image"]')
const button = label => [...(viewer() ?? document).querySelectorAll('button')]
  .find(item => item.textContent.trim() === label || item.getAttribute('aria-label') === label)
async function click(label) {
  const target = button(label)
  assert.ok(target && !target.disabled, `Expected enabled ${label}`)
  await act(async () => target.click())
}
async function waitFor(predicate, message) {
  for (let i = 0; i < 100 && !predicate(); i++) await act(async () => new Promise(resolve => setTimeout(resolve, 10)))
  assert.ok(Boolean(predicate()), message)
}

test('sent images open the fullscreen viewer and reuse the original bytes for each mode and Gallery save', async t => {
  const { book } = await createBook(initialAiSettings, 'Seaside')
  const source = { id: 'shore', name: 'Beach', mime: png.type, data: png, width: 1, height: 1 }
  const uses = []
  const onAttach = (asset, mode) => uses.push([asset.id, asset.image === png, mode])
  await render(t, createElement(SentChatImages, { sources: [source], bookId: book.id, createdAt: 1, onAttach }))
  for (const label of ['Discuss in Chat', 'Use as reference', 'Modify image']) {
    await click('View image and prompt')
    assert.ok(viewer()?.querySelector('a[download][href^="blob:"]'), 'Existing viewer download is available')
    await click(label)
    assert.ok(!viewer(), 'Attaching returns to the composer')
  }
  assert.deepEqual(uses, [['shore', true, 'discuss'], ['shore', true, 'reference'], ['shore', true, 'modify']])
  for (let i = 0; i < 2; i++) {
    await click('View image and prompt')
    await click('Save to Gallery')
    await waitFor(() => button('Saved to Gallery')?.disabled, 'Save is acknowledged')
    await click('Close image')
  }
  const saved = await listGalleryImages(book.id)
  assert.equal(saved.length, 1)
  assert.deepEqual(await saved[0].image.arrayBuffer(), await png.arrayBuffer())
  assert.equal(saved[0].thumbnail.type, 'image/webp')
  assert.equal(source.id, 'shore')
  assert.ok(source.data === png, 'Original chat image is intact')
})

test('Chat job previews and Open latest result share actions, reject unavailable modes and save the viewed job', async t => {
  const { book } = await createBook(initialAiSettings, 'Harbor')
  const asset = { id: 'dusk', bookId: book.id, prompt: 'Dusk', kept: false, image: png, thumbnail: png, width: 1, height: 1, createdAt: 1 }
  await db.table('galleryImages').add(asset)
  await db.table('imageJobs').add({ id: 'dusk-job', bookId: book.id, prompt: asset.prompt, messageId: 'message', directUserMessageId: 'turn',
    status: 'completed', assetId: asset.id, provider: 'openai', modelAlias: 'Scenes', size: { width: 1, height: 1 }, createdAt: 1 })
  const onAttach = async () => { throw new Error('Choose a model that supports images.') }
  await render(t, createElement(ImageJobs, { direct: true, messageId: 'message', onAttach }))
  await waitFor(() => button('Open latest result'), 'Chat generation visible')
  await click('Open latest result')
  await waitFor(() => viewer()?.querySelector('a[download]'), 'Viewer opened')
  await click('Discuss in Chat')
  assert.equal(viewer().querySelector('[role=alert]').textContent, 'Choose a model that supports images.')
  await click('Close image')
  await act(async () => document.querySelector('.image-job-toggle').click())
  await waitFor(() => button('View image and prompt'), 'Preview loaded')
  await click('View image and prompt')
  assert.ok(button('Use as reference') && button('Modify image'))
  await click('Save to Gallery')
  await waitFor(() => button('Saved to Gallery')?.disabled, 'Chat result saved')
  assert.equal((await db.table('imageJobs').get('dusk-job')).decision, 'kept')
  const saved = await listGalleryImages(book.id)
  assert.equal(saved.length, 1)
  assert.equal(saved[0].id, asset.id)
})
