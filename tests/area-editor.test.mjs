import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'
import { transpileSourceTree } from './transpile-source-tree.mjs'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/' })
after(() => dom.window.close())
for (const key of ['window', 'document', 'HTMLElement', 'HTMLDialogElement', 'Event', 'CustomEvent']) globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.ResizeObserver = class { observe() {} disconnect() {} }
Object.defineProperty(HTMLElement.prototype, 'clientWidth', { get: () => 300 })
Object.defineProperty(HTMLElement.prototype, 'clientHeight', { get: () => 300 })
HTMLElement.prototype.setPointerCapture = function () {}
HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }

// A single painted pixel is enough to exercise the editor's actual mask conversion.
const png = data => new Blob([Buffer.from(data, 'base64')], { type: 'image/png' })
const original = png('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/ADce3P8D8gIxxdirggAAAABJRU5ErkJggg==')
const transparent = png('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AAAAAAAABQABZHiVOAAAAABJRU5ErkJggg==')
globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} })
window.HTMLCanvasElement.prototype.getContext = function () {
  return this.context ??= {
    canvas: this, alpha: 0, beginPath() {}, arc() {},
    fill() { this.alpha = 255 }, clearRect() { this.alpha = 0 }, drawImage() { this.alpha = 255 },
    getImageData() { return { data: new Uint8ClampedArray([0, 0, 0, this.alpha]) } },
    putImageData(strip) { this.alpha = strip.data[3] },
  }
}
window.HTMLCanvasElement.prototype.toBlob = function (callback) { callback(this.context.alpha ? original : transparent) }

const directory = mkdtempSync(new URL('../node_modules/.arc-area-editor-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
transpileSourceTree(directory)
const stub = (name, body) => writeFileSync(`${directory}/${name}.mjs`, body)
stub('data/persistence', 'export const getBookAiSettings = () => ({})')
stub('shared/ai/ai-settings', 'export const loadAiSettings = () => ({}), AI_SETTINGS_EVENT = "ai", AI_SETTINGS_STORAGE_KEY = "settings"')
stub('features/settings/settings-profiles', `
  export const SETTINGS_PROFILES_EVENT = 'profiles-changed'
  export function defaultBookProfileSelections() {}
  export function resolveProfileSettings() {}
`)
stub('features/speech/stt-service', `
  export function cancelSttSession() {}
  export function getSttState() {}
  export function normalizeTranscriptForInsertion() {}
  export function startSttSession() {}
  export function stopSttSession() {}
  export const subscribeSttState = () => () => {}
`)
stub('features/images/book-image-settings', `
  import { documentedImageModels, imageFavorite } from './image-settings.mjs'
  export const emptyImageSettings = () => ({ favorites: [] })
  export async function loadBookImageSettings() {
    const favorites = ['p-image-edit', 'gpt-image-1'].map(id => imageFavorite(documentedImageModels.find(model => model.id === id), []))
    return { favorites, defaultAlias: favorites[0].alias }
  }
`)
stub('features/images/image-store', `
  export const IMAGE_STORE_CHANGED = 'images-changed'
  export const savedStill = async () => undefined
  export const jobs = []
  export async function enqueueImageJob(spec, origin) {
    const id = 'edit-' + jobs.length
    const job = { id, ...origin, spec, status: 'completed', assetId: 'result-' + id }
    jobs.push(job)
    return job
  }
  export async function getImageJob(id) { return jobs.find(job => job.id === id) }
  export async function getGalleryImage(id) {
    const job = jobs.find(row => row.assetId === id)
    const bytes = job.spec.prompt === 'Large edit' ? new Uint8Array(20 * 1024 * 1024 + 1) : id
    return { id, image: new Blob([bytes], { type: 'image/png' }) }
  }
  export async function decideImageJob(id, keep) { (await getImageJob(id)).decision = keep ? 'kept' : 'discarded' }
`)

const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { jobs } = await import(pathToFileURL(`${directory}/features/images/image-store.mjs`))
const { default: AreaEditButton } = await import(pathToFileURL(`${directory}/features/images/AreaEditor.mjs`))
const button = label => [...document.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') || item.textContent.trim()) === label)
async function click(label) {
  const target = button(label)
  assert.ok(target && !target.disabled, `Expected enabled ${label}`)
  await act(async () => target.click())
}
async function pointer(target, type) {
  const event = new window.MouseEvent(type, { bubbles: true, button: 0, clientX: 150, clientY: 150 })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  await act(async () => { target.dispatchEvent(event) })
}
async function waitFor(predicate, message) {
  for (let i = 0; i < 100 && !predicate(); i++) await act(async () => new Promise(resolve => setTimeout(resolve, 10)))
  assert.ok(Boolean(predicate()), message)
}

test('area editing checks compatibility, compares against the original and keeps the selected pixels across reviews', async t => {
  const source = { id: 'shore', data: original, width: 1, height: 1 }
  const prompt = 'Make the door green'
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(createElement(AreaEditButton, { source, bookId: 'book', initialPrompt: prompt })))
  await click('Edit area')
  assert.ok(document.querySelector('dialog.image-modal-full[open][aria-label="Edit area"]'))
  await waitFor(() => document.querySelector('[role=alert]')?.textContent.includes('does not support inpainting'), 'Unsupported favorite warning')
  const originalUrl = document.querySelector('img[alt="Original image"]').src
  const stage = document.querySelector('.area-canvas-stage')
  await pointer(stage, 'pointerdown')
  await pointer(stage, 'pointerup')
  assert.equal(button('Generate').disabled, true)
  const model = document.querySelector('select[aria-label="Inpainting model"]')
  assert.deepEqual([...model.options].filter(option => !option.disabled).map(option => option.value), ['openai/gpt-image-1'])
  await act(async () => {
    model.value = 'openai/gpt-image-1'
    model.dispatchEvent(new Event('change', { bubbles: true }))
  })
  // Focus and Queue activity refresh Gallery rows with equivalent new Blobs.
  await act(async () => root.render(createElement(AreaEditButton, {
    source: { ...source, data: original.slice(0, original.size, original.type) }, bookId: 'book', initialPrompt: prompt,
  })))
  assert.equal(document.querySelector('img[alt="Original image"]').src, originalUrl)
  assert.equal(button('Undo').disabled, false)
  const result = () => document.querySelector('dialog[aria-label="Review edit"] .area-compare img')
  await click('Generate')
  await waitFor(result, 'Generated result opened in review')
  assert.equal(jobs[0].bookId, 'book')
  assert.equal(jobs[0].spec.model, 'gpt-image-1')
  assert.equal(jobs[0].spec.prompt, prompt)
  assert.equal(jobs[0].spec.sources[0].id, source.id)
  assert.ok(jobs[0].spec.editMask === transparent, 'Paint was converted to transparency')
  const firstUrl = result().src
  assert.notEqual(firstUrl, originalUrl)
  await pointer(button('Hold to view original'), 'pointerdown')
  assert.equal(result().src, originalUrl)
  await pointer(button('Hold to view original'), 'pointerup')
  assert.equal(result().src, firstUrl)

  await click('Regenerate')
  await waitFor(() => result() && result().src !== firstUrl, 'Second result loaded')
  assert.ok(jobs[1].spec === jobs[0].spec, 'Regeneration reuses the captured request')
  assert.equal(jobs[0].decision, undefined)
  await click('Discard')
  await waitFor(() => !result() && button('Generate')?.disabled === false, 'Selection remains editable')
  assert.equal(jobs[1].decision, 'discarded')
  assert.equal(document.querySelector('[aria-label="Area instructions"]').value, prompt)
  assert.equal(button('Clear selection').disabled, false)
  await click('Generate')
  await waitFor(result, 'Generating again uses the existing mask and prompt')
  assert.ok(jobs[2].spec.editMask === transparent)
  assert.equal(jobs[2].spec.prompt, prompt)
  await click('Keep')
  await waitFor(() => !document.querySelector('dialog[open]'), 'Keeping the edit closes review')
  assert.deepEqual(jobs.map(job => job.decision), [undefined, 'discarded', 'kept'])
  assert.ok(source.data === original, 'The original is never replaced')
})

test('oversized uploads are rejected before allocating a selection canvas', async t => {
  const source = { id: 'large', data: original, width: 8000, height: 6000 }
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(createElement(AreaEditButton, { source })))
  await click('Edit area')
  assert.match(document.querySelector('[role=alert]').textContent, /40 megapixels/)
  assert.ok(!document.querySelector('canvas'))
})

test('review offers the oversized PNG directly and leaves it in the Queue on close', async t => {
  const source = { id: 'shore', data: original, width: 1, height: 1 }
  const before = jobs.length
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(createElement(AreaEditButton, {
    source, initialAlias: 'openai/gpt-image-1', initialPrompt: 'Large edit',
  })))
  await click('Edit area')
  await waitFor(() => document.querySelector('.area-canvas-stage'), 'Ready to paint')
  const stage = document.querySelector('.area-canvas-stage')
  await pointer(stage, 'pointerdown')
  await pointer(stage, 'pointerup')
  await waitFor(() => button('Generate')?.disabled === false, 'Ready to generate')
  await click('Generate')
  const download = () => document.querySelector('a[download][href^="blob:"]')
  await waitFor(download, 'Local recovery available')
  assert.equal(download().href, document.querySelector('.area-compare img').src)
  assert.match(document.querySelector('dialog[open]').textContent, /20 MiB/)
  assert.ok(!button('Keep') && !button('Regenerate'))
  await click('Close review edit')
  assert.equal(jobs.length, before + 1)
  assert.equal(jobs.at(-1).decision, undefined)
})
