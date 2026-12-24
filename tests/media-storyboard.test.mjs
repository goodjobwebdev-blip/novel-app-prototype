import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { p, db, book } = await persistenceTestEnvironment()
const { organization } = await import('../src/features/images/gallery-organization.ts')
const { changeSceneMedia } = await import('../src/features/images/scene-media.ts')
const { storyboard, missingArtwork } = await import('../src/features/images/storyboard.ts')
const { sceneDrafts, changeSceneDrafts } = await import('../src/features/scene-drafts/drafts.ts')

test('storyboard tracks Outline order, shared media, playable boundaries and the current main draft', async t => {
  const { book: { id }, chapter, scene } = await book(t)
  const act = await p.createStructuralEntity('act', id, id, 'Overture')
  const prologue = await p.createStructuralEntity('chapter', id, act.id, 'Before dawn')
  const arrival = await p.createStructuralEntity('scene', id, prologue.id, 'Arrival')
  const departure = await p.createStructuralEntity('scene', id, chapter.id, 'Departure')
  await p.createStructuralEntity('scene', id, chapter.id, 'Private playthrough', 'visualNovel')
  const alternative = await changeSceneDrafts(scene, { type: 'create', name: 'Sunset' })
  const sunset = sceneDrafts(alternative)[1]
  const assets = ['image', 'video'].map(kind => ({
    bookId: id, id: crypto.randomUUID(), kind, prompt: kind, kept: true, createdAt: Date.now(),
    width: 1, height: 1, image: new Blob([kind]), thumbnail: new Blob(['poster']),
  }))
  const [still, clip] = assets
  const gallery = db.table('galleryImages')
  t.after(() => gallery.bulkDelete(assets.map(asset => asset.id)))
  await gallery.bulkAdd(assets)
  const link = (row, asset, draftId = 'original', action = 'link') =>
    changeSceneMedia(id, { sceneId: row.id, draftId }, asset.id, action)
  const read = async () => storyboard(id, await p.listEntitiesByBook(id), await gallery.where('bookId').equals(id).toArray(),
    (await organization(id)).sceneLinks)
  const rows = board => board.chapters.flatMap(chapter => chapter.scenes)

  await link(scene, still)
  await link(arrival, still)
  await link(arrival, clip)
  await link(arrival, clip, 'original', 'primary')
  let board = await read()
  assert.equal(board.total, 3)
  assert.equal(board.illustrated, 2)
  assert.deepEqual(board.chapters.map(row => row.title), ['Before dawn', 'Chapter 1'])
  assert.deepEqual(rows(board).map(row => row.id), [arrival.id, scene.id, departure.id])
  assert.deepEqual(rows(board)[0].drafts[0].art.map(asset => asset.kind), ['video', 'image'])
  assert.deepEqual(rows(board).filter(missingArtwork).map(row => row.id), [departure.id])

  await p.moveStructuralEntity(scene.id, 1)
  await p.renameEntity(scene.id, 'Under sail')
  assert.deepEqual(rows(await read()).map(row => row.title), ['Arrival', 'Departure', 'Under sail'])
  await p.placeStructuralEntity(scene.id, prologue.id, arrival.id)
  assert.equal(rows(await read())[0].primary.id, still.id)
  await changeSceneDrafts(await p.getEntity(scene.id), { type: 'promote', id: sunset.id })
  board = await read()
  assert.equal(board.illustrated, 1)
  assert.equal(rows(board)[0].alternateCount, 1)
  assert.equal(rows(board)[0].primary, undefined)
  assert.deepEqual(rows(board).filter(missingArtwork).map(row => row.id), [scene.id, departure.id])
  await link(scene, clip, sunset.id)
  await link(arrival, clip, 'original', 'unlink')
  assert.deepEqual(rows(await read()).map(row => row.primary?.id), [clip.id, still.id, undefined])
  await p.deleteEntityTree(arrival.id)
  assert.equal(await gallery.where('bookId').equals(id).count(), 2)
  assert.equal(rows(await read())[0].drafts[1].art[0].id, still.id)
  await gallery.delete(clip.id)
  assert.equal((await read()).illustrated, 0)
})

test('missing assets, foreign assets and unrevealed playthroughs cannot fill a manuscript gap', async t => {
  const { book: { id }, scene } = await book(t)
  const created = await changeSceneDrafts(scene, { type: 'create', name: 'Private alternate', format: 'visualNovel' })
  const play = sceneDrafts(created)[1]
  const rows = async () => storyboard(id, await p.listEntitiesByBook(id), [
    { id: 'foreign', bookId: 'other', kept: true }, { id: 'pending', bookId: id, kept: false },
    { id: 'ordinary', bookId: id, kept: true },
  ], [
    ...['foreign', 'pending', 'missing'].map(assetId => ({ sceneId: scene.id, draftId: 'original', assetId })),
    { sceneId: scene.id, draftId: play.id, assetId: 'ordinary' },
  ])
  const board = await rows()
  assert.equal(board.illustrated, 0)
  assert.ok(missingArtwork(board.chapters[0].scenes[0]))
  await changeSceneDrafts(created, { type: 'promote', id: play.id })
  const promoted = await rows()
  assert.equal(promoted.total, 0)
  assert.equal(promoted.chapters[0].scenes[0].drafts.length, 1)
  assert.equal(promoted.chapters[0].scenes[0].drafts[0].main, false)
  assert.equal(missingArtwork(promoted.chapters[0].scenes[0]), false)
  assert.doesNotMatch(JSON.stringify(promoted), /Private alternate|ordinary|foreign|pending/)
})
