import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'

const { persistenceTestEnvironment } = await import('./persistence-test-fixture.mjs')
const { p, book } = await persistenceTestEnvironment()
const { assignBookTestProfiles } = await import('./settings-profile-fixture.mjs')
const ai = await import('../src/shared/ai/ai-settings.ts')
const profiles = await import('../src/features/settings/settings-profiles.ts')
const { encodeDocumentBlock } = await import('../src/features/editor/document-projection.ts')
const { parsePlaceholderSuggestions, suggestPlaceholders } = await import('../src/features/placeholders/placeholder-suggestions.ts')

const description = 'tavern name'
const marker = '[[tavern name]]'
const names = ['The Fox', 'Blackbird', 'Lantern House', 'The Swan', 'Salt & Sea']

test('suggestions keep five distinct plain replacements, dropping repeats and unsafe candidates', () => {
  const output = JSON.stringify([
    null, 12, {}, '', ' TAVERN   NAME ', '[[another placeholder]]', 'one\ntwo',
    '<!-- private -->', '![hidden](asset.png)', ' The Fox ', 'Ｔhe   Fox', 'the fox',
    ...names.slice(1), 'Extra',
  ])
  assert.deepEqual(parsePlaceholderSuggestions('```json\n' + output + '\n```', description), names)
  for (const invalid of ['not JSON', '{}', '[]', JSON.stringify([...names.slice(0, 4), 'THE FOX'])]) {
    assert.throws(() => parsePlaceholderSuggestions(invalid, description), /five distinct/i)
  }
})

async function fixture(t) {
  const { book: owner, scene } = await book(t)
  await assignBookTestProfiles({ persistence: p, ai, profiles }, owner.id, {
    ...ai.copyAiSettings(ai.initialAiSettings), provider: 'litellm', apiKey: 'test-only',
    baseUrl: 'https://provider.invalid/v1', mainModel: 'writing/main', mainModelContextLength: 100000,
  })
  const comment = encodeDocumentBlock({ id: 'secret', type: 'comment', text: 'PRIVATE_SENTINEL' })
  const beat = encodeDocumentBlock({ id: 'plan', type: 'beat', text: 'BEAT_SENTINEL' })
  const source = `The ferryman entered ${comment}${marker}${beat} by the harbor.`
  const from = source.indexOf(marker)
  return {
    bookId: owner.id, book: { title: owner.title, language: 'English', tense: 'Past' }, document: scene,
    snapshot: { editorId: 'draft', revision: 1, document: source, from, to: from + marker.length, text: marker },
  }
}

function completion(t) {
  const output = JSON.stringify(names)
  const data = [output.slice(0, 8), output.slice(8)].map(content =>
    'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n').join('')
  const response = new Response(data + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
  t.after(async () => { if (!response.body.locked) await response.body.cancel().catch(() => {}) })
  return response
}

test('Suggest sends one Main request with the live sentence and no private blocks, leaving the scene untouched', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.match(String(url), /\/chat\/completions$/)
    requests.push(JSON.parse(init.body))
    return completion(t)
  })
  const capture = await fixture(t)
  assert.equal(requests.length, 0)
  assert.deepEqual(await suggestPlaceholders(capture, new AbortController().signal), names)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].model, 'writing/main')
  const prompt = requests[0].messages.map(message => message.content).join('\n')
  assert.match(prompt, /exactly five distinct replacements/i)
  assert.match(prompt, /The ferryman entered[\s\S]*\[\[tavern name\]\][\s\S]*by the harbor/)
  assert.doesNotMatch(prompt, /PRIVATE_SENTINEL|BEAT_SENTINEL|arc:block/)
  assert.equal((await p.getEntity(capture.document.id)).content, '')
})

test('stale, hidden, partial, non-scene and cancelled selections never reach the provider', async t => {
  const network = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected request') })
  const capture = await fixture(t)
  const { snapshot } = capture
  const signal = new AbortController().signal
  for (const change of [
    { text: '[[other name]]' },
    { document: 'Earlier. ' + snapshot.document },
    { from: snapshot.from + 1, text: marker.slice(1) },
    { document: '<!--' + marker + '-->', from: 4, to: 4 + marker.length },
  ]) {
    await assert.rejects(suggestPlaceholders({ ...capture, snapshot: { ...snapshot, ...change } }, signal), /open a placeholder/i)
  }
  await assert.rejects(suggestPlaceholders({ ...capture, document: { ...capture.document, type: 'note' } }, signal), /open a placeholder/i)
  await assert.rejects(suggestPlaceholders({ ...capture, bookId: 'other-book' }, signal), /not editable/i)
  await assert.rejects(suggestPlaceholders(capture, AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(network.mock.callCount(), 0)
})

test('cancellation discards a late provider response without retrying', async t => {
  const controller = new AbortController()
  t.after(() => controller.abort())
  let transportSignal
  const network = t.mock.method(globalThis, 'fetch', async (_url, init) => {
    transportSignal = init.signal
    controller.abort()
    return completion(t)
  })
  const capture = await fixture(t)
  await assert.rejects(suggestPlaceholders(capture, controller.signal), { name: 'AbortError' })
  assert.equal(network.mock.callCount(), 1)
  assert.equal(transportSignal?.aborted, true)
})
