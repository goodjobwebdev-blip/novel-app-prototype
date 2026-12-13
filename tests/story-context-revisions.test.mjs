import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'
import { assignBookTestProfiles } from './settings-profile-fixture.mjs'

const { book, p } = await persistenceTestEnvironment()
const { buildSummarySource } = await import('../src/features/writing/summary-service.ts')
const { generateSceneBeat } = await import('../src/features/writing/scene-beat-generation.ts')
const { clearFakeProviderTrace, getFakeProviderTrace } = await import('../src/shared/ai/fake-provider.ts')
const ai = await import('../src/shared/ai/ai-settings.ts')
const profiles = await import('../src/features/settings/settings-profiles.ts')

async function summarize(entity, text) {
  const summary = await p.getOrCreateSummary(entity)
  const { sourceRevision } = await buildSummarySource(entity.id)
  await p.saveSummaryContent(summary.id, text, sourceRevision)
}

async function setup(t, profile) {
  const f = await book(t)
  const settings = { ...ai.copyAiSettings(ai.initialAiSettings), provider: 'fake', mainModel: 'fake/test' }
  await assignBookTestProfiles({ persistence: p, ai, profiles }, f.book.id, settings)
  const context = await p.getBookContextSettings(f.book.id)
  await p.saveBookContextSettings(f.book.id, {
    ...context, profiles: { ...context.profiles, scene: { ...context.profiles.scene, ...profile } },
  })
  t.after(clearFakeProviderTrace)
  return f
}

async function send(bookId, scene) {
  let preview
  const source = 'Anchor prose. <!-- PRIVATE -->'
  await generateSceneBeat({
    bookId, book: { title: 'Book', series: '', seriesOrder: '', overview: '', genre: '', style: '', pov: '', tense: '', language: '' },
    scene, source, from: source.length, to: source.length, instruction: 'Continue [DELAY_MS:0]',
  }, () => {}, new AbortController().signal, value => { preview = value.request.providerMessages })
  const trace = getFakeProviderTrace().at(-1)
  assert.equal(trace.task, 'story')
  assert.equal(trace.outcome, 'complete')
  assert.deepEqual(trace.messages, preview)
  const sent = trace.messages.map(message => message.content).join('\n')
  assert.match(sent, /Anchor prose/)
  assert.doesNotMatch(sent, /PRIVATE/)
  return sent
}

test('earlier-story and selected before summaries cannot reintroduce a scene moved past the anchor', async t => {
  const { book: { id }, scene: anchor, chapter: destination } = await setup(t, { summaryRange: 'before' })
  const act = await p.createStructuralEntity('act', id, id)
  const chapter = await p.createStructuralEntity('chapter', id, act.id)
  const first = await p.createStructuralEntity('scene', id, chapter.id)
  const moved = await p.createStructuralEntity('scene', id, chapter.id)
  await summarize(first, 'Earlier clue')
  await summarize(moved, 'Future reveal')
  await summarize(chapter, 'Future reveal in chapter')
  await summarize(act, 'Future reveal in act')
  assert.match(await send(id, anchor), /Future reveal in act/)

  await p.placeStructuralEntity(moved.id, destination.id)
  const after = await send(id, anchor)
  assert.doesNotMatch(after, /Future reveal/)
  assert.equal(after.split('Earlier clue').length - 1, 1)
  await p.saveDocumentContent(first.id, 'Revised earlier prose')
  assert.doesNotMatch(await send(id, anchor), /Earlier clue|Future reveal/)
  await summarize(first, 'Revised clue')
  assert.match(await send(id, anchor), /Revised clue/)
})

test('full selected chapter keeps outline order after edits, reordering and overlapping selections', async t => {
  const { book: { id }, scene: anchor, chapter } = await setup(t, {})
  const first = await p.createStructuralEntity('scene', id, chapter.id, 'Same title')
  const second = await p.createStructuralEntity('scene', id, chapter.id, 'Same title')
  const context = await p.getBookContextSettings(id)
  context.profiles.scene.structuralIds = [chapter.id, first.id]
  await p.saveBookContextSettings(id, context)
  const saved = await p.saveDocumentContent(second.id, 'Second passage')
  const clock = t.mock.method(Date, 'now', () => saved.updatedAt + 1)
  await p.saveDocumentContent(first.id, 'First passage')
  clock.mock.restore()
  const before = await send(id, anchor)
  assert.match(before, /First passage[\s\S]*Second passage/)
  assert.equal(before.split('First passage').length - 1, 1)
  await p.moveStructuralEntity(second.id, -1)
  assert.match(await send(id, anchor), /Second passage[\s\S]*First passage/)
})
