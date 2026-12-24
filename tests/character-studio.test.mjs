import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { p, db, book } = await persistenceTestEnvironment()
const { visualText, resolveLook, studioCharacter, proposeReferences, configurations } = await import('../src/features/studio/character.ts')
const { studioData, updateStudio, readCast, castText, verifyCast } = await import('../src/features/studio/studio-service.ts')
const { changeReferences, readReferences } = await import('../src/features/codex/visual-reference-service.ts')
const { createWorld, setBookWorld, moveEntryToWorld, setWorldEntryHidden } = await import('../src/features/worlds/world-service.ts')
const { encodeBookArchive, decodeBookArchive, copyBookArchive } = await import('../src/data/book-archive.ts')
const { mediaLossWarning } = await import('../src/features/sync/sync-persistence.ts')
const { changeSceneDrafts } = await import('../src/features/scene-drafts/drafts.ts')
const { builtins } = await import('../src/features/images/generation-presets.ts')
const { composeSpec } = await import('../src/features/images/art-direction.ts')
const store = await import('../src/features/images/image-store.ts')
const profiles = await import('../src/features/settings/settings-profiles.ts')
const { imageFavorite } = await import('../src/features/images/image-settings.ts')
const { loadMediaWorkspaceDraft, saveMediaWorkspaceDraft } = await import('../src/features/images/media-draft-storage.ts')
const png = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6AAAAAElFTkSuQmCC', 'base64')], { type: 'image/png' })
const pixels = { image: png, thumbnail: png, width: 1, height: 1 }
const outfit = (name, anchor) => ({ id: name, name, changes: { clothes: 'Dark coat' }, references: [], anchor })
const member = (entry, lookId = '') => ({ entryId: entry.id, lookId, guidance: configurations['Preserve identity'] })

test('inherit, suppress and restore without mutating character facts', () => {
  const identity = { age: '28', eyes: 'Green', clothes: 'Linen' }
  const winter = outfit('Winter')
  winter.changes.age = ''
  assert.deepEqual(visualText(identity, winter), ['Eyes — Green','Clothing — Dark coat'])
  delete winter.changes.age
  assert.deepEqual(visualText({ ...identity, eyes: 'Blue' }, winter), ['Apparent age — 28','Eyes — Blue','Clothing — Dark coat'])
  assert.deepEqual(visualText(identity, undefined, ['eyes']), ['Apparent age — 28','Clothing — Linen'])
  assert.equal(identity.clothes, 'Linen')
})

test('timeline resolution follows reading order, local draft, manual base and missing positions', () => {
  const scenes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  const target = { sceneId: 'b', draftId: 'original' }
  const row = { preferred: 'Daily', looks: [outfit('Daily'), outfit('Battle', { sceneId: 'c', scope: 'from' })] }
  const resolve = manual => resolveLook(row, scenes, target, manual)
  assert.equal(resolve().look.id, 'Daily')
  assert.ok(resolve('Battle').issue)
  assert.ok(resolveLook(row, scenes.slice(0, 2), undefined, 'Battle', true).issue)
  scenes.reverse()
  assert.equal(resolve().look.id, 'Battle')
  row.looks.push(outfit('Flashback', { ...target, scope: 'draft' }))
  assert.equal(resolve().look.id, 'Flashback')
  assert.equal(resolve('Daily').look.id, 'Daily')
  assert.equal(resolve('').look, undefined)
  row.looks.push(outfit('Disguise', { ...target, scope: 'draft' }))
  assert.match(resolve().issue, /Several/)
  target.draftId = 'other'
  assert.equal(resolve().look.id, 'Battle')
  scenes.shift()
  assert.equal(resolve().look.id, 'Daily')
  assert.ok(resolve('Battle').issue)
})

test('suggestions protect other Looks, prefer relevant slots and use one starting frame', () => {
  const art = ['face','full-body','character-sheet','outfits'].map(id => ({ id, slot: 'lore-character:' + id, preferred: true }))
  const later = { ...outfit('Later'), references: ['outfits'] }
  const row = { looks: [later] }
  const proposed = (task, look, config = 'Identity and outfit') => proposeReferences(art, row, look, task, configurations[config]).map(item => item.id)
  assert.deepEqual(proposed('portrait'), ['face','character-sheet'])
  assert.deepEqual(proposed('animate', later), ['face'])
  assert.deepEqual(proposed('figure', later).slice(0,3), ['full-body','character-sheet','outfits'])
  assert.ok(!proposed('outfit', later, 'Change outfit').includes('outfits'))
  for (const patch of [{ hiddenInBook: true }, { archivedAt: 1 }, { vnDiscovery: {} }, { vnProgressed: true }]) {
    assert.equal(studioCharacter({ type: 'codexEntry', category: 'Character', ...patch }), false)
  }
})

test('Book Looks remap World images, alternate manuscript scene and preferred Look without copying bytes', async t => {
  const { book: { id }, scene } = await book(t)
  const world = await createWorld('Northern islands')
  await setBookWorld(id, world.id)
  const other = await book(t)
  await setBookWorld(other.book.id, world.id)
  const local = await p.createCodexEntry(id, 'Mara')
  const entry = await moveEntryToWorld(id, local.id)
  const load = () => studioData(id, entry.id)
  const initial = await load()
  await updateStudio(initial, { identity: { eyes: 'Green', apiKey: 'not visual' } })
  await assert.rejects(updateStudio(initial, { identity: {} }), /changed/)
  const primary = await p.saveIllustration(entry.id, pixels, { caption: '', alt: '', cropX: 50, cropY: 50 })
  await changeReferences(await readReferences(id, entry.id), { action: 'save', slotId: 'lore-character:face', pixels, details: { name: 'Face', description: '', tags: [] } })
  const ref = (await readReferences(id, entry.id)).images[0]
  await changeSceneDrafts(scene, { type: 'create', name: 'Flashback' })
  const state = await load()
  const draftId = state.scenes[0].drafts[1].id
  const looks = [outfit('Daily'), outfit('Winter', { scope: 'draft', sceneId: scene.id, draftId })]
    .map(item => ({ ...item, references: [ref.id], preview: 'codex:' + primary.id }))
  await updateStudio(state, { wardrobe: { entryId: entry.id, preferred: 'Daily', looks } })
  const sibling = await studioData(other.book.id, entry.id)
  assert.deepEqual(sibling.entry.visualIdentity, { eyes: 'Green' })
  assert.equal(sibling.wardrobe.looks.length, 0)
  const data = await decodeBookArchive(encodeBookArchive(await p.readBookArchive(id)))
  assert.match(mediaLossWarning(data, { mediaFormat: 2, entities: [] }), /Character Looks/)
  assert.equal(data.visualReferences.length, 1)
  const copy = copyBookArchive(data)
  await p.writeBookArchive(copy.data)
  t.after(() => p.deleteEntityTree(copy.bookId))
  const restored = await studioData(copy.bookId, copy.data.visualReferences[0].entryId)
  const [day, winter] = restored.wardrobe.looks
  assert.notEqual(winter.id, 'Winter')
  assert.equal(restored.wardrobe.preferred, day.id)
  assert.equal(day.references[0], copy.data.visualReferences[0].id)
  assert.equal(winter.references[0], day.references[0])
  assert.equal(winter.preview, 'codex:' + copy.data.illustrations[0].id)
  assert.equal(winter.anchor.sceneId, restored.scenes[0].id)
  assert.equal(winter.anchor.draftId, draftId)
  await setWorldEntryHidden(id, entry.id, true)
  await assert.rejects(load(), /unavailable/)
  assert.equal((await p.readBookArchive(id)).mediaCatalog?.wardrobes?.length ?? 0, 0)
  assert.equal((await readReferences(other.book.id, entry.id)).images.length, 1)
})

test('two characters, preset and style compose once, queue checks current facts and freezes four alternatives', async t => {
  const favorite = imageFavorite({ provider: 'nanogpt', id: 'ink', name: 'Paper', source: 'local', tasks: ['text-to-image','image-to-image'], maxSourceImages: 1,
    sizes: [{ width: 1024, height: 1024, value: '1024x1024' }] }, [])
  const library = profiles.loadSettingsProfiles()
  const profile = library.profiles.find(row => row.id === library.defaults.image)
  profiles.saveSettingsProfile({ ...profile, media: { favorites: [favorite], defaultAlias: favorite.alias } })
  const settings = profiles.resolveProfileMediaSettings()
  const { book: { id }, scene } = await book(t)
  const first = await p.createCodexEntry(id, 'Mara')
  const second = await p.createCodexEntry(id, 'Ivo')
  const load = () => studioData(id, first.id)
  await updateStudio(await load(), { identity: { eyes: 'Amber' } })
  await updateStudio(await load(), { wardrobe: { entryId: first.id, looks: [outfit('Winter')] } })
  const members = [member(first, 'Winter'), member(second)]
  const target = { sceneId: scene.id, draftId: 'original' }
  const cast = await readCast(db, id, members, target)
  const inputs = [second, first].map(entry => ({ id: entry.id, codex: { entryId: entry.id } }))
  const [a,b] = castText(cast, inputs)
  assert.match(a, /2 \(Identity\)/)
  assert.match(b, /1 \(Identity\)/)
  assert.doesNotMatch(b, /Amber|Dark coat/)
  const check = { members, text: castText(cast, []) }
  const draft = { cast: members, prompt: 'At the pier', alias: favorite.alias, size: favorite.defaultSize,
    task: 'text-to-image', preset: { definition: builtins.find(row => row.id === 'scene'), subject: 'At dusk' } }
  const portrait = composeSpec({ ...draft, studioSubject: 'Mara', preset: { ...draft.preset, subject: 'Mara' } }, settings, check.text, undefined, 0)
  assert.equal(portrait.prompt.split('Mara').length, 2)
  const spec = composeSpec(draft, settings, check.text, 'Copper', 0)
  for (const term of ['Amber','Dark coat','Art direction','At dusk']) assert.equal(spec.prompt.split(term).length, 2)
  assert.equal(spec.prompt.slice(0, spec.basePromptLength), draft.prompt)
  assert.throws(() => composeSpec({ ...draft, sources: inputs }, settings, [], undefined, 2), /up to 1/)
  await saveMediaWorkspaceDraft({ draft, gallery: {} }, id)
  assert.deepEqual((await loadMediaWorkspaceDraft(id)).draft.cast, members)
  const approval = { count: 4, id: 'batch-' + crypto.randomUUID() }
  const submit = token => store.enqueueImageJob(spec, { bookId: id, sceneTarget: target }, undefined, token, check)
  await Promise.all([submit(approval), submit(approval)])
  await updateStudio(await load(), { identity: { eyes: 'Green' } })
  await assert.rejects(submit(), /changed/)
  const jobs = await db.table('imageJobs').where('bookId').equals(id).toArray()
  assert.equal(jobs.length, 4)
  assert.ok(jobs.every(row => row.prompt === spec.prompt && row.fromStudio))
  const started = await store.claimImageJob('nanogpt', 'interrupted-tab')
  await store.recoverImageJobs('nanogpt')
  const interrupted = await db.table('imageJobs').get(started.id)
  assert.equal(interrupted.status, 'interrupted')
  assert.equal(interrupted.prompt, spec.prompt)
  await updateStudio(await load(), { wardrobe: { entryId: first.id, looks: [] } })
  await assert.rejects(verifyCast(db, id, check, target, []), /Look unavailable/)
  await p.archiveCodexEntry(first.id)
  await assert.rejects(load(), /unavailable/)
  await p.deleteEntityTree(first.id)
  await assert.rejects(load(), /unavailable/)
})

test('failed storage rolls back the wardrobe, deletion preserves artwork and stale images block approval', async t => {
  const { book: { id } } = await book(t)
  const entry = await p.createCodexEntry(id, 'Finn')
  const { readCatalog } = await import('../src/features/images/media-catalog.ts')
  const { checkSelectedSources } = await import('../src/features/images/codex-media.ts')
  const { changeInputs } = await import('../src/features/images/media-composer.ts')
  const cover = await p.saveIllustration(entry.id, pixels, { caption: '', alt: '', cropX: 50, cropY: 50 })
  const image = { id: 'codex:' + cover.id, codex: { entryId: entry.id, owner: id, updatedAt: cover.updatedAt } }
  const load = () => studioData(id, entry.id)
  const initial = await load()
  const winter = { ...outfit('Winter'), references: [image.id] }
  const wardrobe = { entryId: entry.id, looks: [winter] }
  await assert.rejects(db.transaction('rw', ['entities', 'meta', 'visualReferences', 'illustrations', 'galleryImages'], async () => {
    await updateStudio(initial, { wardrobe })
    throw new Error('simulated storage failure')
  }), /simulated storage failure/)
  assert.equal((await load()).wardrobe.looks.length, 0)
  await updateStudio(initial, { wardrobe })
  await updateStudio(await load(), { wardrobe: { ...wardrobe, looks: [] } })
  assert.equal((await p.getIllustration(entry.id)).id, cover.id)
  await checkSelectedSources(db, id, [image])
  const draft = { prompt: 'At sea', cast: [{ ...member(entry), linked: [image.id] }], sources: [image] }
  const removed = changeInputs(draft, { favorites: [] }, 'image', [])
  const manual = changeInputs(removed, { favorites: [] }, 'image', [image])
  assert.equal(manual.cast[0].linked.length, 0)
  assert.equal(manual.prompt, draft.prompt)
  await updateStudio(await load(), { wardrobe })
  await p.removeIllustration(entry.id, cover.id, id)
  await assert.rejects(checkSelectedSources(db, id, [image]), /changed or is unavailable/)
  await p.deleteEntityTree(entry.id)
  assert.equal((await readCatalog(db, id)).wardrobes?.length ?? 0, 0)
})
