import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'
import { start } from '../src/features/interactive-story/engine.ts'
import { shotRequestId } from '../src/features/interactive-story/result.ts'
import { scriptedScene } from '../src/features/interactive-story/scripted.ts'

const { book, db, p } = await persistenceTestEnvironment()
const { encodeBookArchive, decodeBookArchive } = await import('../src/data/book-archive.ts')
const { advancePlay, choosePlayer, commitTurn, readPlay } = await import('../src/data/visual-novel.ts')
const { playTables } = await import('../src/data/visual-novel-tables.ts')
const { archiveContentHash } = await import('../src/features/sync/sync-hash.ts')
const { getBookSyncState, getSyncLink, replaceConnectedBookArchive, saveSyncConnection, writeConnectedBookArchive } =
  await import('../src/features/sync/sync-persistence.ts')
const { importRemoteRecoveryCopy, syncBookNow } = await import('../src/features/sync/sync-service.ts')
const { SYNC_SETTINGS_KEY } = await import('../src/features/sync/sync-settings.ts')

const endpoint = 'https://sync.example.test'
const capture = async id => encodeBookArchive(await p.readBookArchive(id))
const hash = async id => archiveContentHash(await capture(id))

async function fixture(t) {
  const { book: { id }, chapter } = await book(t)
  const proseOnly = await capture(id)
  await db.table('entities').update(id, { overview: 'A rainy station.' })
  const player = await p.createCodexEntry(id, 'John')
  const scene = await p.createStructuralEntity('scene', id, chapter.id, 'Reunion', 'visualNovel')
  const key = { bookId: id, sceneId: scene.id, draftId: 'original' }
  const { state } = await choosePlayer((await readPlay(key)).state, player.id)
  const demo = scriptedScene(key, player.id, { name: 'Kate' })
  demo.story.state.revision = state.revision
  const turnId = crypto.randomUUID()
  const session = await commitTurn(state, demo.story, start(demo.story), turnId, demo.first)
  const shot = { ...key, turnId, elementIndex: 1, requestId: shotRequestId(key, turnId, 1) }
  const link = { bookId: id, remoteBookId: 'remote-' + id, endpoint, createdAt: 1, updatedAt: 1 }
  const sync = async () => ({ bookId: id, status: 'synced', remoteETag: '"r1"', updatedAt: 1, localContentHash: await hash(id) })
  return { id, key, session, shot, link, sync, proseOnly }
}

async function addStill(shot) {
  const image = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6AAAAAElFTkSuQmCC', 'base64')], { type: 'image/png' })
  const assetId = crypto.randomUUID()
  await db.table('galleryImages').add({
    id: assetId, bookId: shot.bookId, kept: false, prompt: 'Rain', width: 1, height: 1, image, thumbnail: image, createdAt: 1,
  })
  await db.table('vnShots').add({ ...shot, assetId })
  return assetId
}

test('connected import retains reading position and private art, then replacement removes only that Book’s play records', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected provider request'))
  const source = await fixture(t)
  const other = await fixture(t)
  const id = source.id
  const asset = await addStill(source.shot)
  const otherAsset = await addStill(other.shot)
  const previousAssetId = crypto.randomUUID()
  const picture = await db.table('galleryImages').get(asset)
  await db.table('galleryImages').add({ ...picture, id: previousAssetId, prompt: 'Snow', createdAt: 2 })
  await db.table('vnShots').put({ ...source.shot, assetId: asset, previousAssetId })
  const advanced = await advancePlay(source.session.state)
  const remote = await decodeBookArchive(await capture(id))
  const state = await source.sync()
  await p.deleteEntityTree(id)
  await writeConnectedBookArchive(remote, source.link, state)
  assert.deepEqual((await readPlay(source.key)).state, advanced.state)
  assert.equal((await db.table('galleryImages').get(asset)).kept, false)
  assert.equal((await getBookSyncState(id)).localContentHash, await hash(id))
  assert.equal((await readPlay(source.key)).story.shots[0].previousAssetId, previousAssetId)
  assert.equal((await db.table('galleryImages').get(previousAssetId)).prompt, 'Snow')
  assert.equal(await db.table('imageJobs').where('bookId').equals(id).count(), 0)

  const next = { ...state, remoteETag: '"r2"', localContentHash: await archiveContentHash(source.proseOnly) }
  assert.equal(await replaceConnectedBookArchive(id, await decodeBookArchive(source.proseOnly), next), 'replaced')
  for (const table of playTables(db)) assert.equal(await table.where('bookId').equals(id).count(), 0)
  assert.equal(await db.table('galleryImages').get(asset), undefined)
  assert.equal(await db.table('galleryImages').get(previousAssetId), undefined)
  assert.equal((await db.table('galleryImages').get(otherAsset)).kept, false)
  assert.deepEqual((await readPlay(other.key)).state, other.session.state)
  assert.equal(fetch.mock.callCount(), 0)
})

test('cursor-only saves trigger sync, survive push and pull, and a racing reveal leaves a recoverable conflict', async t => {
  const { id, key, session, link, sync } = await fixture(t)
  const settings = { endpoint, token: 'x'.repeat(32), basicUsername: 'test', basicPassword: 'local' }
  localStorage.setItem(SYNC_SETTINGS_KEY, JSON.stringify(settings))
  t.after(() => localStorage.removeItem(SYNC_SETTINGS_KEY))
  const state = await sync()
  await saveSyncConnection(link, state)
  const originalWindow = globalThis.window
  globalThis.window = Object.assign(new EventTarget(), { localStorage })
  t.after(() => {
    if (originalWindow === undefined) delete globalThis.window
    else globalThis.window = originalWindow
  })
  const changed = []
  window.addEventListener('arc-reading-position-changed', event => changed.push(event.detail.bookId))
  await advancePlay(session.state)
  await assert.rejects(advancePlay(session.state), { code: 'DOCUMENT_CONFLICT' })
  assert.deepEqual(changed, [id])
  assert.notEqual(await hash(id), state.localContentHash)

  // Only HTTP is simulated. The locked snapshots, comparison, and recovery
  // copy run through the same persistence and archive code as real sync.
  const owner = endpoint + '/api/v1/books/' + link.remoteBookId
  let archive, etag = '"r1"', race = false, uploads = 0
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url !== owner) {
      assert.equal(url, owner + '/state')
      if (init.method !== 'PUT') {
        if (race) {
          race = false
          await advancePlay((await readPlay(key)).state)
        }
        return new Response(archive, { headers: { ETag: etag } })
      }
      assert.equal(init.headers.get('If-Match'), etag)
      uploads++
      archive = init.body
      etag = '"r2"'
    }
    return Response.json({ id: link.remoteBookId, clientBookId: id }, { headers: { ETag: etag } })
  })
  const run = () => syncBookNow(id, async () => {})
  assert.equal((await run()).kind, 'uploaded')
  const data = await decodeBookArchive(archive)
  assert.equal(data.visualNovel.states[0].cursor.elementIndex, 1)
  data.visualNovel.states[0].cursor.elementIndex = 2
  archive = encodeBookArchive(data)
  etag = '"r3"'
  assert.equal((await run()).kind, 'pulled')
  assert.equal((await readPlay(key)).state.cursor.elementIndex, 2)
  assert.equal((await run()).kind, 'unchanged')

  etag = '"r4"'
  race = true
  assert.equal((await run()).kind, 'conflict')
  const copyId = await importRemoteRecoveryCopy(id)
  t.after(() => p.deleteEntityTree(copyId))
  const recovered = (await p.readBookArchive(copyId)).visualNovel.states[0]
  assert.equal(recovered.cursor.elementIndex, 2)
  assert.notEqual(recovered.headTurnId, session.state.headTurnId)
  assert.equal((await readPlay(key)).state.cursor.elementIndex, 3)
  assert.equal((await getBookSyncState(id)).unresolvedConflict, true)
  assert.equal(await getSyncLink(copyId), undefined)
  assert.equal(uploads, 1)
})

test('a foreign turn collision rolls back playback, media, manuscript and sync baseline together', async t => {
  const { id, key, link, session, sync, shot } = await fixture(t)
  const other = await fixture(t)
  const asset = await addStill(shot)
  const state = await sync()
  await saveSyncConnection(link, state)
  const data = await decodeBookArchive(await capture(id))
  const foreign = other.session.state.headTurnId
  data.entities.find(row => row.id === id).title = 'Cloud replacement'
  const { states, turns, shots } = data.visualNovel
  states[0].headTurnId = states[0].cursor.turnId = turns[0].id = shots[0].turnId = foreign
  shots[0].requestId = shotRequestId(key, foreign, shots[0].elementIndex)
  await assert.rejects(replaceConnectedBookArchive(id, data, { ...state, remoteETag: '"r2"' }), /Visual Novel turn history conflicts/)
  assert.equal(await hash(id), state.localContentHash)
  assert.equal((await db.table('galleryImages').get(asset)).kept, false)
  assert.deepEqual((await readPlay(key)).state, session.state)
  assert.deepEqual((await readPlay(other.key)).state, other.session.state)
  assert.deepEqual(await getBookSyncState(id), state)
})

test('cloud replacement preserves an active paid illustration ticket and removes the finished local queue row on retry', async t => {
  const { id, link, sync, shot, proseOnly } = await fixture(t)
  const job = {
    id: crypto.randomUUID(), bookId: id, status: 'running', vnShot: shot, submissionId: shot.requestId,
    providerJobId: 'device-ticket', localConnectionFingerprint: 'device-fingerprint', owner: 'worker',
  }
  await db.table('imageJobs').add(job)
  await db.table('vnShots').add({ ...shot, jobId: job.id })
  const state = await sync()
  await saveSyncConnection(link, state)
  const portable = await capture(id)
  assert.doesNotMatch(await portable.text(), /device-ticket|device-fingerprint/)
  assert.equal((await decodeBookArchive(portable)).visualNovel.shots[0].jobId, undefined)
  const remote = await decodeBookArchive(proseOnly)
  const next = { ...state, remoteETag: '"r2"', localContentHash: await archiveContentHash(proseOnly) }
  await assert.rejects(replaceConnectedBookArchive(id, remote, next), /illustration is still in progress/)
  assert.deepEqual(await db.table('imageJobs').get(job.id), job)
  assert.deepEqual(await getBookSyncState(id), state)
  await db.table('imageJobs').update(job.id, { status: 'failed' })
  assert.equal(await replaceConnectedBookArchive(id, remote, next), 'replaced')
  assert.equal(await db.table('imageJobs').get(job.id), undefined)
})
