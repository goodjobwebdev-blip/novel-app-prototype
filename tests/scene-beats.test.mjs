import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import 'fake-indexeddb/auto'
registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) { const url = new URL(specifier + '.ts', context.parentURL); if (existsSync(fileURLToPath(url))) return nextResolve(url.href, context) }
  return nextResolve(specifier, context)
} })
const storage = new Map()
globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) }
const { prepareAutomaticBeat, beatPassage, bindBeatPassage, passageMarkers, sceneBeats, beatStates, removeBeat } = await import('../src/features/writing/scene-beats.ts')
const { proseText, encodeDocumentBlock, rangeTouchesProtected } = await import('../src/features/editor/document-projection.ts')
const { prepareSceneBeatRequest } = await import('../src/features/writing/scene-beat-generation.ts')
const db = await import('../src/data/persistence.ts')
const ai = await import('../src/shared/ai/ai-settings.ts')
const { initialAiSettings, copyAiSettings } = ai
const profiles = await import('../src/features/settings/settings-profiles.ts')
const { assignBookTestProfiles } = await import('./settings-profile-fixture.mjs')
const { executeChatManagementTool } = await import('../src/features/chat/chat-management-tools.ts')
const { executeChatWorkspaceTool } = await import('../src/features/chat/chat-tools.ts')
const { buildContextValues } = await import('../src/shared/context/context-service.ts')
const { assembleChatGenerationRequest, defaultChatPromptComposition } = await import('../src/features/chat/chat-request.ts')
const { copyBookArchive } = await import('../src/data/book-archive.ts')
const bookValues = { title: 'Test', series: '', seriesOrder: '', overview: '', genre: '', style: '', pov: '', tense: '', language: '' }
function call(name, args) { return { id: crypto.randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } } }

test('automatic beats keep one line break between passages without adding marker-only lines', () => {
  for (const before of ['', 'Before.', 'Before.\n']) {
    const beat = prepareAutomaticBeat(before + 'After.', before.length, 'First beat', 'one')
    assert.equal(rangeTouchesProtected(beat.source, beat.position), false)
    assert.equal(rangeTouchesProtected(beat.source, beat.position - 1), true)
    assert.equal(rangeTouchesProtected(beat.source, beat.position + 1), true)
    const source = beat.source.slice(0, beat.position) + 'One.' + beat.source.slice(beat.position)
    const next = prepareAutomaticBeat(source, beat.position + 4, 'Next beat', 'two')
    const completed = next.source.slice(0, next.position) + 'Two.' + next.source.slice(next.position)
    assert.equal(proseText(completed), (before ? 'Before.\n' : '') + 'One.\nTwo.\nAfter.')
  }
})

test('beat capture retries without duplication; stable markers track edits and reject damaged or overlapping ranges', () => {
  assert.equal(prepareAutomaticBeat('Story.', 6, '  ', 'unused'), null)
  const first = prepareAutomaticBeat('Before.\n\nAfter.', 9, 'CURRENT_BEAT', 'beat-one')
  const retry = prepareAutomaticBeat(first.source, first.position, 'CURRENT_BEAT', 'should-not-exist')
  assert.equal(retry.source, first.source)
  assert.equal(retry.beatId, 'beat-one')
  const completed = first.source.slice(0, first.position) + 'Generated prose.' + first.source.slice(first.position)
  const manuallyEdited = completed.replace('Generated prose.', 'Manually improved prose with more words.')
  const range = beatPassage(manuallyEdited, 'beat-one')
  assert.equal(manuallyEdited.slice(range.from, range.to).trim(), 'Manually improved prose with more words.')
  assert.doesNotMatch(proseText(manuallyEdited), /CURRENT_BEAT|arc:passage|beat-one/)
  const damaged = manuallyEdited.replace(passageMarkers(manuallyEdited).find((marker) => marker.edge === 'end') && manuallyEdited.slice(range.to, range.endTo), '')
  assert.equal(beatPassage(damaged, 'beat-one'), null)
  const from = damaged.indexOf('Manually'), to = from + 'Manually improved prose with more words.'.length
  const rebound = bindBeatPassage(damaged, 'beat-one', from, to)
  assert.equal(rebound.slice(beatPassage(rebound, 'beat-one').from, beatPassage(rebound, 'beat-one').to).trim(), 'Manually improved prose with more words.')
  assert.throws(() => prepareAutomaticBeat(manuallyEdited, range.from + 5, 'Another beat', 'two'), /after/)
  const next = prepareAutomaticBeat(manuallyEdited, range.to, 'Another beat', 'two')
  assert.equal(sceneBeats(next.source).length, 2)
  assert.ok(beatPassage(next.source, 'beat-one'))
})

test('beat requests include only the active instruction once, and Chat planning is typed and approval based', async () => {
  const settings = copyAiSettings(initialAiSettings); settings.provider = 'fake'; settings.mainModel = settings.supportModel = 'fake/test'; settings.mainModelContextLength = 100000
  const f = await db.createBook(settings, 'Beats test')
    await assignBookTestProfiles({ persistence: db, ai, profiles }, f.book.id, settings)
  const first = prepareAutomaticBeat('Before.\n\nAfter.', 9, 'CURRENT_BEAT', 'beat-one')
  const source = first.source.slice(0, first.position) + 'Old passage.' + first.source.slice(first.position) + '\n' + encodeDocumentBlock({ id: 'other', type: 'beat', text: 'OTHER_BEAT' })
  await db.saveDocumentContent(f.scene.id, source)
  const scene = await db.getEntity(f.scene.id), range = beatPassage(source, 'beat-one')
  const prepared = await prepareSceneBeatRequest({ bookId: f.book.id, book: bookValues, scene, source, from: range.from, to: range.to, instruction: 'CURRENT_BEAT' }, new AbortController().signal)
  const payload = prepared.request.providerMessages.map((message) => message.content).join('\n')
  assert.equal(payload.split('CURRENT_BEAT').length - 1, 1)
  assert.doesNotMatch(payload, /OTHER_BEAT|Old passage|arc:passage/)
  const read = JSON.parse((await executeChatWorkspaceTool(f.book.id, call('read_entity', { entity_id: scene.id }))).content)
  assert.doesNotMatch(read.entity.content, /CURRENT_BEAT|OTHER_BEAT/)
  assert.equal(read.entity.planningBlocks[0].type, 'scene_beat')
  assert.equal(read.entity.planningBlocks[0].text, 'CURRENT_BEAT')
  const context = await buildContextValues({ bookId: f.book.id, type: 'chat', currentSceneId: scene.id, profile: db.defaultGenerationContextProfile })
  const chat = assembleChatGenerationRequest({ composition: defaultChatPromptComposition, book: bookValues, context, history: [] })
  assert.ok(chat.providerMessages.some((message) => message.content.includes('Planning only') && message.content.includes('OTHER_BEAT')))
  const discussion = assembleChatGenerationRequest({ composition: defaultChatPromptComposition, book: bookValues, context,
    history: [{ role: 'user', content: 'Comments?', discussion: { text: 'Old passage.', sceneTitle: scene.title } }] })
  assert.doesNotMatch(JSON.stringify(discussion.providerMessages), /CURRENT_BEAT|OTHER_BEAT|arc:passage/)
  const proposed = await executeChatManagementTool(f.book.id, call('propose_scene_beat', { entity_id: scene.id, text: 'PROPOSED_BEAT' }))
  assert.equal((await db.getEntity(scene.id)).content, source)
  await db.applyChatManagementChange(f.book.id, scene.id, proposed.entityAction.operation)
  assert.equal(proseText((await db.getEntity(scene.id)).content).trim(), proseText(source).trim())
  assert.equal(sceneBeats((await db.getEntity(scene.id)).content).at(-1).block.text, 'PROPOSED_BEAT')
  const edit = await executeChatManagementTool(f.book.id, call('propose_scene_beat', { entity_id: scene.id, beat_id: 'beat-one', text: 'EDITED_BEAT' }))
  await db.applyChatManagementChange(f.book.id, scene.id, edit.entityAction.operation)
  await assert.rejects(() => db.applyChatManagementChange(f.book.id, scene.id, edit.entityAction.operation), /changed/)
  const copied = copyBookArchive(await db.readBookArchive(f.book.id))
  const copiedScene = copied.data.entities.find((entity) => entity.type === 'scene')
  const copiedBeat = sceneBeats(copiedScene.content)[0]
  assert.notEqual(copiedBeat.block.id, 'beat-one')
  assert.ok(beatPassage(copiedScene.content, copiedBeat.block.id))
})

test('binding a beat cannot split a private block, image, or image reference definition', () => {
  const beat = encodeDocumentBlock({ id: 'plan', type: 'beat', text: 'Raise the stakes' })
  for (const hidden of [
    '<!-- private words -->',
    encodeDocumentBlock({ id: 'memo', type: 'comment', text: 'private words' }),
    '![private words](https://example.test/image)',
    '![illustration][ref]\n\n[ref]: https://example.test/private',
    '<figure>private words</figure>',
  ]) {
    const source = [beat, 'Visible prose.', hidden].join('\n\n')
    const from = source.indexOf('private')
    assert.throws(() => bindBeatPassage(source, 'plan', from, from + 7), /outside other blocks/)
    assert.throws(() => bindBeatPassage(source, 'plan', from, source.length), /outside other blocks/)
    const visible = source.indexOf('Visible')
    const rebound = bindBeatPassage(source, 'plan', visible, visible + 7)
    assert.ok(rebound.includes(hidden))
    assert.doesNotMatch(proseText(rebound), /private/)
  }
})

test('compact beat status distinguishes empty, linked and unsafe ranges without changing prose', () => {
  const state = source => beatStates(source, sceneBeats(source), passageMarkers(source)).get('one')
  const block = encodeDocumentBlock({ id: 'one', type: 'beat', text: 'Serve.' })
  const beat = prepareAutomaticBeat('Before.', 7, 'Serve.', 'one')
  const withText = text => beat.source.slice(0, beat.position) + text + beat.source.slice(beat.position)
  assert.equal(state(block), 'pending')
  assert.equal(state(beat.source), 'pending')
  assert.equal(state(withText('  \n ')), 'pending')
  assert.equal(state(withText('She served.')), 'linked')
  assert.equal(state(withText('<!-- private -->')), 'broken')
  assert.equal(state(beat.source.slice(0, beat.position)), 'broken')
  assert.equal(state(block + beat.source), 'broken')
  assert.throws(() => removeBeat(block + beat.source, 'one'), /identified safely/)
  const next = prepareAutomaticBeat('', 0, 'Return.', 'two')
  const source = withText('She served.') + '\n' + next.source
  assert.equal(removeBeat(source, 'one'), 'Before.\nShe served.\n' + next.source)
  assert.throws(() => bindBeatPassage(block + '  ', 'one', block.length, block.length + 2), /Select a prose passage/)
})

test('linking and relinking existing prose does not introduce blank lines or split paragraphs', () => {
  const block = encodeDocumentBlock({ id: 'one', type: 'beat', text: 'Serve.' })
  const source = block + '\nShe served. He missed.\n\nThe umpire called the point.'
  let linked = source
  for (const text of ['She served.', 'He missed.', 'The umpire called the point.']) {
    const from = linked.indexOf(text)
    linked = bindBeatPassage(linked, 'one', from, from + text.length)
    const range = beatPassage(linked, 'one')
    assert.equal(linked.slice(range.from, range.to), text)
    assert.equal(proseText(linked), proseText(source))
    assert.equal(removeBeat(linked, 'one'), proseText(source))
  }
})
