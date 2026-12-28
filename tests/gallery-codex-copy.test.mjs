import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import 'fake-indexeddb/auto'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://arc.test/', pretendToBeVisual: true })
after(() => dom.window.close())
for (const key of ['window', 'document', 'localStorage', 'HTMLElement', 'Event', 'CustomEvent']) globalThis[key] = dom.window[key]
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
window.confirm = () => true
// JSDOM has no native modal implementation; keep the real gallery/viewer tree.
dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true }
dom.window.HTMLDialogElement.prototype.close = function () { this.open = false }
const { createRoot } = await import('react-dom/client')
const compiled = await build({
  stdin: { contents: `export * as p from './src/data/persistence.ts'; export { initialAiSettings } from './src/shared/ai/ai-settings.ts'; export * as store from './src/features/images/image-store.ts'; export { default as EditorBlocks } from './src/features/editor/EditorBlocks.tsx'; export { ImageGalleryView, createImageWorkspaceState } from './src/features/images/ImageWorkspace.tsx'; export { default as VisualReferences } from './src/features/codex/VisualReferences.tsx'; export { default as CodexIllustration } from './src/features/codex/CodexIllustration.tsx';`, resolveDir: fileURLToPath(new URL('../', import.meta.url)), loader: 'tsx' },
  bundle: true, platform: 'node', format: 'cjs', write: false,
  external: ['react', 'react-dom', 'react-dom/client'], jsx: 'automatic', loader: { '.css': 'empty' },
})
const module = { exports: {} }
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports)
const { p, initialAiSettings, store, EditorBlocks, ImageGalleryView, createImageWorkspaceState, CodexIllustration, VisualReferences } = module.exports
after(async () => (await p.database()).close())
const png = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6AAAAAElFTkSuQmCC', 'base64')], { type: 'image/png' })
const pixels = { image: png, thumbnail: png, width: 1, height: 1 }
async function settle(predicate, diagnostic) {
  for (let i = 0; i < 100 && !predicate(); i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) })
  assert.ok(predicate(), diagnostic?.() ?? 'Gallery UI did not reach the expected state')
}
async function fixture(t) {
  const db = await p.database()
  await db.table('galleryImages').clear()
  await db.table('illustrations').clear()
  const { book } = await p.createBook(initialAiSettings, 'Codex copy')
  const entry = await p.createCodexEntry(book.id, 'Original illustration', 'Place')
  const illustration = await p.saveIllustration(entry.id, pixels, { caption: 'Original illustration', alt: '', cropX: 50, cropY: 50 })
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { try { await act(async () => root.unmount()) } finally { host.remove() } })
  return { db, book, entry, illustration, host, root }
}
const button = (host, text) => [...host.querySelectorAll('button')].find(node => node.textContent === text)

for (const replacing of [false, true]) {
  test(`an entry can ${replacing ? 'replace' : 'add'} its illustration from the gallery and undo it`, async t => {
    const f = await fixture(t)
    const entry = replacing ? f.entry : await p.createCodexEntry(f.book.id, 'New place', 'Place')
    const asset = { ...pixels, id: 'gallery-map', prompt: 'Harbor map', kept: true, createdAt: Date.now() }
    await f.db.table('galleryImages').bulkAdd([
      asset,
      { ...asset, id: 'video', kind: 'video', prompt: 'Harbor flyover' },
      { ...asset, id: 'unkept', kept: false, prompt: 'Discarded map' },
    ])
    // Supply the browser image codecs missing from JSDOM. Persistence and undo use real Dexie operations.
    const bitmap = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap')
    globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} })
    t.after(() => { if (bitmap) Object.defineProperty(globalThis, 'createImageBitmap', bitmap); else delete globalThis.createImageBitmap })
    t.mock.method(dom.window.HTMLCanvasElement.prototype, 'getContext', () => ({ drawImage() {} }))
    t.mock.method(dom.window.HTMLCanvasElement.prototype, 'toBlob', function (callback) { callback(png) })

    await act(async () => f.root.render(React.createElement(CodexIllustration, { entry, readOnly: false }, entry.title)))
    const triggerLabel = replacing ? 'Image actions for Original illustration' : 'Add image'
    const trigger = () => f.host.querySelector(`button[aria-label="${triggerLabel}"]`)
    await settle(() => trigger() && !trigger().disabled)
    await act(async () => trigger().click())
    const fromGallery = button(document, 'Choose from gallery')
    assert.ok(fromGallery, 'Image actions offer the saved gallery')
    await act(async () => fromGallery.click())
    await settle(() => button(document, 'Harbor map'))
    assert.equal(Boolean(button(document, 'Harbor flyover')), false)
    assert.equal(Boolean(button(document, 'Discarded map')), false)
    if (replacing) assert.equal(Boolean(button(document, 'Original illustration')), false)
    const apply = button(document, replacing ? 'Replace image' : 'Use image')
    assert.ok(apply.disabled)
    await act(async () => button(document, 'Harbor map').click())
    await act(async () => apply.click())
    await settle(() => !document.querySelector('dialog') && f.host.querySelector('[aria-label="Undo image change"]'))

    const saved = await p.getIllustration(entry.id)
    assert.equal(saved.caption, 'Harbor map')
    assert.equal(saved.id, (await p.getEntity(entry.id)).primaryImageId)
    await act(async () => f.host.querySelector('[aria-label="Undo image change"]').click())
    await settle(() => f.host.textContent.includes('Image change undone'))
    const restored = await p.getIllustration(entry.id)
    assert.equal(restored?.caption, replacing ? 'Original illustration' : undefined)
    assert.equal((await p.getEntity(entry.id)).primaryImageId, restored?.id)
    assert.equal((await store.getGalleryImage(asset.id)).kept, true)
  })
}

test('story picker previews saved stills without displaying prompts and inserts the selected asset', async t => {
  const f = await fixture(t)
  const prompt = 'A lake at twilight with mountains in the distance. '.repeat(40)
  const asset = { ...pixels, id: 'lake', bookId: f.book.id, prompt, kept: true, createdAt: Date.now() }
  await f.db.table('galleryImages').bulkAdd([
    asset, { ...asset, id: 'movie', kind: 'video' }, { ...asset, id: 'discarded', kept: false },
    { ...asset, id: 'elsewhere', bookId: 'other' },
  ])
  let inserted
  const editor = { current: {
    captureSelection: () => ({ document: 'Prose', from: 0, to: 0, text: '' }),
    replaceRange: (_, value) => { inserted = value; return true },
  } }
  await act(async () => f.root.render(React.createElement(EditorBlocks, { bookId: f.book.id, editor, disabled: false, editRequest: null, insertImage: true })))
  const grid = () => document.querySelector('[role="radiogroup"][aria-label="Saved images"]')
  await settle(() => grid()?.querySelectorAll('img[src]').length === 2)
  assert.equal(grid().querySelectorAll('input').length, 2, 'Kept still and Codex illustration only')
  assert.equal(document.querySelectorAll('select').length, 0)
  assert.ok(!document.body.textContent.includes('A lake at twilight'))
  const apply = button(document, 'Apply')
  assert.ok(apply.disabled)
  const choice = grid().querySelector('input[value="lake"]')
  assert.ok(choice.getAttribute('aria-label').length < 120)
  await act(async () => choice.click())
  assert.ok(choice.checked)
  assert.ok(document.querySelector('.editor-image-preview')?.src.startsWith('blob:'))
  await act(async () => apply.click())
  assert.match(inserted, /^\n<!--arc:block .*"assetId":"lake".*-->\n$/)
  assert.ok(!inserted.includes('A lake at twilight'))
})

test('only applying a Codex illustration creates a gallery copy without live Codex identity', async t => {
  const f = await fixture(t)
  let inserted
  const editor = { current: {
    captureSelection: () => ({ editorId: 'editor', revision: 1, document: 'Prose', from: 0, to: 0, text: '' }),
    replaceRange: (_, value) => { inserted = value; return true },
  } }
  await act(async () => f.root.render(React.createElement(EditorBlocks, { bookId: f.book.id, editor, disabled: false, editRequest: null, insertImage: true })))
  const choice = () => document.querySelector(`input[type="radio"][value="codex:${f.illustration.id}"]`)
  await settle(choice)
  await act(async () => choice().click())
  assert.ok(choice().checked)
  assert.equal(await f.db.table('galleryImages').count(), 0)
  await act(async () => button(document, 'Apply').click())
  await settle(() => Boolean(inserted))
  const [copy] = await f.db.table('galleryImages').toArray()
  assert.ok(copy, 'Editor persisted an independent image')
  assert.match(copy.id, /^editor-image-/)
  assert.ok(inserted.includes(copy.id))
  assert.equal(copy.entryId, undefined)
  assert.equal(copy.illustrationId, undefined)
  assert.equal((await p.getIllustration(f.entry.id)).id, f.illustration.id)
})

test(`workspace gallery deletes legacy editor copies without deleting the original Codex illustration`, async t => {
  const f = await fixture(t)
  const id = 'editor-image-legacy-workspace'
  await f.db.table('galleryImages').add({ ...pixels, id, bookId: f.book.id, entryId: f.entry.id, illustrationId: f.illustration.id, prompt: 'Legacy editor copy', kept: true, createdAt: Date.now() })
  await act(async () => f.root.render(React.createElement(ImageGalleryView, { bookId: f.book.id, state: createImageWorkspaceState(), onStateChange: () => {} })))
  await settle(() => [...f.host.querySelectorAll('article')].some(node => node.textContent.includes('Legacy editor copy')))
  const card = [...f.host.querySelectorAll('article')].find(node => node.textContent.includes('Legacy editor copy'))
  await act(async () => card.querySelector('.image-result-preview').click())
  await act(async () => document.querySelector('dialog[open] [aria-label="More"]').click())
  const remove = button(document, 'Delete image')
  assert.ok(remove, 'Copy has a delete action')
  await act(async () => remove.click())
  // Wait for completion of the real async action before inspecting durable state.
  await settle(() => !remove.isConnected || !remove.disabled)
  const original = await p.getIllustration(f.entry.id)
  assert.equal(original?.id, f.illustration.id, 'Deleting a gallery copy must not remove the Codex original')
  assert.equal((await p.getEntity(f.entry.id)).primaryImageId, f.illustration.id)
  assert.equal(await store.getGalleryImage(id), undefined, 'Only the chosen gallery copy was deleted')
})

test('Character sheet accepts a full-resolution Gallery copy without changing the cover or exposing a new Gallery item', async t => {
  const { host, root, book, db } = await fixture(t)
  const entry = await p.createCodexEntry(book.id, 'Ari')
  const cover = await p.saveIllustration(entry.id, pixels, { caption: 'Portrait', alt: '', cropX: 50, cropY: 50 })
  await db.table('galleryImages').add({ ...pixels, id: 'sheet', kept: true, prompt: 'Ari turnaround', createdAt: 1 })
  const codec = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap')
  globalThis.createImageBitmap = async () => ({ width: 4096, height: 2048, close() {} })
  t.after(() => { if (codec) Object.defineProperty(globalThis, 'createImageBitmap', codec); else delete globalThis.createImageBitmap })
  t.mock.method(dom.window.HTMLCanvasElement.prototype, 'getContext', () => ({ drawImage() {} }))
  t.mock.method(dom.window.HTMLCanvasElement.prototype, 'toBlob', callback => callback(png))
  await act(async () => root.render(React.createElement(VisualReferences, {
    workspaceId: book.id, entryId: entry.id, readOnly: false, onBeforeChange: async () => {},
  })))
  await act(async () => host.querySelector('summary').click())
  await settle(() => button(host, 'Add reference'))
  await act(async () => button(host, 'Add reference').click())
  assert.equal(document.querySelector('dialog select').value, 'lore-character:character-sheet')
  await act(async () => button(document, 'Choose from gallery').click())
  await settle(() => button(document, 'Ari turnaround'))
  await act(async () => button(document, 'Ari turnaround').click())
  await act(async () => button(document, 'Use image').click())
  await settle(() => !button(document, 'Save reference')?.disabled && document.querySelector('dialog input.arc-input')?.value === 'Ari turnaround')
  await act(async () => button(document, 'Save reference').click())
  await settle(() => !document.querySelector('dialog'), () => 'Save failed: ' + document.querySelector('dialog')?.textContent)
  await settle(() => host.textContent.includes('Default'), () => 'Missing reference after save: ' + host.textContent)
  await act(async () => db.table('galleryImages').delete('sheet'))
  const [row] = await db.table('visualReferences').where('entryId').equals(entry.id).toArray()
  assert.equal(row.width, 4096)
  assert.equal(row.height, 2048)
  assert.equal(row.isDefault, true)
  assert.equal((await p.getIllustration(entry.id)).id, cover.id)
  assert.equal((await store.listGalleryImages()).some(item => item.prompt === 'Ari turnaround'), false)
})
