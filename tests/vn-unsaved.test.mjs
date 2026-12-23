import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/', pretendToBeVisual: true })
after(() => dom.window.close())
for (const name of ['window', 'document', 'localStorage', 'sessionStorage', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'Element', 'Node', 'Event', 'CustomEvent']) globalThis[name] = dom.window[name]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window)
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window)
window.HTMLElement.prototype.scrollIntoView = () => {}
window.HTMLDialogElement.prototype.showModal = function () { this.open = true }
window.HTMLDialogElement.prototype.close = function () { this.open = false }
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })

const directory = mkdtempSync(new URL('../node_modules/.vn-unsaved-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = directory + '/unsaved.mjs'
buildSync({
  stdin: { resolveDir: fileURLToPath(new URL('../src', import.meta.url)), contents: `
    export { default as Scene } from './features/visual-novel/VisualNovelScene'
    export { playLiveTurn } from './features/visual-novel/live/play'
    export { listDiscoveries } from './features/interactive-story'
    export { createBook, createCodexEntry, createStructuralEntity, database, getBookProfileSelections, saveBookProfileSelections } from './data/persistence'
    export { choosePlayer, readPlay, updateDiscovery } from './data/visual-novel'
    export { createSettingsProfile, loadSettingsProfiles } from './features/settings/settings-profiles'
  ` },
  jsx: 'automatic', bundle: true, packages: 'external', format: 'esm', outfile, loader: { '.css': 'empty' },
})
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const app = await import(pathToFileURL(outfile))
const db = await app.database()
after(() => db.delete())

const find = selector => document.querySelector(selector)
const button = (label, scope = document) => [...scope.querySelectorAll('button')]
  .find(item => (item.getAttribute('aria-label') ?? item.textContent.trim()) === label)
const click = target => act(async () => {
  const item = typeof target === 'string' ? button(target) : target
  assert.ok(item && !item.matches(':disabled'), 'Expected an enabled control')
  item.click()
})
const type = (input, value) => act(async () => {
  input.focus()
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
})
const escape = input => act(async () => {
  input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
})
async function waitFor(test, message) {
  for (let i = 0; i < 150; i++) {
    if (test()) return
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) })
  }
  assert.fail(message)
}

async function open(t) {
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected provider request'))
  t.after(() => assert.equal(fetch.mock.callCount(), 0))
  const { book, chapter } = await app.createBook({}, 'Arrival')
  book.overview = 'A train returns.'
  await db.table('entities').update(book.id, { overview: book.overview })
  const player = await app.createCodexEntry(book.id, 'John')
  const scene = await app.createStructuralEntity('scene', book.id, chapter.id, 'Platform', 'visualNovel')
  const key = { bookId: book.id, sceneId: scene.id, draftId: 'original' }
  const { state } = await app.choosePlayer((await app.readPlay(key)).state, player.id)
  const raw = JSON.stringify({ schemaVersion: 1, elements: [
    { speaker: 'narrator', text: 'Ada steps out at the gate.', changes: [
      { kind: 'introduce', alias: 'gate', loreType: 'place', title: 'Gate', description: 'Platform 3.' },
      { kind: 'introduce', alias: 'ada', loreType: 'character', title: 'Ada', description: 'A conductor.' },
    ] },
  ] })
  const { saved } = await app.playLiveTurn(state, { kind: 'start' }, new AbortController().signal, {
    fits: () => true, generate: async () => ({ raw }),
  })
  const { sourceTurnId, localId } = app.listDiscoveries(saved.story).find(item => item.title === 'Gate')
  const session = await app.updateDiscovery(saved.state, { sourceTurnId, localId }, true)
  const root = createRoot(find('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const visits = []
  await act(async () => root.render(createElement(app.Scene, {
    book, scene, draftId: key.draftId, registerFlush() {},
    onOpenCodex: id => visits.push(id), onNewDraft: () => visits.push('draft'),
  })))
  await waitFor(() => find('.vn-play-toggle'), 'Open the scene')
  await click(find('.vn-play-toggle'))
  await click(find('.vn-discoveries summary'))
  await click(find('.vn-quick-profiles summary'))
  await waitFor(() => button('Edit turn prompt'), 'Load the prompt profiles')
  return { visits, key, session }
}

test('expanded fields edit locally without dismissing play settings or losing the unsaved guard', async t => {
  const { key, session } = await open(t)
  const expanded = () => find('.expandable-text-backdrop[open] textarea')
  await click('Edit Ada')
  const appearance = find('.vn-discovery textarea[aria-label="Appearance"]')
  const original = appearance.value
  await click('Expand Appearance')
  assert.equal(expanded().value, original)
  await type(expanded(), 'Discard this.')
  await escape(expanded())
  assert.ok(!expanded() && find('.vn-play-panel[open]') && !button('Keep editing'))
  assert.equal(appearance.value, original)

  await click('Expand Description')
  await type(expanded(), 'A station conductor.')
  await click('Apply')
  const field = find('.vn-discovery textarea[aria-label="Description"]')
  await waitFor(() => document.activeElement === field, 'Return focus to the compact description')
  assert.equal(field.value, 'A station conductor.')
  await escape(field)
  await click('Keep editing')
  assert.ok(document.activeElement === field)

  await click('Edit turn prompt')
  const prompt = find('.vn-quick-profiles textarea')
  const draft = prompt.value + '\nUse the first person.'
  await click('Expand Turn system prompt')
  await type(expanded(), draft)
  await click('Apply')
  assert.equal(prompt.value, draft)
  assert.ok(prompt.closest('[data-unsaved]'))
  assert.deepEqual((await app.readPlay(key)).state, session.state)
})

test('protects both editors through close, Escape, native cancel and navigation without saving', async t => {
  const { key, visits, session } = await open(t)
  const original = app.loadSettingsProfiles()
  await click('Edit Ada')
  const fields = [...document.querySelectorAll('.vn-discovery form :is(input,textarea)')]
  const values = ['Ada Porter', 'A station conductor.', 'Green coat.']
  for (let i = 0; i < values.length; i++) {
    await type(fields[i], values[i])
    await escape(fields[i])
    assert.ok(document.activeElement === button('Keep editing'))
    await click('Keep editing')
    assert.ok(document.activeElement === fields[i])
  }
  await click('Edit turn prompt')
  const prompt = find('.vn-quick-profiles textarea')
  const draft = prompt.value + '\nUse the first person.  '
  await type(prompt, draft)
  await click(find('.vn-quick-profiles summary'))
  await click('Close play controls')
  await escape(button('Keep editing'))
  assert.ok(find('.vn-quick-profiles').open && document.activeElement === prompt)
  await escape(prompt)
  await click('Keep editing')
  await act(async () => { find('dialog.vn-play-panel').dispatchEvent(new Event('cancel', { cancelable: true })) })
  await click('Keep editing')
  await click('Play as someone else')
  await click('Keep editing')
  await waitFor(() => button('Open Codex · Gate') && !button('Open Codex · Gate').disabled, 'Wait for the saved article')
  await click('Open Codex · Gate')
  await waitFor(() => button('Keep editing'), 'Guard the Codex link')
  await click('Keep editing')
  assert.deepEqual(visits, [])
  assert.equal(find('.vn-quick-profiles textarea').value, draft)
  assert.deepEqual([...document.querySelectorAll('.vn-discovery form :is(input,textarea)')].map(field => field.value), values)
  await click(button('Cancel', find('.vn-quick-profiles')))
  await click('Close play controls')
  await click('Keep editing')
  await click(button('Cancel', find('.vn-discovery form')))
  await click('Close play controls')
  assert.ok(!find('.vn-play-panel') && document.activeElement === find('.vn-play-toggle'))
  assert.deepEqual(app.loadSettingsProfiles(), original)
  assert.deepEqual((await app.readPlay(key)).state, session.state)
  assert.equal(await db.table('imageJobs').count(), 0)
})

test('retains the image prompt across profile reassignment and discards only on explicit approval', async t => {
  const { key, visits } = await open(t)
  await click('Edit image prompt')
  const field = find('.vn-quick-profiles textarea')
  const draft = field.value + '\nPaint in watercolors.'
  await type(field, draft)
  const refs = await app.getBookProfileSelections(key.bookId)
  const other = app.createSettingsProfile('vnImagePrompt', 'Another prompt', refs.vnImagePrompt)
  await act(async () => { await app.saveBookProfileSelections(key.bookId, { ...refs, vnImagePrompt: other.id }) })
  const save = find('.vn-quick-profiles .arc-button--primary')
  if (!save.matches(':disabled')) await click(save)
  await waitFor(() => find('.vn-quick-profiles [role="alert"]'), 'Show the concurrent change')
  await click('Close play controls')
  await click('Keep editing')
  assert.equal(find('.vn-quick-profiles textarea').value, draft)
  assert.ok(app.loadSettingsProfiles().profiles.every(item => item.template !== draft))
  await click('Play as someone else')
  await click('Discard changes')
  assert.deepEqual(visits, ['draft'])
  assert.ok(!find('.vn-play-panel'))
  await click(find('.vn-play-toggle'))
  await waitFor(() => button('Edit image prompt'), 'Reload the selected prompt')
  await click('Edit image prompt')
  assert.equal(find('.vn-quick-profiles textarea').value, other.template)
  await type(find('.vn-quick-profiles textarea'), draft)
  await type(find('.vn-quick-profiles textarea'), other.template)
  await click('Close play controls')
  assert.ok(!find('.vn-play-panel'), 'Returning to the saved value makes the editor clean')
})

test('a concurrent discovery save cannot replace a dirty editor before the player can copy it', async t => {
  const { key, session } = await open(t)
  await click('Edit Ada')
  await type(find('.vn-discovery form input'), 'Ada Porter')
  const { sourceTurnId, localId } = app.listDiscoveries(session.story).find(item => item.title === 'Ada')
  await act(async () => { await app.updateDiscovery(session.state, { sourceTurnId, localId, title: 'Ada Bell' }, true) })
  await click('Apply changes')
  await waitFor(() => find('.vn-play-panel')?.textContent.includes('draft changed elsewhere'), 'Report the draft conflict')
  assert.equal(find('.vn-discovery form input').value, 'Ada Porter')
  assert.ok(button('Apply changes').disabled && button('Save now · Ada').disabled)
  await click('Close play controls')
  await click('Keep editing')
  assert.equal(find('.vn-discovery form input').value, 'Ada Porter')
  await click('Close play controls')
  await click('Discard changes')
  await waitFor(() => find('.vn-play-toggle'), 'Reload the draft')
  await click(find('.vn-play-toggle'))
  assert.ok(find('.vn-discovery[aria-label="Ada Bell"]'))
  assert.ok(!find('.vn-discovery form'))
  assert.equal((await app.readPlay(key)).story.turns.length, 1)
})
