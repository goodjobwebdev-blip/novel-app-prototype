import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import { referencePng } from './novelai-png.mjs'
import { transpileSourceTree } from './transpile-source-tree.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'

const dom = new JSDOM('<html><body><div id="root"></div></body></html>', { url: 'https://arc.test/' })
for (const key of ['window', 'document', 'HTMLElement', 'HTMLDialogElement', 'sessionStorage', 'localStorage', 'Event', 'CustomEvent']) globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.requestAnimationFrame = callback => setTimeout(callback, 0)
globalThis.cancelAnimationFrame = clearTimeout
const visualViewport = new dom.window.EventTarget()
visualViewport.height = 700
visualViewport.offsetTop = 0
Object.defineProperty(dom.window, 'visualViewport', { value: visualViewport })
Object.defineProperty(dom.window.HTMLElement.prototype, 'clientWidth', { get: () => 300 })
Object.defineProperty(dom.window.HTMLElement.prototype, 'clientHeight', { get: () => 300 })
dom.window.HTMLElement.prototype.setPointerCapture = function () {}
dom.window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
dom.window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
globalThis.ResizeObserver = class { constructor(callback) { this.callback = callback } observe() { this.callback() } disconnect() {} }

const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { act } = React
const directory = mkdtempSync(new URL('../node_modules/.arc-image-workspace-ui-test-', import.meta.url))
transpileSourceTree(directory)
const moduleAt = (name) => import(pathToFileURL(`${directory}/${name}.mjs`))
const p = await moduleAt('data/persistence')
const settings = await moduleAt('features/images/image-settings')
const store = await moduleAt('features/images/image-store')
const { initialAiSettings } = await moduleAt('shared/ai/ai-settings')
const { default: ImageWorkspace, createImageWorkspaceState } = await moduleAt('features/images/ImageWorkspace')
const { ImageAssetPreview } = await moduleAt('features/images/ImageResults')
after(async () => { (await p.database()).close(); dom.window.close(); rmSync(directory, { recursive: true, force: true }) })

const h = React.createElement
const button = (text) => [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === text || item.getAttribute('aria-label') === text)
async function click(text) {
  const target = button(text)
  assert.ok(target, `Button ${text} exists: ${document.body.textContent}`)
  await act(async () => target.click())
}
async function input(element, value) {
  await act(async () => {
    const proto = element instanceof dom.window.HTMLTextAreaElement ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, value)
    element.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
}
async function settle(predicate) {
  for (let i = 0; i < 100 && !predicate(); i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 10)))
  assert.ok(predicate(), document.body.textContent)
}
async function clearImageData() {
  const db = await p.database()
  await db.table('imageJobs').clear()
  await db.table('galleryImages').clear()
  await db.table('illustrations').clear()
}
function configure() {
  const favorite = settings.imageFavorite(settings.documentedImageModels.find((model) => model.id === 'gpt-image-1'), [])
  favorite.alias = 'Portrait'
  settings.saveImageSettings({ favorites: [favorite], keys: { openai: '', nanogpt: '', pruna: '' }, defaultAlias: 'Portrait' })
}
function ControlledWorkspace({ revision = 0, bookId, bookTitle, onBack = () => {}, onSettings = () => {} }) {
  const [state, setState] = React.useState(createImageWorkspaceState)
  return h(ImageWorkspace, { key: revision, bookId, bookTitle, state, onStateChange: setState, onBack, onSettings })
}

const unmountedRoots = new WeakSet()
async function unmountRoot(root) {
  if (unmountedRoots.has(root)) return
  unmountedRoots.add(root)
  await act(async () => root.unmount())
}

const png = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6AAAAAElFTkSuQmCC', 'base64')], { type: 'image/png' })

test('standalone workspace opens Gallery and has three labeled tabs and wires its header', async (t) => {
  configure()
  const state = createImageWorkspaceState()
  let backCalls = 0, settingsCalls = 0, changed
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  try {
    await act(async () => root.render(h(ImageWorkspace, {
      bookTitle: 'A Book of Images', state, onStateChange: (next) => { changed = next },
      onBack: () => { backCalls++ }, onSettings: () => { settingsCalls++ },
    })))
    assert.equal(document.querySelector('#page-title').textContent, 'Media')
    assert.match(document.querySelector('.image-workspace-header').textContent, /A Book of Images/)
    assert.deepEqual([...document.querySelectorAll('.image-tabs-wrap [role=tab]')].map((tab) => tab.textContent.trim()), ['Gallery', 'Create', 'Review'])
    assert.equal([...document.querySelectorAll('.image-tabs-wrap [role=tab]')].some((tab) => tab.textContent.trim() === 'Settings'), false)
    await click('Back')
    await click('Media settings')
    await click('Review')
    assert.equal(backCalls, 1)
    assert.equal(settingsCalls, 1)
    assert.equal(changed.tab, 'review')
  } finally { await unmountRoot(root) }
})

test('parent-owned workspace state preserves prompt, tab, and gallery filters across rerender and workspace remount', async (t) => {
  configure()
  await clearImageData()
  const { book } = await p.createBook(initialAiSettings, 'The Controlled Novel')
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  try {
    await act(async () => root.render(h(ControlledWorkspace, { revision: 0, bookId: book.id, bookTitle: book.title })))
    await click('Create')
    await input(document.querySelector('textarea'), 'Moonlit harbor concept')
    await click('Gallery')
    const scope = document.querySelector('[aria-label="Gallery scope"]')
    await act(async () => { scope.value = 'book'; scope.dispatchEvent(new Event('change', { bubbles: true })) })
    await input(document.querySelector('input[type=search]'), 'harbor')

    await act(async () => root.render(h(ControlledWorkspace, { revision: 1, bookId: book.id, bookTitle: 'Retitled Parent' })))
    assert.equal(document.querySelector('[role=tab][aria-selected=true]').textContent.trim(), 'Gallery')
    assert.equal(document.querySelector('input[type=search]').value, 'harbor')
    assert.equal(document.querySelector('[aria-label="Gallery scope"]').value, 'book')
    assert.match(document.querySelector('.image-workspace-header').textContent, /Retitled Parent/)

    await click('Create')
    assert.equal(document.querySelector('textarea').value, 'Moonlit harbor concept')
  } finally { await unmountRoot(root) }
})

test('Generate is disabled for an empty prompt and queues a valid configured draft', async (t) => {
  configure()
  await clearImageData()
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  try {
    await act(async () => root.render(h(ControlledWorkspace)))
    await click('Create')
    const generate = document.querySelector('.image-primary-action')
    assert.equal(generate.disabled, true)
    await input(document.querySelector('textarea'), '  ')
    assert.equal(generate.disabled, true)
    await input(document.querySelector('textarea'), 'A lighthouse above a storm')
    await settle(() => !generate.disabled)
    await act(async () => {
      generate.click()
      for (let i = 0; i < 100 && (await store.listImageJobs()).length !== 1; i++) await new Promise((resolve) => setTimeout(resolve, 10))
    })
    await settle(() => document.querySelector('.image-queue-status').textContent === 'Queued')
    const jobs = await store.listImageJobs()
    assert.equal(jobs.length, 1)
    assert.equal(jobs[0].prompt, 'A lighthouse above a storm')
    assert.equal(jobs[0].modelAlias, 'Portrait')
  } finally { await unmountRoot(root) }
})

test('queue numbers survive cleanup and latest result follows completion order', async t => {
  const style = document.createElement('style')
  style.textContent = readFileSync(new URL('../src/features/images/image-generation.css', import.meta.url), 'utf8')
  document.head.appendChild(style)
  t.after(() => style.remove())
  configure()
  await clearImageData()
  const db = await p.database()
  // Start with pre-numbering history on a fresh device.
  await db.table('meta').where('key').startsWith('image-request-number:').delete()
  const spec = settings.resolveImageSpec('Same model')
  const asset = (id, prompt, kept) => ({ id, prompt, kept, image: png, thumbnail: png, width: 1, height: 1, createdAt: 1 })
  await db.table('galleryImages').bulkAdd([asset('coast', 'Rocky coast', true), asset('fog', 'Morning fog', false)])
  await db.table('imageJobs').bulkAdd([
    { ...spec, id: 'old', prompt: 'Rocky coast', createdAt: 1, completedAt: 9, status: 'completed', decision: 'kept', assetId: 'coast' },
    { ...spec, id: 'middle', prompt: 'Morning fog', createdAt: 2, completedAt: 5, status: 'completed', assetId: 'fog' },
    { ...spec, id: 'new', prompt: 'Harbor lights', createdAt: 3, status: 'queued' },
  ])
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  const titles = () => [...document.querySelectorAll('.image-job-toggle strong')].map(item => item.textContent)
  await act(async () => root.render(h(ControlledWorkspace)))
  await click('Activity')
  await settle(() => titles().length === 3 && titles()[0].includes('#2'))
  assert.deepEqual(titles(), ['#2 Harbor lights', '#1 Morning fog', '#0 Rocky coast'])
  for (const toggle of document.querySelectorAll('.image-job-toggle')) {
    assert.equal(toggle.getAttribute('aria-expanded'), 'false')
    const geometry = window.getComputedStyle(toggle)
    assert.equal(geometry.borderTopWidth, '0px', 'Compact toggles do not inherit the generic button border')
    assert.equal(geometry.minHeight, '48px', 'Compact headers retain a touch-friendly target')
  }
  await click('Open latest result')
  await settle(() => document.querySelector('dialog[open] .image-result-metadata p')?.textContent === 'Rocky coast')
  await click('Close image')
  await act(async () => document.querySelector('.media-cleanup summary').click())
  await click('Clear saved from queue')
  await settle(() => titles().length === 2)
  assert.deepEqual(titles(), ['#2 Harbor lights', '#1 Morning fog'])
  assert.equal((await store.getGalleryImage('coast')).kept, true)
  assert.equal((await store.getGalleryImage('fog')).kept, false)
  assert.equal((await db.table('imageJobs').get('new')).status, 'queued')
  await click('Open latest result')
  await settle(() => document.querySelector('dialog[open] .image-result-metadata p')?.textContent === 'Morning fog')
  await click('Close image')
  await act(async () => {
    await db.table('imageJobs').delete('old')
    await store.enqueueImageJob(settings.resolveImageSpec('Night sky'))
  })
  await click('Close activity')
  await click('Create')
  await click('Activity')
  await settle(() => titles()[0]?.includes('#3'))
  assert.deepEqual(titles(), ['#3 Night sky', '#2 Harbor lights', '#1 Morning fog'])
})

test('an older active request stays on the page when it finishes and earlier history appends below it', async t => {
  configure()
  await clearImageData()
  const db = await p.database()
  const spec = settings.resolveImageSpec('Harbor')
  await db.table('imageJobs').bulkAdd(Array.from({ length: 32 }, (_, i) => ({
    ...spec, id: `page-${i}`, prompt: `Harbor variant ${i}`, createdAt: i, status: i === 1 ? 'running' : 'failed',
  })))
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  await act(async () => root.render(h(ControlledWorkspace)))
  await click('Activity')
  const toggles = () => [...document.querySelectorAll('.image-job-toggle')]
  await settle(() => toggles().length === 31)
  const anchor = toggles().at(-1)
  assert.match(anchor.querySelector('strong').textContent, /Harbor variant 1$/)
  await act(async () => {
    anchor.click()
    await db.table('imageJobs').update('page-1', { status: 'completed', completedAt: 40, assetId: 'page-result' })
  })
  await settle(() => anchor.textContent.includes('completed'))
  assert.ok(toggles().at(-1) === anchor, 'The completed request keeps its row outside the initial page')
  assert.equal(anchor.getAttribute('aria-expanded'), 'true')
  await click('Show earlier generations')
  await settle(() => toggles().length === 32)
  assert.match(toggles().at(-1).querySelector('strong').textContent, /Harbor variant 0$/)
})

test('gallery card actions appear only after opening the image viewer', async (t) => {
  configure()
  await clearImageData()
  const { book } = await p.createBook(initialAiSettings, 'Viewer Actions Book')
  const db = await p.database()
  await db.table('galleryImages').put({
    id: 'viewer-asset', bookId: book.id, bookTitle: book.title, prompt: 'Gallery viewer image',
    provider: 'openai', model: 'gpt-image-1', modelAlias: 'Portrait', requestedSize: '1024x1024',
    width: 1, height: 1, createdAt: Date.now(), kept: true, image: png, thumbnail: png,
  })
  const state = { ...createImageWorkspaceState(), tab: 'gallery' }
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  try {
    await act(async () => root.render(h(ImageWorkspace, {
      bookId: book.id, bookTitle: book.title, state, onStateChange: () => {}, onBack: () => {}, onSettings: () => {},
    })))
    await settle(() => document.querySelectorAll('.image-gallery-grid article').length === 1)
    const card = document.querySelector('.image-gallery-grid article')
    assert.equal([...card.querySelectorAll('button')].some((item) => ['Delete image', 'Use in Codex'].includes(item.textContent.trim())), false)
    assert.equal(card.querySelector('.image-download'), null)

    await click('View image · Gallery viewer image')
    await click('More')
    await settle(() => Boolean(document.querySelector('dialog[open] .image-gallery-viewer-actions')))
    assert.ok(button('Delete image'))
    assert.ok(button('Use in Codex'))
    assert.ok(document.querySelector('dialog[open] .image-download'))
  } finally { await unmountRoot(root) }
})

test('gallery thumbnails add ordered sources to the draft, including older images', async t => {
  configure()
  await clearImageData()
  const db = await p.database()
  const still = { kept: true, image: png, thumbnail: png, width: 1, height: 1 }
  await db.table('galleryImages').bulkAdd([
    ...Array.from({ length: 42 }, (_, i) => ({ ...still, id: `still-${i}`, prompt: `Still ${i}`, createdAt: i })),
    { ...still, id: 'clip', prompt: 'A video', createdAt: 43, kind: 'video' },
  ])
  const originalBitmap = globalThis.createImageBitmap
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} })
  t.after(() => { globalThis.createImageBitmap = originalBitmap })
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  await act(async () => root.render(h(ControlledWorkspace)))
  await click('Create')
  await settle(() => button('Choose from gallery') && !button('Choose from gallery').disabled)
  await click('Choose from gallery')
  await settle(() => button('Still 41')?.querySelector('img'))
  assert.equal(Boolean(button('A video')), false)
  assert.equal(Boolean(button('Still 0')), false)
  await click('Show more images')
  await click('Still 0')
  await click('Still 41')
  await click('Cancel')
  assert.equal(document.querySelectorAll('.media-references li').length, 0)
  await click('Choose from gallery')
  await settle(() => button('Still 41'))
  await click('Show more images')
  for (const name of ['Still 0', 'Still 41', 'Still 4', 'Still 7']) await click(name)
  assert.ok(button('Still 2').disabled, 'The model accepts up to four references')
  await click('Add to sources')
  const previews = () => [...document.querySelectorAll('.media-references li > span')].map(node => node.textContent)
  await settle(() => previews().length === 4)
  assert.deepEqual(previews(), ['Still 0', 'Still 41', 'Still 4', 'Still 7'])
  assert.equal(button('Choose from gallery').disabled, true)
  await click('Gallery')
  const otherImage = () => [...document.querySelectorAll('.image-gallery-grid article')].find(card => card.querySelector('p')?.textContent === 'Still 40')
  await settle(otherImage)
  await act(async () => otherImage().querySelector('button').click())
  await click('More')
  await settle(() => button('Add as reference') && !button('Add as reference').disabled)
  await click('Add as reference')
  await settle(() => document.querySelector('dialog [role=alert]')?.textContent.includes('up to 4'))
  await click('Close media actions')
  await click('Close image')
  await click('Create')
  assert.deepEqual(previews(), ['Still 0', 'Still 41', 'Still 4', 'Still 7'])
  await click('Remove Still 4')
  await click('Choose from gallery')
  await settle(() => button('Still 41'))
  assert.ok(button('Still 41').disabled, 'An attached source cannot be added twice')
  assert.equal((await store.listImageJobs()).length, 0)
})

test('Add as reference switches the existing draft to image editing and queues only on Generate', async t => {
  configure()
  await clearImageData()
  const db = await p.database()
  await db.table('galleryImages').put({ id: 'gallery-original', prompt: 'Tide pools', createdAt: 1, kept: true, image: png, thumbnail: png, width: 1, height: 1 })
  const originalBitmap = globalThis.createImageBitmap
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} })
  t.after(() => { globalThis.createImageBitmap = originalBitmap })
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  await act(async () => root.render(h(ControlledWorkspace)))
  await click('Create')
  await input(document.querySelector('textarea'), 'Paint this at dusk')
  for (let visit = 0; visit < 2; visit++) {
    await click('Gallery')
    await settle(() => button('View image · Tide pools'))
    await click('View image · Tide pools')
    await click('More')
    await settle(() => button('Add as reference') && !button('Add as reference').disabled)
    await click('Add as reference')
    await settle(() => document.querySelector('.media-references li'))
    assert.equal(document.querySelector('textarea').value, 'Paint this at dusk')
    assert.equal(document.querySelector('.media-references').children.length, 1)
    assert.equal(document.querySelector('[aria-label="Media prompt"]').placeholder, 'What should change?')
  }
  assert.equal((await store.listImageJobs()).length, 0)
  await act(async () => document.querySelector('.image-primary-action').click())
  await settle(() => document.querySelector('.image-queue-status').textContent === 'Queued')
  const [job] = await store.listImageJobs()
  assert.equal(job.modelAlias, 'Portrait')
  assert.equal(job.task, 'image-to-image')
  assert.equal(job.sources[0].id, 'gallery-original')
  assert.equal(job.sources[0].data.size, png.size)
})

test('image previews use the thumbnail, video previews use the poster, and URLs are released', async (t) => {
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  const originalCreate = URL.createObjectURL, originalRevoke = URL.revokeObjectURL
  const blobs = new Map(), revoked = new Set()
  URL.createObjectURL = blob => { const url = originalCreate(blob); blobs.set(url, blob); return url }
  URL.revokeObjectURL = url => { revoked.add(url); originalRevoke(url) }
  t.after(() => { URL.createObjectURL = originalCreate; URL.revokeObjectURL = originalRevoke })
  const thumbnail = new Blob(['small poster'], { type: 'image/webp' })
  const asset = { id: 'quality-preview', prompt: 'Detailed landscape', width: 1024, height: 1024, image: png, thumbnail, createdAt: 1, kept: true }
  try {
    await act(async () => root.render(h(ImageAssetPreview, { asset })))
    const imageUrl = document.querySelector('.image-result-preview img').getAttribute('src')
    assert.ok(blobs.get(imageUrl) === thumbnail, 'Browsing uses the thumbnail')
    assert.equal(document.querySelector('.image-result-preview img').getAttribute('loading'), 'lazy')
    await click('View image and prompt')
    const viewerUrl = document.querySelector('dialog[open] .image-gesture img').getAttribute('src')
    assert.ok(blobs.get(viewerUrl) === png, 'The viewer uses the same full-quality asset')
    await click('Close image')
    assert.ok(revoked.has(viewerUrl), 'Closing the viewer releases its URL')

    const poster = new Blob(['video poster'], { type: 'image/webp' })
    await act(async () => root.render(h(ImageAssetPreview, { asset: { ...asset, kind: 'video', thumbnail: poster, image: new Blob(['video'], { type: 'video/mp4' }) } })))
    const posterUrl = document.querySelector('.image-result-preview img').getAttribute('src')
    assert.ok(blobs.get(posterUrl) === poster, 'Videos still display their image poster')
    assert.equal(document.querySelector('.image-video-badge').textContent, 'Video')
    assert.ok(revoked.has(imageUrl), 'Changing the preview releases the previous URL')
    await unmountRoot(root)
    assert.ok(revoked.has(posterUrl), 'Unmounting releases the poster URL')
  } finally {
    await unmountRoot(root)
    URL.createObjectURL = originalCreate; URL.revokeObjectURL = originalRevoke
  }
})

test('Book drafts never adopt v1, Library recovers it once, deletion rejects late writes', async () => {
  const { saveMediaWorkspaceDraft: save, loadMediaWorkspaceDraft: load } = await moduleAt('features/images/media-draft-storage')
  const { mediaDraftKeys } = await moduleAt('features/images/media-draft-keys')
  const db = await p.database()
  const a = (await p.createBook(initialAiSettings, 'North')).book.id
  const b = (await p.createBook(initialAiSettings, 'South')).book.id
  const state = name => ({ ...createImageWorkspaceState(), draft: {
    prompt: name, alias: name, size: '1024x1024', enhancementGuidance: 'Dawn',
    sources: [{ id: 'a', data: png }, { id: 'b', data: png }],
  }, gallery: { query: name, limit: 80, scope: 'all' } })
  const legacy = 'image-workspace-draft-v1'
  await db.table('meta').put({ key: legacy, value: state('Legacy') })
  assert.equal(await load(a), undefined)
  await Promise.all([save(state('First'), a), save(state('South'), b), save(state('North'), a)])
  assert.equal((await load()).draft.prompt, 'Legacy')
  assert.equal(await db.table('meta').get(legacy), undefined)
  await save(state('New Library'))
  await db.table('meta').put({ key: legacy, value: state('Older') })
  assert.equal((await load()).draft.prompt, 'New Library')
  const north = await load(a)
  assert.equal(north.gallery.query, 'North')
  assert.equal(north.gallery.scope, 'book')
  assert.deepEqual(north.draft.sources.map(item => item.id), ['a', 'b'])
  assert.equal(north.draft.enhancementGuidance, 'Dawn')
  await p.deleteEntityTree(a)
  await assert.rejects(save(north, a), /no longer exists/)
  assert.ok((await db.table('meta').bulkGet(mediaDraftKeys(a))).every(value => !value))
  assert.equal((await load(b)).draft.alias, 'South')
})

test('mixed gallery pages, keyboard browsing, video safety and concurrent removal', async t => {
  await clearImageData()
  const db = await p.database()
  const rows = Array.from({ length: 43 }, (_, i) => ({
    id: 'item-' + i, prompt: 'Coast ' + i, image: png, thumbnail: png, width: 1, height: 1, createdAt: 50 - i, kept: true,
    ...(i === 40 && { kind: 'video', mediaDurationMs: 5000 }),
    ...(i === 0 && { thumbnail: undefined }),
  }))
  await db.table('galleryImages').bulkPut(rows)
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  await act(async () => root.render(h(ControlledWorkspace)))
  await settle(() => button('View image · Coast 39'))
  await click('View image · Coast 39')
  await act(async () => window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight' })))
  assert.equal(document.querySelector('video').autoplay, false)
  assert.equal(document.querySelector('.media-review-progress').textContent, '41 / 43')
  await click('More')
  assert.ok(!button('Edit area') && !button('Use as source'))
  await click('Close media actions')
  await click('Close video')
  await settle(() => document.activeElement?.dataset.asset === 'item-40')
  await click('Videos')
  await input(document.querySelector('input[type=search]'), 'Coast')
  assert.equal(document.querySelectorAll('.image-gallery-grid article').length, 1)
  assert.equal(document.querySelector('.media-video-duration').textContent.trim(), '0:05')
  await click('View video · Coast 40')
  await act(async () => { await db.table('galleryImages').delete('item-40') })
  await settle(() => !document.querySelector('dialog[open]'))
  assert.ok(button('Clear filters'))
  assert.equal((await store.listImageJobs()).length, 0)
})

test('all four composer tasks preserve text, options and excess references without a submission', async () => {
  const { changeInputs, resolveDraft } = await moduleAt('features/images/media-composer')
  const favorites = ['gpt-image-1', 'p-video'].map(id => settings.imageFavorite(settings.documentedImageModels.find(model => model.id === id), []))
  const profiles = { favorites, defaultAlias: favorites[0].alias }
  const sources = ['A', 'B'].map(id => ({ id, data: png, mime: 'image/png', width: 1, height: 1 }))
  const initial = { ...createImageWorkspaceState(profiles).draft, prompt: 'Clouds', size: '1536x1024' }
  assert.equal(resolveDraft(initial, profiles).task, 'text-to-image')
  const edit = changeInputs(initial, profiles, 'image', sources)
  assert.equal(resolveDraft(edit, profiles).task, 'image-to-image')
  const invalid = changeInputs(edit, profiles, 'video', sources)
  assert.throws(() => resolveDraft(invalid, profiles), /up to 1/)
  assert.equal(invalid.sources.length, 2)
  const video = changeInputs(invalid, profiles, 'video', sources.slice(0, 1))
  assert.equal(resolveDraft(video, profiles).task, 'image-to-video')
  assert.equal(resolveDraft(video, profiles).video.duration, 5)
  assert.throws(() => resolveDraft({ ...video, duration: 7 }, profiles), /unavailable/)
  assert.equal(resolveDraft(changeInputs(video, profiles, 'video', []), profiles).task, 'text-to-video')
  const back = changeInputs(invalid, profiles, 'image', invalid.sources)
  assert.equal(back.size, '1536x1024')
  assert.equal(back.prompt, 'Clouds')
  assert.deepEqual(back.sources.map(s => s.id), ['A', 'B'])
  assert.throws(() => resolveDraft(back, { ...profiles, favorites: [] }), /unavailable/)
})

test('Animate from page two keeps the original and only enqueues on Generate', async t => {
  await clearImageData()
  const profiles = await moduleAt('features/settings/settings-profiles')
  const library = profiles.loadSettingsProfiles()
  const profile = library.profiles.find(item => item.id === library.defaults.video)
  const model = settings.imageFavorite(settings.prunaImageModels.find(item => item.id === 'p-video'), [])
  profiles.saveSettingsProfile({ ...profile, media: { favorites: [model], defaultAlias: model.alias } })
  t.after(() => profiles.saveSettingsProfile(profile))
  const db = await p.database()
  await db.table('galleryImages').bulkPut(Array.from({ length: 41 }, (_, i) => ({
    id: 'mira-' + i, prompt: 'Mira ' + i, createdAt: i, image: png, width: 1, height: 1, thumbnail: png, kept: true,
  })))
  const original = globalThis.createImageBitmap
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} })
  t.after(() => { globalThis.createImageBitmap = original })
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  await act(async () => root.render(h(ControlledWorkspace)))
  await settle(() => button('Show more media'))
  await click('Show more media')
  await click('View image · Mira 0')
  await settle(() => button('Animate') && !button('Animate').disabled)
  await click('Animate')
  await settle(() => button('Generate video'))
  assert.equal(document.querySelector('textarea').placeholder, 'What should move?')
  await input(document.querySelector('textarea'), 'Turn to the sea')
  assert.equal((await store.listImageJobs()).length, 0)
  await settle(() => !button('Generate video').disabled)
  await click('Generate video')
  await settle(() => document.querySelector('.image-queue-status').textContent === 'Queued')
  const jobs = await store.listImageJobs()
  assert.equal(jobs.length, 1)
  assert.equal(jobs[0].video.duration, 5)
  assert.equal(jobs[0].sources[0].id, 'mira-0')
  assert.deepEqual(await jobs[0].sources[0].data.arrayBuffer(), await png.arrayBuffer())
  assert.equal(document.querySelector('textarea').value, 'Turn to the sea')
  await click('Back')
  await settle(() => button('View image · Mira 0'))
  assert.equal((await store.getGalleryImage('mira-0')).kept, true)
})

test('failed draft writes remain editable per Book and retry with all source bytes', async t => {
  const { useMediaWorkspaceDraft } = await moduleAt('features/images/useMediaWorkspaceDraft')
  const { loadMediaWorkspaceDraft } = await moduleAt('features/images/media-draft-storage')
  const { mediaDraftKeys } = await moduleAt('features/images/media-draft-keys')
  const owner = (await p.createBook(initialAiSettings, 'Dunes')).book.id
  const other = (await p.createBook(initialAiSettings, 'Ice')).book.id
  const original = IDBObjectStore.prototype.put
  let fail = true
  t.mock.method(IDBObjectStore.prototype, 'put', function (row, ...args) {
    if (fail && this.name === 'meta' && row.key === mediaDraftKeys(owner)[1]) throw new DOMException('Full', 'QuotaExceededError')
    return original.call(this, row, ...args)
  })
  let control
  function Visit() { control = useMediaWorkspaceDraft(); return null }
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  await act(async () => root.render(h(Visit)))
  const open = id => act(async () => { await control.open(id, () => true) })
  await open(owner)
  const state = control.visit.state
  await act(async () => control.update({ ...state, draft: { ...state.draft, prompt: 'Dunes', sources: [{ id: 'sun', data: png }] } }))
  await settle(() => control.visit.error)
  assert.equal(await loadMediaWorkspaceDraft(owner), undefined)
  const lateUpdate = control.update
  await open(other)
  await act(async () => lateUpdate({ ...state, tab: 'generate' }))
  assert.equal(control.visit.bookId, other)
  assert.equal(control.visit.state.draft.prompt, '')
  await open(owner)
  assert.equal(control.visit.state.draft.prompt, 'Dunes')
  fail = false
  await act(async () => control.update({ ...control.visit.state, tab: 'generate' }))
  await settle(() => !control.visit.error)
  assert.equal((await loadMediaWorkspaceDraft(owner)).draft.sources[0].data.size, png.size)
  assert.equal(await loadMediaWorkspaceDraft(other), undefined)
})

test('failed enqueue leaves the prompt available, and a double tap saves one request', async t => {
  configure()
  await clearImageData()
  const original = IDBObjectStore.prototype.add
  let fail = true
  t.mock.method(IDBObjectStore.prototype, 'add', function (...args) {
    if (this.name === 'imageJobs' && fail) throw new DOMException('No storage available', 'QuotaExceededError')
    return original.apply(this, args)
  })
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  await act(async () => root.render(h(ControlledWorkspace)))
  await click('Create')
  await input(document.querySelector('textarea'), 'Lights on the water')
  const generate = document.querySelector('.image-primary-action')
  await settle(() => !generate.disabled)
  await act(async () => generate.click())
  await settle(() => document.querySelector('.media-submit [role=alert]'))
  assert.match(document.querySelector('.media-submit [role=alert]').textContent, /Not queued.*storage is full/)
  assert.equal((await store.listImageJobs()).length, 0)
  assert.equal(document.querySelector('textarea').value, 'Lights on the water')
  assert.notEqual(document.querySelector('.image-queue-status').textContent, 'Queued')
  fail = false
  await act(async () => { generate.click(); generate.click() })
  await settle(() => document.querySelector('.image-queue-status').textContent === 'Queued')
  // A real second tap can land after IndexedDB already committed.
  assert.equal(generate.disabled, true)
  await act(async () => generate.click())
  await settle(() => !generate.disabled)
  assert.equal((await store.listImageJobs()).length, 1)
})

test('Activity distinguishes a provider ticket from a new paid retry without changing the draft', async t => {
  configure()
  await clearImageData()
  const db = await p.database()
  const spec = settings.resolveImageSpec('Moonlight')
  await db.table('imageJobs').bulkAdd([
    { ...spec, id: 'a', bookTitle: 'Coast', status: 'failed', createdAt: 1 },
    { ...spec, id: 'b', bookTitle: 'Ocean', status: 'interrupted', providerJobId: 'ticket', createdAt: 2 },
    { ...spec, id: 'private', vnShot: {}, status: 'failed', createdAt: 3 },
  ])
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  await act(async () => root.render(h(ControlledWorkspace)))
  await click('Create')
  await input(document.querySelector('textarea'), 'A separate draft')
  await settle(() => button('Activity')?.textContent.includes('2 issues'))
  await click('Activity')
  await settle(() => document.querySelectorAll('.image-job-toggle').length === 2)
  await act(async () => document.querySelectorAll('.image-job-toggle').forEach(item => item.click()))
  assert.ok(button('Check existing result'))
  const confirm = t.mock.method(window, 'confirm', () => false)
  await click('Retry as new generation')
  assert.match(confirm.mock.calls[0].arguments[0], /charged again/)
  assert.equal((await store.listImageJobs()).length, 3)
  await click('Close activity')
  assert.equal(document.querySelector('textarea').value, 'A separate draft')
})

test('cancelling the mobile model picker keeps its output sheet and draft open', async t => {
  configure()
  const original = window.matchMedia
  window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} })
  t.after(() => { window.matchMedia = original })
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  await act(async () => root.render(h(ControlledWorkspace)))
  await click('Create')
  await input(document.querySelector('textarea'), 'Through the mist')
  await click('Model and output settings')
  const trigger = () => document.querySelector('.media-options .arc-searchable-select__trigger')
  await settle(() => trigger() && !trigger().disabled)
  await act(async () => trigger().click())
  const cancel = async selector => {
    const target = document.querySelector(selector)
    assert.ok(target, 'Dialog is open')
    await act(async () => target.dispatchEvent(new window.Event('cancel', { cancelable: true })))
  }
  await cancel('dialog.arc-searchable-select__modal[open]')
  assert.equal(document.querySelectorAll('dialog[open]').length, 1)
  await cancel('dialog[aria-label="Model and output"][open]')
  assert.equal(document.querySelectorAll('dialog[open]').length, 0)
  assert.equal(document.querySelector('textarea').value, 'Through the mist')
})

test('scene prompts, selected descriptions and Book style are composed once without editing the saved draft', async () => {
  const { composeSpec, presentation, directionSources } = await moduleAt('features/images/art-direction')
  const { selectedContext, prepareSceneDraft, suggestedEntries } = await moduleAt('features/images/scene-composer')
  const { assembleMediaEnhancementRequest } = await moduleAt('features/images/media-prompt')
  const model = settings.imageFavorite(settings.documentedImageModels.find(row => row.id === 'gpt-image-1'), [])
  const profile = { favorites: [model], defaultAlias: model.alias }
  const state = createImageWorkspaceState(profile)
  state.draft.prompt = 'Another unfinished illustration'
  const passage = { from: 6, to: 45, text: 'Mira walked.\n\nThe wind rose.' }
  const prepared = prepareSceneDraft(state, { sceneId: 's', draftId: 'original' }, passage, 'revision')
  assert.equal(prepared.parked[0].prompt, state.draft.prompt)
  assert.equal(JSON.stringify(prepared).split('Mira walked.').length, 2)
  const entry = { id: 'm', type: 'codexEntry', category: 'Character', title: 'Mira' }
  const candidates = [entry, { ...entry, id: 'archived', archivedAt: 12 }, { ...entry, id: 'hidden', hiddenInBook: true },
    { ...entry, id: 'vn', vnDiscovery: {} }, { ...entry, id: 'other', title: 'Pavel' }]
  assert.deepEqual(suggestedEntries(candidates, passage.text, []).map(row => row.id), ['m'])
  const choices = { included: [{ id: 'm', fingerprint: 'ok' }] }
  const info = { items: [{ id: 'm', fingerprint: 'ok', name: 'Mira', description: 'Copper cloak' }] }
  const context = selectedContext(choices, info)
  assert.throws(() => selectedContext(choices, { items: [] }), /changed/)
  const draft = { ...prepared.draft, alias: model.alias }
  const request = style => composeSpec(draft, profile, context, style, 0)
  const first = request('Sea green')
  assert.equal(first.prompt, draft.prompt + '\n\nMira — Copper cloak\n\nArt direction — Sea green')
  assert.equal(first.prompt.slice(0, first.basePromptLength), draft.prompt)
  assert.doesNotMatch(JSON.stringify(assembleMediaEnhancementRequest(draft, 'image')), /Sea green|Copper cloak/)
  assert.match(request('Amber').prompt, /Amber$/)
  assert.doesNotMatch(request(undefined).prompt, /Sea green|Amber/)
  assert.equal(request('Sea green').prompt, first.prompt)
  const asset = { image: png, id: 'still', bookId: 'a', createdAt: 1, width: 1, height: 1 }
  const extra = directionSources([asset], [])
  assert.equal(directionSources([asset], extra).length, 0)
  const styled = presentation(draft, profile, extra, '3:2')
  assert.equal(styled.resolved.size, '1536x1024')
  assert.equal(styled.resolved.task, 'image-to-image')
  assert.equal(composeSpec(styled.resolved, profile, [], '', 0).baseSourceCount, 0)
  assert.match(presentation(draft, profile, [], '17:9').problem, /unavailable/)
  assert.equal(presentation({ ...draft, explicitFraming: true }, profile, [], '17:9').problem, '')
  assert.equal(draft.sources.length, 0)
  assert.equal(draft.size, '1024x1024')
})

test('two tabs editing the same draft keep coherent prompt, history and reference sets', async t => {
  const { useMediaWorkspaceDraft } = await moduleAt('features/images/useMediaWorkspaceDraft')
  const { loadMediaWorkspaceDraft: read, saveMediaWorkspaceDraft: save } = await moduleAt('features/images/media-draft-storage')
  const id = (await p.createBook(initialAiSettings, 'Two windows')).book.id
  t.after(() => p.deleteEntityTree(id))
  const initial = createImageWorkspaceState()
  initial.draft.sources = [{ id: 'one', data: png }, { id: 'two', data: png }]
  await save(initial, id)
  const tabs = []
  function Pair() {
    tabs[0] = useMediaWorkspaceDraft()
    tabs[1] = useMediaWorkspaceDraft()
    return null
  }
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  await act(async () => root.render(h(Pair)))
  for (const tab of tabs) await act(async () => { await tab.open(id, () => true) })
  const edit = (index, patch) => act(async () => {
    const { state } = tabs[index].visit
    tabs[index].update({ ...state, draft: { ...state.draft, ...patch } })
  })
  await edit(1, { prompt: 'Other tab', sources: initial.draft.sources.slice(1), promptHistory: ['Other'] })
  await settle(() => tabs[1].visit.saved.draft.prompt === 'Other tab')
  await edit(0, { prompt: 'This tab' })
  await settle(() => tabs[0].visit.conflict)
  assert.equal((await read(id)).draft.prompt, 'Other tab')
  await edit(0, { prompt: 'Still editing' })
  await act(async () => { await tabs[0].keepBoth() })
  await settle(() => tabs[0].visit.saved.draft.prompt === 'Still editing')
  const saved = await read(id)
  assert.deepEqual(saved.draft.sources.map(s => s.id), ['one', 'two'])
  assert.equal(saved.parked[0].prompt, 'Other tab')
  assert.deepEqual(saved.parked[0].sources.map(s => s.id), ['two'])
  assert.deepEqual(saved.parked[0].promptHistory, ['Other'])
})

test('reuse starts clean, strips appended directions and parks the entire scene draft', async t => {
  await clearImageData()
  const db = await p.database()
  await db.table('galleryImages').put({ id: 'reused', kept: true, image: png, thumbnail: png, width: 1, height: 1,
    prompt: 'Coast\n\nArt direction — Blue', basePromptLength: 5, createdAt: 1 })
  const state = createImageWorkspaceState()
  state.draft = { ...state.draft, prompt: 'A lighthouse', promptHistory: ['Dawn'], sceneTarget: { sceneId: 'old', draftId: 'a' },
    direction: 'skip', enhancementGuidance: 'Sunny' }
  let result
  t.mock.method(window, 'confirm', () => true)
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  await act(async () => root.render(h(ImageWorkspace, { state, onStateChange: next => { result = next } })))
  await settle(() => button('View image · Coast Art direction — Blue'))
  await click('View image · Coast Art direction — Blue')
  await click('More')
  await settle(() => !button('Reuse prompt and settings').disabled)
  await click('Reuse prompt and settings')
  await settle(() => result?.tab === 'generate')
  assert.equal(result.draft.prompt, 'Coast')
  for (const field of ['sceneTarget', 'direction', 'promptHistory', 'enhancementGuidance']) assert.equal(result.draft[field], undefined)
  assert.ok(result.parked[0] === state.draft)
  assert.equal((await store.listImageJobs()).length, 0)
})

test('Back can leave an edited expanded prompt open, Apply is still explicit', async t => {
  configure()
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  const confirm = t.mock.method(window, 'confirm', () => false)
  await act(async () => root.render(h(ControlledWorkspace)))
  await click('Create')
  const compact = document.querySelector('[aria-label="Media prompt"]')
  await input(compact, 'Sunrise')
  await click('Expand Media prompt')
  const expanded = document.querySelector('[aria-label="Expanded Media prompt"]')
  await input(expanded, 'Sunset')
  await act(async () => expanded.closest('dialog').dispatchEvent(new Event('cancel', { cancelable: true })))
  assert.equal(confirm.mock.callCount(), 1)
  assert.ok(expanded.isConnected)
  assert.equal(compact.value, 'Sunrise')
  await click('Apply')
  assert.equal(compact.value, 'Sunset')
})

test('Gallery options group versions without hiding clips or disabling individual selection', async t => {
  await clearImageData()
  const db = await p.database()
  const original = { id: 'sun', prompt: 'Sunrise', kept: true, image: png, thumbnail: png, width: 1, height: 1, createdAt: 1 }
  const derivative = { ...original, lineage: { action: 'variation', root: 'sun', parent: 'sun' } }
  await db.table('galleryImages').bulkPut([original, { ...derivative, id: 'red', prompt: 'Red sky', createdAt: 2 },
    { ...derivative, id: 'motion', prompt: 'Moon', kind: 'video', createdAt: 3, lineage: { ...derivative.lineage, action: 'animate' } }])
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  await act(async () => root.render(h(ControlledWorkspace)))
  await settle(() => button('View image · Red sky'))
  assert.match(button('View image · Red sky').getAttribute('aria-description'), /Variation/)
  await click('Gallery options')
  await click('Group versions')
  await click('Done')
  assert.ok(!button('View image · Sunrise'))
  assert.ok(button('View video · Moon'))
  assert.match(button('View image · Red sky').getAttribute('aria-description'), /2 versions/)
  await click('Select')
  await click('Select image · Sunrise')
  assert.ok(button('Organize (1)'))
  await click('Cancel')
  await click('Grouped versions')
  assert.ok(button('View image · Sunrise'))
})

test('Create keeps independent wording, previews four alternatives and submits only after confirmation', async t => {
  configure()
  await clearImageData()
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  await act(async () => root.render(h(ControlledWorkspace)))
  await click('Create')
  const prompt = document.querySelector('textarea')
  await input(prompt, 'The pilot on watch')
  await click('Presets')
  await settle(() => document.querySelector('.preset-row'))
  await act(async () => document.querySelector('.preset-row button').click())
  await input(document.querySelector('dialog[aria-label="Character portrait"] input[required]'), 'Iona')
  await click('Apply preset')
  assert.equal(prompt.value, 'The pilot on watch')
  await click('Character portrait')
  await click('Remove preset')
  assert.equal(prompt.value, 'The pilot on watch')
  const count = document.querySelector('select[aria-label="Output count"]')
  await act(async () => {
    count.value = '4'
    count.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await settle(() => !button('Generate 4 images').disabled)
  await click('Generate 4 images')
  assert.equal((await store.listImageJobs()).length, 0)
  const modal = () => document.querySelector('dialog[aria-label="Confirm batch"]')
  assert.ok(modal().textContent.includes('4 images'))
  await act(async () => modal().dispatchEvent(new Event('cancel', { cancelable: true })))
  assert.equal((await store.listImageJobs()).length, 0)
  await click('Generate 4 images')
  const confirm = modal().querySelector('footer button:last-child')
  await act(async () => { confirm.click(); confirm.click() })
  await settle(() => !modal())
  const rows = await store.listImageJobs()
  assert.equal(rows.length, 4)
  assert.equal(new Set(rows.map(row => row.batch.id)).size, 1)
  assert.equal(rows.every(row => row.prompt === 'The pilot on watch'), true)
  assert.equal(count.value, '1')
  await click('Activity')
  await settle(() => document.querySelector('.activity-batch'))
  assert.match(document.querySelector('.activity-batch summary').textContent, /4 queued/)
  await click('Cancel queued')
  await settle(() => document.querySelector('.activity-batch summary').textContent.includes('4 cancelled'))
})

test('Gallery recipe inspection and cancelled replacement leave the current work and queue alone', async t => {
  await clearImageData()
  const db = await p.database()
  await db.table('galleryImages').put({ id: 'legacy-recipe', kept: true, provider: 'novelai',
    model: 'nai-diffusion-5-full', requestedSize: '832x1216', seed: 0,
    image: png, thumbnail: png, width: 1, height: 1, prompt: 'Pier', createdAt: 1 })
  const state = createImageWorkspaceState()
  state.draft = { ...state.draft, prompt: '', seedOverride: 0, novelaiNegativePrompt: 'mist' }
  let result, accept = false
  t.mock.method(window, 'confirm', () => accept)
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  await act(async () => root.render(h(ImageWorkspace, { state, onStateChange: next => { result = next } })))
  await settle(() => button('View image · Pier'))
  await click('View image · Pier')
  await click('Recipe')
  await settle(() => !button('Use saved recipe').disabled)
  assert.match(document.body.textContent, /Not recorded/)
  await click('Use saved recipe')
  assert.ok(result?.tab !== 'generate')
  await click('Close generation details')
  await click('Recipe')
  await settle(() => !button('Use saved recipe').disabled)
  accept = true
  await click('Use saved recipe')
  await settle(() => result?.tab === 'generate')
  assert.equal(result.parked[0].novelaiNegativePrompt, 'mist')
  assert.equal(result.draft.seedOverride, 0)
  assert.equal(result.draft.size, '832x1216')
  assert.equal(result.draft.recipe.model, 'nai-diffusion-5-full')
  assert.equal(result.draft.sources.length, 0)
  assert.equal((await store.listImageJobs()).length, 0)
})

test('NovelAI keeps the old picture through switch refusal, picker cancellation and failed local preparation', async t => {
  const { default: Composer } = await moduleAt('features/images/MediaComposer')
  const { novelAiImageModels } = await moduleAt('features/images/novelai-image')
  const { referenceDigest } = await moduleAt('features/images/novelai-fit')
  const profiles = await moduleAt('features/settings/settings-profiles')
  const library = profiles.loadSettingsProfiles()
  const profile = library.profiles.find(item => item.id === library.defaults.image)
  const model = settings.imageFavorite(novelAiImageModels[0], [])
  profiles.saveSettingsProfile({ ...profile, media: { favorites: [model], defaultAlias: model.alias } })
  t.after(() => profiles.saveSettingsProfile(profile))
  const original = globalThis.createImageBitmap
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} })
  t.after(() => { globalThis.createImageBitmap = original })
  const posts = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (init.method !== 'GET') posts.push(url)
    return Response.json({ active: true, tier: 3 })
  })
  let accept = false, render
  const confirm = t.mock.method(window, 'confirm', () => accept)
  const canvas = window.HTMLCanvasElement.prototype
  t.mock.method(canvas, 'getContext', () => ({ fillRect() {}, drawImage() {} }))
  t.mock.method(canvas, 'toBlob', callback => { render = callback })
  const still = referencePng(1, 1)
  const saved = { alias: model.alias, task: 'text-to-image', size: '1024x1024', prompt: 'Harbor',
    novelaiCharacters: { custom: false, cards: [{ id: 'one', positive: 'sailor', negative: '' }] },
    novelaiVibe: { data: still, strength: 0.35, extraction: 0.9,
      source: { id: 'upload:moon', name: 'Moon', digest: await referenceDigest(still) } } }
  let draft = saved
  function Editor() {
    const [value, setValue] = React.useState(saved)
    return h(Composer, { draft: value, onChange: next => { draft = next; setValue(next) } })
  }
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  await act(async () => root.render(h(Editor)))
  const base = () => document.querySelector('.nai-pictures button strong')
  await settle(() => base()?.textContent === 'Base image')
  const choose = () => act(async () => base().click())
  await choose()
  assert.match(confirm.mock.calls[0].arguments[0], /Vibe Transfer to Base image/)
  assert.ok(!document.querySelector('dialog'))
  accept = true
  await choose()
  await click('Close choose base image')
  assert.ok(draft === saved, 'neither cancellation edits the draft')
  await choose()
  const upload = async file => {
    const field = document.querySelector('input[aria-label="Upload references"]')
    Object.defineProperty(field, 'files', { configurable: true, value: [file] })
    await act(async () => field.dispatchEvent(new Event('change', { bubbles: true })))
  }
  await upload(new File(['bad'], 'bad.png', { type: 'image/png' }))
  await settle(() => document.querySelector('dialog [role=alert]'))
  assert.ok(draft === saved, 'invalid input leaves the Vibe and its settings intact')
  const file = new File([still], 'Boat.png', { type: 'image/png' })
  await upload(file)
  await settle(() => !!render)
  assert.ok(draft === saved, 'the source is still provisional during canvas rendering')
  await act(async () => render(null))
  await settle(() => document.querySelector('dialog [role=alert]')?.textContent.includes('prepare'))
  assert.ok(draft === saved, 'a failed PNG conversion does not commit a base')
  render = undefined
  await upload(file)
  await settle(() => !!render)
  await act(async () => render(referencePng(1024, 1024)))
  await settle(() => draft.task === 'image-to-image')
  assert.equal(draft.sources[0].name, 'Boat.png')
  assert.equal(draft.novelaiVibe, undefined)
  assert.equal(draft.prompt, saved.prompt)
  assert.deepEqual(draft.novelaiCharacters, saved.novelaiCharacters)
  assert.match(document.querySelector('.media-destination').textContent, /Est. 10 Anlas/)
  assert.ok(button('Generate image').disabled)
  assert.equal(posts.length, 0)
})

async function studioWorkspace(t, initial = {}) {
  await clearImageData()
  const profiles = await moduleAt('features/settings/settings-profiles')
  const { saveAiSettings } = await moduleAt('shared/ai/ai-settings')
  const { studioData, updateStudio } = await moduleAt('features/studio/studio-service')
  const { saveArtDirection } = await moduleAt('features/images/scene-media')
  const original = { ...localStorage }
  const bitmap = globalThis.createImageBitmap
  t.after(() => {
    localStorage.clear()
    Object.assign(localStorage, original)
    globalThis.createImageBitmap = bitmap
  })
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push([url, init?.method, !!init?.body])
    return Response.json({ active: true, tier: 3 })
  })
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} })
  t.mock.method(window.HTMLCanvasElement.prototype, 'getContext', () => ({ drawImage() {}, fillRect() {} }))
  t.mock.method(window.HTMLCanvasElement.prototype, 'toBlob', function (done) { done(referencePng(this.width, this.height)) })
  saveAiSettings({ ...initialAiSettings, provider: 'novelai', apiKey: 'mock-studio' })
  const library = profiles.loadSettingsProfiles()
  const favorite = (id, alias) => ({ ...settings.imageFavorite(settings.documentedImageModels.find(item => item.id === id), []), alias })
  const image = [favorite('gpt-image-1', 'Portrait'), favorite('nai-diffusion-4-5-full', 'Ink'), favorite('nai-diffusion-5-full', 'Paint')]
  for (const [kind, favorites] of [['image', image], ['video', [favorite('p-video', 'Motion')]]]) {
    const profile = library.profiles.find(row => row.id === library.defaults[kind])
    profiles.saveSettingsProfile({ ...profile, media: { favorites, defaultAlias: favorites[0].alias } })
  }
  const { book } = await p.createBook(initialAiSettings, 'Studio Book')
  const entry = await p.createCodexEntry(book.id, 'Mara')
  const still = referencePng(1, 1)
  const cover = await p.saveIllustration(entry.id, { image: still, thumbnail: still, width: 1, height: 1 },
    { caption: '', alt: '', cropX: 50, cropY: 50 })
  const update = async changes => updateStudio(await studioData(book.id, entry.id), changes)
  await update({ identity: { eyes: 'Amber', clothes: 'Coat' } })
  await update({ wardrobe: { entryId: entry.id, looks: [
    { id: 'night', name: 'Night watch', changes: { hair: 'Silver' }, references: [], preview: 'codex:' + cover.id },
  ] } })
  await saveArtDirection(book.id, { style: 'Ink wash', stills: ['codex:' + cover.id] })
  let state = createImageWorkspaceState(profiles.resolveProfileMediaSettings())
  state.draft = { ...state.draft, ...initial }
  function Workspace() {
    const [value, change] = React.useState(state)
    return h(ImageWorkspace, { bookId: book.id, initialCharacter: entry.id, state: value,
      onStateChange: next => { state = next; change(next) }, onBack() {} })
  }
  const root = createRoot(document.getElementById('root'))
  t.after(() => unmountRoot(root))
  await act(async () => root.render(h(Workspace)))
  await settle(() => button('Night watch'))
  await click('Night watch')
  await click('Create artwork')
  return { state: () => state, entry, update, requests }
}

async function studioModel(alias) {
  await settle(() => document.querySelector('dialog .studio select option[value="' + alias + '"]'))
  const select = document.querySelector('dialog .studio select')
  await act(async () => { select.value = alias; select.dispatchEvent(new Event('change', { bubbles: true })) })
}

test('Studio outfit keeps editable identity, requires one explicit base and waits for charge approval', async t => {
  const { state, entry, requests } = await studioWorkspace(t)
  await click('Outfit variation')
  await studioModel('Paint')
  const text = document.querySelector('dialog textarea')
  assert.match(text.value, /Mara · Night watch/)
  assert.match(text.value, /Amber/)
  assert.match(text.value, /Silver/)
  assert.doesNotMatch(text.value, /Coat/)
  await input(text, 'Mara, silver hair, amber eyes')
  await studioModel('Portrait')
  assert.equal(document.querySelector('.studio-ref').getAttribute('aria-pressed'), 'false')
  await studioModel('Paint')
  await click('Open in Create')
  await settle(() => button('Choose one base image'))
  const draft = state().draft
  assert.equal(state().parked?.length ?? 0, 0)
  assert.equal(draft.alias, 'Paint')
  assert.equal(draft.preset.definition.id, 'outfit')
  assert.equal(draft.cast[0].entryId, entry.id)
  assert.equal(draft.cast[0].lookId, 'night')
  assert.equal(draft.novelaiCharacters.cards[0].positive, 'Mara, silver hair, amber eyes')
  assert.equal(draft.direction.style, 'Ink wash')
  assert.equal(draft.direction.stills.length, 0)
  assert.equal(draft.sources.length, 0)
  assert.ok(!draft.novelaiReference)
  assert.equal(button('Generate image').disabled, true)
  async function pickBaseFrom(label) {
    await click('Choose one base image')
    const action = [...document.querySelectorAll('dialog[aria-label="Choose base image"] button')].find(row => row.textContent === label)
    assert.ok(action, 'Base picker offers ' + label)
    await act(async () => action.click())
  }
  await pickBaseFrom('Gallery')
  await click('Cancel')
  assert.ok(state().draft === draft, 'Cancelling the base picker retains the Studio draft')
  await pickBaseFrom('Codex')
  await settle(() => document.querySelector('.codex-media-list button'))
  await act(async () => document.querySelector('.codex-media-list button').click())
  await settle(() => document.querySelector('.codex-media-choice'))
  await act(async () => document.querySelector('.codex-media-choice').click())
  await click('Use selected')
  await settle(() => button('Inspect prepared base image'))
  assert.equal(state().draft.sources.length, 1)
  assert.equal(state().draft.sources[0].codex.entryId, entry.id)
  assert.equal(state().draft.novelaiCharacters.cards[0].positive, 'Mara, silver hair, amber eyes')
  assert.equal(state().draft.alias, 'Paint')
  assert.equal(button('Generate image').disabled, true)
  const { imageConnectionFingerprint } = await moduleAt('features/images/image-connection')
  const { setAnlasPermission } = await moduleAt('features/images/novelai-usage')
  await act(async () => setAnlasPermission(await imageConnectionFingerprint('novelai', 'mock-studio'), true))
  await settle(() => !button('Generate image').disabled)
  await click('Generate image')
  assert.match(document.querySelector('.nai-paid-review').textContent, /Anlas/)
  await click('Cancel')
  assert.equal((await store.listImageJobs()).length, 0)
  assert.ok(requests.length > 0 && requests.every(([url, method, body]) =>
    url.endsWith('/user/subscription') && method === 'GET' && !body), 'Only subscription checks, no uploads')
})

for (const keep of [true, false]) test('Studio parks only after consent and can ' + (keep ? 'keep' : 'replace') + ' a base', async t => {
  const source = { id: 'upload:old', name: 'Old coat', data: referencePng(1, 1), mime: 'image/png', width: 1, height: 1 }
  const { state } = await studioWorkspace(t, { alias: 'Ink', prompt: 'Harbor', promptHistory: ['Sunrise'],
    task: 'image-to-image', sources: [source], novelaiVariation: { strength: 0.3, noise: 0.1 } })
  const before = state()
  await click('Outfit variation')
  await studioModel('Paint')
  await input(document.querySelector('dialog textarea'), 'Silver hair')
  await click('Open in Create')
  assert.match(document.body.textContent, /Base image · Old coat/)
  await click('Cancel')
  assert.ok(state() === before, 'Cancel keeps the active workspace')
  assert.equal(document.querySelector('dialog textarea').value, 'Silver hair')
  await click('Open in Create')
  await click(keep ? 'Keep base and open' : 'Choose a new base in Create')
  assert.equal(state().parked.length, 1)
  assert.ok(state().parked[0] === before.draft, 'Original draft is recoverable intact')
  assert.equal(state().draft.alias, 'Paint')
  assert.equal(state().draft.prompt, '')
  assert.equal(state().draft.sources.length, keep ? 1 : 0)
  if (keep) {
    assert.equal(state().draft.novelaiVariation.strength, 0.3)
    await settle(() => button('Inspect prepared base image'))
    await click('Replace')
    await click('Close replace base image')
    assert.equal(state().draft.sources[0].id, source.id)
  } else assert.equal(button('Generate image').disabled, true)
  await click('Other drafts (1)')
  await click('Resume draft')
  assert.equal(state().draft.promptHistory[0], 'Sunrise')
  assert.equal(state().draft.sources[0].id, source.id)
  assert.equal(state().parked[0].cast[0].lookId, 'night')
  assert.equal((await store.listImageJobs()).length, 0)
})

test('A missing Look requires a new choice before opening a text portrait', async t => {
  const { state, entry, update } = await studioWorkspace(t)
  await click('Character portrait')
  await studioModel('Ink')
  await act(async () => update({ wardrobe: { entryId: entry.id, looks: [] } }))
  await settle(() => document.body.textContent.includes('Look unavailable'))
  assert.ok(!button('Open in Create'))
  assert.equal(button('Character portrait').disabled, true)
  const select = document.querySelector('option[value="choose"]').closest('select')
  await act(async () => { select.value = ''; select.dispatchEvent(new Event('change', { bubbles: true })) })
  await click('Character portrait')
  await studioModel('Ink')
  await click('Open in Create')
  assert.equal(state().draft.task, 'text-to-image')
  assert.equal(state().draft.sources.length, 0)
  assert.equal(state().draft.cast[0].lookId, '')
  assert.equal(state().draft.alias, 'Ink')
})

for (const video of [false, true]) test('Studio accepts explicit ' + (video ? 'video starting frames' : 'OpenAI references'), async t => {
  const { state, requests } = await studioWorkspace(t, { prompt: 'Unsaved scene' })
  await click(video ? 'Animate portrait' : 'Character portrait')
  await settle(() => document.querySelector('.studio-ref') && !document.querySelector('.studio-ref').disabled)
  const reference = document.querySelector('.studio-ref')
  assert.equal(reference.getAttribute('aria-pressed'), 'false')
  await act(async () => reference.click())
  await click('Open in Create')
  await click('Move draft and open')
  await settle(() => state().tab === 'generate')
  assert.equal(state().draft.alias, video ? 'Motion' : 'Portrait')
  assert.equal(state().draft.task, video ? 'image-to-video' : 'image-to-image')
  assert.equal(state().draft.sources.length, 1)
  assert.equal(state().draft.cast[0].linked[0], state().draft.sources[0].id)
  assert.equal(state().parked[0].prompt, 'Unsaved scene')
  assert.equal(requests.length, 0)
})
