import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { p, db, book } = await persistenceTestEnvironment()
const { savedRecipe, restoreRecipe, checkedRecipe, recipeReference } = await import('../src/features/images/novelai-recipe.ts')
const { composeSpec, requestStyle, presentation } = await import('../src/features/images/art-direction.ts')
const { saveArtDirection, loadBookCatalog } = await import('../src/features/images/scene-media.ts')
const { parkDraft } = await import('../src/features/images/scene-composer.ts')
const { editablePrompt } = await import('../src/features/images/prompt-boundaries.ts')
const { saveMediaWorkspaceDraft, loadMediaWorkspaceDraft } = await import('../src/features/images/media-draft-storage.ts')
const { studioData, updateStudio, readCast, castText } = await import('../src/features/studio/studio-service.ts')
const { imageFavorite, resolveImageKey } = await import('../src/features/images/image-settings.ts')
const { novelAiImageModels } = await import('../src/features/images/novelai-capabilities.ts')
const { generateProviderImage } = await import('../src/features/images/image-providers.ts')
const { runImageQueue } = await import('../src/features/images/image-queue.ts')
const store = await import('../src/features/images/image-store.ts')
const profiles = await import('../src/features/settings/settings-profiles.ts')
const ai = await import('../src/shared/ai/ai-settings.ts')
const { encodeBookArchive, decodeBookArchive } = await import('../src/data/book-archive.ts')
const { importBookArchiveBlob } = await import('../src/data/book-import.ts')
const v5 = imageFavorite(novelAiImageModels[2], [])
const settings = { favorites: [v5], defaultAlias: v5.alias }
const prompt = '2people, {{sea mist}}, [dusk], 1.3::red, green::  \nText: LAST FERRY\n22:00'
const sample = { steps: 25, scale: 6.4 }
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6AAAAAElFTkSuQmCC'
const size = '832x1216'
const legacy = { id: 'saved', kept: true, model: v5.id, provider: 'novelai', requestedSize: size, prompt, seed: 0 }

const recorded = { submittedSeed: 0, seedReturned: false, sampler: 'k_euler_ancestral', noiseSchedule: 'karras',
  sampling: sample, negative: 'watermark', characters: [{ positive: 'raincoat', negative: 'scarf' }] }

test('a missing Character Reference stays historical, preserving settings without granting upload or spending permission', () => {
  for (const [favorite, source, controls] of [
    [imageFavorite(novelAiImageModels[0], []), { id: 'upload:local', name: 'Letter.png' }, { strength: 0.8, fidelity: 0 }],
    [v5, { id: 'deleted', name: 'Winter portrait', gallery: { createdAt: 1234 } }, { strength: 3, preferSameOutfit: false }],
  ]) {
    const model = favorite.id
    const reference = recipeReference(model, { role: 'character', source: { ...source, digest: 'a'.repeat(64) },
      ...controls, data: new Blob(['private']), localReferenceApproval: 'secret' })
    assert.equal('data' in reference, false)
    assert.equal('localReferenceApproval' in reference, false)
    const asset = { ...legacy, model, novelaiRecipe: { ...recorded, reference } }
    const gallery = savedRecipe(asset)
    assert.deepEqual(gallery.reference, reference)
    const selected = { favorites: [favorite], defaultAlias: favorite.alias }
    const draft = restoreRecipe(gallery, selected, asset.id)
    assert.equal(draft.recipe.reference.source.name, source.name)
    assert.equal(draft.novelaiReference, undefined)
    assert.equal(draft.derive.parent, asset.id)
    const spec = composeSpec(draft, selected, [], undefined, 0)
    assert.equal(spec.task, 'text-to-image')
    assert.equal(spec.novelaiReference, undefined)
    assert.equal(spec.sources?.length ?? 0, 0)
    assert.deepEqual(spec.novelaiCharacters, recorded.characters)
    assert.equal(spec.novelaiNegativePrompt, recorded.negative)
    assert.doesNotMatch(JSON.stringify(spec), /localReferenceApproval|localAnlasAuthorization|digest/)
    for (const patch of [{ role: 'style' }, { strength: 6 }, { source: { ...reference.source, digest: 'broken' } },
      { source: { ...reference.source, kind: 'invalid' } }, model === v5.id ? { fidelity: 0 } : { preferSameOutfit: true }]) {
      assert.throws(() => checkedRecipe({ ...asset, novelaiRecipe: { ...recorded, reference: { ...reference, ...patch } } }))
    }
  }
})

test('Book import remaps reference identities and scoped Looks without copying inputs or local approvals', async t => {
  const { readReferences, changeReferences } = await import('../src/features/codex/visual-reference-service.ts')
  const { referenceDigest } = await import('../src/features/images/novelai-reference.ts')
  const { book: { id } } = await book(t)
  const { id: entryId } = await p.createCodexEntry(id, 'Mira')
  const image = new Blob([Buffer.from(png, 'base64')], { type: 'image/png' })
  const pixels = { image, thumbnail: image, width: 1, height: 1 }
  const cover = await p.saveIllustration(entryId, pixels, { caption: '', alt: '', cropX: 50, cropY: 50 })
  const slot = 'lore-character:face'
  await changeReferences(await readReferences(id, entryId), { action: 'save', slotId: slot, pixels,
    details: { name: 'Profile', description: '', tags: [] } })
  const [variation] = (await readReferences(id, entryId)).images
  const look = { entryId, lookId: 'winter' }
  await updateStudio(await studioData(id, entryId), { wardrobe: { entryId, looks: [
    { id: look.lookId, name: 'Winter', changes: {}, references: [variation.id] },
  ] } })
  const digest = await referenceDigest(image)
  const still = { ...pixels, id: 'gallery-still', prompt: 'Winter', createdAt: 1, kept: true, bookId: id }
  const results = [
    { id: 'codex:' + cover.id, name: 'Cover', codex: { owner: id, entryId, updatedAt: cover.updatedAt } },
    { id: variation.id, name: 'Profile', codex: { owner: id, entryId, updatedAt: variation.updatedAt, slot }, look },
    { id: still.id, name: 'Winter', gallery: { owner: id, createdAt: still.createdAt } },
  ].map((source, i) => {
    const reference = recipeReference(v5.id, { role: 'character', strength: 2, preferSameOutfit: true, source: { ...source, digest } })
    return { ...legacy, ...pixels, id: 'saved-' + i, bookId: id, createdAt: 10 + i,
      novelaiRecipe: { ...recorded, reference: { ...reference, data: 'UNSAFE_BYTES', providerJobId: 'UNSAFE_TICKET' } } }
  })
  await db.table('galleryImages').bulkAdd([still, ...results])
  const local = { localReferenceApproval: 'UNSAFE_APPROVAL', localAnlasAuthorization: true,
    novelaiReference: { data: 'UNSAFE_BYTES' }, localConnectionFingerprint: 'UNSAFE_CONNECTION' }
  await db.table('imageJobs').add({ id: 'kept-request', bookId: id, model: v5.id, provider: 'novelai', modelAlias: v5.alias,
    status: 'completed', decision: 'kept', prompt, createdAt: 3, assetId: results[0].id,
    size: { width: 832, height: 1216, value: size }, ...local })
  const snapshot = await p.readBookArchive(id)
  assert.equal(snapshot.imageJobs.length, 1)
  assert.doesNotMatch(JSON.stringify(snapshot.imageJobs), /UNSAFE_|localAnlasAuthorization|novelaiReference/)
  Object.assign(snapshot.imageJobs[0], local)
  const blob = encodeBookArchive(snapshot)
  assert.doesNotMatch(await blob.text(), /UNSAFE_|localAnlasAuthorization|novelaiReference/)
  const copyId = await importBookArchiveBlob(blob)
  t.after(() => p.deleteEntityTree(copyId))
  const copy = await p.readBookArchive(copyId)
  const [wardrobe] = copy.mediaCatalog.wardrobes
  const [outfit] = wardrobe.looks
  assert.notEqual(outfit.id, look.lookId)
  const sources = copy.galleryImages.filter(row => row.novelaiRecipe).sort((a, b) => a.createdAt - b.createdAt)
    .map(row => savedRecipe(row).reference.source)
  assert.equal(sources.length, 3)
  assert.ok(sources.every(row => row.bookId === copyId && row.digest === digest))
  assert.equal(sources[0].id, 'codex:' + copy.illustrations[0].id)
  assert.equal(sources[1].id, copy.visualReferences[0].id)
  assert.deepEqual(sources[1].look, { entryId: wardrobe.entryId, lookId: outfit.id })
  assert.equal(sources[1].entryId, wardrobe.entryId)
  assert.equal(sources[2].id, copy.galleryImages.find(row => row.createdAt === 1).id)
})

test('kept V5 illustration survives queue clearing, changed Looks, a new style, reload and independent Book import', async t => {
  t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected network') })
  ai.saveAiSettings({ ...ai.initialAiSettings, provider: 'novelai', apiKey: 'SIMULATED_RECIPE_ONLY' })
  const library = profiles.loadSettingsProfiles()
  profiles.saveSettingsProfile({ ...library.profiles.find(row => row.id === library.defaults.image), media: settings })
  const { book: { id } } = await book(t)
  const members = []
  for (const [name, eyes] of [['Mira', 'Amber'], ['Ivo', 'Blue']]) {
    const { id: entryId } = await p.createCodexEntry(id, name)
    await updateStudio(await studioData(id, entryId), { identity: { eyes, expression: 'Smiling' } })
    members.push({ entryId, lookId: '', guidance: {} })
  }
  const text = castText(await readCast(db, id, members), [])
  const cards = members.map(({ entryId }, i) => ({ id: 'studio:' + entryId, entryId, negative: i ? 'coat' : 'hat',
    center: i ? { x: 0.71, y: 0.48 } : { x: 0.234, y: 0.55 } }))
  await saveArtDirection(id, { style: 'Gouache, amber reflections', stills: [] })
  const draft = { prompt, size, alias: v5.alias, task: 'text-to-image', cast: members, seedOverride: null,
    novelaiCharacters: { custom: true, cards }, novelaiNegativePrompt: 'watermark', novelaiSampling: sample,
    preset: { definition: { id: 'custom-night', kind: 'image', category: 'Scenes', name: 'Night', instructions: 'Low angle. Text: Pier 2' }, subject: 'Pier' } }
  const spec = composeSpec(draft, settings, ['Scene plan — Storm'], (await loadBookCatalog(id)).artDirection.style, 0, text)
  const posts = []
  const submit = async (spec, derive, cast) => {
    const job = await store.enqueueImageJob(spec, { bookId: id }, derive, undefined, cast)
    await runImageQueue('novelai', {
      generate: generateProviderImage, key: async () => resolveImageKey('novelai'),
      prepare: async result => ({ ...result, thumbnail: result.image, width: 1, height: 1 }),
      fetcher: async (url, init) => {
        if (init.method === 'GET') return Response.json({ active: true, tier: 3, usage: { percent: 65, isNegative: false } })
        posts.push(JSON.parse(init.body))
        return Response.json({ images: [{ image: png, ...(posts.length > 1 && { seed: 73 }) }] })
      },
    })
    const saved = await store.getImageJob(job.id)
    assert.equal(saved.status, 'completed', saved.error)
    await store.decideImageJob(saved.id, true)
    return store.getGalleryImage(saved.assetId)
  }
  const original = await submit(spec, undefined, { members, text })
  const job = await store.savedRequest(original.id)
  assert.equal(job.imageSeed, undefined)
  assert.equal(original.novelaiRecipe.submittedSeed, posts[0].parameters.seed)
  await saveArtDirection(id, { style: 'Violet ink', stills: [], ratio: '1:1' })
  for (const member of members) await updateStudio(await studioData(id, member.entryId), { identity: { eyes: 'Green' } })
  await store.clearImageQueue([job.id])
  assert.equal((await store.savedRequest(original.id)).hiddenInQueue, true)
  const info = savedRecipe(original, await store.savedRequest(original.id))
  assert.equal(info.style, 'Art direction — Gouache, amber reflections')
  assert.equal(info.returned, undefined)
  assert.equal(info.sampler, posts[0].parameters.sampler)
  const recovered = restoreRecipe(info, settings, original.id)
  const pending = { prompt: 'Unfinished', alias: v5.alias, size, seedOverride: 0, sources: [{ data: new Blob(['draft']) }] }
  await saveMediaWorkspaceDraft({ draft: recovered, parked: parkDraft(pending), gallery: {} }, id)
  const { draft: restored, parked } = await loadMediaWorkspaceDraft(id)
  assert.equal(await parked[0].sources[0].data.text(), 'draft')
  assert.equal(parked[0].seedOverride, 0)
  assert.equal(restored.cast, undefined)
  assert.doesNotMatch(JSON.stringify(restored), /entryId|sourceText|Fingerprint|Authorization|SIMULATED/)
  const { direction } = requestStyle(restored, (await loadBookCatalog(id)).artDirection)
  assert.equal(direction, undefined)
  const compose = input => composeSpec(input, settings, [], direction?.style, 0)
  const next = compose(restored)
  assert.equal(editablePrompt(next), prompt)
  assert.equal(posts.length, 1)
  const second = await submit(next, restored.derive)
  assert.deepEqual(posts[1], posts[0])
  assert.equal(second.lineage.parent, original.id)
  assert.deepEqual(second.sourceIds, [])
  assert.equal(savedRecipe(second).returned, 73)
  restored.novelaiCharacters.cards[0].positive = text[0].replace('Smiling', 'Curious')
  const expected = structuredClone(posts[0])
  expected.parameters.v4_prompt.caption.char_captions[0].char_caption = restored.novelaiCharacters.cards[0].positive
  await submit(compose(restored), restored.derive)
  assert.deepEqual(posts[2], expected)
  assert.notDeepEqual(posts[2], posts[0])
  const zero = await submit(compose({ ...restored, seedOverride: 0 }))
  assert.equal(posts[3].parameters.seed, 0)
  assert.equal(savedRecipe(zero).seed, 0)
  assert.equal(savedRecipe(zero).returned, 73)
  await db.table('imageJobs').delete(job.id)
  const blob = encodeBookArchive(await p.readBookArchive(id))
  assert.doesNotMatch(await blob.text(), /SIMULATED_RECIPE_ONLY|localConnectionFingerprint|localAnlasAuthorization|novelAiSubmitted|providerJobId/)
  const copyId = await importBookArchiveBlob(blob)
  t.after(() => p.deleteEntityTree(copyId))
  const copy = await p.readBookArchive(copyId)
  const first = copy.galleryImages.find(row => row.createdAt === original.createdAt)
  assert.notEqual(first.id, original.id)
  assert.equal(await store.savedRequest(first.id), undefined)
  assert.equal(copy.galleryImages.some(row => row.lineage?.parent === first.id), true)
  assert.deepEqual(compose(restoreRecipe(savedRecipe(first), settings)).novelaiCharacters, spec.novelaiCharacters)
  assert.equal(editablePrompt(first), prompt)
  assert.equal(posts.length, 4)
  const raw = await decodeBookArchive(blob)
  assert.equal(raw.galleryImages.length, 4)
})

test('legacy details use only the matching kept request, preserving zero and unknowns', () => {
  const job = { ...legacy, assetId: legacy.id, status: 'completed', decision: 'kept', size: { value: size },
    novelaiSampling: sample, novelaiNegativePrompt: 'mist', novelaiCharacters: [{ positive: 'one', negative: '' }] }
  const details = savedRecipe(legacy, job)
  assert.equal(details.sampler, undefined)
  assert.equal(details.noiseSchedule, undefined)
  assert.equal(details.seed, 0)
  assert.deepEqual(details.sampling, sample)
  assert.equal(restoreRecipe(details, settings).novelaiCharacters.custom, false)
  for (const other of [undefined, { ...job, prompt: 'different' }, { ...job, provider: 'openai' }, { ...job, assetId: 'other' }]) {
    const incomplete = savedRecipe({ ...legacy, seed: undefined }, other)
    assert.equal(incomplete.sampling, undefined)
    assert.equal(incomplete.characters, undefined)
    assert.equal(incomplete.seed, undefined)
    assert.match(restoreRecipe(incomplete, settings).reuseNotice, /not recorded/)
  }
  assert.throws(() => restoreRecipe(savedRecipe({ ...legacy, requestedSize: undefined }), settings), /missing/)
  assert.throws(() => savedRecipe({ ...legacy, provider: 'openai' }), /No saved/)
})

test('retargeted aliases, disabled sizes, unsupported history and paid settings fail closed', async () => {
  const record = { submittedSeed: 0, seedReturned: true, sampler: 'k_euler_ancestral', noiseSchedule: 'karras',
    characters: [], negative: '', sampling: { steps: 40, scale: 0 } }
  const asset = { ...legacy, novelaiRecipe: record }
  const renamed = { favorites: [{ ...v5, alias: 'Renamed' }] }
  const draft = restoreRecipe(savedRecipe(asset), renamed)
  assert.equal(draft.alias, 'Renamed')
  assert.equal(draft.seedOverride, 0)
  const stale = { favorites: [{ ...v5, provider: 'openai', alias: draft.alias }] }
  assert.equal(presentation(draft, stale, []).model, undefined)
  assert.throws(() => composeSpec(draft, stale, [], undefined, 0), /favorites/)
  const limited = { favorites: [{ ...v5, enabledSizes: ['1024x1024'] }] }
  const missing = restoreRecipe(savedRecipe(asset), limited)
  assert.equal(missing.size, size)
  assert.throws(() => composeSpec(missing, limited, [], undefined, 0), /size unavailable/)
  const spec = composeSpec(missing, settings, [], undefined, 0)
  assert.deepEqual(spec.novelaiSampling, record.sampling)
  await assert.rejects(store.enqueueImageJob(spec), /Anlas protection/)
  const changed = savedRecipe({ ...asset, novelaiRecipe: { ...record, sampler: 'older' } })
  assert.throws(() => restoreRecipe(changed, settings), /sampler/)
  for (const bad of [{ submittedSeed: -1 }, { sampling: { steps: 51, scale: 7 } }, { characters: [{ positive: '', negative: '' }] }]) {
    assert.throws(() => checkedRecipe({ ...asset, novelaiRecipe: { ...record, ...bad } }))
  }
})

test('edits to the author prefix and lettering keep Phase 8C offsets without guessing across a rewrite', async () => {
  const { editedBoundaries } = await import('../src/features/images/prompt-boundaries.ts')
  const spec = composeSpec({ prompt, alias: v5.alias, size }, settings, [], 'Amber', 0)
  const changed = spec.prompt.replace('mist', 'fog')
  const parts = editedBoundaries(spec.prompt, changed, spec)
  assert.equal(editablePrompt({ ...parts, prompt: changed }), prompt.replace('mist', 'fog'))
  const later = changed.replace('22:00', 'Midnight')
  const next = editedBoundaries(changed, later, parts)
  assert.equal(editablePrompt({ ...next, prompt: later }), prompt.replace('mist', 'fog').replace('22:00', 'Midnight'))
  assert.equal(editedBoundaries(later, 'Entirely new prompt', next), undefined)
})
