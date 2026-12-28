import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'
import { previewDeletion, start } from '../src/features/interactive-story/index.ts'
import { scriptedScene } from '../src/features/interactive-story/scripted.ts'
import { shotRequestId } from '../src/features/interactive-story/result.ts'
import { portableShots, validateShotAssets } from '../src/data/vn-archive-images.ts'

const { book, db, p } = await persistenceTestEnvironment()
const { advancePlay, choosePlayer, commitTurn, readPlay, removeTurns } = await import('../src/data/visual-novel.ts')
const { readShotAsset, readShotStatus } = await import('../src/features/visual-novel/media/queue.ts')
const { listGalleryImages } = await import('../src/features/images/image-store.ts')

function shotFor(key, turnId, elementIndex = 1) {
  return { ...key, turnId, elementIndex, requestId: shotRequestId(key, turnId, elementIndex) }
}

function picture(bookId) {
  const image = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6AAAAAElFTkSuQmCC', 'base64')], { type: 'image/png' })
  return { id: crypto.randomUUID(), bookId, kept: false, kind: 'image', prompt: 'A rainy window.',
    createdAt: Date.now(), width: 1, height: 1, image, thumbnail: image }
}

test('the portable shot inventory preserves completed and unavailable requests without device jobs', () => {
  const key = { bookId: 'owner', sceneId: 'station', draftId: 'original' }
  const image = picture(key.bookId)
  const ready = { ...shotFor(key, 'v1'), assetId: image.id }
  const pending = shotFor(key, 'v2')
  const local = [ready, pending].map(shot => ({
    ...shot, jobId: 'job-' + shot.turnId, providerJobId: 'ticket', localConnectionFingerprint: 'device',
  }))
  const shots = portableShots(local)
  assert.deepEqual(shots, [ready, pending])
  assert.equal(local[0].jobId, 'job-v1')
  const turns = shots.map(shot => ({ id: shot.turnId, elements: [{}, { shot: { direction: 'A rainy window.' } }] }))
  const check = (bindings = shots, galleryImages = [image], imageJobs = []) =>
    validateShotAssets({ visualNovel: { shots: bindings, turns }, galleryImages, imageJobs })
  check()
  assert.throws(() => check(undefined, []), /missing/i)
  assert.throws(() => check([pending]), /unbound/i)
  assert.throws(() => check([{ ...ready, requestId: pending.requestId }]), /request/i)
  assert.throws(() => check([{ ...shotFor(key, 'v1', 0), assetId: image.id }]), /request/i)
  assert.throws(() => check([ready, { ...pending, assetId: ready.assetId }]), /private/i)
  const previous = { ...image, id: 'previous', createdAt: image.createdAt - 1 }
  const pair = { ...ready, previousAssetId: previous.id }
  check([pair], [image, previous])
  assert.throws(() => check([pair]), /missing/i)
  assert.throws(() => check([pair, { ...pending, assetId: previous.id }], [image, previous]), /private/i)
  assert.throws(() => check([{ ...pending, previousAssetId: previous.id }], [previous]), /previous/i)
  for (const patch of [{ kept: true }, { bookId: 'other' }, { provider: 'novelai' }, { createdAt: image.createdAt }]) {
    assert.throws(() => check([pair], [image, { ...previous, ...patch }]), /private|manual|previous/i)
  }
  assert.throws(() => check(local), /field/i)
  assert.throws(() => check(undefined, undefined, [{ vnShot: pending }]), /job/i)
  assert.throws(() => check(undefined, undefined, [{ assetId: image.id }]), /job/i)
  for (const patch of [{ kept: true }, { bookId: 'foreign' }, { kind: 'video' }, { sourceIds: ['hidden'] }, { providerJobId: 'ticket' }]) {
    assert.throws(() => check(undefined, [{ ...image, ...patch }]), /private|field/i)
  }
})

async function restoreBinding(t) {
  const { book: { id: bookId }, chapter } = await book(t)
  await db.table('entities').update(bookId, { overview: 'The station café.' })
  const { id: sceneId } = await p.createStructuralEntity('scene', bookId, chapter.id, 'Meeting', 'visualNovel')
  const key = { bookId, sceneId, draftId: 'original' }
  const player = await p.createCodexEntry(bookId, 'John')
  const { state } = await choosePlayer((await readPlay(key)).state, player.id)
  const { story, first } = scriptedScene(key, player.id, { name: 'Kate' })
  story.state.revision = state.revision
  const turnId = crypto.randomUUID()
  const saved = await commitTurn(state, story, start(story), turnId, first)
  const asset = picture(bookId)
  const shot = { ...shotFor(key, turnId), assetId: asset.id }
  await db.table('galleryImages').add(asset)
  await db.table('vnShots').add(shot)
  return { bookId, asset, shot, saved }
}

test('a jobless still is private until revealed and is cleaned up with its turn', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected provider request'))
  const { bookId, shot, asset, saved } = await restoreBinding(t)
  assert.equal(await readShotAsset(shot), undefined)
  assert.ok(!(await listGalleryImages(bookId)).some(row => row.id === asset.id))
  const visible = await advancePlay(saved.state)
  assert.equal(await readShotStatus(shot), 'ready')
  assert.equal((await readShotAsset(shot)).size, asset.image.size)
  assert.equal(await readShotAsset({ ...shot, assetId: 'foreign' }), undefined)
  assert.equal(await readShotAsset({ ...shot, jobId: 'other' }), undefined)
  assert.equal(await readShotAsset({ ...shot, draftId: 'private' }), undefined)
  await removeTurns({ ...previewDeletion(visible.story, shot.turnId), confirmed: true })
  assert.equal(await readShotAsset(shot), undefined)
  assert.equal(await db.table('galleryImages').get(asset.id), undefined)
  assert.equal(await db.table('imageJobs').where('bookId').equals(bookId).count(), 0)
  assert.equal(network.mock.callCount(), 0)
})

test('removing a restored Book deletes its imported private still and leaves other Books alone', async t => {
  const first = await restoreBinding(t)
  const other = await restoreBinding(t)
  await p.deleteEntityTree(first.bookId)
  assert.equal(await db.table('galleryImages').get(first.asset.id), undefined)
  assert.equal((await db.table('galleryImages').get(other.asset.id)).bookId, other.bookId)
})

test('a stale device job cannot grant access to another shot’s private image after export', async t => {
  const { bookId, shot, saved } = await restoreBinding(t)
  await advancePlay(saved.state)
  const { readVisualNovelArchive } = await import('../src/data/vn-archive-storage.ts')
  const read = () => readVisualNovelArchive(db, bookId, [])
  const jobId = crypto.randomUUID()
  await db.table('vnShots').put({ ...shot, jobId })
  await assert.rejects(read(), /does not match its job/)
  assert.equal(await readShotAsset(shot), undefined)
  const job = { id: jobId, bookId, status: 'completed', vnShot: shot, assetId: shot.assetId }
  await db.table('imageJobs').add({ ...job, assetId: 'stale' })
  await assert.rejects(read(), /does not match its job/)
  await db.table('imageJobs').put({ ...job, vnShot: { ...shot, requestId: 'other' } })
  await assert.rejects(read(), /does not match its job/)
  await db.table('imageJobs').put(job)
  const [portable] = (await read()).shots
  assert.deepEqual(portable, shot)
})
