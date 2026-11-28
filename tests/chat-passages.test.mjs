import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { p, book } = await persistenceTestEnvironment()
const { executePassageSearch } = await import('../src/features/chat/chat-passages.ts')

async function search(bookId, args, currentSceneId) {
  const call = { id: 'search/1', type: 'function', function: { name: 'search_passages', arguments: JSON.stringify(args) } }
  const result = await executePassageSearch(bookId, call, currentSceneId)
  return JSON.parse(result.content)
}

test('passage pages follow the manuscript through acts, chapters, scenes and individual paragraphs', async t => {
  const f = await book(t)
  const other = await book(t)
  const act = await p.createStructuralEntity('act', f.book.id, f.book.id, 'Z Act')
  const chapter = await p.createStructuralEntity('chapter', f.book.id, act.id, 'Z Chapter')
  const first = await p.createStructuralEntity('scene', f.book.id, chapter.id, 'Z Arrival')
  const second = await p.createStructuralEntity('scene', f.book.id, chapter.id, 'A Surprise')
  const source = '🚪 Introduction.\r\n\r\nA silent RAVEN on the sill.\r\nIt waited.\r\n \t\r\nA raven took flight.'
  await p.saveDocumentContent(first.id, source)
  await p.saveDocumentContent(second.id, 'The raven came home.')
  await p.saveDocumentContent(f.scene.id, 'A final raven.')
  await p.saveDocumentContent(other.scene.id, 'A foreign raven.')

  const firstPage = await search(f.book.id, { query: 'Raven', limit: 2 })
  assert.equal(firstPage.ok, true)
  assert.equal(firstPage.total, 4)
  assert.equal(firstPage.next_offset, 2)
  assert.deepEqual(firstPage.results.map(r => r.quote), ['A silent RAVEN on the sill.\r\nIt waited.', 'A raven took flight.'])
  for (const [i, result] of firstPage.results.entries()) {
    assert.equal(result.bookId, f.book.id)
    assert.equal(result.sceneId, first.id)
    assert.equal(result.sceneTitle, 'Z Arrival')
    assert.equal(source.slice(result.from, result.to), result.quote)
    assert.equal(result.href, 'arc-passage:search%2F1:' + (i + 1))
  }

  const next = await search(f.book.id, { query: 'Raven', limit: 2, offset: firstPage.next_offset })
  assert.deepEqual(next.results.map(r => r.sceneId), [second.id, f.scene.id])
  assert.equal(next.results[0].href, 'arc-passage:search%2F1:1')
  assert.equal(next.next_offset, null)
  const earlier = await search(f.book.id, { query: 'Raven', before_current_scene: true }, second.id)
  assert.deepEqual(earlier.results.map(r => r.sceneId), [first.id, first.id])
  assert.equal((await search(f.book.id, { query: 'Raven', before_current_scene: true }, first.id)).total, 0)
  for (const invalid of [undefined, other.scene.id, chapter.id]) {
    const response = await search(f.book.id, { query: 'raven', before_current_scene: true }, invalid)
    assert.equal(response.ok, false)
    assert.equal(response.results, undefined)
  }
})

test('private blocks and media never appear in a quote or form a synthetic cross-block match', async t => {
  const f = await book(t)
  const source = 'Red <!--arc:block {"id":"c","type":"comment","text":"private"}-->kite in flight.\n\n![private](https://example.test/private)\n\n<figure>private</figure>\n\nHidden <!-- private forever'
  await p.saveDocumentContent(f.scene.id, source)
  for (const query of ['private', 'Red kite']) {
    assert.equal((await search(f.book.id, { query })).total, 0)
  }
  const page = await search(f.book.id, { query: 'KITE' })
  assert.equal(page.total, 1)
  assert.equal(page.results[0].quote, 'kite in flight.')
  assert.equal(source.slice(page.results[0].from, page.results[0].to), 'kite in flight.')
})

test('very long paragraphs produce bounded exact excerpts around the match', async t => {
  const f = await book(t)
  const source = 'İ'.repeat(4000) + ' РАССВЕТ ' + 'я'.repeat(4000)
  await p.saveDocumentContent(f.scene.id, source)
  const page = await search(f.book.id, { query: 'рассвет' })
  assert.equal(page.total, 1)
  const [citation] = page.results
  assert.ok(citation.quote.length <= 1000)
  assert.ok(citation.quote.includes('РАССВЕТ'))
  assert.equal(source.slice(citation.from, citation.to), citation.quote)
})

test('malformed or unbounded passage requests return no citations', async t => {
  const f = await book(t)
  for (const args of [{ query: ' ' }, { query: 'x', limit: 999 }, { query: 'x', offset: -1 }, { query: 'x', before_current_scene: 'false' }]) {
    const page = await search(f.book.id, args)
    assert.equal(page.ok, false)
    assert.equal(page.results, undefined)
  }
})
