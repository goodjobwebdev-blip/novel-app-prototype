import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import { JSDOM } from 'jsdom'
import { findOffsets, firstOffset, highlightMatches } from '../src/features/chat/chat-find.ts'

test('literal Unicode search returns offsets into the original saved message', () => {
  const text = 'İ 🌙 ЗАМОК [a.*] замок [A.*]'
  const slices = query => findOffsets(text, query).map(({ start, end }) => text.slice(start, end))
  assert.equal(firstOffset(text, 'замок'), text.indexOf('ЗАМОК'))
  assert.equal(firstOffset(text, 'not found'), -1)
  assert.deepEqual(slices('Замок'), ['ЗАМОК', 'замок'])
  assert.deepEqual(slices('[a.*]'), ['[a.*]', '[A.*]'])
  assert.deepEqual(slices('  '), [])
})

test('one phrase can cross inline Markdown without breaking its link or matching URL metadata', t => {
  const markup = renderToStaticMarkup(createElement(ReactMarkdown, { rehypePlugins: [highlightMatches('blue moon')] },
    'A **blue** [moon](https://example.test/blue-moon) and BLUE MOON.\n\nBlue\n\nmoon.'))
  const dom = new JSDOM(markup)
  t.after(() => dom.window.close())
  const { document } = dom.window
  assert.equal(document.querySelectorAll('mark.chat-find-match:not([data-continuation])').length, 2)
  assert.equal(document.querySelector('strong mark')?.textContent, 'blue')
  assert.equal(document.querySelector('a')?.getAttribute('href'), 'https://example.test/blue-moon')
  assert.equal(document.querySelector('a mark[data-continuation="true"]')?.textContent, 'moon')
  assert.equal(document.querySelector('p')?.textContent, 'A blue moon and BLUE MOON.')
  assert.equal(document.querySelectorAll('p + p mark').length, 0)
})

test('a link destination is never a visible match', () => {
  const markup = renderToStaticMarkup(createElement(ReactMarkdown, { rehypePlugins: [highlightMatches('needle')] },
    '[See here](https://example.test/needle)'))
  assert.doesNotMatch(markup, /<mark/)
})
