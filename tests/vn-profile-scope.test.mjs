import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment, withTransactionPaused } from './persistence-test-fixture.mjs'

const { p, db, book } = await persistenceTestEnvironment()
const { loadVisualNovelSettings, readNovelProfiles, saveNovelPrompt, setAutomaticIllustrations } =
  await import('../src/features/settings/visual-novel-profiles.ts')
const { createSettingsProfile, loadSettingsProfiles, saveSettingsProfile, SETTINGS_PROFILES_STORAGE_KEY } =
  await import('../src/features/settings/settings-profiles.ts')
const count = () => loadSettingsProfiles().profiles.length
const stored = () => localStorage.getItem(SETTINGS_PROFILES_STORAGE_KEY)

test('Book-only changes copy just the active role, reuse private profiles and round-trip independently', async t => {
  const { book: { id } } = await book(t)
  const { book: other } = await book(t)
  const { copyBookArchive, encodeBookArchive, decodeBookArchive } = await import('../src/data/book-archive.ts')
  const template = createSettingsProfile('vnPrompt', 'Shared prose')
  const initial = { ...await p.getBookProfileSelections(id), vnPrompt: template.id }
  await p.saveBookProfileSelections(id, initial)
  await p.saveBookProfileSelections(other.id, initial)
  const defaults = loadSettingsProfiles().defaults
  const settings = await loadVisualNovelSettings(other.id)
  const before = count()
  let expected = { ...initial }
  for (const [kind, value] of [['vnPrompt', 'Speak as {{player}}'], ['vnImagePrompt', 'Rain over {{setting}}']]) {
    const { selected } = await readNovelProfiles(id)
    await saveNovelPrompt(id, selected(kind), value)
    const updated = await readNovelProfiles(id)
    assert.notEqual(updated.selections[kind], expected[kind])
    expected[kind] = updated.selections[kind]
    assert.deepEqual(updated.selections, expected)
    await saveNovelPrompt(id, updated.selected(kind), value + '.')
    assert.deepEqual(await p.getBookProfileSelections(id), expected)
  }
  await setAutomaticIllustrations(id, true)
  const after = await p.getBookProfileSelections(id)
  assert.notEqual(after.visualNovel, expected.visualNovel)
  assert.deepEqual(after, { ...expected, visualNovel: after.visualNovel })
  await setAutomaticIllustrations(id, false)
  await setAutomaticIllustrations(id, true)
  assert.equal(count(), before + 3)
  assert.deepEqual(await p.getBookProfileSelections(id), after)
  assert.deepEqual(await p.getBookProfileSelections(other.id), initial)
  assert.deepEqual(await loadVisualNovelSettings(other.id), settings)
  assert.deepEqual(loadSettingsProfiles().defaults, defaults)

  const copy = copyBookArchive(await decodeBookArchive(encodeBookArchive(await p.readBookArchive(id))))
  t.after(() => p.deleteEntityTree(copy.bookId))
  await p.writeBookArchive(copy.data)
  assert.deepEqual(await loadVisualNovelSettings(copy.bookId), await loadVisualNovelSettings(id))
  await setAutomaticIllustrations(copy.bookId, false)
  assert.equal((await loadVisualNovelSettings(id)).automaticIllustrations, true)
  assert.equal(await db.table('imageJobs').count(), 0)
})

test('shared changes update only the reviewed Books and reject a changed audience', async t => {
  const { book: { id } } = await book(t)
  const { book: other } = await book(t)
  const model = createSettingsProfile('visualNovel', 'Shared lighting')
  const turn = createSettingsProfile('vnPrompt', 'Shared speech')
  const initial = await p.getBookProfileSelections(id)
  const linked = { ...initial, visualNovel: model.id, vnPrompt: turn.id }
  await p.saveBookProfileSelections(id, linked)
  await p.saveBookProfileSelections(other.id, linked)
  const before = count()
  const scope = await p.novelProfileLinks(model)
  assert.equal(scope.books.length, 2)
  await setAutomaticIllustrations(id, true, model, scope)
  await saveNovelPrompt(id, turn, 'Play as {{player}}', await p.novelProfileLinks(turn))
  for (const owner of [id, other.id]) {
    const result = await loadVisualNovelSettings(owner)
    assert.equal(result.automaticIllustrations, true)
    assert.equal(result.turnPrompt, 'Play as {{player}}')
    assert.deepEqual(await p.getBookProfileSelections(owner), linked)
  }
  assert.equal(count(), before)
  const current = (await readNovelProfiles(id)).selected('visualNovel')
  await p.saveBookProfileSelections(other.id, initial)
  const { book: third } = await book(t)
  await p.saveBookProfileSelections(third.id, linked)
  await assert.rejects(setAutomaticIllustrations(id, false, current, scope), /linked Books changed/)
  assert.equal((await loadVisualNovelSettings(third.id)).automaticIllustrations, true)
  assert.equal(await db.table('imageJobs').count(), 0)
})

test('a concurrent reassignment cannot redirect an edit and a failed assignment leaves no extra profiles', async t => {
  const { book: { id } } = await book(t)
  const { selected, selections } = await readNovelProfiles(id)
  const replacement = createSettingsProfile('vnPrompt', 'New selection')
  const before = stored()
  const reference = 'settings-profiles-book-' + id
  const expected = { ...selections, vnPrompt: replacement.id }
  await assert.rejects(withTransactionPaused(t, db,
    () => saveNovelPrompt(id, selected('vnPrompt'), 'Must stay unsaved'),
    () => db.table('entities').update(reference, { value: expected }),
  ), /changed in another editor/)
  assert.ok(stored() === before)
  assert.deepEqual(await p.getBookProfileSelections(id), expected)

  // Fail after creating the private definition but before committing its reference.
  const table = db.table('entities')
  const failure = t.mock.method(table, 'put', () => { throw new Error('Failed to assign') })
  try {
    await assert.rejects(setAutomaticIllustrations(id, true), /Failed to assign/)
  } finally { failure.mock.restore() }
  assert.deepEqual(await p.getBookProfileSelections(id), expected)
  assert.ok(stored() === before)
  await setAutomaticIllustrations(id, true)
  const active = await p.getBookProfileSelections(id)
  assert.notEqual(active.visualNovel, selections.visualNovel, 'protect the global default even for a single Book')
  assert.deepEqual(active, { ...expected, visualNovel: active.visualNovel })
})

test('new turns use both private prompts, while editing and resuming leave history and image requests alone', async t => {
  const { book: { id }, chapter } = await book(t)
  const { choosePlayer, readPlay } = await import('../src/data/visual-novel.ts')
  const { playLiveTurn } = await import('../src/features/visual-novel/live/play.ts')
  const { imageModelLabel, queueTurnShots } = await import('../src/features/visual-novel/media/queue.ts')
  const { IMAGE_SETTINGS_KEY, imageFavorite, documentedImageModels } = await import('../src/features/images/image-settings.ts')
  const favorite = imageFavorite(documentedImageModels.find(row => row.id === 'gpt-image-1'), [])
  const media = { defaultAlias: favorite.alias, favorites: [favorite] }
  localStorage.setItem(IMAGE_SETTINGS_KEY, JSON.stringify({ ...media, keys: { openai: 'local-only' } }))
  const image = createSettingsProfile('image', 'Test image')
  saveSettingsProfile({ ...image, media })
  await p.saveBookProfileSelections(id, { ...await p.getBookProfileSelections(id), image: image.id })
  const scene = await p.createStructuralEntity('scene', id, chapter.id, 'Midnight', 'visualNovel')
  const key = { bookId: id, sceneId: scene.id, draftId: 'original' }
  const player = await p.createCodexEntry(id, 'John')
  await db.table('entities').update(id, { overview: 'The station is deserted.' })
  const opening = await choosePlayer((await readPlay(key)).state, player.id)
  const sent = []
  const play = async (state, kind, element) => (await playLiveTurn(state, { kind }, new AbortController().signal, {
    fits: () => true,
    summarize: async () => assert.fail('Unexpected summary'),
    generate: async history => {
      sent.push(history)
      return { raw: JSON.stringify({ schemaVersion: 1, elements: [{ speaker: 'narrator', ...element }] }) }
    },
  })).saved
  const first = await play(opening.state, 'start', { text: 'John stopped.' })
  const { selected } = await readNovelProfiles(id)
  await saveNovelPrompt(id, selected('vnPrompt'), 'Noir for {{player}}.')
  await saveNovelPrompt(id, selected('vnImagePrompt'), 'Etching of {{focus}}. {{direction}}')
  await setAutomaticIllustrations(id, true)
  assert.equal(await db.table('imageJobs').count(), 0)
  const second = await play(first.state, 'continue', { text: 'He waved.', shot: { direction: 'At the station.', focus: 'player' } })
  assert.equal(sent.length, 2)
  assert.match(sent[1][0].content, /^Noir for John\./)
  assert.deepEqual(second.story.turns[0], first.story.turns[0])
  await queueTurnShots(second.story, await imageModelLabel(id))
  await setAutomaticIllustrations(id, false)
  await readPlay(key)
  const jobs = await db.table('imageJobs').where('bookId').equals(id).toArray()
  assert.equal(jobs.length, 1)
  assert.equal(jobs[0].prompt, 'Etching of John. At the station.')
})

test('generation overrides survive duplicate and backup without changing legacy profiles', async t => {
  const { book: { id } } = await book(t)
  const { copyBookArchive, encodeBookArchive, decodeBookArchive } = await import('../src/data/book-archive.ts')
  const legacy = createSettingsProfile('visualNovel', 'Original')
  assert.equal(legacy.visualNovel.thinkingEffort, undefined)
  assert.equal(legacy.visualNovel.contextLimit, undefined)
  const options = {
    ...legacy.visualNovel, thinkingEffort: 'low', contextLimit: '', showTurnDetails: true,
    summary: { textModel: 'recap', textModelContextLength: 8192, thinkingEffort: 'default' },
    suggestions: { thinkingEffort: 'minimal' },
  }
  const saved = saveSettingsProfile({ ...legacy, visualNovel: {
    ...options, summary: { ...options.summary, apiKey: 'secret' }, reasoning: 'private',
  } })
  assert.deepEqual(saved.visualNovel, options)
  const duplicate = createSettingsProfile('visualNovel', 'Quick', saved.id)
  assert.deepEqual(duplicate.visualNovel, options)
  const refs = await p.getBookProfileSelections(id)
  await p.saveBookProfileSelections(id, { ...refs, visualNovel: duplicate.id })
  const copy = copyBookArchive(await decodeBookArchive(encodeBookArchive(await p.readBookArchive(id))))
  t.after(() => p.deleteEntityTree(copy.bookId))
  await p.writeBookArchive(copy.data)
  assert.deepEqual((await readNovelProfiles(copy.bookId)).selected('visualNovel').visualNovel, options)
  const before = stored()
  for (const invalid of [
    { thinkingEffort: 'turbo' }, { contextLimit: '1024' }, { contextLimit: 'nan' }, { contextLimit: 16000 },
    { summary: null }, { summary: { textModelContextLength: -1 } }, { suggestions: { thinkingEffort: false } },
    { showTurnDetails: 'yes' },
  ]) assert.throws(() => saveSettingsProfile({ ...saved, visualNovel: { ...options, ...invalid } }))
  assert.ok(stored() === before)
})
