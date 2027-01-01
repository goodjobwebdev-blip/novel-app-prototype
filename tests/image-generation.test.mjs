import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import 'fake-indexeddb/auto'
import Dexie from 'dexie'
const storage = new Map()
globalThis.localStorage = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) }
globalThis.window = new EventTarget()
registerHooks({ resolve(s, context, next) {
  if (s.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const url = new URL(s + '.ts', context.parentURL)
    if (existsSync(fileURLToPath(url))) return next(url.href, context)
  }
  return next(s, context)
} })
const png64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6AAAAAElFTkSuQmCC'
const png = new Blob([Buffer.from(png64, 'base64')], { type: 'image/png' })
const output = { image: png, thumbnail: png, width: 1, height: 1 }
const legacy = new Dexie('arc-novel-local-v1')
legacy.version(5).stores({ entities: 'id,type,bookId,parentId,[parentId+order],updatedAt', snapshots: 'id,entityId,entityType,createdAt,[entityId+createdAt],reason', codexDependencies: 'id,bookId,sourceId,targetId,[bookId+sourceId],[bookId+targetId],[sourceId+targetId],updatedAt', meta: 'key', illustrations: 'id,bookId,&entryId,updatedAt', illustrationUndo: 'entryId,bookId' })
await legacy.open()
await legacy.table('entities').bulkPut([
  { id: 'legacy-book', type: 'book', title: 'Keep my novel', createdAt: 1, updatedAt: 1 },
  { id: 'legacy-entry', type: 'codexEntry', title: 'Mara', content: 'Existing lore', bookId: 'legacy-book', parentId: 'legacy-book', category: 'Character', primaryImageId: 'legacy-image', createdAt: 1, updatedAt: 1 },
])
await legacy.table('illustrations').put({ ...output, id: 'legacy-image', entryId: 'legacy-entry', bookId: 'legacy-book', caption: 'Mara', alt: '', cropX: 50, cropY: 50, createdAt: 1 })
await legacy.table('illustrationUndo').put({ id: 'legacy-undo', entryId: 'legacy-entry', bookId: 'legacy-book', expectedImageId: 'legacy-image' })
legacy.close()
const p = await import('../src/data/persistence.ts')
const s = await import('../src/features/images/image-settings.ts')
const store = await import('../src/features/images/image-store.ts')
const providers = await import('../src/features/images/image-providers.ts')
const { runImageQueue, startImageQueue } = await import('../src/features/images/image-queue.ts')
const { executeImageProposal } = await import('../src/features/images/image-tools.ts')
const chat = await import('../src/features/chat/chat-service.ts')
const archive = await import('../src/data/book-archive.ts')
const ai = await import('../src/shared/ai/ai-settings.ts')
const { initialAiSettings } = ai
const profiles = await import('../src/features/settings/settings-profiles.ts')
const { loadBookImageSettings } = await import('../src/features/images/book-image-settings.ts')
const { captureImageCredentials, imageConnectionFingerprint } = await import('../src/features/images/image-connection.ts')
after(async () => (await p.database()).close())
function configure() {
  const favorites = s.documentedImageModels.filter((m) => ['gpt-image-1', 'p-image'].includes(m.id)).map((m) => s.imageFavorite(m, []))
  favorites[0].alias = 'portrait'; favorites[1].alias = 'fast'
  ai.saveAiSettings({ ...initialAiSettings, provider: 'litellm', apiKey: 'test-key', baseUrl: 'https://gateway.invalid/v1', providerProfiles: { openai: { apiKey: 'test-key' } } })
  const configured = s.saveImageSettings({ keys: { nanogpt: '', openai: '', pruna: '' }, favorites, defaultAlias: 'portrait' })
  saveSelectedMedia(configured)
  return configured
}
function saveSelectedMedia(settings) {
  const library = profiles.loadSettingsProfiles()
  const profile = library.profiles.find(item => item.id === library.defaults.image)
  const { keys: _keys, ...media } = settings
  profiles.saveSettingsProfile({ ...profile, media })
}
configure()
function propose(args = { prompt: 'Mara beside the gate' }, settings = profiles.resolveProfileMediaSettings()) { return executeImageProposal({ id: 'call', type: 'function', function: { name: 'propose_image_generation', arguments: JSON.stringify(args) } }, settings) }
async function fixture() {
  configure()
  const { book } = await p.createBook(initialAiSettings, 'Image test ' + crypto.randomUUID())
  const conversation = await chat.createChat(book.id)
  const proposal = propose(undefined, await loadBookImageSettings(book.id)).imageGeneration
  const message = await chat.createChatMessage(conversation, 'assistant', '', { imageGenerations: [proposal] })
  return { book, conversation, proposal, message, origin: { bookId: book.id, chatId: conversation.id, messageId: message.id, proposalId: proposal.id } }
}
async function enqueue(f, prompt = 'Mara', alias = 'portrait') {
  return store.enqueueImageJob(s.resolveImageSpec(prompt, alias, undefined, undefined, await loadBookImageSettings(f?.book.id)), f?.origin)
}
async function clearJobs() { const db = await p.database(); await db.table('imageJobs').clear(); await db.table('galleryImages').clear() }
const deps = { key: async (job) => captureImageCredentials(job.provider), generate: async () => ({ image: png }), prepare: async () => output }
const response = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
const prunaCredentials = (key = 'key') => ({ key, gatewayUrl: 'https://gateway.invalid/pruna' })
const job = (provider, extra = {}) => ({ ...s.resolveImageSpec('A gate', provider === 'pruna' ? 'fast' : 'portrait'), provider, id: 'adapter-test', status: 'running', createdAt: 1, ...extra })

test('v5 upgrade keeps books, lore, illustrations, and undo; new books still work', async () => {
  assert.equal((await p.getEntity('legacy-book')).title, 'Keep my novel')
  assert.equal((await p.getEntity('legacy-entry')).content, 'Existing lore')
  assert.equal((await p.getIllustration('legacy-entry')).image.size, png.size)
  assert.equal((await p.getIllustrationUndo('legacy-entry')).id, 'legacy-undo')
  assert.equal((await p.database()).verno, 10)
  assert.ok((await p.createBook(initialAiSettings, 'Created after upgrade')).book.id)
})

test('keys fall back only to the matching AI provider; model instructions contain no credentials', () => {
  const settings = configure()
  const ai = { ...initialAiSettings, provider: 'nanogpt', apiKey: 'nano-secret', providerProfiles: { openai: { apiKey: 'openai-secret' }, litellm: { apiKey: 'litellm-secret', baseUrl: 'https://gateway.example/v1' } } }
  assert.equal(s.resolveImageKey('nanogpt', settings, ai), 'nano-secret')
  assert.equal(s.resolveImageKey('openai', settings, ai), 'openai-secret')
  assert.equal(s.resolveImageKey('pruna', settings, ai), 'litellm-secret')
  assert.equal(s.resolvePrunaGatewayUrl(ai), 'https://gateway.example/pruna')
  settings.keys.openai = 'image-secret'
  assert.equal(s.resolveImageKey('openai', settings, ai), 'image-secret')
  s.saveImageSettings(settings)
  assert.doesNotMatch(s.imageModelInstructions(), /secret|apiKey/)
  assert.match(s.imageModelInstructions(), /portrait/)
  configure()
})

test('Pruna resolves legacy deployment prefixes and only uses safe explicit gateways', () => {
  const host = 'https://gateway.invalid:9447'
  for (const [path, expected] of [['', '/pruna'], ['/v1', '/pruna'], ['/ai/v1/', '/ai/pruna'], ['/v1/team/', '/v1/team/pruna']]) {
    const connection = { provider: 'litellm', baseUrl: host + path }
    assert.equal(s.resolvePrunaGatewayUrl(connection), host + expected)
    assert.equal(s.resolvePrunaGatewayUrl({ provider: 'openai', providerProfiles: { litellm: { ...connection, prunaGatewayUrl: '  ' } } }), host + expected)
  }
  const connection = { provider: 'litellm', baseUrl: host + '/ai/v1', prunaGatewayUrl: ' https://media.invalid/integrations/pruna/ ' }
  assert.equal(s.resolvePrunaGatewayUrl(connection), 'https://media.invalid/integrations/pruna')
  for (const invalid of ['http://gateway.invalid/pruna', 'https://user:secret@gateway.invalid/pruna', '/pruna', host + '?token=secret', host + '/pruna#fragment']) {
    assert.equal(s.resolvePrunaGatewayUrl({ ...connection, prunaGatewayUrl: invalid }), '', 'Invalid overrides must not fall back to a different endpoint')
  }
  assert.equal(s.resolvePrunaGatewayUrl({ provider: 'litellm', baseUrl: 'http://gateway.invalid/v1' }), '')
})

test('favorites validate aliases and dimensions; ratio resolves an enabled size only', () => {
  const settings = configure()
  assert.equal(s.resolveImageSpec('gate').size.value, '1024x1024')
  assert.equal(s.resolveImageSpec('gate', 'portrait', undefined, '3:2').size.value, '1536x1024')
  assert.throws(() => s.resolveImageSpec('gate', 'missing'), /favorite/)
  assert.throws(() => s.resolveImageSpec('gate', 'portrait', '2048x2048'), /not enabled/)
  assert.throws(() => s.resolveImageSpec('gate', 'portrait', '1536x1024', '1:1'), /not enabled/)
  settings.favorites[1].alias = 'PORTRAIT'
  assert.throws(() => s.validateImageSettings(settings), /unique/)
})

for (const reference of ['manuscript', 'snapshot', 'checkpoint']) {
  test(`gallery deletion refuses an image referenced by a ${reference} without breaking backup`, async () => {
    await clearJobs()
    const { book, scene } = await p.createBook(initialAiSettings, 'Referenced image')
    const db = await p.database()
    const id = 'protected-' + reference
    const { encodeDocumentBlock } = await import('../src/features/editor/document-projection.ts')
    const content = encodeDocumentBlock({ id: 'image-block', type: 'image', assetId: id })
    await db.table('galleryImages').add({ ...output, id, bookId: book.id, prompt: 'Referenced', kept: true, createdAt: Date.now() })
    if (reference === 'manuscript') await p.saveDocumentContent(scene.id, content)
    else if (reference === 'snapshot') await db.table('snapshots').add({ id: 'snapshot-' + id, entityId: scene.id, entityType: 'scene', content, createdAt: Date.now(), reason: 'manual' })
    else await db.table('entities').update(scene.id, { checkpoints: [{ id: 'checkpoint-' + id, content, createdAt: Date.now() }] })
    await db.table('imageJobs').add({ ...job('openai'), id: 'job-' + id, bookId: book.id, status: 'completed', assetId: id, decision: 'kept' })
    assert.ok((await p.readBookArchive(book.id)).galleryImages.some(asset => asset.id === id))
    await assert.rejects(store.deleteGalleryImage(id), /used|referenced|manuscript|snapshot|checkpoint/i)
    assert.equal((await store.getGalleryImage(id)).image.size, png.size)
    assert.equal((await db.table('imageJobs').get('job-' + id)).assetId, id)
    assert.ok((await p.readBookArchive(book.id)).galleryImages.some(asset => asset.id === id))
  })
}

test('proposal and acceptance never generate; origin and approval are enforced', async () => {
  await clearJobs()
  const f = await fixture()
  assert.equal(propose({ prompt: 'gate', model_alias: 'unknown' }).imageGeneration, undefined)
  assert.equal((await store.listImageJobs()).length, 0)
  await assert.rejects(enqueue(f), /Accept/)
  await store.setImageProposal(f.message.id, f.proposal.id, 'accepted', { prompt: 'Edited prompt', alias: 'fast', size: '1344x768' })
  assert.equal((await store.listImageJobs()).length, 0)
  assert.equal((await p.getEntity(f.message.id)).imageGenerations[0].prompt, 'Edited prompt')
  await assert.rejects(store.setImageProposal(f.message.id, f.proposal.id, 'accepted'), /handled/)
  await assert.rejects(store.enqueueImageJob(s.resolveImageSpec('gate'), { ...f.origin, chatId: 'wrong-chat' }), /Accept/)
})

test('repeated clicks freeze separate requests; competing workers submit each job once', async () => {
  await clearJobs()
  const f = await fixture()
  await store.setImageProposal(f.message.id, f.proposal.id, 'accepted')
  const one = await enqueue(f, 'First prompt'), two = await enqueue(f, 'Second prompt')
  assert.notEqual(one.id, two.id)
  const submissions = []
  const adapter = { ...deps, generate: async (j) => { submissions.push(j.prompt); await new Promise((r) => setTimeout(r, 5)); return { image: png } } }
  await Promise.all([runImageQueue('openai', adapter), runImageQueue('openai', adapter)])
  assert.deepEqual(submissions.sort(), ['First prompt', 'Second prompt'])
  const jobs = await store.listImageJobs()
  assert.ok(jobs.every((j) => j.status === 'completed'))
  assert.equal((await store.listGalleryImages()).filter((a) => !a.entryId).length, 0)
  await store.decideImageJob(one.id, true)
  await store.decideImageJob(one.id, true)
  await store.hideImageFromChat(one.id)
  assert.equal((await store.listGalleryImages(f.book.id)).length, 1)
  await store.decideImageJob(two.id, false)
  assert.equal(await store.getGalleryImage(jobs.find((j) => j.id === two.id).assetId), undefined)
  await chat.deleteChat(f.conversation.id)
  assert.equal((await store.listGalleryImages(f.book.id)).length, 1)
  assert.equal((await store.listImageJobs()).length, 0)
})

test('navigation does not change a queued request’s book; deleting a book keeps saved gallery images', async () => {
  await clearJobs()
  const first = await fixture(), second = await fixture()
  await store.setImageProposal(first.message.id, first.proposal.id, 'accepted')
  const queued = await enqueue(first)
  await runImageQueue('openai', deps)
  await store.decideImageJob(queued.id, true)
  assert.equal((await store.listGalleryImages(second.book.id)).length, 0)
  assert.equal((await store.listGalleryImages(first.book.id)).length, 1)
  await p.deleteEntityTree(first.book.id)
  assert.equal((await store.listGalleryImages()).filter((a) => !a.entryId).length, 1)
})

test('cancel and deletion prevent a late provider result from restoring an image', async () => {
  await clearJobs()
  const q = await enqueue(undefined)
  const running = await store.claimImageJob('openai', 'worker')
  await store.cancelImageJob(q.id)
  await store.completeImageJob(running, output)
  assert.equal((await store.listImageJobs())[0].status, 'cancelled')
  assert.equal(await (await p.database()).table('galleryImages').count(), 0)
  assert.equal(await store.patchOwnedImageJob(q.id, 'worker', { status: 'completed' }), false)
  await clearJobs()
  const f = await fixture()
  await store.setImageProposal(f.message.id, f.proposal.id, 'accepted')
  await enqueue(f)
  const deleted = await store.claimImageJob('openai', 'worker')
  await chat.deleteChat(f.conversation.id)
  await store.completeImageJob(deleted, output)
  assert.equal(await (await p.database()).table('galleryImages').count(), 0)
})

test('restart interrupts unknown requests and resumes only recorded Pruna jobs', async () => {
  await clearJobs()
  await enqueue(undefined)
  await store.claimImageJob('openai', 'old-tab')
  await store.recoverImageJobs('openai')
  let count = 0
  await runImageQueue('openai', { ...deps, generate: async () => { count++; return { image: png } } })
  assert.equal(count, 0)
  assert.equal((await store.listImageJobs())[0].status, 'interrupted')
  const queued = await enqueue(undefined, 'gate', 'fast')
  await store.claimImageJob('pruna', 'old-tab')
  await store.patchOwnedImageJob(queued.id, 'old-tab', { providerJobId: 'prediction-1', localConnectionFingerprint: await imageConnectionFingerprint('pruna', captureImageCredentials('pruna')) })
  await store.recoverImageJobs('pruna')
  await runImageQueue('pruna', { ...deps, generate: async (j) => { assert.equal(j.providerJobId, 'prediction-1'); return { image: png } } })
  assert.equal((await store.listImageJobs()).find((j) => j.id === queued.id).status, 'completed')
})

test('provider failure is persisted without retrying or recording credentials', async () => {
  await clearJobs(); await enqueue(undefined)
  let count = 0
  await runImageQueue('openai', { ...deps, generate: async () => { count++; throw new Error('Bad test-key') } })
  assert.equal(count, 1)
  const [failed] = await store.listImageJobs()
  assert.equal(failed.status, 'failed')
  assert.match(failed.error, /redacted/)
  assert.doesNotMatch(JSON.stringify(failed), /test-key/)
})

test('NanoGPT keeps existing pixel sizes and excludes unknown capabilities or fixed multi-output models', () => {
  const model = { id: 'flux', capabilities: { image_generation: true }, supported_parameters: { resolutions: ['1024x1024', '16:9', '1024x1024', '1280x720'] } }
  const list = providers.normalizeNanoImageModels({ data: [model, { ...model, id: 'edit', capabilities: {} }, { ...model, id: 'multi', supported_parameters: { ...model.supported_parameters, fixed_image_count: 4 } }] })
  assert.deepEqual(list.map((m) => m.id), ['flux'])
  assert.deepEqual(list[0].sizes.map((s) => s.value), ['1024x1024', '1280x720'])
})

test('NanoGPT Krea preserves ratios and reference support from discovery through submission', async () => {
  const id = 'krea-v2-medium-turbo/text-to-image'
  const resolutions = ['1:1', '4:3', '3:2', '16:9', '2.35:1', '4:5', '2:3', '9:16']
  const [model] = await providers.fetchImageModels('nanogpt', '', async url => {
    assert.match(url, /image-models\?detailed=true$/)
    return response({ data: [{
      id, name: 'Krea 2 Medium Turbo', architecture: { input_modalities: ['text', 'image'] },
      capabilities: { image_generation: true, image_to_image: true },
      supported_parameters: { resolutions, max_images: 4, max_input_images: 10 },
    }] })
  })
  assert.deepEqual(model.tasks, ['text-to-image', 'image-to-image'])
  assert.equal(model.maxSourceImages, 10)
  const favorite = s.imageFavorite(model, [])
  const settings = s.validateImageSettings({ keys: {}, favorites: [favorite], defaultAlias: favorite.alias })
  assert.deepEqual(settings.favorites[0].enabledSizes, resolutions)
  const { illustrationSizes } = await import('../src/features/visual-novel/media/illustrationSizes.ts')
  const { initialNovelFields, validateNovelModels } = await import('../src/features/settings/visual-novel-profile-schema.ts')
  assert.equal(illustrationSizes(favorite).get('2.35:1').value, '2.35:1')
  assert.equal(validateNovelModels({ ...initialNovelFields('visualNovel').visualNovel, illustrationRatio: '2.35:1' }).illustrationRatio, '2.35:1')
  assert.equal(s.resolveImageSpec('Gate', undefined, undefined, undefined, settings).size.value, '1:1')
  const source = { id: 'ref', mime: 'image/png', data: png, width: 1, height: 1 }
  const edit = (size, ratio, sources) => s.resolveImageSpec('Gate', undefined, size, ratio, settings, 'image-to-image', sources)
  assert.throws(() => edit('4:3', undefined, []), /requires a source/)
  assert.throws(() => edit('4:3', undefined, Array(11).fill(source)), /up to 10/)
  assert.throws(() => edit('1024x1024', undefined, [source]), /not enabled/)
  assert.throws(() => edit('1:1', '4:3', [source]), /not enabled/)
  for (const spec of [edit(undefined, '2.35:1', [source]), edit('9:16', undefined, [source, { ...source, id: 'ref2' }])]) {
    let body
    await providers.generateProviderImage({ ...spec, id: 'edit', status: 'running', createdAt: 1 }, 'key', new AbortController().signal, async () => {}, async (_url, init) => {
      body = JSON.parse(init.body)
      return response({ data: [{ b64_json: png64 }] })
    })
    const single = spec.sources.length === 1
    assert.equal(body.model, id)
    assert.equal(body.size, single ? '2.35:1' : '9:16')
    assert.equal(body.n, 1)
    const dataUrl = 'data:image/png;base64,' + png64
    assert.equal(body.imageDataUrl, single ? dataUrl : undefined)
    assert.deepEqual(body.imageDataUrls, single ? undefined : [dataUrl, dataUrl])
  }
})

test('NanoGPT image-only and tiered models keep exact, validated provider sizes', () => {
  const [edit, tiered] = providers.normalizeNanoImageModels({ data: [
    { id: 'edit', architecture: { input_modalities: ['image'] }, capabilities: { image_generation: true, image_to_image: true },
      supported_parameters: { resolutions: ['auto'], max_input_images: 1 } },
    { id: 'tiered', architecture: { input_modalities: ['text', 'image'] }, capabilities: { image_generation: true },
      supported_parameters: { resolutions: ['1K', '2K', '1K', 'bad value', '0:1', '99999x99999', null] } },
  ] })
  assert.deepEqual(edit.tasks, ['image-to-image'])
  assert.equal(edit.maxSourceImages, 1)
  assert.deepEqual(tiered.tasks, ['text-to-image', 'image-to-image'])
  assert.deepEqual(tiered.sizes.map(size => size.value), ['1K', '2K'])
  const favorites = [edit, tiered].map(model => s.imageFavorite(model, []))
  const settings = s.validateImageSettings({ keys: {}, favorites, defaultAlias: favorites[0].alias })
  assert.equal(s.resolveImageSpec('Gate', favorites[1].alias, '2K', undefined, settings).size.value, '2K')
  assert.equal(s.imageRatio(edit.sizes[0], edit), undefined)
  assert.equal(s.imageSize('auto', 'openai'), undefined)
  assert.equal(s.imageSize('16:9', 'pruna'), undefined)
})

test('NanoGPT and OpenAI submit one output with the correct fields and decode original bytes', async () => {
  for (const provider of ['openai', 'nanogpt']) {
    const calls = []
    const result = await providers.generateProviderImage(job(provider), 'key', new AbortController().signal, async () => {}, async (url, init) => { calls.push({ url, init }); return response({ data: [{ b64_json: png64, revised_prompt: 'A revised gate' }], cost: 0.02, seed: 42 }) })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].init.headers.Authorization, 'Bearer key')
    const body = JSON.parse(calls[0].init.body)
    assert.equal(body.n, 1); assert.equal(body.size, '1024x1024')
    assert.equal(body.quality, provider === 'openai' ? 'low' : undefined)
    assert.equal(body.moderation, provider === 'openai' ? 'low' : undefined)
    assert.equal(body[provider === 'openai' ? 'output_format' : 'response_format'], provider === 'openai' ? 'png' : 'b64_json')
    assert.deepEqual(await result.image.arrayBuffer(), await png.arrayBuffer())
    assert.equal(result.revisedPrompt, 'A revised gate')
  }
})

test('Pruna catalog hardcodes verified image and video capabilities, sizes, and flat costs', () => {
  assert.deepEqual(s.prunaImageModels.map((m) => m.id), ['flux-dev', 'qwen-image', 'qwen-image-fast', 'z-image-turbo', 'flux-2-klein-4b', 'wan-image-small', 'p-image', 'p-image-edit', 'qwen-image-edit-plus', 'wan-i2v', 'p-video', 'wan-t2v'])
  assert.equal(s.prunaImageModels.find((m) => m.id === 'qwen-image').cost, 0.025)
  assert.equal(s.prunaImageModels.find((m) => m.id === 'flux-2-klein-4b').cost, 0.0001)
  assert.equal(s.prunaImageModels.find((m) => m.id === 'p-image').ratios.includes('16:9'), true)
  assert.equal(s.prunaImageModels.find((m) => m.id === 'z-image-turbo').sizeMode, 'dimensions')
  assert.deepEqual(s.prunaImageModels.find((m) => m.id === 'p-image-edit').tasks, ['image-to-image'])
  assert.deepEqual(s.prunaImageModels.find((m) => m.id === 'p-video').tasks, ['text-to-video', 'image-to-video'])
})

test('OpenAI edits use the current multipart Image API with repeated source fields', async () => {
  const source = { id: 'source', mime: 'image/png', data: png, width: 1, height: 1 }
  const calls = []
  await providers.generateProviderImage(job('openai', { model: 'gpt-image-2.5-sunburst', task: 'image-to-image', sources: [source], quality: 'max' }), 'key', new AbortController().signal, async () => {}, async (url, init) => {
    calls.push({ url, init })
    assert.equal(url, 'https://api.openai.com/v1/images/edits')
    assert.equal(init.body.get('model'), 'gpt-image-2.5-sunburst')
    assert.equal(init.body.get('quality'), 'max')
    assert.equal(init.body.getAll('image[]').length, 1)
    return response({ data: [{ b64_json: png64 }] })
  })
  assert.equal(calls.length, 1)
})

const editSources = count => Array.from({ length: count }, (_, i) => ({ id: `source-${i}`, mime: 'image/png', data: png, width: 1, height: 1 }))
const editors = [['p-image-edit', 'images', 5], ['qwen-image-edit-plus', 'image', 2]]

for (const [model, , limit] of editors) {
  test(`${model} accepts 1–${limit} sources and rejects other counts before any upload`, async () => {
    const favorite = s.imageFavorite(s.prunaImageModels.find(item => item.id === model), [])
    const settings = { keys: {}, favorites: [favorite], defaultAlias: favorite.alias }
    const resolve = count => s.resolveImageSpec('At dusk', favorite.alias, undefined, undefined, settings, 'image-to-image', editSources(count))
    for (let count = 1; count <= limit; count++) assert.equal(resolve(count).sources.length, count)
    for (const count of [0, limit + 1]) {
      assert.throws(() => resolve(count), /source image/)
      const frozen = job('pruna', { model, task: 'image-to-image', sources: editSources(count) })
      let requests = 0
      await assert.rejects(providers.generateProviderImage(frozen, prunaCredentials(), new AbortController().signal, async () => {}, async () => {
        requests++
        return response({})
      }), /source image/i)
      assert.equal(requests, 0)
    }
  })
}

test('an existing Pruna edit ticket can still poll without revalidating or uploading its old sources', async () => {
  const frozen = job('pruna', { model: 'qwen-image-edit-plus', task: 'image-to-image', sources: editSources(3), providerJobId: 'prior-edit' })
  const requests = []
  await providers.generateProviderImage(frozen, prunaCredentials(), new AbortController().signal, async () => assert.fail('Unexpected submission'), async url => {
    requests.push(url)
    return response({ status: 'succeeded', b64_json: png64 })
  })
  assert.deepEqual(requests, ['https://gateway.invalid/pruna/v1/predictions/status/prior-edit'])
})

test('Pruna uploads content and keeps source order through submission, polling and delivery on the captured gateway', async t => {
  const original = ai.loadAiSettings()
  t.after(() => ai.saveAiSettings(original))
  for (const [model, field, count] of editors) {
    const gateway = 'https://gateway.invalid/ai/integrations/pruna'
    ai.saveAiSettings({ ...original, provider: 'litellm', apiKey: 'test-key', baseUrl: 'https://gateway.invalid/ai/v1/', prunaGatewayUrl: gateway + '/' })
    const credentials = captureImageCredentials('pruna')
    const sources = editSources(count), calls = [], submitted = []
    await providers.generateProviderImage(job('pruna', { model, task: 'image-to-image', sources }), credentials, new AbortController().signal, async id => submitted.push(id), async (url, init) => {
      calls.push(url)
      assert.equal(init.headers.Authorization, 'Bearer test-key')
      if (url.endsWith('/v1/files')) {
        assert.deepEqual([...init.body.keys()], ['content'])
        assert.equal(new Headers(init.headers).has('content-type'), false)
        const id = init.body.get('content').name.replace(/\.png$/, '')
        if (id === 'source-0') {
          ai.saveAiSettings({ ...ai.loadAiSettings(), prunaGatewayUrl: 'https://changed.invalid/pruna' })
          await new Promise(resolve => setImmediate(resolve))
        }
        return response({ urls: { get: '/v1/files/' + id } })
      }
      if (url.endsWith('/v1/predictions')) {
        assert.equal(init.headers['x-pass-model'], model)
        const input = JSON.parse(init.body).input
        assert.deepEqual(input[field], sources.map(source => 'https://api.pruna.ai/v1/files/' + source.id))
        assert.equal(input[field === 'images' ? 'image' : 'images'], undefined)
        return response({ id: 'edit', status: 'pending' })
      }
      if (url.endsWith('/status/edit')) return response({ status: 'complete', generation_url: '/v1/predictions/delivery/edit?part=1' })
      return new Response(png)
    })
    assert.deepEqual(submitted, ['edit'])
    assert.deepEqual(calls, [...Array(count).fill(gateway + '/v1/files'), gateway + '/v1/predictions',
      gateway + '/v1/predictions/status/edit', gateway + '/v1/predictions/delivery/edit?part=1'])
  }
})

test('only missing body.purpose and body.file on a 422 upload suggest the pass-through route', async () => {
  const detail = ['file', 'purpose'].map(name => ({ type: 'missing', loc: ['body', name], msg: 'Field required' }))
  const edit = job('pruna', { model: 'qwen-image-edit-plus', task: 'image-to-image', sources: editSources(1) })
  for (const [status, body, hint, expected] of [
    [422, { error: { message: JSON.stringify({ detail }) } }, true, /422/],
    [422, { detail: [detail[0]] }, false, /Field required/],
    [422, { detail: detail.map(issue => ({ ...issue, type: 'value_error', msg: 'Bad value' })) }, false, /Bad value/],
    [400, { detail }, false, /Field required/],
    [413, { error: { message: 'Too large for fixture-secret' } }, false, /Too large for \[redacted\]/],
  ]) {
    const calls = []
    await assert.rejects(providers.generateProviderImage(edit, prunaCredentials('fixture-secret'), new AbortController().signal, async () => {}, async url => {
      calls.push(url)
      return response(body, status)
    }), error => {
      assert.match(error.message, /Pruna source upload/i)
      assert.equal(/pass-through route/i.test(error.message), hint)
      assert.match(error.message, expected)
      assert.doesNotMatch(error.message, /fixture-secret/)
      return true
    })
    assert.deepEqual(calls, ['https://gateway.invalid/pruna/v1/files'])
  }
  await assert.rejects(providers.generateProviderImage(job('pruna'), prunaCredentials(), new AbortController().signal, async () => {}, async () => response({ detail }, 422)), error => {
    assert.match(error.message, /Field required/)
    assert.doesNotMatch(error.message, /source upload|pass-through route/i)
    return true
  })
})

test('NanoGPT video persists request IDs, polls, and downloads a validated video', async () => {
  const video = new Blob([new Uint8Array([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109])], { type: 'video/mp4' })
  const submitted = [], calls = []
  const result = await providers.generateProviderImage(job('nanogpt', { model: 'pruna-ai/p-video/text-to-video', task: 'text-to-video', video: { resolution: '720p', duration: 5, aspectRatio: '16:9' } }), 'key', new AbortController().signal, async (id) => submitted.push(id), async (url, init) => {
    calls.push({ url, init })
    if (url.endsWith('/api/generate-video')) { const body = JSON.parse(init.body); assert.equal(body.duration, '5'); return response({ requestId: 'video-request' }, 202) }
    if (url.includes('/api/video/status')) return response({ status: 'completed', url: 'https://cdn.example/video.mp4' })
    assert.equal(init.headers['x-api-key'], 'key'); return new Response(video)
  }, async () => {})
  assert.deepEqual(submitted, ['video-request'])
  assert.equal(result.kind, 'video')
  assert.equal(result.image.type, 'video/mp4')
  assert.equal(calls.length, 3)
})

test('Pruna submits an aspect ratio, persists async predictions, and decodes output arrays', async () => {
  for (const resume of [false, true]) {
    const calls = [], submitted = []
    const result = await providers.generateProviderImage(job('pruna', resume ? { providerJobId: 'existing-id' } : {}), prunaCredentials('pruna-key'), new AbortController().signal, async (id) => submitted.push(id), async (url, init) => {
      calls.push({ url, init })
      assert.match(url, /^https:\/\/gateway\.invalid\/pruna\/v1\//)
      assert.equal(init.headers.Authorization, 'Bearer pruna-key')
      if (init.method === 'POST') {
        assert.equal(init.headers['x-pass-model'], 'p-image'); assert.equal(Object.keys(init.headers).some((name) => name.toLowerCase() === 'try-sync'), false)
        assert.deepEqual(JSON.parse(init.body), { input: { prompt: 'A gate', aspect_ratio: '1:1' } })
        return response({ id: 'existing-id' })
      }
      if (url.includes('/status/')) { if (!resume) assert.deepEqual(submitted, ['existing-id']); return response({ status: 'complete', output: ['/v1/predictions/delivery/existing-id'] }) }
      assert.equal(init.headers.Authorization, 'Bearer pruna-key'); assert.equal(init.redirect, 'error')
      return new Response(png)
    })
    assert.equal(calls.filter((c) => c.init.method === 'POST').length, resume ? 0 : 1)
    assert.equal(result.image.size, png.size)
    assert.equal(result.cost, 0.005)
  }
})

test('Pruna catalog ratios resolve, appear in model instructions, and reach the provider unchanged', async () => {
  for (const model of s.prunaImageModels.filter(model => model.sizeMode === 'aspect_ratio')) {
    const favorite = s.imageFavorite(model, [])
    const settings = { keys: {}, favorites: [favorite], defaultAlias: favorite.alias }
    for (const [index, ratio] of model.ratios.entries()) {
      const size = model.sizes[index]
      assert.equal(s.imageRatio(size, model), ratio, `${model.id}/${size.value} label`)
      const spec = s.resolveImageSpec('A gate', favorite.alias, undefined, ratio, settings, model.tasks[0], model.tasks[0] === 'image-to-image' ? [{ id: 'source', mime: 'image/png', data: png, width: 1, height: 1 }] : [])
      assert.equal(spec.size.value, size.value)
      assert.ok(s.imageModelInstructions(settings).includes(`"ratio":"${ratio}"`))
      await providers.generateProviderImage({ ...spec, id: 'ratio-test', status: 'running', createdAt: 1 }, prunaCredentials(), new AbortController().signal, async () => {}, async (url, init) => {
        if (url.endsWith('/v1/files')) return response({ urls: { get: '/v1/files/uploaded' } })
        if (url.endsWith('/v1/predictions')) {
          assert.equal(JSON.parse(init.body).input.aspect_ratio, ratio, `${model.id} request`)
          return response({ status: 'complete', generation_url: '/v1/predictions/delivery/ratio-test' })
        }
        return new Response(png)
      })
    }
  }
  // Other providers use the actual pixel ratio, not Pruna's nominal presets.
  assert.equal(s.imageRatio(s.imageSize('1344x768')), '7:4')
})

test('Pruna submits dimensions for Z-Image Turbo and decodes synchronous generation URL arrays', async () => {
  const calls = []
  const result = await providers.generateProviderImage(job('pruna', { model: 'z-image-turbo', size: s.imageSize('1344x768') }), prunaCredentials('pruna-key'), new AbortController().signal, async () => assert.fail('A synchronous result has no prediction to persist.'), async (url, init) => {
    calls.push({ url, init })
    assert.match(url, /^https:\/\/gateway\.invalid\/pruna\/v1\//)
    assert.equal(init.headers.Authorization, 'Bearer pruna-key')
    if (init.method === 'POST') {
      assert.deepEqual(JSON.parse(init.body), { input: { prompt: 'A gate', width: 1344, height: 768 } })
      return response({ status: 'success', generation_url: ['/v1/predictions/delivery/sync-id'] })
    }
    return new Response(png)
  })
  assert.equal(calls.length, 2)
  assert.equal(result.cost, 0.005)
})

test('Pruna uses the model pass-through header while the gateway keeps virtual credentials out of upstream requests', async () => {
  const requests = [], submitted = []
  const result = await providers.generateProviderImage(job('pruna'), prunaCredentials('sk-gateway-fixture'), new AbortController().signal, async id => submitted.push(id), async (url, init) => {
    const incoming = new Headers(init.headers)
    assert.equal(incoming.get('authorization'), 'Bearer sk-gateway-fixture', 'The browser authenticates to LiteLLM')
    assert.equal(incoming.has('apikey'), false, 'The provider key is never sent by the browser')
    assert.equal(incoming.has('model'), false, 'The model does not depend on forwarding ordinary browser headers')
    // Model LiteLLM forward_headers:false: only server headers and stripped x-pass-* headers go upstream.
    const upstream = new Headers({ apikey: 'pru-server-fixture' })
    for (const [name, value] of incoming) if (name.startsWith('x-pass-')) upstream.set(name.slice(7), value)
    assert.equal(upstream.has('authorization'), false, 'Pruna never receives the LiteLLM bearer token')
    requests.push(url)
    if (init.method === 'POST') {
      assert.equal(upstream.get('model'), 'p-image', 'LiteLLM forwards x-pass-model as the Pruna model header')
      return response({ id: 'header-test-prediction' })
    }
    assert.equal(upstream.has('model'), false, 'Polling and delivery do not require a model header')
    if (url.includes('/status/')) return response({ status: 'complete', output: ['/v1/predictions/delivery/header-test-prediction'] })
    return new Response(png)
  })
  assert.deepEqual(submitted, ['header-test-prediction'])
  assert.equal(requests.length, 3)
  assert.equal(result.image.size, png.size)
})

test('Pruna requires a configured LiteLLM gateway URL', async () => {
  let calls = 0
  await assert.rejects(providers.generateProviderImage(job('pruna'), { key: 'key', gatewayUrl: '' }, new AbortController().signal, async () => {}, async () => { calls++; return response({}) }), /Configure the LiteLLM base URL/)
  assert.equal(calls, 0)
})

test('Pruna rejects unknown models and reports detail errors without leaking keys', async () => {
  let calls = 0
  await assert.rejects(providers.generateProviderImage(job('pruna', { model: 'unknown' }), prunaCredentials(), new AbortController().signal, async () => {}, async () => { calls++; return response({}) }), /Unsupported Pruna/)
  assert.equal(calls, 0)
  await assert.rejects(providers.generateProviderImage(job('pruna'), prunaCredentials('secret'), new AbortController().signal, async () => {}, async () => response({ detail: 'Bad secret' }, 400)), (error) => error.message.includes('Bad [redacted]') && !error.message.includes('secret'))
})

test('delivery rejects unsafe authenticated URLs and errors redact keys', async () => {
  let calls = 0
  await assert.rejects(providers.generateProviderImage(job('pruna', { providerJobId: 'id' }), prunaCredentials('secret'), new AbortController().signal, async () => {}, async () => { calls++; return response({ status: 'succeeded', generation_url: 'https://unrelated.example/steal' }) }), /unexpected delivery/)
  assert.equal(calls, 1)
  await assert.rejects(providers.generateProviderImage(job('openai'), 'secret', new AbortController().signal, async () => {}, async () => response({ error: { message: 'Invalid key secret' } }, 401)), (e) => !e.message.includes('secret') && e.message.includes('redacted'))
})

test('v2 backups retain kept originals and chat references, omit active jobs, import safely, and read v1', async () => {
  await clearJobs()
  const f = await fixture()
  await store.setImageProposal(f.message.id, f.proposal.id, 'accepted')
  const q = await enqueue(f)
  await runImageQueue('openai', deps)
  await store.decideImageJob(q.id, true)
  await enqueue(f, 'Still queued')
  const data = await p.readBookArchive(f.book.id)
  assert.equal(data.imageJobs.length, 1)
  assert.equal(data.galleryImages.length, 1)
  assert.match((await store.listImageJobs()).find(job => job.id === q.id).localConnectionFingerprint, /^sha256:[a-f0-9]{64}$/)
  assert.equal(data.imageJobs[0].localConnectionFingerprint, undefined)
  assert.doesNotMatch(JSON.stringify(data.imageJobs), /localConnectionFingerprint|test-key/)
  const decoded = await archive.decodeBookArchive(archive.encodeBookArchive(data))
  const copied = archive.copyBookArchive(decoded)
  await p.writeBookArchive(copied.data)
  assert.notEqual(copied.data.galleryImages[0].id, decoded.galleryImages[0].id)
  assert.equal(copied.data.imageJobs[0].assetId, copied.data.galleryImages[0].id)
  assert.equal(decoded.imageJobs[0].localConnectionFingerprint, undefined)
  assert.equal(copied.data.imageJobs[0].localConnectionFingerprint, undefined)
  assert.equal(copied.data.entities.find((e) => e.id === copied.data.imageJobs[0].messageId).imageGenerations[0].status, 'stale')
  assert.equal(copied.data.imageJobs[0].proposalId, copied.data.entities.find((e) => e.id === copied.data.imageJobs[0].messageId).imageGenerations[0].id)
  assert.deepEqual(await copied.data.galleryImages[0].image.arrayBuffer(), await png.arrayBuffer())
  const plain = { format: 'arc-book', version: 1, ...data, galleryImages: undefined, imageJobs: undefined }
  const manifest = new TextEncoder().encode(JSON.stringify(plain)), header = new Uint8Array(12)
  header.set(new TextEncoder().encode('ARCBK001')); new DataView(header.buffer).setUint32(8, manifest.length)
  const old = await archive.decodeBookArchive(new Blob([header, manifest]))
  assert.equal(old.entities.find((e) => e.id === f.book.id).title, f.book.title)
  assert.deepEqual(old.galleryImages, [])
})

test('kept NanoGPT images retain the requested ratio in backups without fabricated dimensions', async t => {
  await clearJobs()
  const original = configure()
  t.after(() => { s.saveImageSettings(original); saveSelectedMedia(original) })
  const [model] = providers.normalizeNanoImageModels({ data: [{
    id: 'krea-v2-medium-turbo/text-to-image', capabilities: { image_generation: true, image_to_image: true },
    supported_parameters: { resolutions: ['2.35:1'] },
  }] })
  const favorite = s.imageFavorite(model, [])
  saveSelectedMedia(s.saveImageSettings({ keys: { nanogpt: 'test-key' }, favorites: [favorite], defaultAlias: favorite.alias }))
  const { book } = await p.createBook(initialAiSettings, 'NanoGPT backup')
  const spec = s.resolveImageSpec('Gate', favorite.alias, '2.35:1', undefined, await loadBookImageSettings(book.id))
  const queued = await store.enqueueImageJob(spec, { bookId: book.id })
  await runImageQueue('nanogpt', deps)
  await store.decideImageJob(queued.id, true)
  const data = await p.readBookArchive(book.id)
  const decoded = await archive.decodeBookArchive(archive.encodeBookArchive(data))
  assert.deepEqual(decoded.imageJobs[0].size, { value: '2.35:1', kind: 'ratio' })
  data.imageJobs[0].provider = 'openai'
  await assert.rejects(archive.decodeBookArchive(archive.encodeBookArchive(data)))
})

test('v3 backups round-trip kept video media and exclude frozen source blobs', async () => {
  await clearJobs()
  const f = await fixture()
  await store.setImageProposal(f.message.id, f.proposal.id, 'accepted')
  const queued = await enqueue(f)
  await runImageQueue('openai', deps)
  await store.decideImageJob(queued.id, true)
  const data = await p.readBookArchive(f.book.id)
  const video = new Blob([new Uint8Array([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109])], { type: 'video/mp4' })
  data.galleryImages[0] = { ...data.galleryImages[0], kind: 'video', task: 'text-to-video', image: video, mediaDurationMs: 5000 }
  data.imageJobs[0] = { ...data.imageJobs[0], task: 'text-to-video', sources: [{ id: 'private-source', data: png, mime: 'image/png', width: 1, height: 1 }] }
  const encoded = archive.encodeBookArchive(data)
  const decoded = await archive.decodeBookArchive(encoded)
  assert.equal(decoded.galleryImages[0].kind, 'video')
  assert.equal(decoded.galleryImages[0].image.type, 'video/mp4')
  assert.equal(decoded.imageJobs[0].sources, undefined)
})

test('chat forks share kept attachments without cloning queued requests or reauthorizing proposals', async () => {
  await clearJobs()
  const f = await fixture()
  await store.setImageProposal(f.message.id, f.proposal.id, 'accepted')
  const kept = await enqueue(f)
  await runImageQueue('openai', deps)
  await store.decideImageJob(kept.id, true)
  await enqueue(f, 'Do not fork this queued request')
  const fork = await chat.forkChat(f.conversation, f.message.order)
  const messages = await chat.listChatMessages(f.book.id, fork.id)
  const jobs = (await store.listImageJobs()).filter((j) => j.chatId === fork.id)
  assert.equal(jobs.length, 1)
  assert.equal(jobs[0].status, 'completed')
  assert.equal(jobs[0].messageId, messages[0].id)
  assert.equal(messages[0].imageGenerations[0].status, 'stale')
  assert.equal((await store.listGalleryImages(f.book.id)).length, 1)
  await chat.deleteChat(f.conversation.id)
  assert.ok(await store.getGalleryImage(jobs[0].assetId))
  await store.deleteGalleryImage(jobs[0].assetId)
  assert.equal((await store.listImageJobs()).find((j) => j.id === jobs[0].id).decision, 'discarded')
})


test('OpenAI favorites default to low, migrate older settings, and validate saved choices', () => {
  const settings = configure()
  assert.equal(settings.favorites[0].quality, 'low')
  assert.equal(settings.favorites[0].moderation, 'low')
  assert.equal(settings.favorites[1].quality, undefined)
  assert.equal(settings.favorites[1].moderation, undefined)
  delete settings.favorites[0].quality
  delete settings.favorites[0].moderation
  localStorage.setItem(s.IMAGE_SETTINGS_KEY, JSON.stringify(settings))
  const loaded = s.loadImageSettings()
  assert.equal(loaded.favorites[0].quality, 'low')
  assert.equal(loaded.favorites[0].moderation, 'low')
  loaded.favorites[0].quality = 'high'
  loaded.favorites[0].moderation = 'auto'
  s.saveImageSettings(loaded)
  assert.equal(s.loadImageSettings().favorites[0].quality, 'high')
  assert.equal(s.loadImageSettings().favorites[0].moderation, 'auto')
  loaded.favorites[0].quality = 'invalid'
  assert.throws(() => s.saveImageSettings(loaded), /quality/)
  loaded.favorites[0].quality = 'medium'
  loaded.favorites[0].moderation = 'invalid'
  assert.throws(() => s.saveImageSettings(loaded), /moderation/)
  configure()
})

test('queued OpenAI requests keep saved choices after favorites change, including API submission', async () => {
  await clearJobs()
  const settings = configure()
  settings.favorites[0].quality = 'high'
  settings.favorites[0].moderation = 'auto'
  s.saveImageSettings(settings)
  saveSelectedMedia(settings)
  const queued = await enqueue(undefined)
  configure() // Later favorite changes must not alter the queued request.
  const [saved] = await store.listImageJobs()
  assert.equal(saved.id, queued.id)
  assert.equal(saved.quality, 'high')
  assert.equal(saved.moderation, 'auto')
  const bodies = []
  await runImageQueue('openai', { ...deps, generate: (j, key, signal, onSubmitted) => providers.generateProviderImage(j, key, signal, onSubmitted, async (_, init) => {
    bodies.push(JSON.parse(init.body))
    return response({ data: [{ b64_json: png64 }] })
  }) })
  assert.equal(bodies.length, 1)
  assert.equal(bodies[0].quality, 'high')
  assert.equal(bodies[0].moderation, 'auto')
  assert.equal(s.resolveImageSpec('Next image').quality, 'low')
})

test('OpenAI adapter supports every quality choice and defaults legacy jobs to low', async () => {
  for (const quality of [undefined, 'low', 'medium', 'high', 'auto']) {
    const moderation = quality === undefined ? undefined : 'auto'
    await providers.generateProviderImage(job('openai', { quality, moderation }), 'key', new AbortController().signal, async () => {}, async (_, init) => {
      const body = JSON.parse(init.body)
      assert.equal(body.quality, quality ?? 'low')
      assert.equal(body.moderation, moderation ?? 'low')
      return response({ data: [{ b64_json: png64 }] })
    })
  }
})


test('clearing queue preserves kept chat images, discards unkept bytes, and stops late completions', async () => {
  await clearJobs()
  const f = await fixture()
  await store.setImageProposal(f.message.id, f.proposal.id, 'accepted')
  const kept = await enqueue(f), unwanted = await enqueue(f)
  await runImageQueue('openai', deps)
  await store.decideImageJob(kept.id, true)
  const completed = await store.listImageJobs()
  const keptAsset = completed.find((j) => j.id === kept.id).assetId
  const unwantedAsset = completed.find((j) => j.id === unwanted.id).assetId
  const running = await enqueue(undefined)
  const claimed = await store.claimImageJob('openai', 'clear-test')
  const queued = await enqueue(undefined, 'Pending Pruna', 'fast')
  const ids = (await store.listImageJobs()).map((j) => j.id)
  const newer = await enqueue(undefined, 'Added after clear was requested')
  await store.clearImageQueue(ids)
  await store.completeImageJob(claimed, output)
  assert.equal(await store.patchOwnedImageJob(running.id, 'clear-test', { status: 'failed' }), false)
  const jobs = await store.listImageJobs()
  assert.ok(jobs.filter((j) => ids.includes(j.id)).every((j) => j.hiddenInQueue))
  assert.equal(jobs.find((j) => j.id === running.id).status, 'cancelled')
  assert.equal(jobs.find((j) => j.id === queued.id).status, 'cancelled')
  assert.equal(jobs.find((j) => j.id === newer.id).status, 'queued')
  assert.equal(jobs.find((j) => j.id === newer.id).hiddenInQueue, undefined)
  assert.equal(jobs.find((j) => j.id === kept.id).messageId, f.message.id)
  assert.equal(jobs.find((j) => j.id === kept.id).hiddenInChat, undefined)
  assert.equal(jobs.find((j) => j.id === kept.id).assetId, keptAsset)
  assert.equal((await store.getGalleryImage(keptAsset)).kept, true)
  assert.equal(await store.getGalleryImage(unwantedAsset), undefined)
  assert.equal(jobs.find((j) => j.id === unwanted.id).decision, 'discarded')
  assert.equal((await (await p.database()).table('galleryImages').count()), 1)
  await store.clearImageQueue([...ids, 'missing-id']) // Repeat is harmless.
  assert.equal((await store.getGalleryImage(keptAsset)).kept, true)
})

test('removing a failed job leaves others alone; retrying a cleared Pruna job makes it visible', async () => {
  await clearJobs(); configure()
  const failed = await enqueue(undefined), pruna = await enqueue(undefined, 'Pruna', 'fast')
  await runImageQueue('openai', { ...deps, generate: async () => { throw new Error('Generation rejected') } })
  await store.clearImageQueue([failed.id])
  let jobs = await store.listImageJobs()
  assert.equal(jobs.find((j) => j.id === failed.id).hiddenInQueue, true)
  assert.equal(jobs.find((j) => j.id === pruna.id).hiddenInQueue, undefined)
  await store.claimImageJob('pruna', 'pruna-worker')
  await store.patchOwnedImageJob(pruna.id, 'pruna-worker', { providerJobId: 'existing-prediction', localConnectionFingerprint: await imageConnectionFingerprint('pruna', captureImageCredentials('pruna')) })
  await store.clearImageQueue([pruna.id])
  await store.retryImageJob(pruna.id)
  jobs = await store.listImageJobs()
  assert.equal(jobs.find((j) => j.id === pruna.id).hiddenInQueue, false)
  assert.equal(jobs.find((j) => j.id === pruna.id).status, 'queued')
  assert.equal(jobs.find((j) => j.id === pruna.id).providerJobId, 'existing-prediction')
})

test('chat media drafts persist without jobs, and a repeated submission queues once', async () => {
  const f = await fixture()
  const draft = { prompt: 'Saved draft', alias: 'portrait', size: '1024x1024', task: 'text-to-image', sources: [] }
  await store.saveImageProposalDraft(f.origin, draft)
  assert.equal((await p.getEntity(f.message.id)).imageGenerations[0].draft.prompt, 'Saved draft')
  assert.equal((await store.listImageJobs()).filter(job => job.messageId === f.message.id).length, 0)
  await assert.rejects(() => store.saveImageProposalDraft({ ...f.origin, bookId: 'unrelated-book' }, draft), /original chat/)
  await store.setImageProposal(f.message.id, f.proposal.id, 'accepted', draft)
  const spec = s.resolveImageSpec(draft.prompt, draft.alias, draft.size)
  const origin = { ...f.origin, submissionId: crypto.randomUUID() }
  const [first, second] = await Promise.all([store.enqueueImageJob(spec, origin), store.enqueueImageJob(spec, origin)])
  assert.equal(first.id, second.id)
  assert.equal((await store.listImageJobs()).filter(job => job.messageId === f.message.id).length, 1)
})

async function waitForQueue(predicate) {
  for (let i = 0; i < 100 && !predicate(); i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.ok(predicate(), 'Queue did not reach the expected state')
}

test('idle discovery never scans the job store, including hidden history', async t => {
  await clearJobs()
  const jobs = (await p.database()).table('imageJobs')
  const completed = job('openai', { status: 'completed' })
  const history = Array.from({ length: 64 }, (_, i) => ({
    ...completed, id: 'history-' + i, hiddenInQueue: i % 2 === 0,
  }))
  for (const status of ['failed', 'interrupted', 'cancelled', 'awaiting-confirmation']) {
    history.push(job('openai', { id: status, status }))
  }
  await jobs.bulkAdd(history)
  // A filter can return zero rows while still walking every record.
  let scans = 0
  for (const method of ['getAll', 'openCursor']) {
    const original = IDBObjectStore.prototype[method]
    t.mock.method(IDBObjectStore.prototype, method, function (...args) {
      if (this.name === 'imageJobs') scans++
      return original.apply(this, args)
    })
  }
  assert.equal((await store.listActiveImageJobs()).length, 0)
  assert.equal(scans, 0)
  assert.equal(await jobs.count(), history.length)
})

test('scheduler reads only active jobs and discovers a provider with only running work', async t => {
  await clearJobs()
  const jobs = (await p.database()).table('imageJobs')
  await jobs.bulkAdd([
    job('openai', { id: 'past', status: 'completed' }),
    job('openai', { id: 'running' }),
    job('pruna', { id: 'queued', status: 'queued', hiddenInQueue: true }),
  ])
  const reads = []
  const observe = row => { reads.push(row.id); return row }
  jobs.hook('reading', observe)
  t.after(() => jobs.hook('reading').unsubscribe(observe))
  // Simulate another tab holding both locks. Discovery must not claim or submit.
  const requested = []
  t.mock.method(navigator.locks, 'request', async (name, options, run) => {
    requested.push(name)
    return run(null)
  })
  const stop = startImageQueue()
  t.after(stop)
  await waitForQueue(() => requested.length >= 2)
  assert.deepEqual(requested.sort(), ['arc-image-queue-openai', 'arc-image-queue-pruna'])
  assert.deepEqual(reads.sort(), ['queued', 'running'])
})

test('competing workers respect a shared three-job cap, drain queued work, and isolate cancellations', async () => {
  await clearJobs(); configure()
  const queued = []
  for (let i = 0; i < 6; i++) queued.push(await enqueue(undefined, `Parallel ${i}`))
  const providerPeer = await enqueue(undefined, 'Other provider', 'fast')
  const starts = [], releases = new Map()
  let openaiActive = 0, peak = 0
  const adapter = { ...deps, generate: async job => {
    starts.push(job)
    if (job.provider === 'openai') peak = Math.max(peak, ++openaiActive)
    await new Promise(resolve => releases.set(job.id, resolve))
    if (job.provider === 'openai') openaiActive--
    return { image: png }
  } }
  const workers = [runImageQueue('openai', adapter), runImageQueue('openai', adapter), runImageQueue('pruna', adapter)]
  try {
    await waitForQueue(() => starts.length === 4)
    assert.equal(peak, 3)
    assert.equal((await store.listImageJobs()).filter(job => job.provider === 'openai' && job.status === 'running').length, 3)
    assert.ok(starts.some(job => job.id === providerPeer.id))
    const cancelled = starts.find(job => job.provider === 'openai')
    await store.cancelImageJob(cancelled.id)
    releases.get(cancelled.id)()
    await waitForQueue(() => starts.length === 5)
    assert.equal((await store.listImageJobs()).find(job => job.id === cancelled.id).assetId, undefined)
    while (starts.length < 7) {
      const count = starts.length
      releases.forEach(resolve => resolve())
      await waitForQueue(() => starts.length > count)
    }
    releases.forEach(resolve => resolve())
    await Promise.all(workers)
    assert.equal(peak, 3)
    assert.equal(new Set(starts.map(job => job.id)).size, 7)
    const jobs = await store.listImageJobs()
    assert.equal(jobs.filter(job => job.status === 'completed').length, 6)
    assert.equal(jobs.find(job => job.id === cancelled.id).status, 'cancelled')
  } finally {
    // No queued work should outlive a failed assertion.
    for (const job of await store.listImageJobs()) if (job.status === 'queued') await store.cancelImageJob(job.id)
    releases.forEach(resolve => resolve())
    await Promise.all(workers)
  }
})

test('new jobs fill spare slots before an earlier generation completes', async () => {
  await clearJobs(); configure()
  await enqueue(undefined, 'Slow first')
  const starts = [], releases = new Map()
  const work = runImageQueue('openai', { ...deps, generate: async job => {
    starts.push(job.prompt)
    await new Promise(resolve => releases.set(job.id, resolve))
    return { image: png }
  } })
  try {
    await waitForQueue(() => starts.length === 1)
    await enqueue(undefined, 'New second')
    await enqueue(undefined, 'New third')
    await waitForQueue(() => starts.length === 3)
    assert.equal(starts[0], 'Slow first')
    assert.deepEqual(starts.slice(1).sort(), ['New second', 'New third'])
  } finally {
    releases.forEach(resolve => resolve())
    await work
  }
})

test('Generate atomically approves the draft, freezes each click, and leaves invalid proposals unapproved', async () => {
  await clearJobs()
  const f = await fixture()
  const draft = { prompt: 'Approved with Generate', alias: 'portrait', size: '1024x1024' }
  await assert.rejects(store.enqueueImageProposal({ ...draft, alias: 'missing' }, f.origin), /favorite/)
  assert.equal((await p.getEntity(f.message.id)).imageGenerations[0].status, 'proposed')
  assert.equal((await store.listImageJobs()).length, 0)
  await assert.rejects(store.enqueueImageProposal(draft, { ...f.origin, chatId: 'wrong-chat' }), /Accept/)
  const job = await store.enqueueImageProposal(draft, { ...f.origin, submissionId: 'one-click' })
  assert.equal((await p.getEntity(f.message.id)).imageGenerations[0].status, 'accepted')
  assert.equal(job.prompt, draft.prompt)
  const duplicate = await store.enqueueImageProposal({ ...draft, prompt: 'Duplicate replay' }, { ...f.origin, submissionId: 'one-click' })
  assert.equal(duplicate.id, job.id)
  assert.equal((await p.getEntity(f.message.id)).imageGenerations[0].draft.prompt, draft.prompt)
  const next = await store.enqueueImageProposal({ ...draft, prompt: 'Another click' }, f.origin)
  assert.notEqual(next.id, job.id)
  assert.equal((await store.listImageJobs()).find(item => item.id === job.id).prompt, draft.prompt)
})

test('failed queue persistence rolls back approval and rejected proposals cannot generate', async () => {
  await clearJobs()
  const f = await fixture()
  const draft = { prompt: 'Atomic save', alias: 'portrait', size: '1024x1024' }
  const db = await p.database()
  const fail = () => { throw new Error('Simulated queue write failure') }
  db.table('imageJobs').hook('creating', fail)
  try { await assert.rejects(store.enqueueImageProposal(draft, f.origin), /Simulated queue write failure/) }
  finally { db.table('imageJobs').hook('creating').unsubscribe(fail) }
  assert.equal((await p.getEntity(f.message.id)).imageGenerations[0].status, 'proposed')
  assert.equal((await store.listImageJobs()).length, 0)
  await store.setImageProposal(f.message.id, f.proposal.id, 'rejected')
  await assert.rejects(store.enqueueImageProposal(draft, f.origin), /Accept/)
  assert.equal((await store.listImageJobs()).length, 0)
})


test('Pruna network failures explain browser CORS without leaking keys or resubmitting', async () => {
  for (const stage of ['submit', 'status', 'delivery']) {
    let submissions = 0
    const submitted = []
    await assert.rejects(providers.generateProviderImage(job('pruna'), prunaCredentials('secret'), new AbortController().signal, async (id) => submitted.push(id), async (url, init) => {
      if (init.method === 'POST') {
        submissions++
        if (stage === 'submit') throw new TypeError('Failed to fetch secret')
        return response({ id: 'saved-id' })
      }
      if (url.includes('/status/') && stage !== 'status') return response({ status: 'succeeded', generation_url: '/v1/predictions/delivery/saved-id' })
      throw new TypeError('Failed to fetch secret')
    }), (error) => error.message.includes('CORS') && !error.message.includes('secret'))
    assert.equal(submissions, 1)
    assert.deepEqual(submitted, stage === 'submit' ? [] : ['saved-id'])
  }
})

test('Pruna cancellation stays an abort instead of a CORS error', async () => {
  const controller = new AbortController()
  await assert.rejects(providers.generateProviderImage(job('pruna'), prunaCredentials(), controller.signal, async () => {}, async () => {
    controller.abort()
    throw new TypeError('Failed to fetch')
  }), { name: 'AbortError' })
})
