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
