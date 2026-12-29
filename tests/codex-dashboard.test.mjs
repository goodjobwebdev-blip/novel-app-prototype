import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { markdownLanguage } from '@codemirror/lang-markdown'
import { articleLink } from '../src/features/codex/codex-article-links.ts'
import { cardExcerpt, dashboardTextCache, queryCodexDashboard, defaultCodexDashboard, dashboardPreferences, CODEX_PAGE_SIZE } from '../src/features/codex/codex-dashboard.ts'
const entries = Array.from({ length: 1050 }, (_, i) => ({ id: 'entry-'+i, type: 'codexEntry', bookId: 'book', parentId: 'book', title: `Entry ${String(i).padStart(4, '0')}`, category: i % 2 ? 'Character' : 'Place', typeId: i % 2 ? 'character' : 'place', content: `Body ${i}. <!-- PRIVATE_ONLY --> ![SECRET_ALT](image.png)`, createdAt: i, updatedAt: i, autoIncludeTriggers: i % 3 ? ['name'] : [], ...(i % 5 === 0 ? { codexScope: 'inherited' } : {}), ...(i > 1000 ? { archivedAt: 1 } : {}) }))
test('list and cards share projected search, filters, stable sorts and bounded pages for 1000+ entries', () => {
  const prefs = { ...defaultCodexDashboard, typeId: 'character', scope: 'book', triggers: 'yes', summary: 'current' }
  const summaries = Object.fromEntries(entries.map(e => [e.id, Number(e.id.slice(6)) % 4 ? 'current' : 'missing']))
  const list = queryCodexDashboard(entries, prefs, summaries)
  assert.ok(list.length > 40)
  assert.deepEqual(queryCodexDashboard(entries, { ...prefs, view: 'cards' }, summaries), list)
  assert.ok(list.every(e => e.typeId === 'character' && !e.codexScope && e.autoIncludeTriggers.length && summaries[e.id] === 'current' && !e.archivedAt))
  assert.equal(queryCodexDashboard(entries, { ...defaultCodexDashboard, query: 'PRIVATE_ONLY' }, summaries).length, 0)
  assert.equal(queryCodexDashboard(entries, { ...defaultCodexDashboard, query: 'SECRET_ALT' }, summaries).length, 0)
  assert.equal(queryCodexDashboard(entries, { ...defaultCodexDashboard, query: 'Character' }, summaries).length, 500)
  assert.ok(list.slice(0, CODEX_PAGE_SIZE).length <= 40)
  const recent = queryCodexDashboard(entries, { ...defaultCodexDashboard, sort: 'edited' }, summaries)
  assert.equal(recent[0].id, 'entry-1000')
  assert.equal(queryCodexDashboard(entries, { ...defaultCodexDashboard, archived: true }, summaries).length, 49)
})
test('saved preferences recover safely from obsolete values', () => {
  assert.deepEqual(dashboardPreferences({ view: 'spreadsheet', sort: 'random', archived: 'yes', scope: 'invalid', summary: 'wrong', triggers: 'maybe', query: 4 }), defaultCodexDashboard)
})

test('Cards show the matching projected prose even beyond the opening excerpt', () => {
  const textFor = dashboardTextCache()
  const iona = { ...entries[1], title: 'Iona Vale', content: 'Harbor. '.repeat(70) + '<!-- private -->Iona keeps the Tide\n  Clock at Bell Quay.' }
  const prefs = { ...defaultCodexDashboard, query: '  tide clock ' }
  assert.equal(queryCodexDashboard([iona], prefs, {}, textFor).length, 1)
  const excerpt = cardExcerpt(textFor(iona), prefs.query)
  assert.equal(excerpt.match, 'Tide Clock')
  assert.match(excerpt.before, /^….*Iona keeps the $/)
  assert.doesNotMatch(excerpt.before, /private/)
  assert.match(excerpt.after, /Bell Quay/)
  assert.equal(queryCodexDashboard([iona], { ...prefs, query: 'private' }, {}, textFor).length, 0)
  assert.equal(cardExcerpt('', '').before, 'No body yet')
  iona.content = 'Revised'
  assert.equal(queryCodexDashboard([iona], prefs, {}, textFor).length, 0)
})

test('Cards use authored link labels and readable formatting for display and literal search', () => {
  const textFor = dashboardTextCache()
  const label = 'Белый [маяк]'
  const content = [
    '# Порт — 海',
    '> **Иона** видит «' + articleLink('place (old)', label) + '»!',
    '- [x] *At* [Bell **Quay**](<arc-codex:deleted> "Old title"), ~~read~~ `C++`.',
    '- [Map](https://example.org/quay_(east)) and [chart][ref].',
    '', '[ref]: https://example.org/chart',
    '', '![Private alt](map.png) <!--arc:block {"id":"secret"}-->',
  ].join('\n')
  const article = Object.freeze({ ...entries[1], content })
  assert.equal(textFor(article), 'Порт — 海 Иона видит «Белый [маяк]»! At Bell Quay, read C++. Map and chart.')
  const search = query => queryCodexDashboard([article], { ...defaultCodexDashboard, query }, {}, textFor).length
  for (const query of ['arc-codex', 'place%20', 'deleted', 'Old title', 'example.org', 'ref', 'Private alt', 'map.png', 'secret']) {
    assert.equal(search(query), 0, query)
  }
  for (const query of ['белый [маяк]', 'AT   BELL quay', 'c++.', '海 иона']) {
    assert.equal(search(query), 1, query)
    assert.equal(cardExcerpt(textFor(article), query).match.toLowerCase(), query.replace(/\s+/g, ' ').toLowerCase())
  }
  assert.equal(article.content, content)
})

test('missing, pasted and unfinished destinations do not leak into snippets or empty bodies', () => {
  const textFor = dashboardTextCache()
  const project = content => textFor({ ...entries[0], content })
  assert.equal(project('See [the quay](arc-codex:missing%ZZ), then [dawn](arc-codex:unfinished'), 'See the quay, then dawn')
  assert.equal(project('East. arc-codex:lost-id West. codex-1798533536655-kodvb6v'), 'East. West.')
  assert.equal(project('A [note] — 2 * 3, sea_glass & 50%…'), 'A [note] — 2 * 3, sea_glass & 50%…')
  for (const source of ['  ', '![map](asset.png)', '<!-- hidden -->', '<figure>caption</figure>', '---', '[](arc-codex:gone)']) {
    assert.equal(cardExcerpt(project(source), '').before, 'No body yet', source)
  }
})

test('Unicode highlights stay on the original phrase and context cuts keep graphemes intact', () => {
  const text = 'İstanbul 🌊 — '.repeat(30) + '水門の鐘、после заката.'
  const excerpt = cardExcerpt(text, '水門の鐘')
  assert.match(excerpt.before, /İstanbul 🌊 — $/)
  assert.equal(excerpt.match, '水門の鐘')
  assert.equal(excerpt.after, '、после заката.')
  assert.equal(cardExcerpt('a'.repeat(239) + '🌊', '').before, 'a'.repeat(239))
})

test('a large collection reuses projected bodies across queries and invalidates edited content', t => {
  const textFor = dashboardTextCache()
  const rows = entries.map(entry => ({ ...entry, content: 'Carry the [silver **bell**](arc-codex:hidden-id).' }))
  const search = query => queryCodexDashboard(rows, { ...defaultCodexDashboard, query }, {}, textFor)
  assert.equal(search('silver').length, 1001)
  const parse = t.mock.method(markdownLanguage.parser, 'parse')
  assert.equal(search('SILVER BELL').length, 1001)
  assert.equal(search('hidden-id').length, 0)
  assert.equal(parse.mock.callCount(), 0)
  rows[17].content = 'A [new name](arc-codex:hidden-id).'
  assert.deepEqual(search('new name').map(entry => entry.id), ['entry-17'])
  assert.equal(search('silver bell').length, 1000)
  assert.equal(parse.mock.callCount(), 1)
})
