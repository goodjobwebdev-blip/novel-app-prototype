import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/' })
after(() => dom.window.close())
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const { createRoot } = await import('react-dom/client')

const compiled = await build({ entryPoints: [fileURLToPath(new URL('../src/shared/context/ContextControls.tsx', import.meta.url))], bundle: true, platform: 'node', format: 'cjs', write: false, external: ['react'], jsx: 'automatic', loader: { '.css': 'empty' } })
const compiledModule = { exports: {} }
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), compiledModule, compiledModule.exports)
const { ContextSourcePicker, ContextSourceInventory, ContextBudget } = compiledModule.exports
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props))
const sources = [
  { id: 'act', parentId: 'book', type: 'act', title: 'Departure', order: 1 },
  { id: 'chapter', parentId: 'act', type: 'chapter', title: 'Chapter One', order: 1 },
  { id: 'scene', parentId: 'chapter', type: 'scene', title: 'Opening', order: 1 },
  { id: 'later', parentId: 'chapter', type: 'scene', title: 'Revelation', order: 2 },
  { id: 'note', parentId: 'book', type: 'note', title: 'Clue', content: 'A red key' },
  { id: 'entry', parentId: 'book', type: 'codexEntry', title: 'Lighthouse', category: 'Place' },
  { id: 'archived', parentId: 'book', type: 'codexEntry', title: 'Old map', archivedAt: 1 },
]

async function mountPicker(t, selections = {}, props = {}) {
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await React.act(async () => root.unmount()) })
  let profile = { structuralIds: [], noteIds: [], codexEntryIds: [], summaryRange: 'before', ...selections }
  let batch
  const show = (key = 'scope') => root.render(React.createElement(ContextSourcePicker, {
    key, sources, profile, ...props,
    onToggle(field, id) {
      const ids = profile[field]
      profile = { ...profile, [field]: ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id] }
      show(key)
    },
    onSelectionsChange(update) {
      batch = update
      profile = { ...profile, ...update }
      show(key)
    },
  }))
  await React.act(async () => show())
  return {
    profile: () => profile, batch: () => batch,
    update: (changes, key) => React.act(async () => { profile = { ...profile, ...changes }; show(key) }),
  }
}
const row = title => [...document.querySelectorAll('.context-selection-row')].find(item => item.querySelector('.arc-rich-choice__title')?.textContent === title)
const check = title => row(title)?.querySelector('input[type="checkbox"]')
const button = name => [...document.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') || item.textContent.trim()) === name)
const group = name => [...document.querySelectorAll('details')].find(item => item.querySelector(':scope > summary')?.textContent.trim() === name)
const click = async el => { assert.ok(el, 'The control is available'); await React.act(async () => el.click()) }
async function findSources(query) {
  const input = document.querySelector('input[type="search"]')
  await React.act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, query)
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
}

test('collapsed parents are selectable, mixed checkboxes preserve explicit children, and inherited rows name their parent', async t => {
  const picker = await mountPicker(t, { structuralIds: ['scene'] }, { anchorId: 'scene' })
  assert.equal(check('Departure').indeterminate, true)
  await click(button('Expand Departure'))
  assert.equal(check('Chapter One').indeterminate, true)
  await click(check('Chapter One'))
  assert.equal(button('Expand Chapter One').getAttribute('aria-expanded'), 'false')
  assert.equal(check('Chapter One').indeterminate, false)
  assert.deepEqual(picker.profile().structuralIds, ['scene', 'chapter'])
  await click(button('Expand Chapter One'))
  assert.equal(check('Revelation').checked, true)
  assert.equal(check('Revelation').disabled, true)
  assert.match(row('Revelation').textContent, /Included via Chapter One/)
  assert.match(document.body.textContent, /later than “Opening”/)
  await click(check('Chapter One'))
  assert.deepEqual(picker.profile().structuralIds, ['scene'])
  assert.equal(check('Revelation').checked, false)
  assert.equal(check('Chapter One').indeterminate, true)
})

test('search opens matching branches and groups, intersects the selected filter, and restores collapsed groups', async t => {
  await mountPicker(t, { structuralIds: ['later'], noteIds: ['note'] }, { currentDocumentId: 'scene' })
  const manuscript = group('Manuscript')
  await click(manuscript.querySelector('summary'))
  assert.equal(manuscript.open, false)
  await findSources('revelation')
  assert.equal(group('Manuscript').open, true)
  assert.equal(button('Collapse Departure').getAttribute('aria-expanded'), 'true')
  assert.equal(check('Revelation').checked, true)
  await findSources('')
  assert.equal(group('Manuscript').open, false)
  await click(button('Selected (2)'))
  assert.equal(button('Selected (2)').getAttribute('aria-pressed'), 'true')
  assert.equal(check('Clue').checked, true)
  assert.equal(Boolean(row('Lighthouse')), false)
  await findSources('place')
  assert.match(document.body.textContent, /No matching sources/)
  await click(button('Selected (2)'))
  assert.equal(check('Lighthouse').checked, false)
  await findSources('old map')
  assert.match(document.body.textContent, /No matching sources/)
  await findSources('opening')
  assert.match(document.body.textContent, /No matching sources/)
})

test('unused prompt status explains a checked source with one click', async t => {
  await mountPicker(t, { noteIds: ['note'] }, { unusedSourceIds: new Set(['note', 'entry']) })
  const unused = button('Unused by this prompt')
  assert.ok(unused)
  assert.equal(unused.getAttribute('aria-expanded'), 'false')
  await click(unused)
  assert.equal(unused.getAttribute('aria-expanded'), 'true')
  assert.match(document.getElementById(unused.getAttribute('aria-controls')).textContent, /prompt/i)
  assert.equal(check('Clue').checked, true)
  assert.equal(row('Lighthouse').textContent.includes('Unused by this prompt'), false)
})

test('a selected note containing only private blocks explains that it has no prose for the request', async t => {
  const privateOnly = { id: 'sketch', type: 'note', title: 'Sketch', content: '<!--arc:block {"id":"art","type":"image","assetId":"pic"}-->' }
  await mountPicker(t, { noteIds: ['sketch', 'note'] }, { sources: [...sources, privateOnly] })
  assert.match(row('Sketch').textContent, /Empty note/)
  assert.doesNotMatch(row('Clue').textContent, /Empty note|Unused by this prompt/)
  await click(check('Sketch'))
  assert.doesNotMatch(row('Sketch').textContent, /Empty note/)
})

test('undo restores explicit IDs after clearing, preserves newer edits, and expires when the context scope changes', async t => {
  const picker = await mountPicker(t, { structuralIds: ['chapter'], noteIds: ['note'] })
  await click(button('Clear selections'))
  assert.deepEqual(picker.batch(), { structuralIds: [], noteIds: [], codexEntryIds: [] })
  await picker.update({ codexEntryIds: ['entry'], summaryRange: 'all' })
  await click(button('Undo'))
  assert.deepEqual(picker.profile(), { structuralIds: ['chapter'], noteIds: ['note'], codexEntryIds: ['entry'], summaryRange: 'all' })
  await click(button('Clear selections'))
  await picker.update({ noteIds: ['note'] })
  await picker.update({ noteIds: [] })
  await click(button('Undo'))
  assert.deepEqual(picker.profile().noteIds, [], 'A later explicit deselection takes precedence over the cleared copy')
  assert.deepEqual(picker.profile().structuralIds, ['chapter'])
  await click(button('Clear selections'))
  await picker.update({}, 'another-context')
  assert.equal(Boolean(button('Undo')), false)
})
test('source inventory distinguishes sources used by the request from sources in omitted messages', () => {
  const source = { sourceId: 'note', title: 'Clue', content: 'A red key', representation: 'Full text' }
  const preview = { currentSceneId: '', previousSceneText: '', automaticCodex: [], codexRepresentations: [], additionalSources: [source] }
  const request = { parts: [{ omitted: false, dynamicVariables: [{ variable: 'context.additional', sources: [source] }] }], dynamicSourceDedupe: [], dynamicSourceExclusions: [] }
  assert.match(render(ContextSourceInventory, { preview, request, sources, pending: false }), /Included in request/)
  request.parts[0].omitted = true
  assert.match(render(ContextSourceInventory, { preview, request, sources, pending: false }), /Available · not used by this prompt/)
})
test('Visual Novel inventory includes the opening fallback and selections without a prose prompt', () => {
  const preview = {
    currentSceneId: 'live', currentSceneText: '', currentSceneTitle: 'Midnight',
    previousSceneId: 'previous', previousSceneTitle: 'The station', previousSceneText: 'A train arrives.',
    automaticCodex: [], codexRepresentations: [],
    additionalSources: [{ sourceId: 'selected-note', title: 'Map', content: 'Platform four.', representation: 'Selected' }],
  }
  const html = render(ContextSourceInventory, { visualNovel: true, preview, request: null, sources: [], pending: false })
  assert.match(html, /The station/)
  assert.match(html, /Map/)
  assert.equal(html.split('Included in request').length, 3)
  assert.doesNotMatch(html, /not used by this prompt/)
})

test('pending budget hides old numbers instead of presenting stale readiness', () => {
  const html = render(ContextBudget, { diagnostics: { requestTokens: 12345, fits: true }, model: 'test', pending: true })
  assert.match(html, /Updating preview/)
  assert.doesNotMatch(html, /12,345|Context fits/)
})

test('a healthy budget shows usage and a blocked budget explains how to resume generation', () => {
  const diagnostics = { requestTokens: 8000, usableInputTokens: 32000, usageRatio: 0.25, limitValid: true, fits: true }
  const props = { diagnostics, model: 'test', pending: false }
  const ready = render(ContextBudget, props)
  assert.match(ready, /8,000 \/ 32,000 tokens/)
  assert.doesNotMatch(ready, /Generation blocked/)
  assert.match(render(ContextBudget, { ...props, diagnostics: { ...diagnostics, fits: false, usageRatio: 1.1 } }), /Generation blocked.*Remove a source/)
  assert.match(render(ContextBudget, { ...props, diagnostics: { ...diagnostics, limitValid: false, limitError: 'Invalid token limit' } }), /Invalid token limit/)
})

test('unused markers follow the prepared request, including selected notes supplied as chat skills', () => {
  const { unusedAdditionalSourceIds } = compiledModule.exports
  const source = id => ({ sourceId: id, content: id })
  const preview = { additionalSources: ['skill', 'used', 'unused'].map(source) }
  const request = { parts: [
    { sourceKind: 'app-managed', sourceId: 'skill', omitted: false },
    { omitted: false, dynamicVariables: [{ sources: [source('used')] }] },
    { omitted: true, dynamicVariables: [{ sources: [source('unused')] }] },
  ] }
  assert.deepEqual([...unusedAdditionalSourceIds(preview, request)], ['unused'])
  assert.equal(unusedAdditionalSourceIds(preview, null), undefined)
})
