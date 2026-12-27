import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { p, db, book } = await persistenceTestEnvironment()
const { generateNovelAiImage, novelAiImageModels, validateNovelAiImage } = await import('../src/features/images/novelai-image.ts')
const { novelAiCaptions, characterCards, gridValue } = await import('../src/features/images/novelai-characters.ts')
const { imageFavorite } = await import('../src/features/images/image-settings.ts')
const { composeSpec, presentation } = await import('../src/features/images/art-direction.ts')
const { changeInputs, withModel } = await import('../src/features/images/media-composer.ts')
const { readCast, castText, studioData, updateStudio } = await import('../src/features/studio/studio-service.ts')
const { loadMediaWorkspaceDraft, saveMediaWorkspaceDraft } = await import('../src/features/images/media-draft-storage.ts')
const { enqueueImageJob, getImageJob, retryImageJob } = await import('../src/features/images/image-store.ts')
const profiles = await import('../src/features/settings/settings-profiles.ts')
const [v45, curated45, v5, curated5] = novelAiImageModels.map(model => imageFavorite(model, []))
const other = imageFavorite({ provider: 'nanogpt', id: 'ink', name: 'Ink', source: 'fixture',
  tasks: ['text-to-image', 'image-to-image'], maxSourceImages: 2, sizes: [v45.sizes[0]] }, [])
const favorites = [v5, v45, other, curated45, curated5]
const library = profiles.loadSettingsProfiles()
profiles.saveSettingsProfile({ ...library.profiles.find(item => item.id === library.defaults.image),
  media: { favorites, defaultAlias: v5.alias } })
const settings = profiles.resolveProfileMediaSettings()
const cards = [
  { id: 'one', positive: 'girl, green scarf', negative: '', center: { x: 0.1, y: 0.5 } },
  { id: 'two', positive: 'boy, black coat', negative: 'scarf', center: { x: 0.9, y: 0.3 } },
]
const draft = { task: 'text-to-image', alias: v5.alias, prompt: '2 people, side by side', size: '1024x1024', seedOverride: 0,
  novelaiNegativePrompt: 'letters', novelaiCharacters: { custom: true, cards } }
const compose = (input, text) => composeSpec(input, settings, [], undefined, 0, text)
const send = (spec, fetcher) => generateNovelAiImage(spec, 'SIMULATED', new AbortController().signal, fetcher)

test('exact NovelAI JSON uses aligned positive and negative captions on both generations of models', async () => {
  for (const model of [v45, curated45, v5, curated5]) {
    const newer = model === v5 || model === curated5
    const spec = compose({ ...draft, alias: model.alias })
    let requests = 0
    await send(spec, async (url, init) => {
      if (url === 'https://image.novelai.net/user/subscription') {
        return Response.json({ active: true, tier: 3, usage: { percent: 60, isNegative: false } })
      }
      requests++
      assert.equal(url, 'https://image.novelai.net/ai/generate-image')
      assert.equal(init.method, 'POST')
      const expected = {
        v4_prompt: { use_coords: true, use_order: true, caption: { base_caption: draft.prompt, char_captions: [
          { char_caption: 'girl, green scarf', centers: [{ x: 0.1, y: 0.5 }] },
          { char_caption: 'boy, black coat', centers: [{ x: 0.9, y: 0.3 }] },
        ] } },
        v4_negative_prompt: { use_coords: true, use_order: true, caption: { base_caption: 'letters', char_captions: [
          { char_caption: '', centers: [{ x: 0.1, y: 0.5 }] },
          { char_caption: 'scarf', centers: [{ x: 0.9, y: 0.3 }] },
        ] } },
      }
      assert.deepEqual(novelAiCaptions(spec), expected)
      assert.deepEqual(JSON.parse(init.body), { action: 'generate', model: model.id, input: draft.prompt,
        parameters: { params_version: newer ? 4 : 3, prompt: draft.prompt, n_samples: 1, width: 1024, height: 1024,
          seed: 0, steps: newer ? 23 : 28, sampler: 'k_euler_ancestral', noise_schedule: 'karras', scale: newer ? 7 : 5,
          negative_prompt: 'letters', ...expected } })
      return Response.json({ images: [{ image: 'fixture' }] })
    })
    assert.equal(requests, 1)
  }
})

test('automatic placement, model switches and reference conflicts preserve all writer inputs', () => {
  const automatic = compose({ ...draft, novelaiCharacters: { custom: false, cards: [...cards].reverse() } })
  const { v4_prompt, v4_negative_prompt } = novelAiCaptions(automatic)
  assert.equal(v4_prompt.use_coords, false)
  assert.deepEqual(v4_prompt.caption.char_captions[0], { char_caption: cards[1].positive, centers: [{ x: 0.5, y: 0.5 }] })
  assert.equal(v4_negative_prompt.caption.char_captions[0].char_caption, 'scarf')
  assert.deepEqual(novelAiCaptions(compose({ ...draft, novelaiCharacters: undefined })).v4_prompt.caption.char_captions, [])
  const free = { ...draft, novelaiCharacters: { custom: true, cards: [{ ...cards[0], center: { x: 0.234, y: 0.83 } }] } }
  const switched = withModel(free, v45)
  assert.throws(() => compose(switched), /grid/)
  assert.deepEqual(compose(withModel(switched, v5)).novelaiCharacters[0].center, { x: 0.234, y: 0.83 })
  assert.deepEqual([0, 0.234, 0.5, 0.83, 1].map(gridValue), [0.1, 0.3, 0.5, 0.9, 0.9])
  const generic = compose(withModel(free, other), ['Studio text'])
  assert.equal(generic.novelaiCharacters, undefined)
  assert.equal(generic.novelaiNegativePrompt, undefined)
  assert.equal(generic.prompt, draft.prompt + '\n\nStudio text')
  const sources = [{ id: 'picture', data: new Blob(['bytes'], { type: 'image/png' }) }]
  const attached = changeInputs(draft, settings, 'image', sources)
  const explicit = presentation(attached, settings, [])
  assert.equal(explicit.model.provider, 'novelai')
  assert.equal(explicit.resolved.sources[0].id, 'picture')
  assert.equal(explicit.problem, '')
  assert.throws(() => composeSpec(explicit.resolved, settings, [], undefined, 1), /Base image unavailable/)
  const style = presentation(draft, settings, sources)
  assert.equal(style.model.provider, 'novelai')
  assert.match(style.problem, /text only/)
  assert.throws(() => compose(style.resolved), /Book style pictures/)
  assert.deepEqual(compose(changeInputs(attached, settings, 'image', [])).novelaiCharacters, compose(draft).novelaiCharacters)
})

test('reject incompatible input before any fetch, including paid, batch, grid and model limits', async () => {
  const spec = compose(draft)
  const one = spec.novelaiCharacters[0]
  for (const [model, limit] of [[v45, 6], [v5, 22]]) {
    validateNovelAiImage({ ...spec, model: model.id, novelaiCharacters: Array(limit).fill(one) })
    assert.throws(() => validateNovelAiImage({ ...spec, model: model.id, novelaiCharacters: Array(limit + 1).fill(one) }), /supports/)
  }
  let calls = 0
  for (const patch of [{ model: 'nai-diffusion-3' }, { task: 'image-to-image' }, { sources: [{}] }, { batch: {} },
    { video: {} }, { editMask: new Blob() }, { novelaiSampling: { steps: 29, scale: 5 } }, { prompt: 'sky | girl' },
    { novelaiCharacters: [one, { ...one, center: undefined }] }, { novelaiCharacters: [{ ...one, positive: ' ' }] },
    { novelaiCharacters: [{ ...one, negative: 'x'.repeat(32001) }] },
    ...[Infinity, NaN, -1, 1.1].map(x => ({ novelaiCharacters: [{ ...one, center: { x, y: 0.5 } }] }))]) {
    await assert.rejects(send({ ...spec, ...patch }, () => { calls++ }))
  }
  assert.equal(calls, 0)
  await assert.rejects(enqueueImageJob(spec, {}, undefined, { id: 'batch-characters', count: 2 }), /individually/)
  await assert.rejects(enqueueImageJob({ ...spec, novelaiSampling: { steps: 29, scale: 5 } }), /Anlas protection/)
  await assert.rejects(send(spec, async url => {
    assert.equal(url, 'https://image.novelai.net/user/subscription')
    return Response.json({ tier: 3, active: true, usage: { percent: 0, isNegative: false } })
  }), /Anlas protection/)
})

test('mixed Studio and manual cards restore, reject stale Looks, and retry frozen text without resolving again', async t => {
  const { book: { id } } = await book(t)
  const entry = await p.createCodexEntry(id, 'Mara')
  const load = () => studioData(id, entry.id)
  await updateStudio(await load(), { identity: { eyes: 'Amber', clothes: 'Linen' } })
  const winter = { id: 'ice', name: 'Winter', changes: { clothes: 'Wool' }, references: [] }
  await updateStudio(await load(), { wardrobe: { entryId: entry.id, looks: [winter] } })
  const members = [{ entryId: entry.id, lookId: winter.id, guidance: {} }]
  const text = castText(await readCast(db, id, members), [])
  const studio = characterCards({ cast: members })[0]
  const mixed = { ...draft, cast: members, novelaiCharacters: { custom: true, cards: [cards[1], { ...studio, negative: 'hat' }] } }
  await saveMediaWorkspaceDraft({ draft: mixed, gallery: {} }, id)
  const restored = (await loadMediaWorkspaceDraft(id)).draft
  assert.deepEqual(restored.novelaiCharacters, mixed.novelaiCharacters)
  const spec = compose(restored, text)
  assert.equal(spec.prompt, draft.prompt)
  assert.equal(spec.novelaiCharacters.length, 2)
  assert.match(spec.novelaiCharacters[1].positive, /Winter[\s\S]*Amber[\s\S]*Wool/)
  assert.doesNotMatch(JSON.stringify(spec), /Linen|sourceText|entryId/)
  const edit = { ...studio, positive: 'edited', sourceText: text[0] }
  const edited = { ...mixed, novelaiCharacters: { custom: false, cards: [edit] } }
  assert.equal(compose(edited, text).novelaiCharacters[0].positive, 'edited')
  assert.throws(() => compose(edited, ['Updated']), /changed in Studio/)
  const check = { members, text }
  const submit = () => enqueueImageJob(spec, { bookId: id }, undefined, undefined, check)
  const job = await submit()
  const approved = structuredClone(spec.novelaiCharacters)
  spec.novelaiCharacters[0].center.x = 0.4
  spec.novelaiCharacters[1].positive = 'edited after approval'
  await updateStudio(await load(), { identity: { eyes: 'Blue' } })
  await assert.rejects(submit(), /changed/)
  await updateStudio(await load(), { wardrobe: { entryId: entry.id, looks: [] } })
  await assert.rejects(submit(), /Look unavailable/)
  assert.deepEqual((await getImageJob(job.id)).novelaiCharacters, approved)
  await db.table('imageJobs').update(job.id, { status: 'interrupted' })
  await retryImageJob(job.id, { job: await getImageJob(job.id), allowed: false })
  const jobs = await db.table('imageJobs').where('bookId').equals(id).toArray()
  assert.equal(jobs.length, 2)
  const retry = jobs.find(row => row.id !== job.id)
  assert.deepEqual(retry.novelaiCharacters, approved)
  assert.equal(retry.novelaiNegativePrompt, 'letters')
  assert.equal(retry.imageSeed, 0)
})

test('text only and skip retain adjusted stills, explicit references and draft history across reload', async t => {
  const { chooseStyle, requestStyle } = await import('../src/features/images/art-direction.ts')
  const { book: { id } } = await book(t)
  const defaults = { style: 'Ink', stills: ['saved'], ratio: '16:9' }
  const adjusted = { style: 'Blue ink', stills: ['new'], missing: 1, ratio: '3:2' }
  const input = { ...draft, promptHistory: ['Earlier'], direction: adjusted,
    sources: [{ id: 'new', data: new Blob(['explicit']) }] }
  for (const mode of ['text', 'skip']) {
    const choice = chooseStyle(input, adjusted, mode)
    await saveMediaWorkspaceDraft({ draft: choice, gallery: {} }, id)
    const restored = (await loadMediaWorkspaceDraft(id)).draft
    const { direction, original } = requestStyle(restored, defaults)
    assert.deepEqual(direction, mode === 'skip' ? undefined : { style: 'Blue ink', stills: [] })
    assert.deepEqual(original, adjusted)
    assert.equal(await restored.sources[0].data.text(), 'explicit')
    assert.deepEqual(restored.promptHistory, ['Earlier'])
    assert.deepEqual(restored.novelaiCharacters, draft.novelaiCharacters)
    const view = presentation(restored, settings, [], direction?.ratio)
    assert.equal(view.problem, '')
    assert.throws(() => composeSpec(view.resolved, settings, [], direction?.style, 1), /Base image unavailable/)
    assert.equal(view.model.provider, 'novelai')
    const without = changeInputs(restored, settings, 'image', [])
    const spec = composeSpec(without, settings, [], direction?.style, 0)
    assert.equal(spec.prompt.includes('Blue ink'), mode === 'text')
    assert.equal(spec.task, 'text-to-image')
  }
  assert.equal(input.direction.style, 'Blue ink')
  assert.deepEqual(defaults, { style: 'Ink', stills: ['saved'], ratio: '16:9' })
  const stale = presentation({ ...draft, alias: 'removed' }, settings, input.sources)
  assert.equal(stale.model, undefined)
  assert.equal(stale.resolved.alias, 'removed')
})

test('composed lettering, weighted tags, native captions and saved editable offsets agree with intercepted requests', async () => {
  const { composeRequest } = await import('../src/features/images/art-direction.ts')
  const { editablePrompt, validPromptBoundaries } = await import('../src/features/images/prompt-boundaries.ts')
  const lettering = 'Text: У причала\n22:00\n\nLast Ferry!'
  const prompt = '2people, gouache, {{mist, blue}}, [dusk], 1.3::red, green::, -1::hat::  \n' + lettering
  const preset = { definition: { id: 'custom-pier', kind: 'image', instructions: 'Wide shot. Text: Pier 2' },
    lighting: 'Amber light', subject: cards[0].positive }
  const input = { ...draft, prompt, preset }
  const { spec, composition } = composeRequest(input, settings,
    ['Scene plan — Bell tower', 'Mira — ' + cards[0].positive], 'Gouache, soft edges, amber light', 0)
  assert.equal(composition.prompt, spec.prompt)
  assert.equal(composition.preset, 'Wide shot.\nLighting — Amber light')
  assert.equal(composition.style, 'Art direction — soft edges')
  assert.deepEqual(composition.context, ['Scene plan — Bell tower'])
  assert.ok(spec.prompt.startsWith(prompt.slice(0, prompt.indexOf('Text:'))))
  assert.ok(spec.prompt.endsWith(lettering + '\n\nPier 2'))
  assert.equal(spec.prompt.includes(cards[0].positive), false)
  assert.equal(editablePrompt(spec), prompt)
  assert.equal(validPromptBoundaries(spec), true)
  assert.equal(validPromptBoundaries({ ...spec, basePromptTail: { offset: 0, length: 1 } }), false)
  assert.equal(validPromptBoundaries({ ...spec, basePromptTail: { offset: spec.prompt.length, length: 1 } }), false)
  assert.equal(editablePrompt({ prompt: 'Pier\n\nOld style', basePromptLength: 4 }), 'Pier')
  assert.equal(input.prompt, prompt)
  await send(spec, async (url, init) => {
    if (url.endsWith('/user/subscription')) return Response.json({ active: true, tier: 3, usage: { percent: 80, isNegative: false } })
    const { input, parameters } = JSON.parse(init.body)
    assert.equal(input, composition.prompt)
    assert.equal(parameters.prompt, input)
    const { v4_prompt, v4_negative_prompt } = parameters
    assert.deepEqual({ v4_prompt, v4_negative_prompt }, novelAiCaptions(spec))
    return Response.json({ images: [{ image: 'fixture' }] })
  })
})

test('length guidance stays local and excess lettering remains intact even with no character cards', async () => {
  const { characterCount, promptGuide, splitLettering } = await import('../src/features/images/novelai-composition.ts')
  const { editablePrompt } = await import('../src/features/images/prompt-boundaries.ts')
  assert.deepEqual([v45, curated45, v5, curated5].map(m => promptGuide(m.id).lettering), [118, 118, 750, 374])
  assert.equal(characterCount('Я🌊\n '), 4)
  assert.equal(splitLettering('1.2::sign Text: inside:: Text: outside').lettering, 'Text: outside')
  const prompt = 'Text: ' + 'Ж'.repeat(800)
  const spec = composeSpec({ ...draft, novelaiCharacters: undefined, prompt }, settings, ['Dusk'], 'Ink', 0)
  assert.equal(editablePrompt(spec), prompt)
  assert.ok(spec.prompt.endsWith(prompt))
  assert.equal(novelAiCaptions(spec).v4_prompt.caption.char_captions.length, 0)
  assert.throws(() => compose({ ...draft, prompt: 'а'.repeat(32001) }), /32,000/)
})

test('one reference stays separate from sources through switching, replacement, reload and removal', async t => {
  const { referencePng } = await import('./novelai-png.mjs')
  const { referenceDigest, referenceApproval } = await import('../src/features/images/novelai-reference.ts')
  const { NOVELAI_ANLAS_PERMISSION } = await import('../src/features/images/novelai-usage.ts')
  const { book: { id } } = await book(t)
  const data = referencePng(1024, 1024)
  const digest = await referenceDigest(data)
  const novelaiReference = { role: 'character', data, width: 1024, height: 1024, digest, strength: 3.5, preferSameOutfit: true,
    source: { id: 'upload:first', name: 'First', digest } }
  const selected = { ...draft, novelaiReference }
  const gallery = { query: '', limit: 40, scope: 'book' }
  await saveMediaWorkspaceDraft({ draft: selected, gallery }, id)
  const loaded = (await loadMediaWorkspaceDraft(id)).draft
  assert.equal(await referenceDigest(loaded.novelaiReference.data), digest)
  assert.equal(compose(loaded).task, 'text-to-image')
  assert.equal(compose(loaded).sources.length, 0)
  assert.throws(() => compose(withModel(loaded, v45)), /Character Reference/)
  const inactive = withModel(loaded, other)
  assert.equal(compose(inactive).novelaiReference, undefined)
  const back = withModel(inactive, curated5)
  const replacement = { ...back, novelaiReference: { ...novelaiReference,
    source: { ...novelaiReference.source, id: 'upload:second', name: 'Second' } } }
  assert.equal(compose(replacement).novelaiReference.source.id, 'upload:second')
  const removed = { ...replacement, novelaiReference: undefined }
  assert.deepEqual(compose(removed), compose({ ...back, novelaiReference: undefined }))
  for (const patch of [{ role: 'style' }, { strength: 5.1 }, { strength: -1 }, { preferSameOutfit: 1 }, { fidelity: 1 }]) {
    assert.throws(() => compose({ ...selected, novelaiReference: { ...novelaiReference, ...patch } }))
  }
  localStorage.setItem(NOVELAI_ANLAS_PERMISSION, 'test')
  t.after(() => localStorage.removeItem(NOVELAI_ANLAS_PERMISSION))
  for (const favorite of [v5, curated5]) for (const preferSameOutfit of [false, true]) {
    const request = composeSpec({ ...selected, alias: favorite.alias, novelaiReference: { ...novelaiReference, preferSameOutfit } },
      settings, ['blue dusk'], 'watercolor', 0)
    const approved = { ...request, localAnlasAuthorization: true, localConnectionFingerprint: 'test',
      localReferenceApproval: await referenceApproval(request) }
    let calls = 0
    const output = await send(approved, async (_, init) => {
      calls++
      assert.equal(init.method, 'POST')
      const { action, model, input, parameters } = JSON.parse(init.body)
      assert.equal(action, 'generate')
      assert.equal(model, favorite.id)
      assert.match(input, /watercolor/)
      assert.deepEqual(parameters.v4_prompt, novelAiCaptions(request).v4_prompt)
      assert.deepEqual(parameters.v4_negative_prompt, novelAiCaptions(request).v4_negative_prompt)
      assert.equal(parameters.image, undefined)
      assert.deepEqual(parameters.director_reference_images, [Buffer.from(await data.arrayBuffer()).toString('base64')])
      assert.deepEqual(parameters.director_reference_descriptions, [{ caption: {
        base_caption: preferSameOutfit ? 'character_mainoutfit' : 'character', char_captions: [] }, legacy_uc: false }])
      assert.deepEqual(parameters.director_reference_strength_values, [3.5])
      assert.deepEqual(parameters.director_reference_secondary_strength_values, [0])
      assert.deepEqual(parameters.director_reference_information_extracted, [1])
      return Response.json({ images: [{ image: 'fixture' }] })
    })
    assert.equal(calls, 1)
    assert.equal(output.novelaiRecipe.reference.preferSameOutfit, preferSameOutfit)
    await assert.rejects(send({ ...approved, prompt: 'Changed' }, () => assert.fail('no network')), /approve/)
  }
})
