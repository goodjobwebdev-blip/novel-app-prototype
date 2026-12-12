import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import 'fake-indexeddb/auto'
registerHooks({ resolve(specifier, context, nextResolve) { if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) { const url = new URL(specifier + '.ts', context.parentURL); if (existsSync(fileURLToPath(url))) return nextResolve(url.href, context) } return nextResolve(specifier, context) } })
const storage = new Map()
globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) }
const db = await import('../src/data/persistence.ts')
after(async () => (await db.database()).close())
const ai = await import('../src/shared/ai/ai-settings.ts')
const { initialAiSettings, copyAiSettings } = ai
const profiles = await import('../src/features/settings/settings-profiles.ts')
const { assignBookTestProfiles } = await import('./settings-profile-fixture.mjs')
const { encodeDocumentBlock } = await import('../src/features/editor/document-projection.ts')
const { selectionProse } = await import('../src/features/writing/quick-tools.ts')
const { prepareQuickToolRequest } = await import('../src/features/writing/quick-tool-generation.ts')
const book = { title: 'Test', series: '', seriesOrder: '', overview: '', genre: '', style: 'Spare', pov: 'Third', tense: 'Past', language: 'English' }

test('selection requests use Main, projected context and effective settings while preserving exact selected Markdown', async () => {
  const settings = copyAiSettings(initialAiSettings); settings.provider = 'fake'; settings.mainModel = 'fake/main'; settings.codexModel = 'fake/codex'; settings.supportModel = 'fake/support'; settings.mainModelContextLength = 100000
  const f = await db.createBook(settings, 'Quick tools')
    await assignBookTestProfiles({ persistence: db, ai, profiles }, f.book.id, settings)
  const privateBlock = encodeDocumentBlock({ id: 'private', type: 'comment', text: 'PRIVATE_SENTINEL' })
  const beat = encodeDocumentBlock({ id: 'plan', type: 'beat', text: 'BEAT_SENTINEL' })
  const source = `Before.\n\n${privateBlock}\n\n**SELECTED_PROSE**\n\n${beat}\n\nAfter.`
  await db.saveDocumentContent(f.scene.id, source)
  const from = source.indexOf('**SELECTED_PROSE**'), to = from + '**SELECTED_PROSE**'.length
  const capture = { bookId: f.book.id, book, document: { ...await db.getEntity(f.scene.id), pov: 'First', language: 'French' }, snapshot: { editorId: 'editor', revision: 1, document: source, from, to, text: source.slice(from, to) } }
  const result = await prepareQuickToolRequest(capture, 'Make it darker', new AbortController().signal)
  assert.equal(result.model, 'fake/main')
  const text = result.request.providerMessages.map((message) => message.content).join('\n')
  assert.doesNotMatch(text, /PRIVATE_SENTINEL|BEAT_SENTINEL|arc:block/)
  assert.match(text, /pov: First \(Scene override\)/)
  assert.match(text, /language: French \(Scene override\)/)
  assert.equal(text.split('**SELECTED_PROSE**').length - 1, 1)
  assert.ok(text.indexOf('Before.') < text.indexOf('SELECTED_PROSE'))
  assert.ok(text.indexOf('After.') > text.indexOf('SELECTED_PROSE'))
  const codex = await db.createCodexEntry(f.book.id)
  const codexResult = await prepareQuickToolRequest({ ...capture, document: codex }, 'Fix grammar', new AbortController().signal)
  assert.equal(codexResult.model, 'fake/main')
  const note = await db.createNote(f.book.id)
  assert.equal((await prepareQuickToolRequest({ ...capture, document: note }, 'Fix grammar', new AbortController().signal)).model, 'fake/main')
  assert.throws(() => selectionProse({ snapshot: { ...capture.snapshot, from: source.indexOf('PRIVATE_SENTINEL'), to: source.indexOf('PRIVATE_SENTINEL') + 7, text: 'PRIVATE' } }), /outside/)
  await assert.rejects(() => prepareQuickToolRequest({ ...capture, bookId: 'another-book' }, 'Fix grammar', new AbortController().signal), /not editable/)
})

test('synonyms use only bounded word context and Support; previews preserve surrounding punctuation', async () => {
  const { synonymContext, prepareSynonymRequest, parseSynonyms } = await import('../src/features/writing/synonyms.ts')
  const settings = copyAiSettings(initialAiSettings); settings.provider = 'fake'; settings.mainModel = 'fake/main'; settings.supportModel = 'fake/support'; settings.supportModelContextLength = 100000
  const f = await db.createBook(settings, 'Synonyms')
    await assignBookTestProfiles({ persistence: db, ai, profiles }, f.book.id, settings)
  const source = 'Bright rain fell. A quiet bell rang.\n\nDISTANT_BOOK_SENTINEL ' + 'x'.repeat(2000)
  const from = source.indexOf('quiet'), to = from + 5
  const capture = { bookId: f.book.id, book, document: f.scene, snapshot: { editorId: 'editor', revision: 1, document: source, from, to, text: 'quiet' } }
  const context = synonymContext(capture)
  assert.equal(context.before + 'soft' + context.after, 'A soft bell rang.')
  assert.equal(synonymContext({ ...capture, snapshot: { ...capture.snapshot, from: 0, to: 6, text: 'Bright' } }).before, '')
  const prepared = await prepareSynonymRequest(capture, [{ text: 'soft', note: 'Gentler' }], new AbortController().signal)
  assert.equal(prepared.model, 'fake/support')
  const payload = JSON.stringify(prepared.request.providerMessages)
  assert.doesNotMatch(payload, /DISTANT_BOOK_SENTINEL/)
  assert.match(payload, /soft/)
  const first = parseSynonyms('{"candidates":[{"text":"quiet"},{"text":"soft","note":"Gentler"},{"text":" SOFT "},{"text":"hushed"}]}', 'quiet')
  assert.deepEqual(first.map((item) => item.text), ['soft', 'hushed'])
  const more = parseSynonyms('["Soft", "muted", "hushed"]', 'quiet', first)
  assert.deepEqual(more.map((item) => item.text), ['soft', 'hushed', 'muted'])
  assert.deepEqual(parseSynonyms('{"candidates":[]}', 'quiet', first), first)
  assert.throws(() => parseSynonyms('Here are some words', 'quiet'), /invalid/)
  assert.equal(parseSynonyms(JSON.stringify(Array.from({ length: 12 }, (_, i) => `word${i}`)), 'quiet').length, 8)
  const tooLong = 'one two three four five six seven'
  assert.throws(() => synonymContext({ ...capture, snapshot: { ...capture.snapshot, document: tooLong, from: 0, to: tooLong.length, text: tooLong } }), /six words/)
})

test('focused prose transformations preserve constraints and distinguish automatic from chosen sensory focus', async () => {
  const { proseTransformationInstruction, sensoryPrompts } = await import('../src/features/writing/prose-transformations.ts')
  const { quickTools } = await import('../src/features/writing/quick-tools.ts')
  assert.ok(quickTools.some((tool) => tool.id === 'show-dont-tell'))
  assert.ok(quickTools.some((tool) => tool.id === 'sensory-detail'))
  assert.equal(new Set(quickTools.map((tool) => tool.id)).size, quickTools.length)
  assert.equal(sensoryPrompts.length, 7)
  const show = proseTransformationInstruction('show-dont-tell', 'Keep dialogue unchanged')
  assert.match(show, /observable action, dialogue, physical response/)
  assert.match(show, /Preserve established facts, POV, tense, language/)
  assert.match(show, /Keep dialogue unchanged/)
  const automatic = proseTransformationInstruction('sensory-detail', '')
  assert.match(automatic, /Relevant senses automatically/)
  assert.match(automatic, /Do not force every sense/)
  const focused = proseTransformationInstruction('sensory-detail', 'Keep it subtle', ['sound', 'internal'])
  assert.match(focused, /Sensory focus: Sound, Internal bodily sensation/)
  assert.doesNotMatch(focused, /Sensory focus:.*Sight/)
  assert.match(focused, /approximately the original length/)
  assert.throws(() => proseTransformationInstruction('sensory-detail', '', ['unknown']), /supported/)
  assert.equal(proseTransformationInstruction('make-more', 'Custom transformation'), 'Custom transformation')
})

test('synonym requests send the Support role thinking effort with its model', async t => {
  const { generateSynonyms } = await import('../src/features/writing/synonyms.ts')
  const settings = {
    ...initialAiSettings, provider: 'litellm', apiKey: 'fixture-only', baseUrl: 'https://provider.invalid/v1',
    mainModel: 'writer', mainThinkingEffort: 'high', supportModel: 'helper', supportThinkingEffort: 'low', supportModelContextLength: 32000,
  }
  const f = await db.createBook(settings, 'Synonym settings')
  await assignBookTestProfiles({ persistence: db, ai, profiles }, f.book.id, settings)
  const capture = { bookId: f.book.id, book, document: f.scene, snapshot: { editorId: 'editor', revision: 1, document: 'Quiet bells.', from: 0, to: 5, text: 'Quiet' } }
  const abort = new AbortController()
  t.after(() => abort.abort())
  let body
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    body = JSON.parse(init.body)
    const event = { choices: [{ delta: { content: '["Muted"]' } }] }
    const response = new Response('data: ' + JSON.stringify(event) + '\n\ndata: [DONE]\n\n')
    t.after(async () => { if (!response.body.locked) await response.body.cancel() })
    return response
  })
  const results = await generateSynonyms(capture, [], abort.signal)
  assert.equal(results[0].text, 'Muted')
  assert.equal(body.model, 'helper')
  assert.equal(body.reasoning_effort, 'low')
})
