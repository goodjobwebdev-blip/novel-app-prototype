import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/' })
after(() => dom.window.close())
for (const key of ['window', 'document', 'HTMLElement', 'Event', 'CustomEvent', 'localStorage']) globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const directory = mkdtempSync(new URL('../node_modules/.vn-discoveries-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = directory + '/discoveries.mjs'
buildSync({
  stdin: { resolveDir: fileURLToPath(new URL('../src', import.meta.url)), contents: `
    export { Discoveries } from './features/visual-novel/Discoveries'
    export { playLiveTurn } from './features/visual-novel/live/play'
    export { listDiscoveries, replay } from './features/interactive-story'
    export { archiveCodexEntry, createBook, createCodexEntry, createStructuralEntity, database, renameEntity, restoreCodexEntry } from './data/persistence'
    export { advancePlay, choosePlayer, commitLiveResult, readPlay, updateDiscovery } from './data/visual-novel'
  ` },
  jsx: 'automatic', bundle: true, packages: 'external', format: 'esm', outfile, loader: { '.css': 'empty' },
})
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const app = await import(pathToFileURL(outfile))
const db = await app.database()
after(() => db.delete())
const find = selector => document.querySelector(selector)
const named = name => find('[aria-label="' + name + '"]')
const button = name => [...document.querySelectorAll('button')].find(item => item.textContent === name)
const type = (input, value) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
})

async function waitFor(check, message) {
  for (let i = 0; i < 150; i++) {
    if (check()) return
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) })
  }
  assert.fail(message)
}

async function fixture() {
  const { book, chapter } = await app.createBook({}, 'Arrival')
  await db.table('entities').update(book.id, { overview: 'The station opens again.' })
  const player = await app.createCodexEntry(book.id, 'John')
  const scene = await app.createStructuralEntity('scene', book.id, chapter.id, 'Platform', 'visualNovel')
  const key = { bookId: book.id, sceneId: scene.id, draftId: 'original' }
  const { state } = await app.choosePlayer((await app.readPlay(key)).state, player.id)
  const signal = new AbortController().signal
  const raw = JSON.stringify({ schemaVersion: 1, elements: [
    { speaker: 'narrator', text: 'A train arrives.' },
    { speaker: 'ada', text: 'Last call!', changes: [
      { kind: 'introduce', alias: 'gate', loreType: 'place', title: 'Gate', description: 'Platform 3.' },
      { kind: 'introduce', alias: 'ada', loreType: 'character', title: 'Ada', description: 'A conductor.' },
      { kind: 'situation', location: 'gate', present: ['player', 'ada'] },
    ] },
  ] })
  const { saved } = await app.playLiveTurn(state, { kind: 'start' }, signal, {
    fits: () => true, generate: async () => ({ raw }),
  })
  return { saved, key, signal, book }
}

test('discoveries follow the reader, keep edits on failure, and save only selected drafts', async t => {
  const { saved, key, signal, book } = await fixture()
  const root = createRoot(find('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  let pending, opened, fail = false
  function render(session, disabled = false) {
    root.render(createElement(app.Discoveries, {
      session, disabled, discoveries: app.listDiscoveries(session.story), onOpenCodex: id => { opened = id },
      run: command => pending = fail ? Promise.resolve(false) : command().then(next => { render(next); return true }),
    }))
  }
  const click = element => act(async () => { element.click(); await pending })
  await act(async () => render(saved))
  assert.doesNotMatch(document.body.textContent, /Ada|Gate/)
  const revealed = await app.advancePlay(saved.state)
  await act(async () => render(revealed, true))
  await click(find('summary'))
  assert.ok(named('Edit Ada').disabled && named('Save now · Ada').disabled)
  await act(async () => render(revealed))
  assert.ok(named('Save on finish · Ada').checked && named('Save on finish · Gate').checked)
  await click(named('Save on finish · Gate'))
  await click(named('Edit Ada'))
  const input = find('form input')
  const [description, appearance] = document.querySelectorAll('form textarea')
  await type(input, '  ')
  assert.ok(button('Apply changes').disabled && named('Save now · Ada').disabled)
  await type(input, 'Elise')
  await type(description, 'The night conductor.')
  await type(appearance, 'Green coat.')
  fail = true
  await click(button('Apply changes'))
  assert.equal(find('form input').value, 'Elise')
  fail = false
  await click(button('Apply changes'))
  await act(async () => render(await app.readPlay(key)))
  assert.match(named('Elise').textContent, /night conductor.*Green coat/)
  assert.equal(named('Save on finish · Gate').checked, false)
  await click(named('Edit Elise'))
  await type(document.querySelectorAll('form textarea')[1], 'Blue scarf.')
  await click(named('Save now · Elise'))
  assert.ok(!named('Save on finish · Elise') && !named('Edit Elise'))
  await waitFor(() => named('Open Codex · Elise'), 'The saved article is accessible')
  await click(named('Open Codex · Elise'))
  await waitFor(() => opened, 'Open the saved article by ID')
  const entry = await db.table('entities').get(opened)
  assert.equal(entry.title, 'Elise')
  assert.equal(entry.codexStatus, 'draft')
  assert.match(entry.content, /Blue scarf/)
  const done = await app.commitLiveResult((await app.readPlay(key)).state, 'A train arrived.', signal)
  await act(async () => render(done))
  assert.match(named('Gate').textContent, /Kept in this scene/)
  assert.ok(!find('input') && !button('Save now'))
  const count = await db.table('entities').where('bookId').equals(book.id).filter(row => row.type === 'codexEntry').count()
  assert.equal(count, 2)
})

test('saved links reflect the current article while the scene keeps its original history', async t => {
  const { saved, key, signal, book } = await fixture()
  const ready = await app.advancePlay(saved.state)
  const { sourceTurnId, localId } = app.listDiscoveries(ready.story).find(item => item.title === 'Ada')
  const session = await app.updateDiscovery(ready.state, { sourceTurnId, localId }, true)
  const id = session.state.discoveryChoices[0].entryId
  const opened = []
  const root = createRoot(find('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const render = current => root.render(createElement(app.Discoveries, {
    session: current, discoveries: app.listDiscoveries(current.story), disabled: false,
    onOpenCodex: target => opened.push(target), run: () => assert.fail('Unexpected discovery change'),
  }))
  const status = () => named('Ada')?.querySelector('[role="status"]')?.textContent
  const entities = db.table('entities')
  await act(async () => render(session))
  await waitFor(() => named('Open Codex · Ada'), 'Initial link')
  await act(async () => { await app.renameEntity(id, 'Ada Porter') })
  await waitFor(() => named('Open Codex · Ada Porter'), 'Refresh a rename while the sheet stays open')
  assert.match(status(), /Saved to Codex · Ada Porter/)
  assert.equal(named('Ada').querySelector('summary strong').textContent, 'Ada')
  const history = (await app.readPlay(key)).story
  assert.equal(app.replay(history).currentElement.speakerLabel, 'Ada')
  assert.equal(history.turns[0].assistantJson, saved.story.turns[0].assistantJson)

  await act(async () => { await app.archiveCodexEntry(id) })
  await waitFor(() => status() === 'Archived in Codex · Ada Porter', 'Archive status')
  await act(async () => named('Open Codex · Ada Porter').click())
  await waitFor(() => opened.length, 'An archived article is still readable')
  assert.deepEqual(opened, [id])
  await act(async () => { await app.restoreCodexEntry(id) })
  await waitFor(() => status() === 'Saved to Codex · Ada Porter', 'Restore status')

  // Moving into a hidden World must not reveal the new title. Updating only
  // the Book's permissions should make the link disappear and return.
  const world = { id: 'hidden-world', type: 'world', title: 'Stations', createdAt: 1, updatedAt: 1 }
  await act(async () => {
    await db.transaction('rw', entities, async () => {
      await entities.add(world)
      await entities.update(book.id, { worldId: world.id, hiddenWorldEntryIds: [id] })
      await entities.update(id, { bookId: world.id, parentId: world.id, worldId: world.id, title: 'Private name' })
    })
  })
  await waitFor(() => status() === 'Codex entry unavailable', 'Hidden article')
  assert.ok(!button('Open Codex'))
  assert.doesNotMatch(document.body.textContent, /Private name|Ada Porter/)
  await act(async () => { await entities.update(book.id, { hiddenWorldEntryIds: [] }) })
  await waitFor(() => named('Open Codex · Private name'), 'Permission restored')

  // Click before React processes the deletion notice from IndexedDB.
  const stale = named('Open Codex · Private name')
  await act(async () => {
    await entities.delete(id)
    stale.click()
    await app.createCodexEntry(book.id, 'Ada')
  })
  await waitFor(() => status() === 'Codex entry unavailable', 'Deleted article')
  assert.deepEqual(opened, [id])
  assert.ok(!button('Open Codex') && !named('Save now · Ada'))
  const done = await app.commitLiveResult(session.state, 'A train arrived.', signal)
  await act(async () => render(done))
  await waitFor(() => named('Open Codex · Gate'), 'Finish still saves other discoveries')
  assert.equal(status(), 'Codex entry unavailable')
  assert.equal(await entities.where('bookId').equals(book.id).filter(row => row.title === 'Ada').count(), 1)
  assert.equal(await entities.get(id), undefined)

  const state = { ...done.state, discoveryChoices: undefined }
  await act(async () => render({ ...done, state, story: { ...done.story, state } }))
  assert.ok(!find('button') && !find('input'), 'Legacy scene discoveries remain read-only')
  assert.doesNotMatch(document.body.textContent, /Codex entry unavailable|Saved to Codex|Kept in this scene/)
})
