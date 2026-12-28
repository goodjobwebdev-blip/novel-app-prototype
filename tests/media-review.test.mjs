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
for (const key of ['window', 'document', 'Element', 'HTMLElement', 'HTMLDialogElement', 'HTMLVideoElement', 'sessionStorage', 'localStorage', 'Event', 'CustomEvent']) globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
Object.defineProperty(HTMLElement.prototype, 'clientWidth', { get: () => 320 })
Object.defineProperty(HTMLElement.prototype, 'clientHeight', { get: () => 360 })
HTMLElement.prototype.setPointerCapture = function () {}
HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
globalThis.ResizeObserver = class { observe() {} disconnect() {} }

const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const directory = mkdtempSync(new URL('../node_modules/.arc-media-review-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
transpileSourceTree(directory)
const moduleAt = name => import(pathToFileURL(`${directory}/${name}.mjs`))
const { database } = await moduleAt('data/persistence')
const db = await database()
after(() => db.close())
const { default: ImageJobs } = await moduleAt('features/images/ImageResults')
const jobs = db.table('imageJobs')
const assets = db.table('galleryImages')

const dialog = () => document.querySelector('dialog[open][aria-label="Review"]')
const button = (label, scope = dialog() ?? document) => [...scope.querySelectorAll('button')]
  .find(item => item.textContent.trim() === label || item.getAttribute('aria-label') === label)
async function click(label) {
  const target = button(label)
  assert.ok(target && !target.disabled, `Expected enabled ${label} button`)
  await act(async () => target.click())
}
async function waitFor(predicate, message) {
  for (let i = 0; i < 100 && !predicate(); i++) await act(async () => new Promise(resolve => setTimeout(resolve, 10)))
  assert.ok(Boolean(predicate()), message)
}
const progress = () => dialog()?.querySelector('.media-review-progress')?.textContent.trim()
async function current(position, prompt) {
  const selector = prompt === 'Waves' ? 'video[controls][src]' : `.image-gesture-surface img[alt="${prompt}"][src]`
  await waitFor(() => progress() === position && dialog().querySelector(selector) && button('Keep')?.disabled === false,
    `Expected ${prompt} at ${position}`)
}

function result(prompt, createdAt, extra = {}) {
  const kind = prompt === 'Waves' ? 'video' : 'image'
  const image = new Blob([prompt], { type: kind === 'video' ? 'video/mp4' : 'image/png' })
  const common = { prompt, createdAt, task: `text-to-${kind}`, provider: 'nanogpt', model: 'coast', modelAlias: 'Seascapes' }
  const asset = { ...common, id: `media-${prompt}`, kind, width: 640, height: 480, image, thumbnail: image, kept: extra.decision === 'kept' }
  const job = { ...common, id: prompt, size: { value: '640x480', width: 640, height: 480 }, status: 'completed', assetId: asset.id, ...extra }
  return { job, asset }
}
async function openReview(t) {
  await jobs.clear()
  await assets.clear()
  const batch = [result('Dawn', 3), result('Waves', 2), result('Pier', 1),
    result('Saved', 4, { decision: 'kept' }), result('Hidden', 5, { hiddenInQueue: true })]
  await assets.bulkAdd(batch.map(row => row.asset))
  await jobs.bulkAdd([...batch.map(row => row.job), { ...result('Storm', 6).job, status: 'queued', assetId: undefined }])
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(createElement(ImageJobs)))
  await waitFor(() => button('Review (3)'), 'Only visible, undecided, completed results are eligible')
  await click('Review (3)')
  await current('1 / 3', 'Dawn')
}

test('review buttons use a fixed batch, undo from either screen, and leave all decisions pending on close', async t => {
  await openReview(t)
  await click('Generation details')
  assert.match(dialog().textContent, /Dawn/)
  assert.match(dialog().textContent, /Seascapes/)
  await click('Generation details')
  await click('Keep')
  await current('2 / 3', 'Waves')
  const late = result('Storm', 6)
  await act(async () => {
    await assets.add(late.asset)
    await jobs.put(late.job)
  })
  await waitFor(() => button('Review (4)', document), 'Queue count reflects the new completion')
  await current('2 / 3', 'Waves')
  await click('Discard')
  await current('3 / 3', 'Pier')
  await click('Undo')
  await current('2 / 3', 'Waves')
  await click('Discard')
  await current('3 / 3', 'Pier')
  await click('Decide later')
  assert.match(dialog().textContent, /1 kept · 1 discarded · 1 postponed/)
  await click('Undo')
  await current('3 / 3', 'Pier')
  await click('Keep')
  assert.match(dialog().textContent, /2 kept · 1 discarded · 0 postponed/)
  await click('Close review')
  await click('Resume review')
  await click('Close review')
  await click('Exit without saving')
  assert.ok(!dialog())
  for (const id of ['Dawn', 'Waves', 'Pier', 'Storm']) {
    assert.equal((await jobs.get(id)).decision, undefined)
    assert.equal((await assets.get(`media-${id}`)).kept, false)
  }
  await click('Review (4)')
  await current('1 / 4', 'Storm')
})

function pointer(target, type, id, x, y) {
  const event = new window.MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y })
  Object.defineProperties(event, { pointerId: { value: id }, pointerType: { value: 'touch' }, isPrimary: { value: id === 1 } })
  target.dispatchEvent(event)
}
async function drag(target, dx, dy, feedback) {
  await act(async () => {
    pointer(target, 'pointerdown', 1, 150, 150)
    pointer(target, 'pointermove', 1, 150 + dx, 150 + dy)
  })
  if (feedback) assert.equal(dialog().querySelector('.media-review-stage').dataset.decision, feedback)
  await act(async () => pointer(target, 'pointerup', 1, 150 + dx, 150 + dy))
}

test('swiping a mixed batch protects video controls and applies only confirmed decisions', async t => {
  await openReview(t)
  await drag(dialog().querySelector('.image-gesture-surface'), 90, 0, 'keep')
  await current('2 / 3', 'Waves')
  await drag(dialog().querySelector('video'), -90, 0)
  assert.equal(progress(), '2 / 3')
  await drag(dialog().querySelector('.media-review-video-swipe'), -90, 0, 'discard')
  await current('3 / 3', 'Pier')
  await drag(dialog().querySelector('.image-gesture-surface'), 0, -90)
  assert.match(dialog().textContent, /1 kept · 1 discarded · 1 postponed/)
  assert.equal((await assets.get('media-Dawn')).kept, false)
  assert.equal((await assets.get('media-Waves')).image.type, 'video/mp4')
  await click('Finish review')
  await waitFor(() => !dialog() && button('Review (1)'), 'Only the postponed item awaits review')
  assert.equal((await assets.get('media-Dawn')).kept, true)
  assert.equal((await jobs.get('Dawn')).decision, 'kept')
  assert.equal(await assets.count(), 4)
  assert.ok(!(await assets.get('media-Waves')))
  assert.equal((await assets.get('media-Saved')).kept, true)
  assert.equal((await assets.get('media-Pier')).kept, false)
  assert.equal((await jobs.get('Pier')).decision, undefined)
  await click('Review (1)')
  await current('1 / 1', 'Pier')
})

test('pinching, panning, cancelled swipes and short drags never make review decisions', async t => {
  await openReview(t)
  const surface = dialog().querySelector('.image-gesture-surface')
  await act(async () => {
    pointer(surface, 'pointerdown', 1, 100, 150)
    pointer(surface, 'pointerdown', 2, 200, 150)
    pointer(surface, 'pointermove', 2, 250, 150)
    pointer(surface, 'pointerup', 2, 250, 150)
    pointer(surface, 'pointerup', 1, 100, 150)
  })
  assert.equal(dialog().querySelector('[aria-label="Zoom level"]').textContent, '150%')
  await drag(surface, 100, 0)
  assert.equal(progress(), '1 / 3')
  await click('Reset')
  // A second finger cancels the gesture even if the zoom stays at 100%.
  await act(async () => {
    pointer(surface, 'pointerdown', 1, 100, 150)
    pointer(surface, 'pointerdown', 2, 200, 150)
    pointer(surface, 'pointerup', 2, 200, 150)
    pointer(surface, 'pointermove', 1, 210, 150)
    pointer(surface, 'pointerup', 1, 210, 150)
  })
  assert.equal(progress(), '1 / 3')
  await act(async () => {
    pointer(surface, 'pointerdown', 1, 150, 150)
    pointer(surface, 'pointermove', 1, 50, 150)
    pointer(surface, 'pointercancel', 1, 50, 150)
    pointer(surface, 'pointerup', 1, 50, 150)
  })
  await act(async () => {
    pointer(surface, 'pointerdown', 1, 150, 150)
    document.dispatchEvent(new window.Event('visibilitychange'))
    pointer(surface, 'pointerup', 1, 50, 150)
    for (const [from, to] of [[18, 138], [window.innerWidth - 18, window.innerWidth - 138]]) {
      pointer(surface, 'pointerdown', 1, from, 150)
      pointer(surface, 'pointermove', 1, to, 150)
      pointer(surface, 'pointerup', 1, to, 150)
    }
  })
  assert.equal(progress(), '1 / 3')
  await drag(surface, 20, 0)
  assert.equal(progress(), '1 / 3')
  await drag(surface, -90, 0)
  await current('2 / 3', 'Waves')
  await act(async () => dialog().dispatchEvent(new window.Event('cancel', { cancelable: true })))
  assert.ok(button('Resume review'))
  await click('Resume review')
  await current('2 / 3', 'Waves')
  await click('Close review')
  await click('Exit without saving')
  assert.ok(!dialog())
  assert.equal((await assets.get('media-Dawn')).kept, false)
  assert.equal((await jobs.get('Dawn')).decision, undefined)
})

test('finishing a stale review protects decisions and replacements made in another tab', async t => {
  await openReview(t)
  await click('Discard')
  await current('2 / 3', 'Waves')
  await click('Discard')
  await current('3 / 3', 'Pier')
  await click('Decide later')
  const replacement = result('Storm', 6)
  await act(async () => {
    await assets.update('media-Dawn', { kept: true })
    await jobs.update('Dawn', { decision: 'kept' })
    await assets.add(replacement.asset)
    await jobs.update('Waves', { assetId: replacement.asset.id })
  })
  await click('Finish review')
  await waitFor(() => !dialog(), 'Review saved')
  assert.equal((await jobs.get('Dawn')).decision, 'kept')
  assert.equal((await assets.get('media-Dawn')).kept, true)
  assert.equal((await jobs.get('Waves')).assetId, 'media-Storm')
  assert.equal((await assets.get('media-Storm')).kept, false)
  assert.equal((await assets.get('media-Waves')).kept, false)
})

test('Review compares the first frozen reference, keeps the result and releases the source only on Finish', async t => {
  await openReview(t)
  await click('Close review')
  const original = new Blob(['frame'], { type: 'image/png' })
  await assets.update('media-Dawn', { sourceIds: ['frame', 'other'], bookTitle: 'Coast' })
  await jobs.update('Dawn', { sources: [{ id: 'frame', name: 'Golden hour', data: original, width: 20, height: 20 }] })
  await assets.update('media-Waves', { sourceIds: ['missing'] })
  await click('Review (3)')
  await waitFor(() => button('Original'), 'Comparison appears for the first input')
  await click('Original')
  assert.match(dialog().textContent, /Reference 1 of 2/)
  assert.equal(dialog().querySelector('.review-original img').alt, 'Golden hour')
  await drag(dialog().querySelector('.review-original .image-gesture-surface'), -90, 0)
  assert.equal(progress(), '1 / 3')
  await click('Result')
  await click('Keep')
  await current('2 / 3', 'Waves')
  await waitFor(() => dialog().textContent.includes('Original unavailable'), 'Missing input keeps the result usable')
  await click('Decide later')
  await current('3 / 3', 'Pier')
  await click('Decide later')
  assert.equal((await jobs.get('Dawn')).sources.length, 1)
  await click('Finish review')
  await waitFor(() => !dialog(), 'Review saved')
  assert.equal((await assets.get('media-Dawn')).kept, true)
  assert.equal((await jobs.get('Dawn')).sources, undefined)
})

test('a failed Finish rolls back earlier choices and lets the same batch retry', async t => {
  await openReview(t)
  await click('Keep')
  await current('2 / 3', 'Waves')
  await click('Discard')
  await current('3 / 3', 'Pier')
  await click('Decide later')
  const remove = IDBObjectStore.prototype.delete
  let fail = true
  t.mock.method(IDBObjectStore.prototype, 'delete', function (...args) {
    if (this.name === 'galleryImages' && fail) throw new DOMException('Unavailable', 'UnknownError')
    return remove.apply(this, args)
  })
  await click('Finish review')
  await waitFor(() => dialog()?.querySelector('[role=alert]'), 'Review can be retried')
  assert.equal((await assets.get('media-Dawn')).kept, false)
  assert.equal((await jobs.get('Waves')).decision, undefined)
  fail = false
  await click('Finish review')
  await waitFor(() => !dialog(), 'Review saved after retry')
  assert.equal((await assets.get('media-Dawn')).kept, true)
  assert.equal(await assets.get('media-Waves'), undefined)
  assert.equal((await jobs.get('Pier')).decision, undefined)
})

test('scoped multi-select keeps only chosen slots after Undo and explicit Finish', async t => {
  const { default: MediaReview } = await moduleAt('features/images/MediaReview')
  const { reviewBatch } = await moduleAt('features/images/media-review')
  await jobs.clear()
  await assets.clear()
  const rows = ['North', 'South', 'West', 'East'].map((name, index) => {
    const row = result(name, index)
    const batch = { id: 'batch-points', count: 4, position: index + 1 }
    row.job.batch = row.asset.batch = batch
    return row
  })
  await assets.bulkAdd(rows.slice(0, 3).map(row => row.asset))
  await jobs.bulkAdd(rows.slice(0, 3).map(row => row.job))
  const batch = reviewBatch(rows.slice(0, 3).map(row => row.job))
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  let kept
  await act(async () => root.render(createElement(MediaReview, {
    batch, scoped: true, onClose() {}, onFinished(ids) { kept = ids },
  })))
  await waitFor(() => button('Select 1'), 'Batch overview loads completed slots')
  await click('Select 1')
  await click('Select 3')
  await act(async () => {
    await assets.add(rows[3].asset)
    await jobs.add(rows[3].job)
  })
  assert.ok(!button('Select 4'))
  await click('Keep selected (2)')
  assert.match(dialog().textContent, /2 kept · 0 discarded · 1 postponed/)
  assert.equal((await assets.get('media-North')).kept, false)
  await click('Undo')
  await waitFor(() => button('Select 2'), 'Undo returns to selection')
  await click('Select 2')
  await click('Keep selected (1)')
  await click('Finish review')
  await waitFor(() => !!kept, 'Explicit finish commits decisions')
  assert.deepEqual(kept, ['media-South'])
  for (const row of rows) assert.equal((await assets.get(row.asset.id)).kept, row.job.id === 'South')
})

test('oversized results offer the full local image in Queue and Review without Keep or retry', async t => {
  await jobs.clear()
  await assets.clear()
  const { job, asset } = result('Cliffs', 1)
  asset.image = new Blob([new Uint8Array(20 * 1024 * 1024 + 1)], { type: 'image/png' })
  await assets.add(asset)
  await jobs.add(job)
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(createElement(ImageJobs)))
  const toggle = () => document.querySelector('.image-job-toggle')
  await waitFor(toggle, 'Queue item available')
  await act(async () => toggle().click())
  const download = scope => scope.querySelector('a[download][href^="blob:"]')
  await waitFor(() => download(document), 'Queue download available without opening the preview')
  assert.match(document.body.textContent, /20 MiB/)
  assert.ok(!button('Keep image') && !button('Retry as new generation'))
  await click('Review (1)')
  await waitFor(() => dialog() && download(dialog()), 'Review download available')
  const link = download(dialog())
  assert.equal(link.href, dialog().querySelector('.image-gesture-surface img').src)
  assert.equal(button('Keep').disabled, true)
  await drag(dialog().querySelector('.image-gesture-surface'), 90, 0)
  assert.equal(progress(), '1 / 1')
  await click('Decide later')
  await click('Finish review')
  await waitFor(() => !dialog(), 'Left the full result for later')
  assert.equal((await assets.get(asset.id)).image.size, asset.image.size)
  assert.equal((await jobs.get(job.id)).decision, undefined)
  assert.equal(await jobs.count(), 1)
})
