import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'
import { assignBookTestProfiles } from './settings-profile-fixture.mjs'

const { p } = await persistenceTestEnvironment()
const { createWorld } = await import('../src/features/worlds/world-service.ts')
const { generateQuickTool } = await import('../src/features/writing/quick-tool-generation.ts')
const { buildContextValues } = await import('../src/shared/context/context-service.ts')
const { assembleCodexGenerationRequest, defaultCodexPromptComposition } = await import('../src/features/codex/codex-request.ts')
const { streamTextProviderCompletion } = await import('../src/shared/ai/text-provider.ts')
const { clearFakeProviderTrace, getFakeProviderTrace } = await import('../src/shared/ai/fake-provider.ts')
const ai = await import('../src/shared/ai/ai-settings.ts')
const profiles = await import('../src/features/settings/settings-profiles.ts')

const book = { title: 'Trigger world', series: '', seriesOrder: '', overview: '', genre: '', style: '', pov: '', tense: '', language: '' }
const instruction = 'Continue [DELAY_MS:0]'
const body = 'Public Harbor.\n\n<!-- Nemesis -->\n\n![art](https://example.test/Obscura)\n\n<!--arc:block {"id":"beat","type":"beat","text":"Phantom"}-->'

async function setup(t) {
  t.after(clearFakeProviderTrace)
  const { id } = await createWorld(book.title)
  const entry = await p.createCodexEntry(id, 'Article')
  const add = async (label, triggers) => {
    const source = await p.createCodexEntry(id, label)
    await p.saveDocumentContent(source.id, label + '_LORE')
    await p.updateCodexAutoIncludeTriggers(source.id, triggers)
    return source
  }
  const hidden = await add('PRIVATE', ['Nemesis', 'Obscura', 'Phantom'])
  const linked = await add('LINKED', [])
  await p.createCodexDependency(id, hidden.id, linked.id)
  const visible = await add('VISIBLE', ['Harbor'])
  return { id, entry, visible }
}

function checkSent(preview) {
  const [trace] = getFakeProviderTrace()
  assert.equal(trace.outcome, 'complete')
  assert.deepEqual(trace.messages, preview)
  const sent = trace.messages.map(message => message.content).join('\n')
  assert.doesNotMatch(sent, /Nemesis|Obscura|Phantom|PRIVATE_LORE|LINKED_LORE/)
  assert.equal(sent.split('VISIBLE_LORE').length - 1, 1)
}

test('World Codex requests ignore automatic triggers in saved private blocks and image URLs', async t => {
  const { id, entry, visible } = await setup(t)
  const dependent = await p.createCodexEntry(id, 'Compass')
  await p.saveDocumentContent(dependent.id, 'COMPASS_LORE')
  await p.createCodexDependency(id, visible.id, dependent.id)
  await p.saveDocumentContent(entry.id, body)
  const profile = { ...p.defaultGenerationContextProfile, codexEntryIds: [dependent.id] }
  const context = await buildContextValues({ bookId: id, type: 'codex', currentDocumentId: entry.id, profile })
  assert.deepEqual(context.automaticCodex.map(item => [item.entryId, item.source]), [
    [visible.id, 'trigger'], [dependent.id, 'dependency'],
  ])
  assert.deepEqual(context.automaticCodex[1].dependencyPath.map(item => item.entryId), [visible.id, dependent.id])
  assert.ok(!context.additionalSources.some(item => item.sourceId === dependent.id))
  assert.equal(context.currentSceneText, '')
  const request = assembleCodexGenerationRequest({
    composition: defaultCodexPromptComposition, book, responseLength: '', instruction,
    entry: { ...entry, content: body }, insertionPosition: body.length, context,
  })
  await streamTextProviderCompletion({
    provider: 'fake', task: 'codex', model: 'fake/test', messages: request.providerMessages, systemPrompt: '', userMessage: '',
  }, () => {}, new AbortController().signal)
  checkSent(request.providerMessages)
  assert.equal(JSON.stringify(request.providerMessages).split('COMPASS_LORE').length - 1, 1)
})

test('World rewrite triggers use the captured visible article even before autosave', async t => {
  const { id, entry } = await setup(t)
  await p.saveDocumentContent(entry.id, 'Nemesis.')
  const settings = { ...ai.copyAiSettings(ai.initialAiSettings), provider: 'fake', mainModel: 'fake/test' }
  await assignBookTestProfiles({ persistence: p, ai, profiles }, id, settings)
  let preview
  await generateQuickTool({
    bookId: id, book, document: await p.getEntity(entry.id),
    snapshot: { editorId: 'article', revision: 1, document: body, from: 0, to: 6, text: 'Public' },
  }, instruction, () => {}, new AbortController().signal, value => { preview = value.request.providerMessages })
  checkSent(preview)
})
