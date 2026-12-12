import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const compiled = await build({
  entryPoints: [fileURLToPath(new URL('../src/features/character-timeline/ProfileChanges.tsx', import.meta.url))],
  bundle: true, platform: 'node', format: 'cjs', write: false,
  external: ['react'], jsx: 'automatic', loader: { '.css': 'empty' },
})
const module = { exports: {} }
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports)
const changes = (before, after, previousLabel) => renderToStaticMarkup(createElement(module.exports.ProfileChanges, { before, after, previousLabel }))

test('checkpoint changes identify the baseline and handle an empty profile on either side', () => {
  const added = changes('', 'In exile')
  assert.match(added, /Changes since baseline/)
  assert.match(added, /<ins>In exile<\/ins>/)
  assert.doesNotMatch(added, /Removed/)
  const removed = changes('In exile', '', 'Departure')
  assert.match(removed, /Changes since <bdi>Departure<\/bdi>/)
  assert.match(removed, /<del>In exile<\/del>/)
  assert.doesNotMatch(removed, /Added/)
  assert.match(changes('', ''), /No profile changes since baseline/)
})

test('checkpoint edits preserve the changed words and abbreviate only unchanged context', () => {
  const context = 'Kept the old journals. '.repeat(30)
  const profile = (city, job) => context + 'Lives in ' + city + '. ' + context + 'Works as a ' + job + '. ' + context
  const html = changes(profile('London', 'writer'), profile('Paris', 'pilot'), 'Arrival')
  assert.match(html, /<del>London<\/del>.*<ins>Paris<\/ins>.*<del>writer<\/del>.*<ins>pilot<\/ins>/)
  assert.match(html, /Lives in /)
  assert.match(html, /Works as a /)
  assert.match(html, /…/)
  assert.ok(!html.includes(context))
})

test('private blocks are excluded and author prose is displayed as text', () => {
  const same = changes('Alive<!--private-->', 'Alive![hidden](secret.png)', 'Departure')
  assert.match(same, /No profile changes since <bdi>Departure<\/bdi>/)
  assert.doesNotMatch(same, /private|hidden|secret/)
  assert.match(changes('', '<b>Alive</b>'), /&lt;b&gt;Alive&lt;\/b&gt;/)
})
