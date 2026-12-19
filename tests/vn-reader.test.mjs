import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { transformSync } from 'esbuild'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { JSDOM } from 'jsdom'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'
import { publishFixture } from './vn-public-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const { changeSceneDrafts, saveSceneDraft, sceneDraftKey } = await import('../src/features/scene-drafts/drafts.ts')
const { mapPublicTranscript, projectBookScenes, playableSpokenText, readBookScene } = await import('../src/features/scene-drafts/scene-reader.ts')
const { buildContextValues } = await import('../src/shared/context/context-service.ts')
const { buildSummarySource } = await import('../src/features/writing/summary-service.ts')

// Transform only the exporter so it shares the fixture's database and resolver.
async function loadExporter() {
  const url = new URL('../src/data/manuscript-export.tsx', import.meta.url)
  const hook = registerHooks({ load(id, context, next) {
    if (id !== url.href) return next(id, context)
    const source = transformSync(readFileSync(url, 'utf8'), { loader: 'tsx', jsx: 'automatic', format: 'esm' }).code
    return { format: 'module', source, shortCircuit: true }
  } })
  try { return await import(url.href) } finally { hook.deregister() }
}
const { exportManuscript } = await loadExporter()

const privateFields = /Private direction|assistantJson|Nina|A wry smile|rain-streaked|striped apron|LEAK/
const response = '<img src=x onerror=alert(1)> [open](https://bad.example) www.bad.example name@bad.example\n~~~\n<!--arc:block {"id":"x","type":"beat","text":"literal"}-->'
const promote = (scene, id) => changeSceneDrafts(scene, { type: 'promote', id })
async function playable(scene) {
  const created = await changeSceneDrafts(scene, { type: 'create', format: 'visualNovel', name: 'Play' })
  const key = sceneDraftKey(scene, created.sceneDrafts.alternatives.at(-1).id)
  return { created, key }
}
function context(anchor, profile, currentSceneText = '') {
  return buildContextValues({
    type: 'chat', bookId: anchor.bookId, currentSceneId: anchor.id, currentSceneText,
    profile: { ...p.defaultGenerationContextProfile, ...profile },
  })
}

test('prose and its order survive a finished alternate, promotion selects only the accepted path', async t => {
  const { book: { id }, chapter, scene } = await book(t)
  const first = await saveSceneDraft(scene, 'original', 'First **line**.\n<!-- private -->')
  const last = await p.createStructuralEntity('scene', id, chapter.id)
  await saveSceneDraft(last, 'original', 'Last line.')
  const { created, key } = await playable(first)
  const { story, result } = await publishFixture(db, key, response)
  assert.equal((await readBookScene(created)).text, first.content)
  const original = await exportManuscript(id, chapter.id, 'md')
  assert.equal(await original.file.text(), '# Chapter 1\n\nFirst **line**.\n\n* * *\n\nLast line.\n')
  assert.deepEqual(original.warnings, [])

  const active = await promote(created, key.draftId)
  const body = await readBookScene(active)
  assert.equal(body.status, 'ready')
  assert.ok(body.text.includes('Kate: What have you been doing all this time?\n\nPlayer: ' + response + '\n\nA whistle'))
  assert.doesNotMatch(body.text, privateFields)
  const [projected] = await projectBookScenes([active])
  assert.equal(projected.content, body.text)
  assert.match(playableSpokenText(projected), /two sugars/)
  assert.doesNotMatch(playableSpokenText(projected), /Player:|Kate:|onerror/)
  for (const patch of [{ draftId: 'other' }, { sceneId: 'other' }, { bookId: 'other' }, { headTurnId: story.turns[1].id }, { inputRevision: 'old' }]) {
    const mapped = mapPublicTranscript(key, { state: story.state, story, result: { ...result, ...patch } })
    assert.deepEqual(mapped, { ...key, status: 'unavailable' })
  }
  const demo = { ...story, opening: { ...story.opening, inputRevision: 'script-1' } }
  assert.equal(mapPublicTranscript(key, { state: demo.state, story: demo, result: { ...result, inputRevision: 'script-1' } }).status, 'unavailable')
  await promote(active, 'original')
  assert.equal((await readBookScene(active)).status, 'unavailable')
})

test('explicit selection, previous-scene fallback and aggregate summaries share one publication decision', async t => {
  const { book: { id }, scene: anchor } = await book(t)
  const act = await p.createStructuralEntity('act', id, id)
  const chapter = await p.createStructuralEntity('chapter', id, act.id)
  const source = await p.createStructuralEntity('scene', id, chapter.id)
  const { created, key } = await playable(source)
  const main = await promote(created, key.draftId)
  const { result } = await publishFixture(db, key, response)
  for (const row of [main, chapter, act]) {
    const summary = await p.getOrCreateSummary(row)
    await p.saveSummaryContent(summary.id, 'LEAK old branch', Date.now() + 60_000)
  }
  const fallback = await context(anchor, { includePreviousSceneWhenEmpty: true })
  assert.ok(fallback.previousSceneText.includes(response))
  const selection = await context(anchor, { structuralIds: [act.id] })
  assert.ok(selection.additionalContext.includes(response))
  assert.ok(selection.summaryContext.includes(result.summary))
  assert.doesNotMatch(JSON.stringify(selection), privateFields)
  const current = await context(main, { includeLastScene: true }, 'LEAK stale editor')
  assert.equal(current.lastSceneText, fallback.previousSceneText)
  assert.deepEqual(current.sceneBeats, [])
  const full = await buildSummarySource(main.id, id)
  assert.ok(full.content.includes(response))
  assert.equal(full.previousSummary, '')
  for (const row of [chapter, act]) {
    const aggregate = await buildSummarySource(row.id, id)
    assert.ok(aggregate.content.includes(result.summary))
    assert.equal(aggregate.previousSummary, '')
    assert.doesNotMatch(aggregate.content, privateFields)
  }

  await db.table('vnResults').put({ ...result, inputRevision: 'stale' })
  const stale = await context(anchor, { structuralIds: [act.id], includePreviousSceneWhenEmpty: true })
  assert.equal(stale.previousSceneText, '')
  assert.match(stale.additionalContext, /unavailable/)
  assert.doesNotMatch(JSON.stringify(stale), /LEAK|two sugars|Kate misses|onerror/)
  await assert.rejects(buildSummarySource(main.id, id), /unavailable/)
  const aggregate = await buildSummarySource(act.id, id)
  assert.match(aggregate.content, /unavailable/)
  assert.doesNotMatch(aggregate.content, /LEAK|two sugars|Kate misses/)

  // The former parents no longer have a playable descendant to identify the stale branch.
  await p.placeStructuralEntity(main.id, anchor.parentId)
  for (const row of [chapter, act]) {
    assert.equal((await buildSummarySource(row.id, id)).previousSummary, '')
  }
  const target = await p.getEntity(anchor.parentId)
  const outdated = await p.getOrCreateSummary(target)
  await p.saveSummaryContent(outdated.id, 'LEAK deleted branch', Date.now() + 60_000)
  await p.deleteEntityTree(main.id)
  const fresh = await buildSummarySource(target.id, id)
  assert.equal(fresh.previousSummary, '')
  await p.saveSummaryContent(outdated.id, 'Rebuilt from prose', fresh.sourceRevision)
  assert.equal((await buildSummarySource(target.id, id)).previousSummary, 'Rebuilt from prose')
})

test('mixed exports mark gaps and escape player markup, unfinished scenes never count as empty prose', async t => {
  const { book: { id }, chapter, scene } = await book(t)
  await saveSceneDraft(scene, 'original', 'Prose **first**.')
  const { created, key } = await playable(await p.createStructuralEntity('scene', id, chapter.id, 'Arrival'))
  await promote(created, key.draftId)
  await publishFixture(db, key, response)
  const pending = await playable(await p.createStructuralEntity('scene', id, chapter.id, 'Departure'))
  const gap = await promote(pending.created, pending.key.draftId)
  const unfinished = await context(gap, { includePreviousSceneWhenEmpty: true }, 'LEAK stale text')
  assert.equal(unfinished.currentSceneText, '')
  assert.equal(unfinished.previousSceneText, '')
  assert.equal((await readBookScene(gap)).status, 'unfinished')
  for (const format of ['md', 'html']) {
    const exported = await exportManuscript(id, '', format)
    assert.equal(exported.warnings.length, 1)
    assert.match(exported.warnings[0], /Departure.*unfinished/)
    const text = await exported.file.text()
    const html = format === 'md' ? renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm] }, text)) : text
    assert.match(html, /Prose <strong>first<\/strong>[\s\S]+Visual Novel transcript — Arrival[\s\S]+Kate: Ten years[\s\S]+Player: &lt;img[\s\S]+Visual Novel gap — Departure/)
    assert.match(JSDOM.fragment(html).textContent, /\[open\]\(https:\/\/bad\.example\) www\.bad\.example name@bad\.example/)
    assert.doesNotMatch(html, /<img\b|<a\b|<script\b|<pre\b/)
    assert.doesNotMatch(html, privateFields)
  }
})

test('a v4 prose backup reopens with its profiles, remains editable and exports the new text', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected provider request'))
  const { decodeBookArchive, encodeBookArchive, prepareBookCopy } = await import('../src/data/book-archive.ts')
  const { book: { id }, scene } = await book(t)
  await p.saveDocumentContent(scene.id, 'Before the journey.')
  const profiles = await p.getBookProfileSelections(id)
  const file = encodeBookArchive(await p.readBookArchive(id))
  const length = new DataView(await file.slice(8, 12).arrayBuffer()).getUint32(0)
  assert.equal(JSON.parse(await file.slice(12, 12 + length).text()).version, 4)
  const { data, bookId } = await prepareBookCopy(await decodeBookArchive(file))
  await p.writeBookArchive(data)
  t.after(() => p.deleteEntityTree(bookId))
  const restored = await p.getBookProfileSelections(bookId)
  assert.deepEqual(restored, data.entities.find(row => row.settingsType === 'profiles-book').value)
  assert.notEqual(restored.text, profiles.text)
  const settings = await p.getBookAiSettings(bookId, [])
  const original = await p.getBookAiSettings(id, [])
  for (const kind of ['chat', 'character']) {
    const field = kind + 'PromptPresetId'
    assert.equal(settings[field], data.settingsProfiles.find(row => row.kind === kind).id)
    assert.notEqual(settings[field], original[field])
  }
  assert.deepEqual(settings.promptCompositions, original.promptCompositions)
  const [copy] = await p.listEntitiesByBook(bookId, 'scene')
  assert.equal(copy.content, 'Before the journey.')
  await saveSceneDraft(copy, 'original', 'After the journey.')
  const exported = await exportManuscript(bookId, '', 'md')
  assert.deepEqual(exported.warnings, [])
  assert.match(await exported.file.text(), /After the journey\./)
  assert.equal((await p.getEntity(scene.id)).content, 'Before the journey.')
  assert.equal(network.mock.callCount(), 0)
})
