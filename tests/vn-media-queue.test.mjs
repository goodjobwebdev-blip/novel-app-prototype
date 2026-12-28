import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'
import { continueStory, previewDeletion, regenerate, replay, respond, start } from '../src/features/interactive-story/index.ts'
import { parseTurn } from '../src/features/visual-novel/live/protocol.ts'
import { scriptedScene } from '../src/features/interactive-story/scripted.ts'
import { planShots, visibleBindings, visibleShot } from '../src/features/visual-novel/media/shots.ts'

const { book, db, p } = await persistenceTestEnvironment()
const { imageModelLabel, queueTurnShots, readShotAsset, readShotBindings, readShotStatus, regenerateIllustration, reviewIllustration } =
  await import('../src/features/visual-novel/media/queue.ts')
const { readSceneGallery, restoreIllustration, saveToGallery } = await import('../src/features/visual-novel/media/gallery.ts')
const { advancePlay, choosePlayer, commitTurn, readPlay, removeTurns } = await import('../src/data/visual-novel.ts')
const { capturePlayVersions, changeSceneDrafts, sceneDraftKey } = await import('../src/features/scene-drafts/drafts.ts')
const { IMAGE_SETTINGS_KEY, imageFavorite, documentedImageModels } = await import('../src/features/images/image-settings.ts')
const { generateProviderImage, normalizeNanoImageModels } = await import('../src/features/images/image-providers.ts')
const { illustrationChoice, illustrationSizes } = await import('../src/features/visual-novel/media/illustrationSizes.ts')
const { createSettingsProfile, loadSettingsProfiles, saveSettingsProfile } = await import('../src/features/settings/settings-profiles.ts')
const { runImageQueue } = await import('../src/features/images/image-queue.ts')
const store = await import('../src/features/images/image-store.ts')
const { playLiveTurn } = await import('../src/features/visual-novel/live/play.ts')
const { finishLiveScene } = await import('../src/features/visual-novel/live/finish.ts')

const png = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6AAAAAElFTkSuQmCC', 'base64')], { type: 'image/png' })
const output = { image: png, thumbnail: png, width: 1, height: 1 }
const fake = generate => ({ key: async () => 'fake-key', generate, prepare: async () => output })
function configure(limit = 4) {
  const model = imageFavorite(documentedImageModels.find(row => row.id === 'gpt-image-1'), [])
  const media = { defaultAlias: model.alias, favorites: [{ ...model, maxSourceImages: limit }] }
  localStorage.setItem(IMAGE_SETTINGS_KEY, JSON.stringify({ ...media, keys: { openai: 'fake-key' } }))
  const library = loadSettingsProfiles()
  saveSettingsProfile({ ...library.profiles.find(row => row.id === library.defaults.image), media })
}
async function fixture(t, { demo = false, limit } = {}) {
  configure(limit)
  const { book: owner, scene } = await book(t)
  const bookId = owner.id
  await db.table('entities').update(bookId, { overview: 'The station café.' })
  const john = await p.createCodexEntry(bookId, 'John')
  const kate = await p.createCodexEntry(bookId, 'Kate')
  const alternate = await changeSceneDrafts(scene, { type: 'create', format: 'visualNovel', name: 'Station' })
  const key = sceneDraftKey(scene, alternate.sceneDrafts.alternatives[0].id)
  const { state } = await choosePlayer((await readPlay(key)).state, john.id)
  const script = scriptedScene(key, john.id, { entryId: kate.id, name: kate.title })
  const opening = structuredClone(script.story)
  opening.state.revision = state.revision
  if (!demo) opening.opening.inputRevision = 'live-fixture'
  const { story } = await commitTurn(state, opening, start(opening), crypto.randomUUID(), script.first)
  const label = await imageModelLabel(bookId)
  const jobs = () => db.table('imageJobs').where('bookId').equals(bookId).toArray()
  return { story, label, jobs, key, script, kate, alternate }
}

async function finishReading(story) {
  while (replay(story).canReveal) story = (await advancePlay(story.state)).story
  return story
}

test('opt-in is scoped to the chosen model, and even an opted-in demo queues nothing', async t => {
  const demo = await fixture(t, { demo: true })
  await queueTurnShots(demo.story, demo.label)
  assert.equal((await demo.jobs()).length, 0)
  const { story, label, jobs } = await fixture(t)
  await queueTurnShots(story, null)
  await assert.rejects(queueTurnShots(story, label + ' other'), /model changed/)
  assert.equal((await jobs()).length, 0)
})

test('a shared alias resolves only inside each Book, with no substitution or requests on inspection', async t => {
  const { key, story, jobs } = await fixture(t)
  const other = await book(t)
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('Inspecting a model must stay local'))
  const visual = createSettingsProfile('visualNovel', 'Shared art')
  const choose = imageAlias => saveSettingsProfile({ ...visual, visualNovel: {
    ...visual.visualNovel, imageAlias, automaticIllustrations: true,
  } })
  const favorite = (id, alias) => ({ ...imageFavorite(documentedImageModels.find(row => row.id === id), []), alias })
  const assign = async (bookId, model) => {
    const image = createSettingsProfile('image', model.provider)
    saveSettingsProfile({ ...image, media: { defaultAlias: 'Scene', favorites: [model] } })
    await p.saveBookProfileSelections(bookId, { ...await p.getBookProfileSelections(bookId), image: image.id, visualNovel: visual.id })
  }
  const scene = favorite('gpt-image-1', 'Scene')
  await assign(key.bookId, scene)
  await assign(other.book.id, favorite('nai-diffusion-5-full', 'Scene'))
  choose('Scene')
  const approved = await imageModelLabel(key.bookId)
  assert.match(approved, /Scene .*openai · gpt-image-1 · 1024x1024/)
  await assert.rejects(imageModelLabel(other.book.id), /NovelAI is manual-only/)
  choose('Gone')
  await assert.rejects(imageModelLabel(key.bookId), /Gone.*missing/)
  await assert.rejects(queueTurnShots(story, approved), /Gone.*missing/)
  const video = createSettingsProfile('video', 'Video only')
  saveSettingsProfile({ ...video, media: { defaultAlias: 'Trailer', favorites: [favorite('p-video', 'Trailer')] } })
  await p.saveBookProfileSelections(key.bookId, { ...await p.getBookProfileSelections(key.bookId), video: video.id })
  choose('Trailer')
  await assert.rejects(imageModelLabel(key.bookId), /video-only/)
  await assert.rejects(queueTurnShots(story, approved), /video-only/)
  assert.equal((await jobs()).length, 0)
  choose('')
  assert.equal(await imageModelLabel(key.bookId), approved)
  await assert.rejects(imageModelLabel(other.book.id), /manual-only/)
  assert.equal(network.mock.callCount(), 0)
  await queueTurnShots(story, approved)
  const [job] = await jobs()
  assert.deepEqual([job.provider, job.model, job.size.value, job.task], ['openai', scene.id, scene.defaultSize, 'text-to-image'])
})

test('a disabled default never selects a different enabled size and reference-only models explain their limit', () => {
  configure()
  const scene = imageFavorite(documentedImageModels.find(row => row.id === 'gpt-image-1'), [])
  const inspect = (patch, ratio) => illustrationChoice({ defaultAlias: scene.alias, favorites: [{ ...scene, ...patch }] }, '', ratio)
  assert.match(inspect({ enabledSizes: ['1024x1536'] }).error, /No enabled default size/)
  assert.match(inspect({ enabledSizes: [] }, '2:3').error, /No enabled 2:3 size/)
  assert.equal(inspect({ enabledSizes: ['1024x1536'] }, '2:3').size, '1024x1536')
  assert.match(inspect({ tasks: ['image-to-image'], maxSourceImages: 0 }).error, /requires a reference image/)
  assert.match(inspect({ tasks: ['image-to-image'] }).label, /Requires a reference image/)
  assert.match(inspect({ provider: 'nanogpt' }).error, /Set up NanoGPT.*Connections/)
})

test('a portrait override uses an enabled catalog size, including rounded NanoGPT and mapped Pruna sizes', async t => {
  const { story, key, jobs } = await fixture(t)
  const [nano] = normalizeNanoImageModels({ data: [{
    id: 'pruna-ai/p-image/text-to-image', capabilities: { text_to_image: true },
    supported_parameters: { resolutions: ['1024x1024', '768x1376', '1376x768'] },
  }] })
  const model = imageFavorite(nano, [])
  const media = { defaultAlias: model.alias, favorites: [model] }
  localStorage.setItem(IMAGE_SETTINGS_KEY, JSON.stringify({ ...media, keys: { nanogpt: 'fake-key' } }))
  const selections = await p.getBookProfileSelections(key.bookId)
  const image = createSettingsProfile('image', 'Rounded sizes')
  const visual = createSettingsProfile('visualNovel', 'Portrait')
  saveSettingsProfile({ ...image, media })
  await p.saveBookProfileSelections(key.bookId, { ...selections, image: image.id, visualNovel: visual.id })
  const normal = await imageModelLabel(key.bookId)
  assert.match(normal, /1024x1024/)
  const choose = illustrationRatio => saveSettingsProfile({ ...visual, visualNovel: { ...visual.visualNovel, illustrationRatio } })
  choose('9:16')
  const portrait = await imageModelLabel(key.bookId)
  assert.match(portrait, /9:16 · 768x1376/)
  await assert.rejects(queueTurnShots(story, normal), /model changed/)
  choose('16:9')
  assert.match(await imageModelLabel(key.bookId), /16:9 · 1376x768/)
  await assert.rejects(queueTurnShots(story, portrait), /model changed/)
  choose('9:16')
  saveSettingsProfile({ ...image, media: { ...media, favorites: [{ ...model, enabledSizes: ['1024x1024', '1376x768'] }] } })
  await assert.rejects(imageModelLabel(key.bookId), /No enabled 9:16 size/)
  await assert.rejects(queueTurnShots(story, portrait), /No enabled 9:16 size/)
  assert.equal((await jobs()).length, 0)
  saveSettingsProfile({ ...image, media })
  await queueTurnShots(story, portrait)
  choose(undefined)
  assert.equal(await imageModelLabel(key.bookId), normal, 'Clearing the override restores the unchanged model default')
  const sent = []
  await runImageQueue('nanogpt', fake((job, credentials, signal, onSubmitted) =>
    generateProviderImage(job, credentials, signal, onSubmitted, async (_, init) => {
      sent.push(JSON.parse(init.body).size)
      return Response.json({ data: [{ b64_json: Buffer.from(await png.arrayBuffer()).toString('base64') }] })
    })))
  assert.deepEqual(sent, ['768x1376'], 'The queued dimensions survive subsequent profile edits')
  assert.equal((await jobs())[0].status, 'completed')
  const pruna = imageFavorite(documentedImageModels.find(row => row.provider === 'pruna' && row.id === 'flux-dev'), [])
  assert.equal(illustrationSizes(pruna).get('9:16').value, '768x1344')
  assert.equal(illustrationSizes(pruna).get('2:3').value, '832x1216')
})

test('reference illustrations use the Visual Novel ratio without changing the Images profile', async t => {
  const { key, story, kate, jobs } = await fixture(t)
  await p.saveIllustration(kate.id, output, { caption: 'Kate', alt: '', cropX: 50, cropY: 50 })
  const selections = await p.getBookProfileSelections(key.bookId)
  const visual = createSettingsProfile('visualNovel', 'Portrait with references')
  saveSettingsProfile({ ...visual, visualNovel: { ...visual.visualNovel, illustrationRatio: '2:3' } })
  await p.saveBookProfileSelections(key.bookId, { ...selections, visualNovel: visual.id })
  await queueTurnShots(story, await imageModelLabel(key.bookId))
  const [job] = await jobs()
  assert.equal(job.task, 'image-to-image')
  assert.equal(job.size.value, '1024x1536')
  assert.equal(loadSettingsProfiles().profiles.find(row => row.id === selections.image).media.favorites[0].defaultSize, '1024x1024')
})

test('the Visual Novel profile selects an image alias, applies its template and caps new work at one shot per turn', async t => {
  const { story, label, jobs, key, script } = await fixture(t)
  const selections = await p.getBookProfileSelections(key.bookId)
  const image = createSettingsProfile('image', 'Book favorites', selections.image)
  image.media.favorites.push({ ...image.media.favorites[0], alias: 'paint' })
  saveSettingsProfile(image)
  const visual = createSettingsProfile('visualNovel', 'One picture')
  saveSettingsProfile({ ...visual, visualNovel: {
    ...visual.visualNovel, imageAlias: 'paint', illustrationFrequency: 'first', automaticIllustrations: true,
  } })
  const style = createSettingsProfile('vnImagePrompt', 'Watercolor')
  saveSettingsProfile({ ...style, template: 'Watercolor of {{setting}}. {{direction}}' })
  await p.saveBookProfileSelections(key.bookId, {
    ...selections, image: image.id, visualNovel: visual.id, vnImagePrompt: style.id,
  })
  const prior = await finishReading(story)
  const candidate = structuredClone(script.second)
  candidate.elements[0].shot = { direction: 'Kate waits.' }
  const accepted = await commitTurn(prior.state, prior, respond(prior, 'I work as a detective.'), crypto.randomUUID(), candidate)
  await assert.rejects(queueTurnShots(accepted.story, label), /model changed/)
  const approved = await imageModelLabel(key.bookId)
  assert.match(approved, /^paint /)
  await queueTurnShots(accepted.story, approved)
  await queueTurnShots(accepted.story, approved)
  const queued = await jobs()
  assert.equal(queued.length, 1)
  assert.equal(queued[0].modelAlias, 'paint')
  assert.match(queued[0].prompt, /^Watercolor of Station café.*Kate waits\./)
})

for (const frequency of ['first', 'all']) {
  test('live turns keep the ' + frequency + ' shot setting through profile edits, reload and import', async t => {
    configure()
    const { book: { id }, chapter } = await book(t)
    await db.table('entities').update(id, { overview: 'The station café.' })
    const john = await p.createCodexEntry(id, 'John')
    const scene = await p.createStructuralEntity('scene', id, chapter.id, 'Last train', 'visualNovel')
    const key = sceneDraftKey(scene, 'original')
    const { state } = await choosePlayer((await readPlay(key)).state, john.id)
    const selections = await p.getBookProfileSelections(id)
    const profile = createSettingsProfile('visualNovel', 'Shots ' + frequency)
    const select = illustrationFrequency => saveSettingsProfile({
      ...profile, visualNovel: { ...profile.visualNovel, illustrationFrequency, automaticIllustrations: true },
    })
    select(frequency)
    await p.saveBookProfileSelections(id, { ...selections, visualNovel: profile.id })
    const approved = await imageModelLabel(id)
    const elements = ['John waits.', 'John boards.'].map(text => ({
      speaker: 'narrator', text, shot: { direction: text, focus: 'player' },
    }))
    const raw = JSON.stringify({ schemaVersion: 1, elements })
    const { saved } = await playLiveTurn(state, { kind: 'start' }, new AbortController().signal, {
      fits: () => true, summarize: async () => assert.fail('Unexpected summary'),
      generate: async () => {
        select(frequency === 'first' ? 'all' : 'first')
        return { raw }
      },
    })
    const count = frequency === 'first' ? 1 : 2
    assert.equal(planShots(saved.story).length, count)
    await queueTurnShots(saved.story, approved)
    const next = await advancePlay(saved.state)
    async function check(story, status) {
      const bindings = await readShotBindings(story)
      const { current } = visibleBindings(story, visibleShot(story), bindings)
      assert.equal(bindings.length, count)
      assert.equal(current?.elementIndex, count - 1)
      assert.equal(await readShotStatus(current), status)
      assert.equal(story.turns[0].assistantJson, raw)
    }
    await check(next.story, 'pending')
    let calls = 0
    const provider = fake(async () => { calls++; return { image: png } })
    await runImageQueue('openai', provider)
    await check(next.story, 'ready')
    const reopened = (await readPlay(key)).story
    await check(reopened, 'ready')
    await queueTurnShots(reopened, approved)
    await runImageQueue('openai', provider)
    assert.equal(calls, count)
    assert.equal(await db.table('imageJobs').where('bookId').equals(id).count(), count)
    const { decodeBookArchive, encodeBookArchive, prepareBookCopy } = await import('../src/data/book-archive.ts')
    const file = encodeBookArchive(await p.readBookArchive(id))
    const { bookId, data } = await prepareBookCopy(await decodeBookArchive(file))
    await p.writeBookArchive(data)
    t.after(() => p.deleteEntityTree(bookId))
    await check((await readPlay(data.visualNovel.states[0])).story, 'ready')
    assert.equal(await db.table('imageJobs').where('bookId').equals(bookId).count(), 0)
  })
}

test('two tabs share one private job, early delivery waits for the shot and reload never submits again', async t => {
  const { story, label, jobs, key, kate } = await fixture(t)
  const illustration = await p.saveIllustration(kate.id, output, { caption: 'Kate', alt: '', cropX: 50, cropY: 50 })
  await Promise.all([queueTurnShots(story, label), queueTurnShots(story, label)])
  const [job] = await jobs()
  assert.equal((await jobs()).length, 1)
  assert.equal(job.hiddenInQueue, true)
  assert.equal(job.task, 'image-to-image')
  assert.equal(job.sources[0].id, illustration.id)
  let calls = 0
  await runImageQueue('openai', fake(async () => { calls++; return { image: png } }))
  assert.equal(calls, 1)
  assert.equal((await readShotBindings(story)).length, 0)
  const early = (await readPlay(key)).story.shots[0]
  assert.ok(early.assetId)
  assert.equal(await readShotAsset(early), undefined)
  assert.equal((await store.listGalleryImages(key.bookId)).some(asset => asset.id === early.assetId), false)
  const { story: next } = await advancePlay(story.state)
  const [visible] = await readShotBindings(next)
  assert.equal(await readShotStatus(visible), 'ready')
  assert.equal((await readShotAsset(visible)).size, png.size)
  assert.equal(await readShotAsset({ ...visible, draftId: 'original' }), undefined)
  const resumed = await readPlay(key)
  assert.equal((await readShotBindings(resumed.story))[0].assetId, visible.assetId)
  assert.equal(resumed.state.revision, story.state.revision)
  assert.equal(resumed.story.turns[0].assistantJson, story.turns[0].assistantJson)
  await queueTurnShots(resumed.story, label)
  await runImageQueue('openai', fake(async () => { calls++; return { image: png } }))
  assert.equal(calls, 1)
  await removeTurns({ ...previewDeletion(resumed.story, visible.turnId), confirmed: true })
  assert.equal((await jobs()).length, 0)
  assert.equal(await store.getGalleryImage(visible.assetId), undefined)
})

for (const limit of [1, 2]) {
  test('the cover precedes the previous still with a model limit of ' + limit, async t => {
    const { story, label, jobs, key, kate, script } = await fixture(t, { limit })
    await queueTurnShots(story, label)
    assert.equal((await jobs())[0].task, 'text-to-image')
    await runImageQueue('openai', fake(async () => ({ image: png })))
    const prior = await finishReading((await readPlay(key)).story)
    const sheet = await p.saveIllustration(kate.id, output, { caption: 'Kate', alt: '', cropX: 50, cropY: 50 })
    const candidate = structuredClone(script.second)
    candidate.elements[0].shot = { direction: 'Kate looks outside.' }
    const next = await commitTurn(prior.state, prior, respond(prior, 'I work as a detective.'), crypto.randomUUID(), candidate)
    await queueTurnShots(next.story, label)
    const frame = (await jobs()).find(job => job.vnShot.turnId === next.state.headTurnId && job.vnShot.elementIndex === 0)
    assert.deepEqual(frame.sources.map(source => source.id), [sheet.id, prior.shots[0].assetId].slice(0, limit))
  })
}

test('a replaced shot cannot receive a late provider image or trigger a new paid request', async t => {
  const { story, label, jobs, key, script } = await fixture(t)
  await queueTurnShots(story, label)
  const claimed = await store.claimImageJob('openai', 'worker')
  const prior = await finishReading(story)
  const next = await commitTurn(prior.state, prior, regenerate(prior), crypto.randomUUID(), script.first)
  await store.completeImageJob(claimed, output)
  assert.equal((await jobs())[0].status, 'cancelled')
  assert.equal((await jobs())[0].assetId, undefined)
  await queueTurnShots(prior, label)
  assert.equal((await jobs()).length, 1)
  await queueTurnShots(next.story, label)
  const current = await finishReading(next.story)
  await commitTurn(current.state, current, regenerate(current), crypto.randomUUID(), script.first)
  let calls = 0
  await runImageQueue('openai', fake(async () => { calls++; return { image: png } }))
  assert.equal(calls, 0)
  assert.equal((await readShotBindings((await readPlay(key)).story)).length, 0)
})

test('provider failure remains local, never automatically retries, and deleting the draft cleans up the job', async t => {
  const { story, label, jobs, key, alternate } = await fixture(t)
  await queueTurnShots(story, label)
  let calls = 0
  const deps = fake(async () => { calls++; throw new Error('Unavailable') })
  await runImageQueue('openai', deps)
  const { story: visible } = await advancePlay(story.state)
  const [shot] = await readShotBindings(visible)
  assert.equal(await readShotStatus(shot), 'failed')
  await queueTurnShots(visible, label)
  await runImageQueue('openai', deps)
  assert.equal(calls, 1)
  const versions = await capturePlayVersions(alternate)
  await changeSceneDrafts(alternate, { type: 'delete', id: key.draftId, expectedPlay: versions.get(key.draftId) })
  assert.equal((await jobs()).length, 0)
  assert.equal(await readShotAsset(shot), undefined)
})

for (const variant of ['main', 'replaced', 'moved later']) {
  test('discovery image references when the earlier ending is ' + variant, async t => {
    configure()
    const { book: { id }, chapter } = await book(t)
    await db.table('entities').update(id, { overview: 'The station café.' })
    const john = await p.createCodexEntry(id, 'John')
    const source = await p.createStructuralEntity('scene', id, chapter.id, 'Meeting', 'visualNovel')
    const target = await p.createStructuralEntity('scene', id, chapter.id, 'Return', 'visualNovel')
    const label = await imageModelLabel(id)
    const signal = new AbortController().signal
    async function open(scene, player, line) {
      const { state } = await choosePlayer((await readPlay(sceneDraftKey(scene, 'original'))).state, player)
      const raw = JSON.stringify({ schemaVersion: 1, elements: [line] })
      return (await playLiveTurn(state, { kind: 'start' }, signal, {
        fits: () => true, generate: async () => ({ raw }), summarize: async () => assert.fail('Unexpected summary'),
      })).saved
    }

    const first = await open(source, john.id, {
      speaker: 'guest', text: 'Call me Emily.', shot: { direction: 'A waitress carrying tea.' },
      changes: [
        { kind: 'introduce', alias: 'guest', loreType: 'character', title: 'Emily', description: 'A waitress.' },
        { kind: 'situation', location: null, present: ['player', 'guest'] },
      ],
    })
    await queueTurnShots(first.story, label)
    await runImageQueue('openai', fake(async () => ({ image: png })))
    const finished = await finishLiveScene(first.state, signal, {
      fits: () => true, generate: async () => assert.fail('Unexpected turn'), summarize: async () => '{"summary":"John met Emily."}',
    })
    const [guest] = finished.result.discoveries
    assert.ok(guest.assetId)
    const savedId = finished.state.discoveryChoices[0].entryId
    assert.equal((await p.getEntity(savedId)).title, 'Emily')
    const next = await open(target, savedId, {
      speaker: 'narrator', text: 'You arrive at work.', shot: { focus: 'player', direction: 'Emily enters the café.' },
    })
    if (variant === 'replaced') {
      const both = await changeSceneDrafts(source, { type: 'create', name: 'No meeting', format: 'manuscript' })
      await changeSceneDrafts(both, { type: 'promote', id: both.sceneDrafts.alternatives.at(-1).id })
    } else if (variant === 'moved later') {
      await db.table('entities').update(source.id, { order: target.order + 1 })
    }
    await queueTurnShots(next.story, label)
    const jobs = await db.table('imageJobs').where('bookId').equals(id).toArray()
    const job = jobs.find(row => row.vnShot.sceneId === target.id)
    assert.equal(job.task, variant === 'main' ? 'image-to-image' : 'text-to-image')
    assert.deepEqual(job.sources.map(row => row.id), variant === 'main' ? [guest.assetId] : [])
  })
}

test('scene gallery reveals in reading order and replaces only the selected earlier shot, even across two tabs', async t => {
  const { story, label, key, jobs, script, kate } = await fixture(t)
  const source = await p.saveIllustration(kate.id, output, { caption: 'Kate', alt: '', cropX: 50, cropY: 50 })
  await queueTurnShots(story, label)
  const first = await store.claimImageJob('openai', 'first')
  await store.completeImageJob(first, output)
  assert.equal((await readSceneGallery(story)).length, 0)
  const hidden = (await readPlay(key)).story.shots[0]
  await assert.rejects(saveToGallery(hidden), /changed/)
  await assert.rejects(regenerateIllustration(hidden, label, ''), /no longer/)
  const prior = await finishReading(story)
  const second = await commitTurn(prior.state, prior, respond(prior, 'I work as a detective.'), crypto.randomUUID(), script.second)
  await queueTurnShots(second.story, label)
  await runImageQueue('openai', fake(async () => ({ image: png })))
  assert.equal((await readSceneGallery(second.story)).length, 1)
  const read = await finishReading(second.story)
  const before = await readSceneGallery(read)
  assert.deepEqual(before.map(x => [x.turn, x.line]), [[1, 2], [2, 2]])
  const [{ shot }, other] = before
  const copies = await Promise.all([saveToGallery(shot), saveToGallery(shot)])
  assert.equal(copies[0], copies[1])
  assert.notEqual(copies[0], shot.assetId)
  // The Book also has Kate’s original Codex portrait.
  const gallery = await store.listGalleryImages(key.bookId)
  assert.deepEqual(gallery.map(row => row.id).sort(), [copies[0], 'codex:' + source.id].sort())
  assert.ok((await readSceneGallery(read))[0].saved)
  await assert.rejects(regenerateIllustration(shot, label + ' stale', ''), /changed/)
  const attempts = await Promise.allSettled([1, 2].map(() => regenerateIllustration(shot, label, 'Move the train farther back.')))
  assert.equal(attempts.filter(x => x.status === 'fulfilled').length, 1)
  const work = (await jobs()).filter(j => j.status === 'queued')
  assert.equal(work.length, 1)
  assert.equal(work[0].sources[0].id, source.id)
  assert.match(work[0].prompt, /rain-streaked window[\s\S]*Move the train farther back\./)
  const [pending] = await readSceneGallery(read)
  assert.ok(pending.pending && pending.asset && pending.saved)
  await assert.rejects(regenerateIllustration(pending.shot, label, ''), /already/)
  const worker = await store.claimImageJob('openai', 'worker')
  await store.completeImageJob(worker, { ...output, seed: 782 })
  const after = await readSceneGallery(read)
  assert.equal(after[0].asset.seed, 782)
  assert.equal(after[0].saved, false)
  assert.equal(after[1].asset.id, other.asset.id)
  assert.equal(after[1].asset.seed, undefined)
  assert.equal((await store.getGalleryImage(copies[0])).seed, undefined)
  const updated = (await readPlay(key)).story
  assert.deepEqual(updated.state, read.state)
  assert.deepEqual(updated.turns, read.turns)
  await assert.rejects(saveToGallery(shot), /changed/)
  await assert.rejects(regenerateIllustration(shot, label, ''), /changed/)
  const fresh = await saveToGallery(after[0].shot)
  assert.notEqual(fresh, copies[0])
  await store.deleteGalleryImage(fresh)
  assert.equal((await readSceneGallery(updated))[0].asset.seed, 782)
  await removeTurns({ ...previewDeletion(updated, shot.turnId), confirmed: true })
  assert.equal((await jobs()).length, 0)
  assert.equal(await store.getGalleryImage(shot.assetId), undefined)
  assert.equal((await store.getGalleryImage(copies[0])).image.size, png.size)
})

test('only successful replacements rotate the pair, including under storage pressure and draft deletion', async t => {
  const { story, label, key, jobs, alternate } = await fixture(t)
  const read = await finishReading(story)
  const first = async () => (await readSceneGallery(read))[0]
  const deliver = async seed => {
    const job = await store.claimImageJob('openai', 'worker')
    await store.completeImageJob(job, { ...output, seed })
  }
  await queueTurnShots(read, label)
  await deliver(1)
  const original = await first()
  assert.equal(original.previous, undefined)
  const copy = await saveToGallery(original.shot)
  await regenerateIllustration(original.shot, label, 'Second')
  await deliver(2)
  const pair = await first()
  assert.deepEqual([pair.asset.seed, pair.previous.seed], [2, 1])
  await assert.rejects(store.deleteGalleryImage(pair.previous.id), /Visual Novel/)
  await regenerateIllustration(pair.shot, label, 'Third')
  await deliver(3)
  const latest = await first()
  assert.deepEqual([latest.asset.seed, latest.previous.seed], [3, 2])
  assert.equal(await store.getGalleryImage(pair.previous.id), undefined)
  assert.equal((await store.getGalleryImage(copy)).seed, 1)
  await assert.rejects(restoreIllustration(pair.shot), /changed/)
  // Fail the final binding write, after rotating the blobs and retiring the job.
  const full = () => { throw new DOMException('No space', 'QuotaExceededError') }
  const shots = db.table('vnShots')
  shots.hook('updating', full)
  try { await assert.rejects(restoreIllustration(latest.shot), /No space/) }
  finally { shots.hook('updating').unsubscribe(full) }
  const unchanged = await first()
  assert.deepEqual(unchanged.shot, latest.shot)
  assert.deepEqual([unchanged.asset.seed, unchanged.previous.seed], [3, 2])
  await regenerateIllustration(latest.shot, label, 'Too large')
  const worker = await store.claimImageJob('openai', 'worker')
  await assert.rejects(restoreIllustration((await first()).shot), /already/)
  await assert.rejects(store.completeImageJob(worker, { ...output, image: new Blob([new Uint8Array(20 * 1024 * 1024 + 1)]) }), /20 MiB/)
  await store.patchOwnedImageJob(worker.id, worker.owner, { status: 'failed' })
  for (const status of ['interrupted', 'cancelled']) {
    await regenerateIllustration((await first()).shot, label, status)
    const late = await store.claimImageJob('openai', 'worker')
    if (status === 'cancelled') await store.cancelImageJob(late.id)
    else await store.patchOwnedImageJob(late.id, late.owner, { status })
    await store.completeImageJob(late, output)
    const retained = await first()
    assert.deepEqual([retained.asset.seed, retained.previous.seed], [3, 2])
  }
  const versions = await capturePlayVersions(alternate)
  await changeSceneDrafts(alternate, { type: 'delete', id: key.draftId, expectedPlay: versions.get(key.draftId) })
  assert.equal((await jobs()).length, 0)
  assert.deepEqual((await db.table('galleryImages').where('bookId').equals(key.bookId).toArray()).map(row => row.id), [copy])
  await assert.rejects(restoreIllustration(latest.shot), /changed/)
})

test('failed regeneration keeps the original and a late replacement cannot restore a deleted turn', async t => {
  const { story, label, key, jobs } = await fixture(t)
  await queueTurnShots(story, label)
  await runImageQueue('openai', fake(async () => ({ image: png })))
  const read = await finishReading(story)
  const original = (await readSceneGallery(read))[0]
  await regenerateIllustration(original.shot, label, 'Rain.')
  await runImageQueue('openai', fake(async () => { throw new Error('Try later') }))
  const [failed] = await readSceneGallery(read)
  assert.ok(failed.error && !failed.pending)
  assert.equal(failed.asset.createdAt, original.asset.createdAt)
  assert.equal((await readShotAsset(failed.shot)).size, png.size)
  await queueTurnShots(read, label)
  assert.equal((await jobs()).filter(job => job.status === 'queued').length, 0)
  await regenerateIllustration(failed.shot, label, '')
  const worker = await store.claimImageJob('openai', 'worker')
  assert.doesNotMatch(worker.prompt, /Rain\./)
  await removeTurns({ ...previewDeletion(read, failed.shot.turnId), confirmed: true })
  await store.completeImageJob(worker, output)
  assert.equal((await jobs()).length, 0)
  assert.equal(await db.table('galleryImages').where('bookId').equals(key.bookId).count(), 0)
})

test('a finished scene can replace imported art and keep an independent copy without changing its ending', async t => {
  configure()
  const { book: { id }, chapter } = await book(t)
  await db.table('entities').update(id, { overview: 'The station café.' })
  const john = await p.createCodexEntry(id, 'John')
  const scene = await p.createStructuralEntity('scene', id, chapter.id, 'Meeting', 'visualNovel')
  const key = sceneDraftKey(scene, 'original')
  const { state } = await choosePlayer((await readPlay(key)).state, john.id)
  const signal = new AbortController().signal
  const raw = JSON.stringify({ schemaVersion: 1, elements: [{
    speaker: 'guest', text: 'Call me Emily.', shot: { direction: 'A waitress carrying tea.' },
    changes: [{ kind: 'introduce', alias: 'guest', loreType: 'character', title: 'Emily', description: 'A waitress.' },
      { kind: 'situation', location: null, present: ['player', 'guest'] }],
  }] })
  const { saved } = await playLiveTurn(state, { kind: 'start' }, signal, {
    fits: () => true, generate: async () => ({ raw }), summarize: async () => assert.fail('Unexpected summary'),
  })
  const label = await imageModelLabel(id)
  await queueTurnShots(saved.story, label)
  await runImageQueue('openai', fake(async () => ({ image: png })))
  const finished = await finishLiveScene(saved.state, signal, {
    fits: () => true, generate: async () => assert.fail('Unexpected turn'), summarize: async () => '{"summary":"John met Emily."}',
  })
  const [original] = await readSceneGallery(finished.story)
  await saveToGallery(original.shot)
  await regenerateIllustration(original.shot, label, '')
  const { decodeBookArchive, encodeBookArchive, prepareBookCopy } = await import('../src/data/book-archive.ts')
  const archive = await p.readBookArchive(id)
  assert.equal(archive.visualNovel.shots[0].replacementJobId, undefined)
  const { data, bookId } = await prepareBookCopy(await decodeBookArchive(encodeBookArchive(archive)))
  await p.writeBookArchive(data)
  t.after(() => p.deleteEntityTree(bookId))
  await runImageQueue('openai', fake(async () => ({ image: png })))
  const restored = await readPlay(data.visualNovel.states[0])
  const [item] = await readSceneGallery(restored.story)
  assert.ok(item.asset && item.saved && !item.pending)
  assert.equal(item.shot.jobId, undefined)
  assert.equal((await store.listGalleryImages(bookId)).length, 1)
  await regenerateIllustration(item.shot, await imageModelLabel(bookId), 'Blue apron.')
  const worker = await store.claimImageJob('openai', 'worker')
  await store.completeImageJob(worker, { ...output, seed: 511 })
  const after = await readPlay(restored.state)
  assert.deepEqual(after.result, restored.result)
  const [picture] = await readSceneGallery(after.story)
  assert.equal(picture.asset.seed, 511)
  assert.equal(picture.asset.id, after.result.discoveries[0].assetId)
  await restoreIllustration(picture.shot)
  const [swapped] = await readSceneGallery(after.story)
  assert.equal(swapped.asset.id, after.result.discoveries[0].assetId)
  assert.equal(swapped.previous.seed, 511)
  assert.equal(swapped.saved, true)
  assert.deepEqual((await readPlay(restored.state)).result, restored.result)
  assert.equal((await store.listGalleryImages(bookId))[0].seed, undefined)
  await decodeBookArchive(encodeBookArchive(await p.readBookArchive(bookId)))
})

const { readReferences, changeReferences } = await import('../src/features/codex/visual-reference-service.ts')
const { resolveReferences } = await import('../src/features/visual-novel/media/references.ts')
const { defaultReferences } = await import('../src/features/settings/illustration-references.ts')
const { readNovelProfiles, setIllustrationReferences } = await import('../src/features/settings/visual-novel-profiles.ts')
const options = { ...defaultReferences, characterSheet: true, environment: true }
const sheetSlot = 'lore-character:character-sheet'
const environmentSlot = 'lore-place:environment'

function mockImageEncoding(t, beforeDecode) {
  const prior = { document: globalThis.document, createImageBitmap: globalThis.createImageBitmap }
  t.after(() => {
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete globalThis[key]
      else globalThis[key] = value
    }
  })
  let decoded = 0
  globalThis.createImageBitmap = async () => {
    decoded++
    if (beforeDecode) await beforeDecode(decoded)
    return { width: 1, height: 1, close() {} }
  }
  globalThis.document = { createElement: () => ({ getContext: () => ({ drawImage() {} }), toBlob: callback => callback(png) }) }
  return () => decoded
}

async function addDefault(bookId, entryId, slotId, name = 'Private notes') {
  const load = () => readReferences(bookId, entryId)
  const image = new Blob([png, 'embedded private metadata'], { type: 'image/png' })
  await changeReferences(await load(), {
    action: 'save', slotId, pixels: { ...output, image }, details: { name, description: 'private description', tags: ['secret'] },
  })
  const state = await load()
  const row = state.images.find(item => item.name === name)
  if (!row.isDefault) await changeReferences(state, { action: 'prefer', id: row.id })
  return row.id
}

test('five café shots use the v2 reaction index, preserve continuity and review an earlier shot before charging', async t => {
  configure(3)
  const decoded = mockImageEncoding(t)
  const { book: { id }, chapter } = await book(t)
  await db.table('entities').update(id, { overview: 'The station café.' })
  const scene = await p.createStructuralEntity('scene', id, chapter.id, 'Meeting', 'visualNovel')
  const key = sceneDraftKey(scene, 'original')
  const player = await p.createCodexEntry(id, 'John')
  const alice = await p.createCodexEntry(id, 'Alice')
  const bob = await p.createCodexEntry(id, 'Bob')
  const cafe = await p.createCodexEntry(id, 'Café', 'Place')
  const street = await p.createCodexEntry(id, 'Street', 'Place')
  const cover = entry => p.saveIllustration(entry.id, output, { caption: '', alt: '', cropX: 50, cropY: 50 })
  const aliceCover = await cover(alice)
  const bobCover = await cover(bob)
  const streetCover = await cover(street)
  const sheet = await addDefault(id, alice.id, sheetSlot)
  const environment = await addDefault(id, cafe.id, environmentSlot)
  const profile = (await readNovelProfiles(id)).selected('visualNovel')
  await setIllustrationReferences(id, options, profile)
  const label = await imageModelLabel(id)
  const { state } = await choosePlayer((await readPlay(key)).state, player.id)
  let story = structuredClone(scriptedScene(key, player.id, { entryId: alice.id, name: alice.title }).story)
  story.state.revision = state.revision
  story.opening.inputRevision = 'live-fixture'
  const cast = { player, alice, bob, cafe, street }
  story.entries = Object.values(cast).map(entry => ({ entryId: entry.id, loreTypeId: entry.typeId, title: entry.title }))
  story.opening.referenceMap = Object.fromEntries(Object.entries(cast).map(([name, entry]) => [name, { kind: 'codex', entryId: entry.id }]))
  const location = name => [{ kind: 'situation', location: name, present: ['player', 'alice', 'bob'] }]
  const parts = [{ kind: 'do', text: 'glance at the door' }, { kind: 'say', text: 'Alice, look.' }]
  const pictures = []
  async function turn(speaker, shot, changes, reply = false) {
    const request = reply ? respond(story, parts) : pictures.length ? continueStory(story) : start(story)
    const raw = JSON.stringify({ schemaVersion: 2, elements: [{ speaker, text: 'The moment.', shot, changes }],
      playerResponse: reply ? [{ speaker: 'narrator', text: 'You glance at the door.' }, { speaker: 'player', text: 'Alice, look.' }] : undefined })
    const saved = await commitTurn(pictures.length ? story.state : state, story, request, crypto.randomUUID(), parseTurn(raw, story, request))
    await queueTurnShots(saved.story, label)
    const jobs = await db.table('imageJobs').where('bookId').equals(id).toArray()
    const active = jobs.filter(row => row.vnShot.turnId === saved.state.headTurnId)
    assert.equal(active.length, 1)
    const job = active[0]
    assert.equal(job.vnShot.elementIndex, reply ? 2 : 0)
    assert.equal(job.task, 'image-to-image')
    assert.doesNotMatch(job.prompt, /Private notes|private description|secret|Alice, look|glance at the door|reference-/)
    if (reply) assert.equal(visibleShot(saved.story).target, pictures.at(-1).requestId)
    await runImageQueue('openai', fake(async () => ({ image: png })))
    story = await finishReading((await readPlay(key)).story)
    const binding = story.shots.find(row => row.turnId === saved.state.headTurnId)
    assert.ok(binding.assetId)
    pictures.push(binding)
    return job
  }
  const ids = job => job.sources.map(source => source.id)
  const first = await turn('alice', { direction: 'At the window.' }, location('cafe'))
  assert.deepEqual(ids(first), [sheet, environment])
  assert.equal(first.sources[0].data.size, png.size, 'Send newly encoded pixels')
  assert.ok((await db.table('visualReferences').get(sheet)).image.size > png.size, 'Keep the original file')
  assert.match(first.prompt, /Image 1: Match the face.*Alice[\s\S]*Image 2: Use the architecture.*Café/)
  assert.doesNotMatch(first.prompt, /Image 3/)
  const second = await turn('alice', { direction: 'Alice stands up.' })
  assert.deepEqual(ids(second), [sheet, pictures[0].assetId, environment])
  assert.match(second.prompt, /Image 2: Keep the earlier scene[\s\S]*Image 3: Use the architecture/)
  const third = await turn('alice', { focus: 'bob', direction: 'Bob stands in the doorway.' }, undefined, true)
  assert.deepEqual(ids(third), [bobCover.id, pictures[1].assetId, environment])
  assert.doesNotMatch(third.prompt, /sheet panels/)
  const fourth = await turn('narrator', { direction: 'The whole café.' })
  assert.deepEqual(ids(fourth), [environment, pictures[2].assetId])
  const fifth = await turn('alice', { direction: 'Alice goes outside.' }, location('street'))
  assert.deepEqual(ids(fifth), [sheet, streetCover.id])
  assert.ok(decoded() > 0)

  const before = await reviewIllustration(pictures[1])
  assert.deepEqual(before.references, ['Character sheet · Alice', 'Previous illustration', 'Environment · Café'])
  const other = await addDefault(id, alice.id, sheetSlot, 'New look')
  await assert.rejects(regenerateIllustration(pictures[1], label, '', before.version), /reference images changed/)
  assert.equal(await db.table('imageJobs').where('bookId').equals(id).count(), 5)
  const after = await reviewIllustration(pictures[1])
  await regenerateIllustration(pictures[1], label, 'Move the cup.', after.version)
  const pending = (await db.table('imageJobs').where('bookId').equals(id).toArray()).find(row => row.status === 'queued')
  assert.deepEqual(ids(pending), [other, pictures[0].assetId, environment])
  assert.match(pending.prompt, /Move the cup\.$/)
  assert.equal((await p.getIllustration(alice.id)).id, aliceCover.id)
})

test('dedicated references require consent, visibility and a matching type, with cover fallback and no unused uploads', async t => {
  const { createWorld, setBookWorld, moveEntryToWorld, setWorldEntryHidden } = await import('../src/features/worlds/world-service.ts')
  const decoded = mockImageEncoding(t)
  const { book: { id } } = await book(t)
  const world = await createWorld('Shared')
  await setBookWorld(id, world.id)
  const character = await p.createCodexEntry(id, 'Alice')
  const cover = await p.saveIllustration(character.id, output, { caption: '', alt: '', cropX: 50, cropY: 50 })
  const sheet = await addDefault(id, character.id, sheetSlot)
  const role = { kind: 'codex', role: 'focus', entryId: character.id, subject: 'Alice' }
  const resolve = (references, limit = 1) => resolveReferences({ bookId: id, prompt: 'Plain', references }, limit, async () => undefined)
  const plain = await resolve([role])
  assert.equal(plain.sources[0].id, cover.id)
  assert.equal(plain.prompt, 'Plain')
  const preferred = { ...role, slot: sheetSlot }
  assert.equal((await resolve([preferred], 0)).sources.length, 0)
  assert.equal(decoded(), 0)
  assert.equal((await resolve([preferred])).sources[0].id, sheet)
  await db.table('visualReferences').update(sheet, { image: new Blob(['broken']) })
  assert.equal((await resolve([preferred])).sources[0].id, cover.id)
  await db.table('visualReferences').update(sheet, { image: png })
  await p.updateCodexCategory(character.id, 'Place')
  assert.equal((await resolve([preferred])).sources[0].id, cover.id)
  await p.updateCodexCategory(character.id, 'Character')
  const moved = await moveEntryToWorld(id, character.id)
  const shared = { ...preferred, entryId: moved.id }
  const sharedOnly = await resolve([shared])
  assert.match(sharedOnly.prompt, /Match the face/)
  await assert.rejects(resolveReferences({
    bookId: id, prompt: 'At the window.', references: [shared, { kind: 'asset', role: 'previous', assetId: 'earlier' }],
  }, 2, async () => {
    await setWorldEntryHidden(id, moved.id, true)
    return undefined
  }), /reference images changed/)
  assert.equal((await resolve([shared])).sources.length, 0)
  const { book: other } = await book(t)
  const foreign = await p.createCodexEntry(other.id, 'Alice')
  await addDefault(other.id, foreign.id, sheetSlot)
  assert.equal((await resolve([{ ...preferred, entryId: foreign.id }])).sources.length, 0)
})

test('play references follow Book-only and shared edits without enabling automation or starting jobs', async t => {
  const { book: a } = await book(t)
  const { book: b } = await book(t)
  const profile = createSettingsProfile('visualNovel', 'Shared pictures')
  for (const owner of [a, b]) {
    const current = await p.getBookProfileSelections(owner.id)
    await p.saveBookProfileSelections(owner.id, { ...current, visualNovel: profile.id })
  }
  const get = async owner => (await readNovelProfiles(owner.id)).selected('visualNovel')
  const baseline = await get(a)
  assert.equal(baseline.visualNovel.illustrationReferences, undefined)
  await setIllustrationReferences(a.id, options, baseline, await p.novelProfileLinks(baseline))
  assert.deepEqual((await get(b)).visualNovel.illustrationReferences, options)
  await assert.rejects(setIllustrationReferences(a.id, defaultReferences, baseline), /changed in another editor/)
  await setIllustrationReferences(a.id, { ...options, previous: false }, await get(a))
  assert.notEqual((await get(a)).id, (await get(b)).id)
  assert.equal((await get(a)).visualNovel.illustrationReferences.previous, false)
  assert.equal((await get(b)).visualNovel.illustrationReferences.previous, true)
  assert.equal((await get(a)).visualNovel.automaticIllustrations, false)
  assert.equal(await db.table('imageJobs').where('bookId').anyOf([a.id, b.id]).count(), 0)
})

test('model limits count only resolved inputs and renumber guidance when the focus is missing', async t => {
  const decoded = mockImageEncoding(t)
  const { book: { id } } = await book(t)
  const cafe = await p.createCodexEntry(id, 'Café', 'Place')
  const environment = await addDefault(id, cafe.id, environmentSlot)
  const plan = { bookId: id, prompt: 'At dusk.', references: [
    { role: 'focus', kind: 'codex', entryId: 'missing', slot: sheetSlot },
    { role: 'previous', kind: 'asset', assetId: 'prior' },
    { role: 'location', kind: 'codex', entryId: cafe.id, subject: 'Café', slot: environmentSlot },
  ] }
  const prior = async () => ({ ...output, id: 'prior', createdAt: 1 })
  const one = await resolveReferences(plan, 1, prior)
  assert.deepEqual(one.sources.map(row => row.id), ['prior'])
  assert.equal(one.prompt, plan.prompt)
  assert.equal(decoded(), 0)
  const two = await resolveReferences(plan, 2, prior)
  assert.deepEqual(two.sources.map(row => row.id), ['prior', environment])
  assert.match(two.prompt, /Image 1: Keep the earlier scene[\s\S]*Image 2: Use the architecture/)
  const pending = await resolveReferences(plan, 2, async () => undefined)
  assert.deepEqual(pending.sources.map(row => row.id), [environment])
  assert.match(pending.prompt, /Image 1: Use the architecture/)
  assert.doesNotMatch(pending.prompt, /Image 2/)
})

test('a text-only model skips all images and a source-required model never queues a blind retry', async t => {
  const { story, kate, key, jobs } = await fixture(t)
  const decoded = mockImageEncoding(t)
  const slot = await addDefault(key.bookId, kate.id, sheetSlot)
  const visual = (await readNovelProfiles(key.bookId)).selected('visualNovel')
  await setIllustrationReferences(key.bookId, options, visual)
  const selections = await p.getBookProfileSelections(key.bookId)
  const image = loadSettingsProfiles().profiles.find(row => row.id === selections.image)
  const favorite = image.media.favorites[0]
  const setTask = task => saveSettingsProfile({ ...image, media: { ...image.media, favorites: [{ ...favorite, tasks: [task] }] } })
  setTask('text-to-image')
  const label = await imageModelLabel(key.bookId)
  assert.match(label, /cannot use reference images/)
  await queueTurnShots(story, label)
  assert.equal(decoded(), 0)
  assert.equal((await jobs())[0].task, 'text-to-image')
  assert.equal((await jobs())[0].sources.length, 0)
  await runImageQueue('openai', fake(async () => ({ image: png })))
  const revealed = await finishReading((await readPlay(key)).story)
  await changeReferences(await readReferences(key.bookId, kate.id), { action: 'remove', id: slot })
  setTask('image-to-image')
  await assert.rejects(reviewIllustration(revealed.shots[0]), /requires a reference image/)
  assert.equal((await jobs()).length, 1)
  assert.equal(await readShotStatus(revealed.shots[0]), 'ready')
})

test('Every line prepares and generates up to three images in parallel before the reader advances', async t => {
  configure()
  const { book: { id }, chapter } = await book(t)
  await db.table('entities').update(id, { overview: 'The station café.' })
  const john = await p.createCodexEntry(id, 'John')
  const scene = await p.createStructuralEntity('scene', id, chapter.id, 'Meeting', 'visualNovel')
  const { state } = await choosePlayer((await readPlay(sceneDraftKey(scene, 'original'))).state, john.id)
  const sheet = await addDefault(id, john.id, sheetSlot)
  const profiles = await readNovelProfiles(id)
  const profile = createSettingsProfile('visualNovel', 'Parallel images')
  const select = illustrationMode => saveSettingsProfile({ ...profile, visualNovel: {
    ...profile.visualNovel, illustrationMode, automaticIllustrations: true, illustrationReferences: options,
  } })
  select('line')
  await p.saveBookProfileSelections(id, { ...profiles.selections, visualNovel: profile.id })
  const approved = await imageModelLabel(id)
  const elements = ['The train stops.', 'A door opens.', 'John boards.', 'The train leaves.']
    .map(text => ({ speaker: 'narrator', text }))
  const { saved } = await playLiveTurn(state, { kind: 'start' }, new AbortController().signal, {
    fits: () => true, summarize: async () => assert.fail('Unexpected summary'),
    generate: async () => ({ raw: JSON.stringify({ schemaVersion: 2, elements }) }),
  })
  select('cinematic') // The saved turn still uses Every line.
  const jobs = () => db.table('imageJobs').where('bookId').equals(id).toArray()
  const release = Promise.withResolvers()
  const fourth = Promise.withResolvers()
  mockImageEncoding(t, async index => {
    if (index === 4) fourth.resolve()
    if (index !== 3) await release.promise
  })
  // Hold two decodes. The third must enqueue its job and start the fourth
  // without waiting for either slow reference or a click on Next.
  const timer = setTimeout(release.resolve, 5000)
  const queued = queueTurnShots(saved.story, approved)
  try {
    await Promise.race([fourth.promise, queued])
    assert.equal((await jobs()).length, 1)
  } finally {
    clearTimeout(timer)
    release.resolve()
    await queued
  }
  const requests = await jobs()
  assert.equal(requests.length, 4)
  assert.ok(requests.every(job => job.sources[0]?.id === sheet))

  const ready = Promise.withResolvers()
  const deadline = setTimeout(ready.resolve, 5000)
  let active = 0, peak = 0
  try {
    await runImageQueue('openai', fake(async () => {
      peak = Math.max(peak, ++active)
      if (active === 3) ready.resolve()
      await ready.promise
      active--
      return { image: png }
    }))
  } finally { clearTimeout(deadline) }
  assert.equal(peak, 3)
  assert.deepEqual((await readSceneGallery(saved.story)).map(row => row.line), [1])
  const pictures = await readSceneGallery(await finishReading(saved.story))
  assert.deepEqual(pictures.map(row => row.line), [1, 2, 3, 4])
  assert.ok(pictures.every(row => row.asset))
})

test('speaker mode binds two local portraits, returns to the first, and restores them without new jobs', async t => {
  configure()
  const { book: { id }, chapter } = await book(t)
  await db.table('entities').update(id, { overview: 'The station café.' })
  const john = await p.createCodexEntry(id, 'John')
  const scene = await p.createStructuralEntity('scene', id, chapter.id, 'Meeting', 'visualNovel')
  const key = sceneDraftKey(scene, 'original')
  const { state } = await choosePlayer((await readPlay(key)).state, john.id)
  const { setIllustrationTiming, setAutomaticIllustrations } = await import('../src/features/settings/visual-novel-profiles.ts')
  const profile = async () => (await readNovelProfiles(id)).selected('visualNovel')
  await setIllustrationTiming(id, { illustrationMode: 'speaker', illustrationFrequency: 'all' }, await profile())
  assert.equal((await profile()).visualNovel.automaticIllustrations, false)
  await setAutomaticIllustrations(id, true)
  const approved = await imageModelLabel(id)
  const changes = ['Anna', 'Kate'].flatMap(title => [
    { kind: 'introduce', alias: title.toLowerCase(), title, loreType: 'character', description: 'A traveler.' },
    { kind: 'enter', target: title.toLowerCase() },
  ])
  const raw = JSON.stringify({ schemaVersion: 2, elements: [
    { speaker: 'anna', text: 'Which train?', changes },
    { speaker: 'kate', text: 'The last one.' },
    { speaker: 'anna', text: 'Hurry!' },
  ] })
  const { saved } = await playLiveTurn(state, { kind: 'start' }, new AbortController().signal, {
    fits: () => true, summarize: async () => assert.fail('Unexpected summary'),
    generate: async messages => {
      assert.match(messages[0].content, /in-room speaker/)
      return { raw }
    },
  })
  await queueTurnShots(saved.story, approved)
  assert.equal((await readSceneGallery(saved.story)).length, 1)
  let calls = 0
  await runImageQueue('openai', fake(async () => { calls++; return { image: png } }))
  const second = await advancePlay(saved.state)
  const pictures = await readSceneGallery(second.story)
  assert.deepEqual(pictures.map(row => row.line), [1, 2])
  assert.equal(visibleShot(second.story).target, pictures[1].shot.requestId)
  const last = await advancePlay(second.state)
  assert.equal(visibleShot(last.story).target, pictures[0].shot.requestId)
  assert.equal(calls, 2)
  await setIllustrationTiming(id, { illustrationMode: 'line', illustrationFrequency: 'first' }, await profile())
  const { decodeBookArchive, encodeBookArchive, prepareBookCopy } = await import('../src/data/book-archive.ts')
  const file = encodeBookArchive(await p.readBookArchive(id))
  const { bookId, data } = await prepareBookCopy(await decodeBookArchive(file))
  await p.writeBookArchive(data)
  t.after(() => p.deleteEntityTree(bookId))
  const { story } = await readPlay(data.visualNovel.states[0])
  assert.equal(story.turns[0].assistantJson, raw)
  assert.equal(story.turns[0].illustrationMode, 'speaker')
  const restored = await readSceneGallery(story)
  assert.equal(restored.length, 2)
  assert.equal(visibleShot(story).target, restored[0].shot.requestId)
  assert.equal(await readShotStatus(restored[0].shot), 'ready')
  assert.equal(await db.table('imageJobs').where('bookId').equals(bookId).count(), 0)
})

test('manual NovelAI review uses the revealed line, eligible Look and only enabled Book sizes', async t => {
  const { prepareMoment, reviewMoment } = await import('../src/features/visual-novel/media/moment.ts')
  const { writeCatalog } = await import('../src/features/images/media-catalog.ts')
  const { story, key, alternate, kate, jobs } = await fixture(t)
  const { bookId, sceneId, draftId } = key
  const turnId = story.state.headTurnId
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('Preparation must stay local'))
  const first = await prepareMoment(story.state, turnId, 0)
  assert.equal(first.prompt, 'game cg, dusk')
  assert.equal(first.character, '')
  assert.equal(reviewMoment(first), undefined, 'No NovelAI favorite in the Book')
  await assert.rejects(prepareMoment(story.state, turnId, 1), /unavailable/)
  const both = await changeSceneDrafts(alternate, { type: 'create', format: 'visualNovel', name: 'Detour' })
  const sibling = both.sceneDrafts.alternatives.at(-1).id
  const later = await p.createStructuralEntity('scene', bookId, alternate.parentId, 'Later')
  await db.table('entities').update(kate.id, { visualIdentity: {
    eyes: 'Green', hair: 'brown_hair', clothes: 'Shirt', accessories: 'Hat', expression: 'Grin',
  } })
  const outfit = (name, anchor) => ({ id: name, name, anchor, changes: { clothes: name, accessories: '' },
    references: ['private image'], preview: 'private preview' })
  const current = outfit('Red coat', { scope: 'draft', sceneId, draftId })
  const others = [outfit('Blue dress', { scope: 'from', sceneId: later.id }),
    outfit('Black suit', { scope: 'draft', sceneId, draftId: sibling })]
  const dress = looks => writeCatalog(db, bookId, { labels: [], collections: [], wardrobes: [{ entryId: kate.id, looks }] })
  await dress([...others, current])

  const favorite = id => imageFavorite(documentedImageModels.find(row => row.id === id), [])
  const auto = favorite('gpt-image-1')
  const manual = { ...favorite('nai-diffusion-4-5-full'), defaultSize: '1216x832', enabledSizes: ['1216x832'] }
  const media = { defaultAlias: auto.alias, favorites: [auto, manual] }
  const image = createSettingsProfile('image', 'Two providers')
  const visual = createSettingsProfile('visualNovel', 'Automatic OpenAI')
  saveSettingsProfile({ ...image, media })
  saveSettingsProfile({ ...visual, visualNovel: { ...visual.visualNovel, automaticIllustrations: true, imageAlias: auto.alias } })
  await p.saveBookProfileSelections(bookId, { ...await p.getBookProfileSelections(bookId), image: image.id, visualNovel: visual.id })
  const approved = await imageModelLabel(bookId)
  const { state } = await finishReading(story)
  await assert.rejects(prepareMoment(story.state, turnId, 0), /changed/)
  const draft = await prepareMoment(state, turnId, 2)
  assert.equal(draft.prompt, 'game cg, station café, dusk')
  assert.equal(draft.character, 'green eyes, brown hair, red coat, wry smile')
  assert.doesNotMatch(JSON.stringify(draft), /Blue dress|Black suit|private|sugars|Leaning closer/i)
  assert.deepEqual(draft.models.map(item => item.alias), [manual.alias])
  assert.equal(reviewMoment({ ...draft, size: '1024x1024' }), undefined)
  const { target, spec, estimate } = reviewMoment(draft)
  assert.deepEqual(target, { ...key, turnId, elementIndex: 2, headTurnId: turnId,
    revision: state.revision, contextId: state.contextId, cursor: state.cursor })
  assert.equal(spec.size.value, '1216x832')
  assert.equal(estimate.kind, 'unknown')
  assert.equal(estimate.paid, 20)
  assert.deepEqual(spec.novelaiCharacters, [{ positive: draft.character, negative: '' }])
  assert.equal(spec.sources, undefined)
  assert.equal(reviewMoment({ ...draft, character: ' ' }).spec.novelaiCharacters, undefined)
  assert.match(reviewMoment({ ...draft, character: 'one|two' }).error, /one character/)
  await dress([...others, current, outfit('Tie', current.anchor)])
  assert.equal((await prepareMoment(state, turnId, 2)).character, '')
  await dress(others)
  assert.match((await prepareMoment(state, turnId, 2)).character, /shirt, hat/)
  assert.equal(await imageModelLabel(bookId), approved)
  assert.match(illustrationChoice(media, manual.alias).error, /manual-only/)
  assert.equal((await jobs()).length, 0)
  assert.equal(network.mock.callCount(), 0)
})

test('a remote line cannot supply the caller, a future setting or an inactive branch to a preview', async t => {
  const { prepareMoment } = await import('../src/features/visual-novel/media/moment.ts')
  const { story, script } = await fixture(t)
  const opening = await finishReading(story)
  const previous = await commitTurn(opening.state, opening, continueStory(opening), crypto.randomUUID(), script.second)
  const old = await finishReading(previous.story)
  const request = regenerate(old)
  const friend = story.opening.referenceMap.friend
  const player = story.opening.referenceMap.player
  const phone = { speaker: friend, speakerLabel: 'Kate', text: 'Secret', channel: 'phone',
    expression: 'Caller smile', pose: 'Caller pose' }
  const elements = [phone, { ...phone, shot: { focus: player, direction: 'Caller in the distance' } },
    { speaker: 'narrator', speakerLabel: 'Narrator', text: 'Future' }]
  const call = { location: null, present: [player], time: 'Noon', remote: [{ character: friend, channel: 'phone' }] }
  const changes = [{ atElement: 0, value: { kind: 'situation', value: call } },
    { atElement: 2, value: { kind: 'situation', value: { ...call, time: 'Midnight' } } }]
  const replacement = await commitTurn(old.state, old, request, crypto.randomUUID(), {
    schemaVersion: 1, assistantJson: JSON.stringify({ elements, changes }), elements, changes,
  })
  const { state } = replacement
  await assert.rejects(prepareMoment(state, old.state.headTurnId, 0), /unavailable/)
  await assert.rejects(prepareMoment(state, state.headTurnId, 1), /unavailable/)
  const saved = await finishReading(replacement.story)
  for (const index of [0, 1]) {
    const draft = await prepareMoment(saved.state, state.headTurnId, index)
    assert.equal(draft.character, '')
    assert.equal(draft.prompt, 'game cg, noon')
    assert.doesNotMatch(JSON.stringify(draft), /caller|secret|midnight|Kate|Nina/i)
  }
  const earlier = await prepareMoment(saved.state, opening.state.headTurnId, 1)
  assert.match(earlier.prompt, /station café, dusk, rain-streaked window/)
  assert.equal(earlier.target.turnId, opening.state.headTurnId)
})
