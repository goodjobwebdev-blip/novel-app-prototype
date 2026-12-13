import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import 'fake-indexeddb/auto'
import { assignBookTestProfiles } from './settings-profile-fixture.mjs'

registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const url = new URL(specifier + '.ts', context.parentURL)
    if (existsSync(fileURLToPath(url))) return next(url.href, context)
  }
  return next(specifier, context)
} })
const storage = new Map()
globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) }
const persistence = await import('../src/data/persistence.ts')
const { ttsCacheDatabase } = await import('../src/features/speech/tts-cache.ts')
after(async () => {
  try { (await persistence.database()).close() }
  finally { (await ttsCacheDatabase())?.close() }
})
const ai = await import('../src/shared/ai/ai-settings.ts')
const profiles = await import('../src/features/settings/settings-profiles.ts')
const { streamTextProviderCompletion } = await import('../src/shared/ai/text-provider.ts')
const { clearFakeProviderTrace, getFakeProviderTrace } = await import('../src/shared/ai/fake-provider.ts')
const { saveCodexCheckpoints } = await import('../src/features/codex/codex-timeline-service.ts')
const { analyzeVoice, listVoiceSpeakers, parseVoiceResults } = await import('../src/features/character-voice/analysis.ts')

async function fixture(t, source, mainEffectiveContextLimit = '') {
  const controller = new AbortController()
  t.after(() => controller.abort())
  const settings = { ...ai.copyAiSettings(ai.initialAiSettings), provider: 'fake', mainModel: 'fake/test', mainModelContextLength: 32768, mainEffectiveContextLimit }
  const { book, chapter, scene: prior } = await persistence.createBook(settings, 'Voices')
  await assignBookTestProfiles({ persistence, ai, profiles }, book.id, settings)
  const scene = await persistence.createStructuralEntity('scene', book.id, chapter.id)
  const john = await persistence.createCodexEntry(book.id, 'John')
  const ada = await persistence.createCodexEntry(book.id, 'Ada')
  const capture = {
    bookId: book.id, book: { language: 'English', style: 'Lyrical' }, document: { ...scene, writingStyle: 'Spare' },
    snapshot: { editorId: 'live', revision: 1, document: source, from: 0, to: source.length, text: source },
  }
  function line(text, speaker = john, from = source.indexOf(text)) {
    assert.ok(from >= 0)
    return { text, speakerId: speaker.id, from, to: from + text.length }
  }
  return { book, chapter, scene, prior, john, ada, capture, line, controller, signal: controller.signal }
}

const consistent = id => ({ id, explanation: 'Fits the situation.', alternative: null })
function provider(requests, reply = data => data.lines.map(line => consistent(line.id))) {
  return async (request, write, signal) => {
    assert.equal(request.task, 'character-voice')
    assert.equal(request.provider, 'fake')
    assert.equal(request.model, 'fake/test')
    assert.ok(signal instanceof AbortSignal)
    const data = JSON.parse(request.messages.at(-1).content)
    requests.push(data)
    const json = JSON.stringify({ results: reply(data) })
    write(json.slice(0, 7))
    write(json.slice(7))
    return { finishReason: 'stop', toolCalls: [] }
  }
}

test('live scene uses only the chosen checkpoint, bounded earlier speech and projected emotional context', async t => {
  const source = 'DISTANT ' + 'x'.repeat(650) + '\nJohn said, “Here we go.”\n<!--PRIVATE--> ![private](HIDDEN)\nHis hands shook. “Help me,” he whispered.'
  const { book, chapter, scene, prior, john, capture, line, signal } = await fixture(t, source)
  const future = await persistence.createStructuralEntity('scene', book.id, chapter.id)
  await persistence.saveDocumentContent(prior.id, 'John said, “Hold fast.”\n<!--John said, “PRIVATE.”-->\nAda said, “OTHER SPEAKER.”')
  await persistence.saveDocumentContent(scene.id, 'John said, “SUPERSEDED.”')
  await persistence.saveDocumentContent(future.id, 'John said, “FUTURE.”')
  await persistence.saveDocumentContent(john.id, 'OLD PROFILE')
  const point = { id: 'now', label: 'Meeting', anchorBookId: book.id, sceneId: scene.id, content: 'Recovering <!--PRIVATE-->', voiceProfile: { speakingStyle: 'Terse', examples: 'Go.<!--SECRET-->' }, revision: 1 }
  await saveCodexCheckpoints(book.id, john.id, [], [point, { ...point, id: 'later', sceneId: future.id, content: 'FUTURE', voiceProfile: { examples: 'SPOILER' } }])
  await persistence.saveOutlinePlan(book.id, scene.id, { planCharacterIds: [john.id], planDescription: 'PRIVATE PLAN' })
  const { speakers, sceneCharacterIds } = await listVoiceSpeakers(capture)
  assert.deepEqual(sceneCharacterIds, [john.id])
  assert.doesNotMatch(JSON.stringify(speakers), /FUTURE|SPOILER|PRIVATE/)
  const requests = []
  const target = line('Help me,')
  const run = () => analyzeVoice(capture, [target], signal, undefined, provider(requests))
  assert.deepEqual(await run(), [{ explanation: 'Fits the situation.' }])
  const [data] = requests
  assert.equal(data.style, 'Spare')
  assert.equal(data.speakers[0].profile.trim(), 'Recovering')
  assert.deepEqual(data.speakers[0].voice, { speakingStyle: 'Terse', examples: 'Go.' })
  assert.deepEqual(data.lines[0].earlier, ['Hold fast.', 'Here we go.'])
  assert.match(data.lines[0].before, /His hands shook/)
  assert.match(data.lines[0].after, /he whispered/)
  assert.doesNotMatch(JSON.stringify(data), /DISTANT|SUPERSEDED|OTHER SPEAKER|FUTURE|SPOILER|SECRET|PRIVATE|HIDDEN|OLD PROFILE/)
  assert.equal(JSON.stringify(data).includes(john.id), false)
  const settings = await persistence.getBookContextSettings(book.id)
  await persistence.saveBookContextSettings(book.id, { ...settings, previousScenesForCodexTriggers: 0 })
  await run()
  assert.deepEqual(requests[1].lines[0].earlier, ['Here we go.'])
})

test('Timeline, Voice, Map and character chat respect hiding and reconnecting a shared character in just one book', async t => {
  const { metadataValues } = await import('../src/features/chat/chat-management-schema.ts')
  const { createCharacterChat, captureCharacterFrame } = await import('../src/features/chat/character-chat.ts')
  const { readCharacterTimeline } = await import('../src/features/character-timeline/character-timeline.ts')
  const { buildGraph } = await import('../src/features/relationship-map/graph.ts')
  const worlds = await import('../src/features/worlds/world-service.ts')
  const p = persistence
  const source = '“Home.”'
  const { book, capture, line, scene, signal, ada } = await fixture(t, source)
  const next = await p.createBook(ai.initialAiSettings, 'Next voyage')
  const series = await p.createSeries(t.name)
  const world = await worlds.createWorld('Harbor')
  t.after(async () => {
    for (const entry of await worlds.listWorldEntries(world.id)) await p.deleteEntityTree(entry.id)
    await worlds.deleteWorld(world.id)
    await p.deleteEntityTree(next.book.id)
    await p.deleteEntityTree(book.id)
    await p.deleteEntityTree(series.id)
  })
  for (const [member, seriesOrder] of [[book, '1'], [next.book, '2']]) {
    await p.updateBookMetadata(member.id, { ...metadataValues(member), seriesId: series.id, seriesOrder })
    await worlds.setBookWorld(member.id, world.id)
  }
  await p.saveDocumentContent(ada.id, 'Local notebook')
  capture.document = await p.saveDocumentContent(scene.id, source)
  const captain = await p.createCodexEntry(world.id, 'Iris')
  const mate = await p.createCodexEntry(world.id, 'Ian')
  const edge = await p.createCodexDependency(book.id, captain.id, mate.id, 'Crew', { color: '#887766', includeWithSource: false })
  const point = (scene, label) => ({ id: crypto.randomUUID(), label, sceneId: scene.id, anchorBookId: scene.bookId,
    content: label, revision: 1, voiceProfile: { speakingStyle: label } })
  await saveCodexCheckpoints(book.id, captain.id, [], [point(scene, 'Cadet'), point(next.scene, 'FUTURE captain')])
  const chat = await createCharacterChat(book.id, [{entryId: captain.id, label:'Iris'}],
    { bookId: book.id, sceneId: scene.id, position: source.length })
  const timeline = () => readCharacterTimeline({ bookId: book.id, entryId: captain.id, currentSceneId: scene.id, asOf: true })
  const graph = async id => buildGraph(await p.listEntitiesByBook(id, 'codexEntry'), await p.listCodexDependencies(id))
  const requests = []
  const check = () => analyzeVoice(capture, [line('Home.', captain)], signal, undefined, provider(requests))
  async function available() {
    const frame = await captureCharacterFrame(chat, [])
    assert.match(frame.context.automaticCodexContext, /Cadet/)
    const history = await timeline()
    assert.equal(history.checkpoints, 1)
    await check()
    assert.equal(requests.at(-1).speakers[0].voice.speakingStyle, 'Cadet')
    assert.doesNotMatch(JSON.stringify([frame, history, requests]), /FUTURE/)
    assert.deepEqual((await graph(book.id)).edges.map(e => [e.id, e.color, e.includeWithSource]), [[edge.id, '#887766', false]])
  }
  async function unavailable() {
    const sent = requests.length
    await assert.rejects(timeline(), /available/)
    await assert.rejects(captureCharacterFrame(chat, []), /unavailable/)
    assert.ok(!(await listVoiceSpeakers(capture)).speakers.some(s => s.id === captain.id))
    await assert.rejects(check(), /available/)
    assert.equal(requests.length, sent)
    assert.equal((await graph(book.id)).edges.length, 0)
    assert.deepEqual(await p.listCodexDependencies(next.book.id), [edge])
    assert.equal((await p.getEntity(ada.id)).content, 'Local notebook')
    assert.equal((await p.listEntitiesByBook(next.book.id, 'codexEntry')).some(e => e.id === ada.id), false)
  }
  await available()
  await worlds.setWorldEntryHidden(book.id, captain.id, true)
  await unavailable()
  await worlds.setWorldEntryHidden(book.id, captain.id, false)
  await available()
  await worlds.setBookWorld(book.id, '', { confirmed: true, expectedWorldId: world.id })
  await unavailable()
  await worlds.setBookWorld(book.id, world.id)
  await available()
  assert.equal((await p.getEntity(captain.id)).checkpoints.length, 2)
})

test('Timeline, Map and voice checks agree after moving a checkpoint and promoting an alternate', async t => {
  const { saveVoiceProfile } = await import('../src/features/character-voice/voice-profile-service.ts')
  const { buildGraph } = await import('../src/features/relationship-map/graph.ts')
  const { readCharacterTimeline } = await import('../src/features/character-timeline/character-timeline.ts')
  const { changeSceneDrafts, saveSceneDraft, sceneDrafts } = await import('../src/features/scene-drafts/drafts.ts')
  const source = 'John said, “Here.”'
  const { book, capture, line, signal, john, ada, chapter, prior, scene } = await fixture(t, source)
  const later = await persistence.createStructuralEntity('scene', book.id, chapter.id)
  await saveVoiceProfile(book.id, john, { speakingStyle: 'Quiet' })
  await persistence.saveDocumentContent(ada.id, 'PRIVATE relation')
  await persistence.saveDocumentContent(prior.id, 'John said, “Go.”')
  await persistence.saveDocumentContent(later.id, 'John said, “Stay.”')
  await persistence.updateCodexAutoIncludeTriggers(john.id, ['John'])
  await persistence.saveOutlinePlan(book.id, scene.id, { planCharacterIds: [john.id] })
  const edge = await persistence.createCodexDependency(book.id, john.id, ada.id, 'Friend', { includeWithSource: false })
  await persistence.updateCodexDependency(edge.id, { relationLabel: 'Mentor', color: '#334455' }, book.id)
  await saveCodexCheckpoints(book.id, john.id, [], [
    { id: 'one', label: 'Leaving', anchorBookId: book.id, sceneId: prior.id, content: 'Novice', revision: 1 },
    { id: 'two', label: 'Arrival', anchorBookId: book.id, sceneId: later.id, content: 'Captain',
      voiceProfile: { speakingStyle: 'Direct' }, revision: 1 },
  ])
  const base = await persistence.saveDocumentContent(scene.id, 'OTHER version')
  const draft = await changeSceneDrafts(base, { type: 'create', name: 'North' })
  const id = sceneDrafts(draft).at(-1).id
  capture.document = await saveSceneDraft(draft, id, source)
  capture.alternateDraft = true
  const timeline = () => readCharacterTimeline({ bookId: book.id, entryId: john.id, currentSceneId: scene.id, asOf: true })
  const requests = []
  const check = () => analyzeVoice(capture, [line('Here.')], signal, undefined, provider(requests))
  assert.equal((await timeline()).checkpoints, 1)
  await check()
  assert.equal(requests[0].speakers[0].profile, 'Novice')
  assert.equal(requests[0].speakers[0].voice.speakingStyle, 'Quiet')
  assert.deepEqual(requests[0].lines[0].earlier, ['Go.'])
  assert.doesNotMatch(JSON.stringify(requests), /Stay|Captain|Direct/)
  await persistence.moveStructuralEntity(later.id, -1)
  const moved = await timeline()
  assert.equal(moved.checkpoints, 2)
  assert.deepEqual(moved.events.filter(e => e.kind === 'appearance').map(e => e.sceneId), [prior.id, later.id, scene.id])
  assert.match(moved.events.at(-1).preview, /OTHER/)
  await check()
  assert.equal(requests[1].speakers[0].profile, 'Captain')
  assert.equal(requests[1].speakers[0].voice.speakingStyle, 'Direct')
  assert.deepEqual(requests[1].lines[0].earlier, ['Go.', 'Stay.'])
  assert.doesNotMatch(JSON.stringify(requests), /PRIVATE|OTHER/)
  const promoted = await changeSceneDrafts(await persistence.getEntity(scene.id), { type: 'promote', id })
  assert.equal(sceneDrafts(promoted).at(-1).content, 'OTHER version')
  assert.equal((await timeline()).events.at(-1).preview, source)
  const graph = buildGraph(await persistence.listEntitiesByBook(book.id, 'codexEntry'), await persistence.listCodexDependencies(book.id))
  assert.deepEqual(graph.edges.map(e => [e.sourceId, e.targetId, e.relationLabel, e.color, e.includeWithSource]),
    [[john.id, ada.id, 'Mentor', '#334455', false]])
})

test('one multi-speaker request maps repeated lines by id, correction and retry use only the selected speaker', async t => {
  const source = '“Okay.”\n“Okay.”'
  const { capture, john, ada, line, signal } = await fixture(t, source)
  await persistence.saveDocumentContent(john.id, 'Usually formal')
  const requests = []
  const targets = [line('Okay.'), line('Okay.', ada, source.lastIndexOf('Okay.'))]
  const response = provider(requests, () => [consistent(2), { id: 1, explanation: 'Too casual.', alternative: 'Indeed.' }])
  const results = await analyzeVoice(capture, targets, signal, undefined, response)
  assert.equal(requests.length, 1)
  assert.deepEqual(results.map(item => item.alternative), ['Indeed.', undefined])
  assert.deepEqual(requests[0].speakers.map(item => item.name), ['John', 'Ada'])
  assert.deepEqual(requests[0].speakers[1].voice, {})
  assert.equal(requests[0].speakers[1].profile, '')
  await analyzeVoice(capture, [{ ...targets[0], speakerId: ada.id }], signal, undefined, provider(requests))
  assert.deepEqual(requests[1].speakers.map(item => item.name), ['Ada'])
  assert.doesNotMatch(JSON.stringify(requests[1]), /Usually formal/)
  await analyzeVoice(capture, [{ ...targets[0], previousAlternative: 'Indeed.' }], signal, undefined, provider(requests))
  assert.equal(requests[2].lines[0].avoid, 'Indeed.')
  assert.equal(capture.snapshot.document, source)
})

test('owner, draft, archive, protected ranges and stale text are rechecked before a provider call', async t => {
  const { capture, john, ada, line, signal } = await fixture(t, '“Look!” <!--PRIVATE-->')
  const other = await persistence.createBook(ai.initialAiSettings)
  const foreign = await persistence.createCodexEntry(other.book.id, 'Foreign')
  await persistence.setCodexEntryStatus(ada.id, 'draft')
  const requests = []
  const run = target => analyzeVoice(capture, [target], signal, undefined, provider(requests))
  await assert.rejects(run(line('Look!', foreign)), /speaker/)
  await assert.rejects(run(line('Look!', ada)), /speaker/)
  await assert.rejects(run(line('PRIVATE')), /private/)
  await assert.rejects(run({ ...line('Look!'), text: 'Stop!' }), /changed/)
  await persistence.archiveCodexEntry(john.id)
  await assert.rejects(run(line('Look!')), /speaker/)
  assert.equal((await listVoiceSpeakers(capture)).speakers.length, 0)
  assert.equal(requests.length, 0)
})

test('context cap rejects a single oversized target without truncation or generation', async t => {
  const text = 'x'.repeat(9000)
  const { capture, line, signal } = await fixture(t, text, '4096')
  const requests = []
  await assert.rejects(analyzeVoice(capture, [line(text)], signal, undefined, provider(requests)), /context limit/)
  assert.equal(requests.length, 0)
})

test('a speaker archived during a scene check cannot be sent in a later batch', async t => {
  const text = Array.from({ length: 9 }, (_, i) => '“Words ' + i + '.”').join('\n')
  const { capture, line, signal, john, ada } = await fixture(t, text)
  const targets = Array.from({ length: 9 }, (_, i) => line('Words ' + i + '.', i === 8 ? ada : john))
  await persistence.saveDocumentContent(ada.id, 'PRIVATE profile')
  const requests = [], completed = []
  const respond = provider(requests)
  const stream = async (...args) => {
    const response = await respond(...args)
    if (requests.length === 1) await persistence.archiveCodexEntry(ada.id)
    return response
  }
  await assert.rejects(analyzeVoice(capture, targets, signal, offset => completed.push(offset), stream), /speaker/)
  assert.equal(requests.length, 1)
  assert.doesNotMatch(JSON.stringify(requests), /PRIVATE/)
  assert.equal(completed.length, 0)
})

test('hiding a World speaker drops an outstanding voice result even if the entry itself is unchanged', async t => {
  const worlds = await import('../src/features/worlds/world-service.ts')
  const { book, capture, line, signal } = await fixture(t, '“Hello.”')
  const world = await worlds.createWorld('Harbor')
  t.after(async () => {
    for (const entry of await worlds.listWorldEntries(world.id)) await persistence.deleteEntityTree(entry.id)
    await worlds.deleteWorld(world.id)
  })
  await worlds.setBookWorld(book.id, world.id)
  const shared = await persistence.createCodexEntry(world.id, 'Mara')
  const requests = [], completed = []
  const respond = provider(requests)
  const stream = async (...args) => {
    const response = await respond(...args)
    await worlds.setWorldEntryHidden(book.id, shared.id, true)
    return response
  }
  await assert.rejects(analyzeVoice(capture, [line('Hello.', shared)], signal, offset => completed.push(offset), stream), /speaker/)
  assert.equal(requests.length, 1)
  assert.equal(completed.length, 0)
})

test('promotion of an identical draft invalidates an in-flight voice check and its retry', async t => {
  const { changeSceneDrafts } = await import('../src/features/scene-drafts/drafts.ts')
  const { capture, scene, line, signal } = await fixture(t, '“Hello.”')
  const saved = await persistence.saveDocumentContent(scene.id, capture.snapshot.document)
  capture.document = await changeSceneDrafts(saved, { type: 'create', name: 'North', fromId: 'original' })
  const id = capture.document.sceneDrafts.alternatives[0].id
  const requests = [], completed = []
  const respond = provider(requests)
  const stream = async (...args) => {
    const response = await respond(...args)
    await changeSceneDrafts(capture.document, { type: 'promote', id })
    return response
  }
  const check = () => analyzeVoice(capture, [line('Hello.')], signal, offset => completed.push(offset), stream)
  await assert.rejects(check(), /draft/)
  await assert.rejects(check(), /draft/)
  assert.equal(requests.length, 1)
  assert.equal(completed.length, 0)
  assert.equal((await persistence.getEntity(scene.id)).sceneDrafts.main.id, id)
})

test('reordering a checkpoint scene during analysis blocks the stale next request', async t => {
  const text = Array.from({ length: 9 }, (_, i) => '“Words ' + i + '.”').join('\n')
  const { capture, line, signal, john, ada, book, prior, scene } = await fixture(t, text)
  const targets = Array.from({ length: 9 }, (_, i) => line('Words ' + i + '.', i === 8 ? ada : john))
  await saveCodexCheckpoints(book.id, ada.id, [], [{
    id: 'moved', label: 'Before', anchorBookId: book.id, sceneId: prior.id, content: 'SECRET', revision: 1,
  }])
  const requests = []
  const respond = provider(requests)
  const stream = async (...args) => {
    const response = await respond(...args)
    if (requests.length === 1) await persistence.moveStructuralEntity(scene.id, -1)
    return response
  }
  await assert.rejects(analyzeVoice(capture, targets, signal, undefined, stream), /story position/)
  assert.equal(requests.length, 1)
  await analyzeVoice(capture, targets.slice(-1), signal, undefined, respond)
  assert.equal(requests.length, 2)
  assert.doesNotMatch(JSON.stringify(requests), /SECRET/)
})

test('an earlier volume becoming protected during a request invalidates pending checks', async t => {
  const { metadataValues } = await import('../src/features/chat/chat-management-schema.ts')
  const worlds = await import('../src/features/worlds/world-service.ts')
  const { book, capture, line, signal } = await fixture(t, '“Hello.”')
  const early = await persistence.createBook(ai.initialAiSettings, 'First crossing')
  const series = await persistence.createSeries(t.name)
  const world = await worlds.createWorld('Harbor')
  t.after(async () => {
    for (const entry of await worlds.listWorldEntries(world.id)) await persistence.deleteEntityTree(entry.id)
    await worlds.deleteWorld(world.id)
    await persistence.deleteEntityTree(early.book.id)
    await persistence.deleteEntityTree(book.id)
    await persistence.deleteEntityTree(series.id)
  })
  for (const [member, seriesOrder] of [[early.book, '2'], [book, '10']]) {
    await persistence.updateBookMetadata(member.id, { ...metadataValues(member), seriesId: series.id, seriesOrder })
    await worlds.setBookWorld(member.id, world.id)
  }
  const shared = await persistence.createCodexEntry(world.id, 'Mara')
  const later = await persistence.createStructuralEntity('scene', early.book.id, early.chapter.id)
  await saveCodexCheckpoints(early.book.id, shared.id, [], [{
    id: 'voyage', label: 'Aboard', anchorBookId: early.book.id, sceneId: later.id, content: 'Aboard', revision: 1,
  }])
  const requests = [], completed = []
  const respond = provider(requests)
  const stream = async (...args) => {
    const response = await respond(...args)
    const settings = await persistence.getBookContextSettings(early.book.id)
    settings.profiles.codex.loreAtCurrentScene = true
    settings.lastOpenedSceneId = early.scene.id
    await persistence.saveBookContextSettings(early.book.id, settings)
    return response
  }
  await assert.rejects(analyzeVoice(capture, [line('Hello.', shared)], signal, offset => completed.push(offset), stream), /story position/)
  assert.equal(requests[0].speakers[0].profile, 'Aboard')
  assert.equal(completed.length, 0)
})

test('autosave without a timeline change keeps a valid voice result', async t => {
  const { capture, line, signal, scene } = await fixture(t, '“Hello.”')
  const requests = []
  const respond = provider(requests)
  const stream = async (...args) => {
    const response = await respond(...args)
    await persistence.saveDocumentContent(scene.id, capture.snapshot.document)
    return response
  }
  assert.equal((await analyzeVoice(capture, [line('Hello.')], signal, undefined, stream)).length, 1)
  assert.equal(requests.length, 1)
})

test('cancellation stops subsequent batches, and even a late completed response is discarded', async t => {
  const text = Array.from({ length: 10 }, (_, i) => '“Words ' + i + '.”').join('\n')
  const { capture, line, signal, controller } = await fixture(t, text)
  const targets = Array.from({ length: 10 }, (_, i) => line('Words ' + i + '.'))
  const requests = [], completed = []
  const respond = provider(requests)
  const stream = async (...args) => {
    const response = await respond(...args)
    if (requests.length === 2) controller.abort()
    return response
  }
  await assert.rejects(analyzeVoice(capture, targets, signal, (offset, batch) => completed.push([offset, batch.length]), stream), { name: 'AbortError' })
  assert.deepEqual(completed, [[0, 8]])
  assert.equal(requests.length, 2)
  await assert.rejects(analyzeVoice(capture, targets, signal, undefined, stream), { name: 'AbortError' })
  assert.equal(requests.length, 2)
})

test('malformed, incomplete, duplicate, unexpected and unsafe responses never become replacements', () => {
  const targets = [{ text: 'Hello' }, { text: 'Hello' }]
  const a = consistent(1), b = consistent(2)
  for (const results of [null, [], [a], [a, a], [a, consistent(9)], [a, null], [a, { ...b, explanation: 1 }],
    ...[undefined, 42, '', 'Hello', 'Hi\n# More', '<!--arc:block {}-->', '![img](url)'].map(alternative => [a, { ...b, alternative }])]) {
    assert.throws(() => parseVoiceResults(JSON.stringify({ results }), targets), /invalid/)
  }
  assert.throws(() => parseVoiceResults('{"results":[', targets), /invalid/)
})

test('Stop aborts the voice model catalog request and never dispatches completion', async t => {
  const { book, capture, line, signal, controller } = await fixture(t, '“Hello.”')
  const settings = { ...ai.initialAiSettings, provider: 'nanogpt', apiKey: 'mock', baseUrl: 'https://provider.invalid/v1',
    mainModel: 'voice-catalog', mainModelContextLength: undefined }
  await assignBookTestProfiles({ persistence, ai, profiles }, book.id, settings)
  const late = Response.json({ data: [{ id: 'voice-catalog', context_length: 32768 }] })
  t.after(async () => { if (!late.body.locked) await late.body.cancel().catch(() => {}) })
  let catalogSignal, completions = 0
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (!String(url).includes('/models?')) { completions++; throw new Error('Unexpected completion') }
    catalogSignal = init.signal
    controller.abort()
    return late
  })
  await assert.rejects(analyzeVoice(capture, [line('Hello.')], signal), { name: 'AbortError' })
  assert.equal(catalogSignal?.aborted, true)
  assert.equal(completions, 0)
})

test('strict completion applies to voice checks and rejects EOF even with valid-looking JSON', async t => {
  const controller = new AbortController()
  t.after(() => controller.abort())
  const content = JSON.stringify({ results: [consistent(1)] })
  t.mock.method(globalThis, 'fetch', async () => {
    const response = new Response('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n')
    t.after(async () => { if (!response.body.locked) await response.body.cancel().catch(() => {}) })
    return response
  })
  for (const provider of ['nanogpt', 'litellm']) {
    const request = { provider, task: 'character-voice', apiKey: 'mock', baseUrl: 'https://provider.invalid/v1', model: 'mock', systemPrompt: '', userMessage: 'mock' }
    await assert.rejects(streamTextProviderCompletion(request, () => {}, controller.signal), /did not complete/)
  }
})

test('Fake provider returns both outcomes for the example and surfaces failures without a fallback edit', async t => {
  clearFakeProviderTrace()
  t.after(clearFakeProviderTrace)
  const phrase = 'I would greatly appreciate your assistance in this matter.'
  const { capture, line, signal, john } = await fixture(t, '“' + phrase + '”\n“Wait.”')
  const targets = [line(phrase), line('Wait.')]
  const result = await analyzeVoice(capture, targets, signal)
  assert.deepEqual(result.map(item => item.alternative), ['Give me a hand with this, would you?', undefined])
  await persistence.saveDocumentContent(john.id, '[REQUEST_FAIL]')
  await assert.rejects(analyzeVoice(capture, targets, signal), /deliberate request failure/)
  assert.deepEqual(getFakeProviderTrace().map(item => [item.task, item.outcome]), [['character-voice', 'complete'], ['character-voice', 'failed']])
})

test('voice requests respect a shared character’s protected position in an earlier Book', async t => {
  const { metadataValues } = await import('../src/features/chat/chat-management-schema.ts')
  const worlds = await import('../src/features/worlds/world-service.ts')
  const { book, capture, line, signal } = await fixture(t, '“Hello.”')
  const early = await persistence.createBook(ai.initialAiSettings, 'First crossing')
  const series = await persistence.createSeries(t.name)
  const world = await worlds.createWorld('Harbor')
  t.after(async () => {
    for (const entry of await worlds.listWorldEntries(world.id)) await persistence.deleteEntityTree(entry.id)
    await worlds.deleteWorld(world.id)
    await persistence.deleteEntityTree(early.book.id)
    await persistence.deleteEntityTree(book.id)
    await persistence.deleteEntityTree(series.id)
  })
  for (const [member, seriesOrder] of [[early.book, '2'], [book, '10']]) {
    await persistence.updateBookMetadata(member.id, { ...metadataValues(member), seriesId: series.id, seriesOrder })
    await worlds.setBookWorld(member.id, world.id)
  }
  const shared = await persistence.createCodexEntry(world.id, 'Mara')
  await persistence.saveDocumentContent(shared.id, 'Home')
  const later = await persistence.createStructuralEntity('scene', early.book.id, early.chapter.id)
  const point = (scene, content, speakingStyle) => ({
    id: crypto.randomUUID(), label: content, anchorBookId: early.book.id, sceneId: scene.id, content, voiceProfile: { speakingStyle }, revision: 1,
  })
  await saveCodexCheckpoints(early.book.id, shared.id, [], [
    point(early.scene, 'Aboard', 'Brisk'), point(later, 'SECRET profile', 'SECRET voice'),
  ])
  const settings = await persistence.getBookContextSettings(early.book.id)
  settings.profiles.codex.loreAtCurrentScene = true
  const requests = []
  const run = async lastOpenedSceneId => {
    await persistence.saveBookContextSettings(early.book.id, { ...settings, lastOpenedSceneId })
    await analyzeVoice(capture, [line('Hello.', shared)], signal, undefined, provider(requests))
    return requests.at(-1).speakers[0]
  }
  const visible = await run(early.scene.id)
  assert.equal(visible.profile, 'Aboard')
  assert.deepEqual(visible.voice, { speakingStyle: 'Brisk' })
  const unplaced = await run('missing-scene')
  assert.equal(unplaced.profile, 'Home')
  assert.deepEqual(unplaced.voice, {})
  assert.doesNotMatch(JSON.stringify(requests), /SECRET/)
})
