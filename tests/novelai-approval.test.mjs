import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const ai = await import('../src/shared/ai/ai-settings.ts')
const profiles = await import('../src/features/settings/settings-profiles.ts')
const { imageFavorite, resolveImageSpec, resolveImageKey } = await import('../src/features/images/image-settings.ts')
const { novelAiImageModels } = await import('../src/features/images/novelai-image.ts')
const { NOVELAI_ANLAS_PERMISSION } = await import('../src/features/images/novelai-usage.ts')
const { imageConnectionFingerprint } = await import('../src/features/images/image-connection.ts')
const { generateProviderImage } = await import('../src/features/images/image-providers.ts')
const { runImageQueue } = await import('../src/features/images/image-queue.ts')
const store = await import('../src/features/images/image-store.ts')
const chats = await import('../src/features/chat/chat-service.ts')
const { queueRequestedImage } = await import('../src/features/chat/chat-direct-images.ts')

const token = 'SIMULATED_TOKEN'
const fingerprint = await imageConnectionFingerprint('novelai', token)
const model = imageFavorite(novelAiImageModels[0], [])
const library = profiles.loadSettingsProfiles()
profiles.saveSettingsProfile({ ...library.profiles.find(item => item.id === library.defaults.image),
  media: { favorites: [model], defaultAlias: model.alias } })
const settings = profiles.resolveProfileMediaSettings()
const spec = { ...resolveImageSpec('Ships', model.alias, '832x1216', undefined, settings),
  novelaiNegativePrompt: 'haze', seedOverride: 0, novelaiSampling: { steps: 19, scale: 0 },
  novelaiCharacters: [{ positive: 'sailor', negative: 'hat', center: { x: 0.1, y: 0.5 } }] }
const jobs = db.table('imageJobs')
const connect = apiKey => ai.saveAiSettings({ ...ai.initialAiSettings, provider: 'novelai', apiKey })
beforeEach(async t => {
  t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected network request') })
  await jobs.clear()
  localStorage.removeItem(NOVELAI_ANLAS_PERMISSION)
  connect(token)
})

// Exercise the production adapter, including the separate allowance GET.
// Count only generation POSTs. A worker swallows errors, so assert outside it.
const success = () => Response.json({ images: [{ image: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6AAAAAElFTkSuQmCC' }] })
function provider({ post = success, checking } = {}) {
  const posts = [], reads = []
  const deps = {
    key: async () => resolveImageKey('novelai'), generate: generateProviderImage,
    prepare: async output => ({ ...output, thumbnail: output.image, width: 1, height: 1 }),
    fetcher: async (url, init) => {
      if (init.method === 'GET') {
        reads.push(url)
        await checking?.()
        return Response.json({ active: true, tier: 3 })
      }
      posts.push({ url, method: init.method, request: JSON.parse(init.body) })
      return post()
    },
  }
  return { posts, reads, run: () => runImageQueue('novelai', deps) }
}

async function proposal(t) {
  const { book: owner } = await book(t)
  const chat = await chats.createChat(owner.id)
  const user = await chats.createChatMessage(chat, 'user', 'Draw an image of the harbor')
  const input = { chat, userMessageId: user.id, userText: user.content, responseId: 'answer', roundNumber: 1,
    prompt: 'Harbor', mediaSettings: settings }
  const request = callId => queueRequestedImage({ ...input, callId })
  const [a, b] = await Promise.all([request('one'), request('two')])
  assert.ok(a.proposalId && a.proposalId === b.proposalId && a.reused !== b.reused)
  assert.equal((await p.getEntity(user.id)).directImageClaim.proposalId, a.proposalId)
  const message = await p.getEntity(a.messageId)
  assert.equal(message.imageGenerations[0].status, 'proposed')
  assert.equal(await jobs.count(), 0)
  const origin = { bookId: owner.id, chatId: chat.id, messageId: message.id, proposalId: a.proposalId }
  const draft = { prompt: 'Harbor at dusk', alias: model.alias, size: model.defaultSize }
  return { origin, draft, request, approve: () => store.enqueueImageProposal(draft, { ...origin, submissionId: crypto.randomUUID() }, settings) }
}

test('direct tools share one editable claim and concurrent Generate actions consume it once', async t => {
  const { origin, draft, request, approve } = await proposal(t)
  const api = provider()
  await store.saveImageProposalDraft(origin, draft)
  await api.run()
  assert.equal(api.posts.length, 0)
  const actions = await Promise.allSettled([approve(), approve()])
  assert.equal(actions.filter(x => x.status === 'fulfilled').length, 1)
  await Promise.all([api.run(), api.run()])
  assert.equal(api.posts.length, 1)
  assert.equal(api.posts[0].request.input, draft.prompt)
  assert.equal((await jobs.toArray())[0].status, 'completed')
  await store.clearImageQueue(await jobs.toCollection().primaryKeys())
  assert.equal((await request('after-reload')).reused, true)
  await assert.rejects(approve())
  await api.run()
  assert.equal(api.posts.length, 1)
})

test('rejected proposal and failed approval write cannot create a generation', async t => {
  const { origin, approve, request } = await proposal(t)
  const fail = () => { throw new DOMException('Full', 'QuotaExceededError') }
  jobs.hook('creating', fail)
  try { await assert.rejects(approve()) } finally { jobs.hook('creating').unsubscribe(fail) }
  assert.equal((await p.getEntity(origin.messageId)).imageGenerations[0].status, 'proposed')
  await store.setImageProposal(origin.messageId, origin.proposalId, 'rejected')
  await assert.rejects(approve())
  assert.equal((await request('repeat')).reused, true)
  const api = provider()
  await api.run()
  assert.equal(api.posts.length, 0)
})

test('double taps and simultaneous workers keep one standalone submission and one running slot', async () => {
  const origin = { novelAiReview: { fingerprint, allowed: false } }
  const actions = await Promise.allSettled([store.enqueueImageJob(spec, origin), store.enqueueImageJob(spec, origin)])
  assert.equal(actions.filter(x => x.status === 'fulfilled').length, 1)
  await store.enqueueImageJob({ ...spec, prompt: 'Different' }, origin)
  let peak = 0
  const api = provider({ post: async () => {
    peak = Math.max(peak, await jobs.where('status').equals('running').count())
    return success()
  } })
  await store.recoverImageJobs('novelai')
  await Promise.all([api.run(), api.run()])
  assert.equal(peak, 1)
  assert.equal(api.posts.length, 2)
  assert.equal(new Set(api.posts.map(row => row.request.input)).size, 2)
})

test('abandoned approvals, legacy jobs and interrupted POSTs never auto-submit', async () => {
  const queued = await store.enqueueImageJob(spec)
  await jobs.update(queued.id, { owner: 'closed-page', heartbeat: 1 })
  for (const [id, status, novelAiSubmitted] of [
    ['old-queued', 'queued', undefined], ['preflight', 'running', false],
    ['legacy', 'running', undefined], ['sent', 'running', true], ['replayed', 'queued', true],
  ]) await jobs.add({ ...queued, id, status, owner: undefined, novelAiSubmitted, localAnlasAuthorization: true })
  const api = provider()
  await store.recoverImageJobs('novelai')
  await api.run()
  assert.equal(api.posts.length, 0)
  for (const id of [queued.id, 'old-queued', 'preflight']) assert.equal((await jobs.get(id)).status, 'awaiting-confirmation')
  for (const id of ['legacy', 'sent', 'replayed']) {
    const job = await jobs.get(id)
    assert.equal(job.status, 'interrupted')
    assert.equal(job.novelAiSubmitted, true)
    assert.equal(job.localAnlasAuthorization, undefined)
  }
  await assert.rejects(store.retryImageJob(queued.id), /Review/)
  await store.retryImageJob(queued.id, { job: await jobs.get(queued.id), allowed: false })
  await api.run()
  assert.equal(api.posts.length, 1)
})

for (const reason of ['cancel', 'book', 'chat', 'token', 'quota']) {
  test('no POST when ' + reason + ' changes during the allowance check', async t => {
    const { approve, origin } = await proposal(t)
    const job = await approve()
    const fail = patch => { if (patch.novelAiSubmitted) throw new DOMException('Full', 'QuotaExceededError') }
    const api = provider({ checking: async () => {
      if (reason === 'cancel') await store.cancelImageJob(job.id)
      if (reason === 'book') await p.deleteEntityTree(origin.bookId)
      if (reason === 'chat') await chats.deleteChat(origin.chatId)
      if (reason === 'token') connect('CHANGED')
      if (reason === 'quota') jobs.hook('updating', fail)
    } })
    try { await api.run() } finally { if (reason === 'quota') jobs.hook('updating').unsubscribe(fail) }
    assert.equal(api.reads.length, 1)
    assert.equal(api.posts.length, 0)
    const saved = await jobs.get(job.id)
    if (reason === 'book' || reason === 'chat') assert.ok(!saved)
    else {
      assert.equal(saved.status, reason === 'cancel' ? 'cancelled' : 'failed')
      assert.equal(saved.novelAiSubmitted, false)
    }
  })
}

for (const [name, post] of [
  ['HTTP 402', () => new Response('', { status: 402 })], ['HTTP 429', () => new Response('', { status: 429 })],
  ['HTTP 503', () => new Response('', { status: 503 })], ['timeout', () => { throw new DOMException('Timeout', 'TimeoutError') }],
  ['invalid JSON', () => new Response('bad')], ['missing image', () => Response.json({ images: [] })],
]) {
  test(name + ' consumes one approval and requires a new, single-use retry', async () => {
    const job = await store.enqueueImageJob(spec)
    const api = provider({ post })
    await api.run()
    await store.recoverImageJobs('novelai')
    await api.run()
    const failed = await jobs.get(job.id)
    assert.equal(failed.status, 'failed')
    assert.equal(failed.novelAiSubmitted, true)
    assert.equal(api.posts.length, 1)
    assert.equal(api.posts[0].url, 'https://image.novelai.net/ai/generate-image')
    assert.equal(api.posts[0].method, 'POST')
    const retry = () => store.retryImageJob(job.id, { job: failed, allowed: false })
    const results = await Promise.allSettled([retry(), retry()])
    assert.equal(results.filter(item => item.status === 'fulfilled').length, 1)
    await api.run()
    await assert.rejects(retry())
    await api.run()
    assert.equal(api.posts.length, 2)
    assert.deepEqual(api.posts[1], api.posts[0])
    assert.equal(api.posts[1].request.parameters.seed, 0)
    assert.equal(api.posts[1].request.parameters.v4_prompt.caption.char_captions[0].char_caption, 'sailor')
  })
}

test('late cancellation and local result storage failure preserve possible charges', async () => {
  const job = await store.enqueueImageJob(spec)
  const api = provider({ post: async () => { await store.cancelImageJob(job.id); return success() } })
  await api.run()
  assert.equal((await jobs.get(job.id)).status, 'cancelled')
  assert.equal((await jobs.get(job.id)).novelAiSubmitted, true)
  const next = await store.enqueueImageJob(spec)
  const gallery = db.table('galleryImages')
  const fail = () => { throw new DOMException('Full', 'QuotaExceededError') }
  gallery.hook('creating', fail)
  try { await api.run() } finally { gallery.hook('creating').unsubscribe(fail) }
  assert.equal((await jobs.get(next.id)).status, 'failed')
  assert.equal((await jobs.get(next.id)).novelAiSubmitted, true)
  await store.recoverImageJobs('novelai')
  await api.run()
  assert.equal(api.posts.length, 2)
})

test('changed connection, revoked spending and unreadable storage cannot silently authorize a retry', async t => {
  localStorage.setItem(NOVELAI_ANLAS_PERMISSION, fingerprint)
  const job = await store.enqueueImageJob({ ...spec, novelaiSampling: { steps: 40, scale: 5 } })
  await store.cancelImageJob(job.id)
  const failed = await jobs.get(job.id)
  const retry = allowed => store.retryImageJob(job.id, { job: failed, allowed })
  connect('CHANGED')
  await assert.rejects(retry(true), /connection/)
  connect(token)
  localStorage.removeItem(NOVELAI_ANLAS_PERMISSION)
  await assert.rejects(retry(true), /permission changed/)
  await assert.rejects(retry(false), /Anlas protection/)
  const broken = t.mock.method(localStorage, 'getItem', () => { throw new Error('Storage unavailable') })
  try { await assert.rejects(retry(false)) } finally { broken.mock.restore() }
  localStorage.setItem(NOVELAI_ANLAS_PERMISSION, fingerprint)
  await retry(true)
  localStorage.removeItem(NOVELAI_ANLAS_PERMISSION)
  const api = provider()
  await api.run()
  assert.equal(api.posts.length, 0)
  assert.equal(await jobs.count(), 2)
})

test('long-running generation keeps pending approvals live without Web Locks', async () => {
  const running = await store.enqueueImageJob(spec)
  await store.claimImageJob('novelai', 'worker')
  const waiting = await store.enqueueImageJob({ ...spec, prompt: 'Waiting' })
  await jobs.update(waiting.id, { heartbeat: 1 })
  assert.ok(!await store.claimImageJob('novelai', 'another-worker'))
  assert.ok((await jobs.get(waiting.id)).heartbeat > 1)
  await store.cancelImageJob(running.id)
  const api = provider()
  await api.run()
  assert.equal(api.posts.length, 1)
  assert.equal(api.posts[0].request.input, 'Waiting')
})

test('a retry cannot approve a different seed or captions behind the review dialog', async () => {
  const job = await store.enqueueImageJob(spec)
  await store.cancelImageJob(job.id)
  const reviewed = { job: await jobs.get(job.id), allowed: false }
  await jobs.update(job.id, { imageSeed: 423 })
  await assert.rejects(store.retryImageJob(job.id, reviewed), /changed/)
  await jobs.update(job.id, { imageSeed: 0, novelaiCharacters: [{ positive: 'changed', negative: '' }] })
  await assert.rejects(store.retryImageJob(job.id, reviewed), /changed/)
  const api = provider()
  await api.run()
  assert.equal(api.posts.length, 0)
})

const { referenceSignature, referenceDigest } = await import('../src/features/images/novelai-reference.ts')
const { referencePng } = await import('./novelai-png.mjs')
const { evaluateNovelAiRequest } = await import('../src/features/images/novelai-pricing.ts')
const data = referencePng(1024, 1536)
const digest = await referenceDigest(data)
const reference = { role: 'character', strength: 0.8, fidelity: 0.75, digest, data, width: 1024, height: 1536,
  source: { id: 'upload:mara', name: 'Mara', digest } }
const precise = { ...spec, imageSeed: 0, novelaiReference: reference }
const approveReference = (input = precise) => ({ novelAiReview: { fingerprint, allowed: true, reference: referenceSignature(input) } })

test('a zero-cost Opus base still requires separate approval for this exact reference and a paid connection', async () => {
  const api = provider()
  const estimate = evaluateNovelAiRequest(precise, { opus: true })
  assert.equal(estimate.kind, 'estimated-paid')
  assert.deepEqual(estimate.charges, { base: 0, recurring: 5, encoding: 0, generation: 5, total: 5 })
  assert.equal(evaluateNovelAiRequest(precise, { opus: false }).cost, evaluateNovelAiRequest(spec, { opus: false }).cost + 5)
  await assert.rejects(store.enqueueImageJob(precise), /protection/)
  localStorage.setItem(NOVELAI_ANLAS_PERMISSION, fingerprint)
  await assert.rejects(store.enqueueImageJob(precise, { novelAiReview: { fingerprint, allowed: true } }), /Approve/)
  for (const patch of [{ strength: 0 }, { fidelity: 0 }, { source: { ...reference.source, id: 'upload:other' } }]) {
    await assert.rejects(store.enqueueImageJob({ ...precise, novelaiReference: { ...reference, ...patch } }, approveReference()), /Approve/)
  }
  const job = await store.enqueueImageJob(precise, approveReference())
  localStorage.removeItem(NOVELAI_ANLAS_PERMISSION)
  await api.run()
  assert.equal(api.posts.length, 0)
  assert.equal(api.reads.length, 0)
  assert.equal((await jobs.get(job.id)).novelAiSubmitted, false)
})

test('duplicate paid approvals across tabs and workers send exactly one frozen PNG with separate captions', async () => {
  localStorage.setItem(NOVELAI_ANLAS_PERMISSION, fingerprint)
  const request = structuredClone(precise)
  const approve = () => store.enqueueImageJob(request, approveReference(request))
  const results = await Promise.allSettled([approve(), approve()])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  request.novelaiReference.data = referencePng(1, 1)
  request.novelaiReference.strength = 0
  const api = provider()
  await Promise.all([api.run(), api.run()])
  assert.equal(api.posts.length, 1)
  assert.equal(api.reads.length, 0)
  const base = { caption: { base_caption: 'Ships', char_captions: [{ char_caption: 'sailor', centers: [{ x: 0.1, y: 0.5 }] }] },
    use_coords: true, use_order: true }
  assert.deepEqual(api.posts[0].request, { action: 'generate', model: model.id, input: 'Ships', parameters: {
    params_version: 3, prompt: 'Ships', n_samples: 1, width: 832, height: 1216, seed: 0, steps: 19, scale: 0,
    sampler: 'k_euler_ancestral', noise_schedule: 'karras', negative_prompt: 'haze', v4_prompt: base,
    v4_negative_prompt: { ...base, caption: { base_caption: 'haze', char_captions: [{ char_caption: 'hat', centers: [{ x: 0.1, y: 0.5 }] }] } },
    director_reference_images: [Buffer.from(await data.arrayBuffer()).toString('base64')],
    director_reference_descriptions: [{ caption: { base_caption: 'character', char_captions: [] }, legacy_uc: false }],
    director_reference_information_extracted: [1], director_reference_strength_values: [0.8],
    director_reference_secondary_strength_values: [0.25],
  } })
  const [done] = await jobs.toArray()
  assert.equal(done.novelaiReference, undefined)
  const image = await store.getGalleryImage(done.assetId)
  assert.equal(image.novelaiRecipe.reference.source.id, 'upload:mara')
  assert.equal(image.novelaiRecipe.reference.data, undefined)
})

test('interruption never sends a reference again without an unchanged review and a fresh paid click', async () => {
  localStorage.setItem(NOVELAI_ANLAS_PERMISSION, fingerprint)
  const job = await store.enqueueImageJob(precise, approveReference())
  await store.claimImageJob('novelai', 'lost-tab')
  await store.recoverImageJobs('novelai')
  const api = provider({ post: () => new Response('', { status: 503 }) })
  await api.run()
  assert.equal(api.posts.length, 0)
  const waiting = await jobs.get(job.id)
  assert.equal(waiting.status, 'awaiting-confirmation')
  assert.equal(waiting.localAnlasAuthorization, undefined)
  const retry = () => store.retryImageJob(job.id, { job: waiting, allowed: true, reference: referenceSignature(waiting) })
  await assert.rejects(store.retryImageJob(job.id, { job: waiting, allowed: true }), /Approve/)
  await jobs.update(job.id, { novelaiReference: { ...reference, strength: 0.1 } })
  await assert.rejects(retry(), /changed/)
  await jobs.update(job.id, { novelaiReference: reference })
  const retries = await Promise.allSettled([retry(), retry()])
  assert.equal(retries.filter(row => row.status === 'fulfilled').length, 1)
  await api.run()
  await store.recoverImageJobs('novelai')
  await api.run()
  assert.equal(api.posts.length, 1)
  const failed = await jobs.get((await jobs.get(job.id)).novelAiRetryId)
  assert.equal(failed.novelAiSubmitted, true)
  assert.equal(failed.status, 'failed')
  await jobs.update(failed.id, { novelaiReference: { ...reference, data: referencePng(2, 3) } })
  await assert.rejects(store.retryImageJob(failed.id, { job: failed, allowed: true, reference: referenceSignature(failed) }))
})

test('a replaced Gallery image cannot be sent after approval or reused on retry', async () => {
  localStorage.setItem(NOVELAI_ANLAS_PERMISSION, fingerprint)
  const gallery = db.table('galleryImages')
  const still = { id: 'mara', kept: true, createdAt: 24, image: data }
  await gallery.put(still)
  const input = { ...precise, novelaiReference: { ...reference, source: {
    id: still.id, digest, name: 'Mara', gallery: { createdAt: 24 },
  } } }
  const job = await store.enqueueImageJob(input, approveReference(input))
  await gallery.update(still.id, { image: referencePng(120, 140) })
  const api = provider()
  await api.run()
  assert.equal(api.posts.length, 0)
  const failed = await jobs.get(job.id)
  assert.equal(failed.novelAiSubmitted, false)
  await gallery.delete(still.id)
  await assert.rejects(store.retryImageJob(job.id, { job: failed, allowed: true, reference: referenceSignature(failed) }), /unavailable/)
  await api.run()
  assert.equal(api.posts.length, 0)
})

const { baseSignature } = await import('../src/features/images/novelai-base.ts')
const basePixels = referencePng(832, 1216)
const baseDigest = await referenceDigest(basePixels)
const variation = {
  ...spec, task: 'image-to-image', imageSeed: 0,
  sources: [{ id: 'upload:harbor', name: 'Harbor', data: basePixels, mime: 'image/png', width: 832, height: 1216 }],
  novelaiBase: { originalDigest: digest, digest: baseDigest, strength: 0.6, noise: 0.15 },
}
const approveBase = input => ({ novelAiReview: { fingerprint, allowed: true, base: baseSignature(input) } })

test('base image approval binds settings, prepared PNG, original identity, connection and permission', async () => {
  await assert.rejects(store.enqueueImageJob(variation), /protection/)
  localStorage.setItem(NOVELAI_ANLAS_PERMISSION, fingerprint)
  await assert.rejects(store.enqueueImageJob(variation), /Approve/)
  const reviewed = approveBase(variation)
  for (const patch of [{ noise: 0 }, { strength: 0.9 }, { originalDigest: baseDigest }]) {
    const changed = { ...variation, novelaiBase: { ...variation.novelaiBase, ...patch } }
    await assert.rejects(store.enqueueImageJob(changed, reviewed), /Approve/)
  }
  const altered = { ...variation, sources: [{ ...variation.sources[0], data: referencePng(32, 32) }] }
  await assert.rejects(store.enqueueImageJob(altered, approveBase(altered)), /changed/)
  for (const mode of ['permission', 'key', 'bytes']) {
    connect(token)
    localStorage.setItem(NOVELAI_ANLAS_PERMISSION, fingerprint)
    const input = { ...variation, prompt: 'Harbor ' + mode }
    const queued = await store.enqueueImageJob(input, approveBase(input))
    if (mode === 'permission') localStorage.removeItem(NOVELAI_ANLAS_PERMISSION)
    if (mode === 'key') connect('DIFFERENT')
    if (mode === 'bytes') await jobs.update(queued.id, { sources: altered.sources })
    const api = provider()
    await api.run()
    assert.equal(api.posts.length, 0)
    assert.equal((await jobs.get(queued.id)).novelAiSubmitted, false)
  }
})

test('random variation deduplicates approvals, never replays a 503 and freezes both seeds on explicit retry', async () => {
  localStorage.setItem(NOVELAI_ANLAS_PERMISSION, fingerprint)
  const input = { ...variation, imageSeed: undefined, seedOverride: null }
  const approve = () => store.enqueueImageJob(input, approveBase(input))
  const results = await Promise.allSettled([approve(), approve()])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  const api = provider({ post: () => new Response('', { status: 503 }) })
  await api.run()
  await api.run()
  assert.equal(api.posts.length, 1)
  assert.equal(api.reads.length, 0)
  const failed = await jobs.toCollection().first()
  assert.equal(failed.status, 'failed')
  assert.equal(api.posts[0].request.parameters.extra_noise_seed, failed.imageSeed)
  await assert.rejects(store.retryImageJob(failed.id, { job: failed, allowed: true }), /Approve/)
  const retry = () => store.retryImageJob(failed.id, { job: failed, allowed: true, base: baseSignature(failed) })
  const outcomes = await Promise.allSettled([retry(), retry()])
  assert.equal(outcomes.filter(r => r.status === 'fulfilled').length, 1)
  const next = provider()
  await next.run()
  assert.equal(next.posts.length, 1)
  assert.deepEqual(next.posts[0].request, api.posts[0].request)
})

test('Gallery base must still be present and byte-identical at enqueue, dispatch and retry', async t => {
  const { book: { id: bookId } } = await book(t)
  const gallery = db.table('galleryImages')
  const still = { id: crypto.randomUUID(), bookId, image: data, thumbnail: data, kept: true, createdAt: 12,
    prompt: 'Sea', width: 1024, height: 1536 }
  const source = { ...variation.sources[0], id: still.id, gallery: { owner: bookId, createdAt: still.createdAt } }
  const input = { ...variation, sources: [source] }
  const origin = { ...approveBase(input), bookId }
  const derive = { parent: still.id, action: 'variation' }
  localStorage.setItem(NOVELAI_ANLAS_PERMISSION, fingerprint)
  await assert.rejects(store.enqueueImageJob(input, origin, derive), /unavailable/)
  await gallery.put(still)
  const queued = await store.enqueueImageJob(input, origin, derive)
  assert.deepEqual(queued.lineage, { ...derive, root: still.id })
  await gallery.update(still.id, { image: basePixels })
  const api = provider()
  await api.run()
  assert.equal(api.posts.length, 0)
  const failed = await jobs.get(queued.id)
  assert.equal(failed.novelAiSubmitted, false)
  await gallery.delete(still.id)
  await assert.rejects(store.retryImageJob(failed.id, { job: failed, allowed: true, base: baseSignature(failed) }), /unavailable/)
  await gallery.put(still)
  const independent = { ...input, prompt: 'Separate work' }
  const next = await store.enqueueImageJob(independent, { ...approveBase(independent), bookId })
  assert.equal(next.lineage, undefined)
  await gallery.delete(still.id)
  await api.run()
  assert.equal(api.posts.length, 0)
})
