import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const { advancePlay, choosePlayer, readPlay, removeTurns } = await import('../src/data/visual-novel.ts')
const { previewDeletion } = await import('../src/features/interactive-story/engine.ts')
const { decodeBookArchive, encodeBookArchive, prepareBookCopy } = await import('../src/data/book-archive.ts')
const { initialAiSettings, saveAiSettings } = await import('../src/shared/ai/ai-settings.ts')
const { IMAGE_SETTINGS_KEY, imageFavorite, documentedImageModels, resolveImageKey } = await import('../src/features/images/image-settings.ts')
const { generateProviderImage } = await import('../src/features/images/image-providers.ts')
const { runImageQueue } = await import('../src/features/images/image-queue.ts')
const { NOVELAI_ANLAS_PERMISSION } = await import('../src/features/images/novelai-usage.ts')
const { cancelImageJob, deleteGalleryImage, enqueueImageJob, listGalleryImages, retryImageJob } = await import('../src/features/images/image-store.ts')
const { createSettingsProfile, saveSettingsProfile } = await import('../src/features/settings/settings-profiles.ts')
const { changeSceneDrafts, sceneDrafts } = await import('../src/features/scene-drafts/drafts.ts')
const { playLiveTurn } = await import('../src/features/visual-novel/live/play.ts')
const { reviewMoment } = await import('../src/features/visual-novel/media/moment.ts')
const { openMoment, confirmMoment: approve, momentAttempt } = await import('../src/features/visual-novel/media/moment-generation.ts')
const { readSceneGallery, restoreIllustration, saveToGallery } = await import('../src/features/visual-novel/media/gallery.ts')
const { imageModelLabel, queueTurnShots, regenerateIllustration } = await import('../src/features/visual-novel/media/queue.ts')
const { planShots, visibleShot } = await import('../src/features/visual-novel/media/shots.ts')
const { resolveReferences } = await import('../src/features/visual-novel/media/references.ts')

const confirmMoment = draft => approve(draft, reviewMoment(draft))
const prompts = ({ prompt, character, negative }) => ({ prompt, character, negative })
const connect = apiKey => saveAiSettings({ ...initialAiSettings, provider: 'novelai', apiKey })
const token = 'SIMULATED_TOKEN'
const jobs = db.table('imageJobs')
const success = () => Response.json({ images: [{ image: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6AAAAAElFTkSuQmCC', seed: 17 }] })
function provider() {
  const posts = [], reads = []
  const run = (post = success, checking = () => ({ active: true, tier: 3 })) => runImageQueue('novelai', {
    key: async () => resolveImageKey('novelai'), generate: generateProviderImage,
    prepare: async output => ({ ...output, thumbnail: output.image, width: 1, height: 1 }),
    fetcher: async (url, init) => {
      if (init.method === 'GET') {
        reads.push(url)
        return Response.json(await checking())
      }
      posts.push({ url, method: init.method, body: JSON.parse(init.body) })
      return post()
    },
  })
  return { posts, reads, run }
}

const lines = ['Last train.', 'The doors open.'].map(text => ({ speaker: 'narrator', text }))
async function turn(state, kind, elements = lines) {
  return (await playLiveTurn(state, { kind }, new AbortController().signal, {
    fits: () => true, generate: async () => ({ raw: JSON.stringify({ schemaVersion: 2, elements }) }),
  })).saved
}

async function fixture(t, speaker = false) {
  t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected network'))
  connect(token)
  t.after(() => localStorage.removeItem(NOVELAI_ANLAS_PERMISSION))
  const { book: { id: bookId }, chapter } = await book(t)
  await db.table('entities').update(bookId, { overview: 'A train journey.' })
  const john = await p.createCodexEntry(bookId, 'John')
  const scene = await p.createStructuralEntity('scene', bookId, chapter.id, 'Station', 'visualNovel')
  const refs = await p.getBookProfileSelections(bookId)
  const image = createSettingsProfile('image', 'Manual', refs.image)
  const visual = createSettingsProfile('visualNovel', 'Reader', refs.visualNovel)
  const model = imageFavorite(documentedImageModels.find(row => row.id === 'nai-diffusion-4-5-full'), [])
  const setSizes = enabledSizes => saveSettingsProfile({ ...image, media: { defaultAlias: model.alias,
    favorites: [{ ...model, defaultSize: enabledSizes[0], enabledSizes }] } })
  setSizes(['1216x832', '832x1216'])
  saveSettingsProfile({ ...visual, visualNovel: { ...visual.visualNovel, automaticIllustrations: speaker,
    illustrationFrequency: 'all', illustrationMode: 'speaker' } })
  await p.saveBookProfileSelections(bookId, { ...refs, image: image.id, visualNovel: visual.id })
  const start = async (draftId, elements) => {
    const key = { bookId, sceneId: scene.id, draftId }
    const selected = await choosePlayer((await readPlay(key)).state, john.id)
    return turn(selected.state, 'start', elements)
  }
  const changes = ['Anna', 'Kate'].flatMap(title => [
    { kind: 'introduce', alias: title.toLowerCase(), title, loreType: 'character', description: 'A traveler.' },
    { kind: 'enter', target: title.toLowerCase() },
  ])
  const first = await start('original', speaker ? [
    { speaker: 'anna', text: 'Which train?', changes }, { speaker: 'kate', text: 'The last one.' },
    { speaker: 'anna', text: 'Hurry!' },
  ] : lines)
  const { state } = first
  const read = () => readPlay(state)
  const open = async (index = 0) => openMoment((await read()).state, state.headTurnId, index)
  return { open, read, start, scene, state, bookId, setSizes, ...provider() }
}

test('Replace picture keeps the corrected Studio outfit and an explicit omission across reloads', async t => {
  const { open, start, scene, state, setSizes, run, posts } = await fixture(t)
  const original = await open()
  const other = await changeSceneDrafts(scene, { type: 'create', format: 'visualNovel', name: 'Detour' })
  await db.table('entities').update(state.playerEntryId, { visualIdentity: { clothes: 'Yellow raincoat' } })
  const { state: sibling } = await start(sceneDrafts(other).at(-1).id, [
    { speaker: 'narrator', text: 'The rain starts.', shot: { focus: 'player', direction: 'Platform' } },
  ])
  const reopen = async () => openMoment((await readPlay(sibling)).state, sibling.headTurnId, 0)
  const suggested = await reopen()
  assert.equal(suggested.character, 'yellow raincoat')
  const corrected = { prompt: 'station, heavy_rain', character: 'navy coveralls', negative: 'yellow, fog' }
  localStorage.setItem(NOVELAI_ANLAS_PERMISSION, suggested.fingerprint)
  await confirmMoment({ ...await reopen(), ...corrected })
  await run()
  localStorage.removeItem(NOVELAI_ANLAS_PERMISSION)
  setSizes(['832x1216'])
  db.close()
  await db.open()
  const replacement = await reopen()
  assert.deepEqual(prompts(replacement), corrected)
  assert.deepEqual(prompts(await open()), prompts(original), 'Other draft keeps its own suggestions')
  assert.equal(replacement.allowed, false)
  const { spec, estimate } = reviewMoment(replacement)
  assert.equal(spec.size.value, '832x1216')
  assert.equal(estimate.kind, 'unknown')
  assert.equal(reviewMoment({ ...replacement, size: '1216x832' }), undefined)
  assert.equal(spec.imageSeed, undefined)
  assert.equal(spec.sources, undefined)
  assert.equal(posts.length, 1)

  const cleared = { ...corrected, character: '', negative: '' }
  await confirmMoment({ ...replacement, ...cleared })
  await run()
  const latest = await reopen()
  assert.deepEqual(prompts(latest), cleared)
  assert.equal(reviewMoment(latest).spec.novelaiCharacters, undefined)
  assert.equal(posts.length, 2)

  const copy = await saveToGallery(latest.slot.own)
  t.after(() => deleteGalleryImage(copy))
  const images = db.table('galleryImages')
  for (const novelaiRecipe of [undefined, { characters: null }]) {
    await images.update(latest.version.assetId, { novelaiRecipe })
    assert.deepEqual(prompts(await reopen()), prompts(suggested), 'No fallback to a kept copy or device job')
  }
})

test('one confirmed text-only POST across concurrent reviews, earlier and held lines, private copy and empty Library restore', async t => {
  const { open, read, bookId, state, run, reads, posts } = await fixture(t)
  await assert.rejects(open(1), /unavailable/)
  const stale = await open()
  const reviewed = reviewMoment(stale)
  await assert.rejects(approve({ ...stale, character: 'new' }, reviewed), /changed/)
  await assert.rejects(approve(stale, { ...reviewed, estimate: { ...reviewed.estimate, paid: 0 } }), /changed/)
  const latest = await advancePlay(state)
  await assert.rejects(confirmMoment(stale), /changed/)
  const draft = { ...await open(), prompt: 'platform, snow', character: 'blue coat', negative: 'blur' }
  const other = await open()
  assert.equal(posts.length + reads.length, 0)
  const attempts = await Promise.allSettled([confirmMoment(draft), confirmMoment(draft), confirmMoment({ ...other, prompt: draft.prompt, character: draft.character, negative: draft.negative })])
  assert.equal(attempts.filter(row => row.status === 'fulfilled').length, 1)
  await run()
  await run()
  assert.equal(reads.length, 1)
  assert.equal(posts.length, 1)
  const [{ url, method, body }] = posts
  assert.equal(url, 'https://image.novelai.net/ai/generate-image')
  assert.equal(method, 'POST')
  assert.equal(body.action, 'generate')
  assert.equal(body.model, 'nai-diffusion-4-5-full')
  assert.equal(body.input, draft.prompt)
  const params = body.parameters
  assert.deepEqual([params.width, params.height, params.n_samples, params.steps, params.scale], [1216, 832, 1, 28, 5])
  assert.equal(params.negative_prompt, 'blur')
  assert.equal(params.v4_prompt.caption.char_captions[0].char_caption, 'blue coat')
  assert.doesNotMatch(JSON.stringify(body), /reference|vibe|base64|Last train|SIMULATED|bookId/)
  const saved = await read()
  assert.deepEqual(saved.state, latest.state)
  const [row] = await readSceneGallery(saved.story)
  assert.equal(row.asset.kept, false)
  assert.equal(visibleShot(saved.story).target, row.shot.requestId)
  assert.equal((await listGalleryImages(bookId)).length, 0)
  await assert.rejects(confirmMoment(other), /changed/)
  const held = await open(1)
  assert.deepEqual(prompts(held), prompts(stale), 'A held picture does not supply prompts')
  await confirmMoment(held)
  assert.equal(visibleShot((await read()).story).target, row.shot.requestId)
  await run()
  const both = await read()
  const pictures = await readSceneGallery(both.story)
  assert.equal(pictures[0].asset.id, row.asset.id)
  assert.notEqual(pictures[1].asset.id, row.asset.id)
  assert.equal(visibleShot(both.story).target, pictures[1].shot.requestId)
  assert.equal(posts[1].body.parameters.v4_prompt.caption.char_captions.length, 0)
  const copy = await saveToGallery(row.shot)
  assert.equal(await saveToGallery(row.shot), copy)
  const archive = encodeBookArchive(await p.readBookArchive(bookId))
  await p.deleteEntityTree(bookId)
  // Removing a Book clears private images. Kept copies outlive their Book.
  assert.deepEqual(await db.table('galleryImages').toCollection().primaryKeys(), [copy])
  await deleteGalleryImage(copy)
  assert.equal(await db.table('galleryImages').count(), 0)
  const { bookId: restored, data } = await prepareBookCopy(await decodeBookArchive(archive))
  await p.writeBookArchive(data)
  t.after(() => p.deleteEntityTree(restored))
  const { story } = await readPlay(data.visualNovel.states[0])
  const rows = await readSceneGallery(story)
  assert.equal(rows.length, 2)
  assert.equal(rows[0].asset.novelaiRecipe.characters[0].positive, 'blue coat')
  assert.equal(rows[0].saved, true)
  assert.equal(await jobs.where('bookId').equals(restored).count(), 0)
  assert.deepEqual(prompts(await openMoment(story.state, story.state.headTurnId, 0)), prompts(draft))
  assert.deepEqual(prompts(await openMoment(story.state, story.state.headTurnId, 1)), prompts(held))
  await run()
  assert.equal(posts.length, 2)
  await removeTurns({ ...previewDeletion(story, story.state.headTurnId), confirmed: true })
  assert.equal((await listGalleryImages(restored)).length, 1)
  assert.equal(await db.table('galleryImages').where('bookId').equals(restored).count(), 1)
})

test('a timed out replacement keeps the old image, requires fresh review and never mutates the independent copy', async t => {
  const { open, read, state, run, posts, bookId } = await fixture(t)
  await confirmMoment(await open())
  await run()
  const [original] = await readSceneGallery((await read()).story)
  const copy = await saveToGallery(original.shot)
  const replacement = { ...await open(), prompt: 'evening, mist', character: 'blue jacket', negative: 'sun' }
  const id = await confirmMoment(replacement)
  await run(() => { throw new DOMException('Timed out', 'TimeoutError') })
  const failed = await momentAttempt(state, state.headTurnId, 0)
  assert.equal(failed.novelAiSubmitted, true)
  assert.equal(failed.prompt, replacement.prompt)
  await assert.rejects(retryImageJob(id))
  await assert.rejects(confirmMoment(replacement), /changed/)
  await run()
  assert.equal(posts.length, 2)
  const [retained] = await readSceneGallery((await read()).story)
  assert.equal(retained.asset.createdAt, original.asset.createdAt)
  const retry = await open()
  assert.deepEqual(prompts(retry), prompts(replacement), 'Failed edits take precedence over the private picture')
  const unsent = { ...retry, character: 'navy vest' }
  assert.deepEqual(prompts(await openMoment(state, state.headTurnId, 0, unsent)), prompts(unsent))
  await confirmMoment(retry)
  await run()
  const [updated] = await readSceneGallery((await read()).story)
  assert.equal(posts.length, 3)
  assert.equal(updated.asset.id, original.asset.id)
  assert.ok(updated.asset.createdAt > original.asset.createdAt)
  assert.equal(updated.asset.prompt, replacement.prompt)
  assert.deepEqual(prompts(await open()), prompts(replacement))
  const [kept] = await listGalleryImages(bookId)
  assert.equal(kept.id, copy)
  assert.equal(kept.prompt, original.asset.prompt)
})

test('connection, permission, price eligibility, current cursor and queued sampling are rechecked before POST', async t => {
  const { open, state, setSizes, run, posts, reads } = await fixture(t)
  const first = await open()
  localStorage.setItem(NOVELAI_ANLAS_PERMISSION, first.fingerprint)
  await assert.rejects(confirmMoment(first), /changed/)
  const paid = await open()
  await confirmMoment(paid)
  localStorage.removeItem(NOVELAI_ANLAS_PERMISSION)
  await run()
  connect('DIFFERENT_TOKEN')
  await assert.rejects(confirmMoment(paid), /connection/)
  connect(token)
  const draft = await open()
  await confirmMoment(draft)
  await run(success, () => { setSizes(['832x1216']); return { active: true, tier: 3 } })
  const id = await confirmMoment(await open())
  await jobs.update(id, { novelaiSampling: { steps: 26, scale: 6 } })
  await run()
  await confirmMoment(await open())
  await run(success, () => ({ active: false, tier: 1 }))
  await confirmMoment(await open())
  await run(success, async () => { await advancePlay(state); return { active: true, tier: 3 } })
  assert.ok(reads.length >= 3)
  assert.equal(posts.length, 0)
})

test('a manual picture on a reused portrait has its own slot and cannot authorize automatic shots or references', async t => {
  const { open, read, state, run, posts, bookId } = await fixture(t, true)
  const second = await advancePlay(state)
  await advancePlay(second.state)
  const third = await open(2)
  await confirmMoment({ ...await open(), character: 'first portrait only' })
  await run()
  const original = (await read()).story
  assert.equal(visibleShot(original).target, original.shots[0].requestId)
  assert.deepEqual(prompts(await open(2)), prompts(third), 'A reused portrait is still a different line')
  await confirmMoment(await open(2))
  await run()
  const { story } = await read()
  const [first, last] = await readSceneGallery(story)
  assert.equal(last.line, 3)
  assert.notEqual(first.asset.id, last.asset.id)
  assert.equal(visibleShot(story).target, last.shot.requestId)
  assert.ok(planShots(story).every(plan => !plan.references.some(ref => ref.kind === 'asset')))
  const plan = { ...first.shot, prompt: 'Portrait', references: [
    { kind: 'asset', role: 'previous', assetId: first.asset.id },
    { kind: 'codex', role: 'focus', entryId: 'vn-guest' },
  ] }
  const resolved = await resolveReferences(plan, 3, async () => first.asset)
  assert.equal(resolved.sources.length, 0)
  await assert.rejects(imageModelLabel(bookId), /manual-only/)
  await assert.rejects(queueTurnShots(story, 'NovelAI'), /manual-only/)
  const { spec } = reviewMoment(await open())
  await assert.rejects(enqueueImageJob(spec, { bookId, vnShot: plan, submissionId: plan.requestId }))
  assert.equal(posts.length, 2)
})

for (const change of ['cancel', 'delete', 'regenerate']) {
  test('a late POST cannot deliver after ' + change + ' or move to a sibling draft', async t => {
    const { open, state, read, scene, start, run, posts, bookId } = await fixture(t)
    const other = await changeSceneDrafts(scene, { type: 'create', format: 'visualNovel', name: 'Detour' })
    const sibling = await start(sceneDrafts(other).at(-1).id, lines)
    const latest = await advancePlay(state)
    const id = await confirmMoment(await open())
    await run(async () => {
      if (change === 'cancel') await cancelImageJob(id)
      if (change === 'delete') await removeTurns({ ...previewDeletion(latest.story, state.headTurnId), confirmed: true })
      if (change === 'regenerate') await turn(latest.state, change)
      return success()
    })
    assert.equal(posts.length, 1)
    assert.equal(await db.table('galleryImages').where('bookId').equals(bookId).count(), 0)
    assert.equal((await readPlay(sibling.state)).story.shots.length, 0)
    assert.ok(!(await read()).story.shots.some(shot => shot.assetId))
  })
}

test('automatic OpenAI uses its original model and never uploads a manual replacement on a later turn', async t => {
  const { open, read, state, run, posts, bookId } = await fixture(t, true)
  const selections = await p.getBookProfileSelections(bookId)
  const image = createSettingsProfile('image', 'Two providers', selections.image)
  const auto = imageFavorite(documentedImageModels.find(row => row.id === 'gpt-image-1'), [])
  const manual = imageFavorite(documentedImageModels.find(row => row.id === 'nai-diffusion-4-5-full'), [])
  const media = { defaultAlias: auto.alias, favorites: [auto, manual] }
  localStorage.setItem(IMAGE_SETTINGS_KEY, JSON.stringify({ ...media, keys: { openai: 'fake-openai' } }))
  t.after(() => localStorage.removeItem(IMAGE_SETTINGS_KEY))
  saveSettingsProfile({ ...image, media })
  await p.saveBookProfileSelections(bookId, { ...selections, image: image.id })
  const label = await imageModelLabel(bookId)
  const sent = []
  const render = async story => {
    await queueTurnShots(story, label)
    await runImageQueue('openai', {
      key: async () => resolveImageKey('openai'), generate: generateProviderImage,
      prepare: async output => ({ ...output, thumbnail: output.image, width: 1, height: 1 }),
      fetcher: async (url, init) => {
        sent.push({ url, body: typeof init.body === 'string' ? JSON.parse(init.body) : 'multipart' })
        const { images } = await success().json()
        return Response.json({ data: [{ b64_json: images[0].image }] })
      },
    })
  }
  const suggestion = await open()
  await render((await read()).story)
  assert.equal(sent.length, 2)
  assert.deepEqual(prompts(await open()), prompts(suggestion), 'An automatic OpenAI image supplies no NovelAI prompts')
  const latest = await advancePlay((await advancePlay(state)).state)
  for (const i of [0, 1]) {
    await confirmMoment({ ...await open(i), prompt: 'private tags' })
    await run()
  }
  assert.equal(posts.length, 2)
  assert.equal((await readSceneGallery((await read()).story)).filter(row => row.asset?.provider === 'novelai').length, 2)
  const next = await turn(latest.state, 'continue', [{ speaker: 'anna', text: 'All aboard.' }])
  await render(next.story)
  assert.equal(sent.length, 3)
  const request = sent.at(-1)
  assert.equal(request.url, 'https://api.openai.com/v1/images/generations')
  assert.deepEqual([request.body.model, request.body.size, request.body.n], ['gpt-image-1', '1024x1024', 1])
  assert.doesNotMatch(JSON.stringify(request.body), /private tags|base64|novelai/i)
  assert.equal(posts.length, 2)

  const [pair, other] = await readSceneGallery((await read()).story)
  assert.equal(pair.previous.provider, 'openai')
  const stale = await open()
  const manualCopy = await saveToGallery(pair.shot)
  await restoreIllustration(pair.shot)
  await assert.rejects(confirmMoment(stale), /changed/)
  const [restored] = await readSceneGallery((await read()).story)
  assert.equal(restored.asset.provider, 'openai')
  assert.equal(restored.shot.manual, undefined)
  assert.equal(restored.previous.prompt, 'private tags')
  assert.equal(restored.saved, false)
  assert.deepEqual(prompts(await open()), prompts(suggestion))
  const autoCopy = await saveToGallery(restored.shot)
  assert.notEqual(autoCopy, manualCopy)
  const backup = encodeBookArchive(await p.readBookArchive(bookId))
  assert.doesNotMatch(await backup.text(), /SIMULATED_TOKEN|fake-openai|localAnlasAuthorization|localConnectionFingerprint/)
  const { data, bookId: id } = await prepareBookCopy(await decodeBookArchive(backup))
  await p.writeBookArchive(data)
  t.after(() => p.deleteEntityTree(id))
  const { story } = await readPlay(data.visualNovel.states[0])
  const [imported] = await readSceneGallery(story)
  assert.equal(imported.asset.provider, 'openai')
  assert.equal(imported.saved, true)
  assert.deepEqual(imported.previous.novelaiRecipe, pair.asset.novelaiRecipe)
  const attempts = await Promise.allSettled([restoreIllustration(imported.shot), restoreIllustration(imported.shot)])
  assert.equal(attempts.filter(row => row.status === 'fulfilled').length, 1)
  const [novel] = await readSceneGallery(story)
  assert.ok(novel.saved && novel.shot.manual)
  assert.equal(novel.asset.prompt, 'private tags')
  assert.equal(novel.previous.provider, 'openai')
  await assert.rejects(saveToGallery(imported.shot), /changed/)
  await saveToGallery(novel.shot)
  assert.equal((await listGalleryImages(id)).length, 2)
  assert.equal(await jobs.where('bookId').equals(id).count(), 0)
  assert.equal(localStorage.getItem(NOVELAI_ANLAS_PERMISSION), null)
  await run()
  assert.deepEqual([sent.length, posts.length], [3, 2])

  // Imported turn IDs sort independently of the story's reading order.
  await removeTurns({ ...previewDeletion(story, imported.shot.turnId), confirmed: true })
  assert.equal(await db.table('galleryImages').where('bookId').equals(id).count(), 2)
  assert.equal((await listGalleryImages(id)).length, 2)

  await regenerateIllustration(other.shot, label, 'Cloudy')
  await render((await read()).story)
  const [, replaced] = await readSceneGallery((await read()).story)
  assert.equal(replaced.asset.provider, 'openai')
  assert.equal(replaced.previous.provider, 'novelai')
  assert.equal(replaced.shot.manual, undefined)
  assert.equal(sent.length, 4)
  assert.equal(posts.length, 2)
})
