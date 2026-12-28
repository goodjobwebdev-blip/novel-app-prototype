import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import { resolveObjectURL } from 'node:buffer'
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

const directory = mkdtempSync(new URL('../node_modules/.vn-controller-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = directory + '/controller.mjs'
buildSync({
  stdin: { resolveDir: fileURLToPath(new URL('../src', import.meta.url)), contents: `
    export { default as Scene } from './features/visual-novel/VisualNovelScene'
    export { readSceneSetup } from './features/visual-novel/session'
    export { playLiveTurn } from './features/visual-novel/live/play'
    export { playDemoTurn } from './features/visual-novel/scripted-demo'
    export { changeSceneDrafts, sceneDraftKey, sceneDrafts } from './features/scene-drafts/drafts'
    export { createBook, createStructuralEntity, database, getBookProfileSelections, saveBookProfileSelections } from './data/persistence'
    export { initialAiSettings, saveAiSettings } from './shared/ai/ai-settings'
    export { createSettingsProfile, saveSettingsProfile } from './features/settings/settings-profiles'
    export { IMAGE_SETTINGS_KEY, imageFavorite, documentedImageModels } from './features/images/image-settings'
    export { claimImageJob, markNovelAiSubmission, completeImageJob, patchOwnedImageJob } from './features/images/image-store'
    export { advancePlay, readPlay } from './data/visual-novel'
    export { replay } from './features/interactive-story'
  ` },
  jsx: 'automatic', bundle: true, packages: 'external', format: 'esm', outfile, loader: { '.css': 'empty' },
})
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const app = await import(pathToFileURL(outfile))
const db = await app.database()
after(() => db.delete())

const find = selector => document.querySelector(selector)
const button = label => [...document.querySelectorAll('button')]
  .find(item => (item.getAttribute('aria-label') ?? item.textContent.trim()) === label)
const line = () => find('.vn-copy p').textContent
const trigger = () => find('[aria-haspopup="listbox"]')
const createDraft = scene => app.changeSceneDrafts(scene, { type: 'create', format: 'visualNovel', name: 'Play' })

async function waitFor(predicate, message) {
  for (let i = 0; i < 150; i++) {
    if (predicate()) return
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) })
  }
  assert.fail(message)
}

async function mount(t, width, provider) {
  const mobile = width < 720
  window.innerWidth = width
  window.matchMedia = query => ({ matches: mobile && query === '(max-width: 720px)', addEventListener() {}, removeEventListener() {} })
  const fetch = t.mock.method(globalThis, 'fetch', provider ?? (async () => assert.fail('The scripted demo must remain offline')))
  if (!provider) t.after(() => assert.equal(fetch.mock.callCount(), 0))

  const original = await app.createBook({}, 'Reunion')
  const world = { id: 'world-' + width, type: 'world', title: 'Stations', createdAt: 1, updatedAt: 1 }
  const book = { ...original.book, overview: 'Two old friends meet.', worldId: world.id, hiddenWorldEntryIds: ['hidden-' + width] }
  const john = { id: 'john-' + width, bookId: book.id, parentId: book.id, type: 'codexEntry',
    title: 'John', category: 'Character', content: '', createdAt: 1, updatedAt: 1 }
  const kate = { ...john, bookId: world.id, parentId: world.id, worldId: world.id, id: 'kate-' + width, title: 'Kate' }
  await db.table('entities').bulkPut([world, book, john, { ...kate, archivedAt: mobile ? 1 : undefined },
    { ...kate, id: 'hidden-' + width, title: 'Hidden' }])
  const scene = await createDraft(original.scene)
  const draftId = app.sceneDrafts(scene).at(-1).id
  const key = app.sceneDraftKey(scene, draftId)
  const read = () => app.readPlay(key)
  let flush
  const props = { book, scene, draftId, registerFlush: callback => { flush = callback } }
  const root = createRoot(find('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const render = async (target = props) => {
    await act(async () => root.render(target && createElement(app.Scene, target)))
    if (!target) return
    for (let i = 0; i < 100 && !find('.vn-demo'); i++) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) })
    }
    assert.ok(find('.vn-demo'), 'The demo opened')
  }
  async function perform(action, success = true) {
    await act(async () => {
      action()
      assert.equal(await flush(), success)
    })
  }
  const click = (label, success) => perform(() => {
    const item = button(label)
    assert.ok(item && !item.disabled, 'Expected an enabled ' + label + ' button')
    item.click()
  }, success)
  async function select(name) {
    await perform(() => trigger().click())
    if (mobile) assert.ok(find('dialog[open] [role="listbox"]'))
    const options = [...document.querySelectorAll('[role="option"]')]
    assert.equal(options.length, mobile ? 1 : 2)
    const option = options.find(item => item.textContent.includes(name))
    assert.ok(option)
    await perform(() => option.click())
  }
  await render()
  return { key, read, click, select, render, perform, props, flush: () => flush() }
}

test('desktop play saves only valid turns, resumes exactly, and asks again after the deletion count changes', async t => {
  const { key, read, click, select, render, perform } = await mount(t, 1280)
  const transaction = db.transaction
  let fail = false
  t.mock.method(db, 'transaction', function (...args) {
    if (fail && args[0] === 'rw') {
      fail = false
      return Promise.reject(new Error('The local save failed.'))
    }
    return transaction.apply(this, args)
  })

  await select('John')
  fail = true
  await click('Generate', false)
  assert.match(find('[role="alert"]').textContent, /local save failed/)
  assert.equal((await read()).state.playerLocked, false)
  await select('Kate')
  await click('Generate')
  assert.match(line(), /last train/)
  await click('History')
  assert.doesNotMatch(find('dialog').textContent, /booth|Nina|direction/)
  await click('Close history')
  await perform(() => find('.vn-player').dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' })))
  assert.match(line(), /John waves/)
  await click('Back')
  assert.match(line(), /last train/)
  assert.equal((await read()).state.cursor.elementIndex, 1)
  await render(null)
  await render()
  assert.match(document.body.textContent, /Line 2 of 4/)
  assert.equal((await read()).story.turns.length, 1)
  // Another tab saves line 3. The stale tap must refresh, never skip to line 4.
  await app.advancePlay((await read()).state)
  await click('Next', false)
  assert.match(document.body.textContent, /latest saved position/)
  assert.match(document.body.textContent, /Line 3 of 4/)
  await click('Next')
  const reply = 'I work as a detective.'
  assert.ok(document.body.textContent.includes(reply))
  await click('Respond')
  await perform(() => {
    const textarea = find('textarea')
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(textarea, reply)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await perform(() => find('.vn-play-toggle').click())
  assert.ok(find('dialog.vn-play-panel[open]'))
  assert.ok(button('Play as someone else') && !find('.vn-art-options'), 'The demo has no paid controls')
  await perform(() => find('.vn-play-panel').dispatchEvent(new Event('cancel', { cancelable: true })))
  assert.equal(find('textarea').value, reply, 'Dismissing the panel preserves the reply')
  fail = true
  await click('Send reply', false)
  assert.equal(find('textarea').value, reply)
  await click('Retry')
  assert.match(line(), /detective/)
  const saved = (await read()).state
  await click('Back')
  assert.match(find('.vn-progress').textContent, /Line 4 of 4/)
  assert.deepEqual((await read()).state, saved)
  await click('Next')
  assert.match(line(), /detective/)
  assert.deepEqual((await read()).state, saved)
  await click('History')
  assert.ok(find('dialog').textContent.includes(reply))
  assert.doesNotMatch(find('dialog').textContent, /Nina|envelope/)
  await click('Close history')
  await click('Next')
  assert.ok(!button('Continue') && !button('Respond'))
  await click('Regenerate')
  await click('Regenerate turn')
  assert.match(line(), /whistle/)
  await click('Next')
  await click('History')
  await click('Delete from here, turn 1')
  assert.match(find('dialog').textContent, /3 turns.*earlier versions/)

  // A second tab adds a replacement after this tab already displayed the preview.
  await app.playDemoTurn(await read(), await app.readSceneSetup(key), { kind: 'regenerate' })
  await click('Delete 3 turns', false)
  assert.equal((await read()).story.turns.length, 4)
  assert.match(document.body.textContent, /confirm the deletion again/)
  await click('History')
  await click('Delete from here, turn 1')
  await click('Delete 4 turns')
  assert.ok(!trigger())
  assert.match(find('.vn-setup-locked').textContent, /Kate/)
  assert.equal((await read()).story.turns.length, 0)
})

test('phone play uses a local friend, keeps cursor saves bound to their draft and ends without publishing', async t => {
  const { props, select, click, render, read, flush } = await mount(t, 390)
  await select('John')
  await click('Generate')
  const sibling = await createDraft(props.scene)
  const transaction = db.transaction
  let release
  const gate = new Promise(resolve => { release = resolve })
  t.after(release)
  const hold = t.mock.method(db, 'transaction', function (...args) {
    return args[0] === 'rw' ? gate.then(() => transaction.apply(this, args)) : transaction.apply(this, args)
  })
  let saving
  await act(async () => {
    button('Next').click()
    saving = flush()
  })
  assert.match(line(), /last train/)
  await render({ ...props, scene: sibling, draftId: app.sceneDrafts(sibling).at(-1).id })
  await act(async () => {
    release()
    assert.equal(await saving, true)
  })
  hold.mock.restore()
  assert.ok(trigger() && !find('.vn-player'), 'The former draft never replaces the new setup')
  await render()
  assert.match(line(), /An old friend waves/)
  const saved = await read()
  assert.equal(saved.story.entries.length, 1)
  assert.equal(app.replay(saved.story).discoveries.filter(item => item.loreTypeId === 'lore-character').length, 1)
  await click('Next')
  await click('Next')
  await db.table('entities').update(saved.state.playerEntryId, { archivedAt: 1 })
  await click('Continue', false)
  assert.match(document.body.textContent, /character is unavailable/)
  assert.equal((await read()).story.turns.length, 1)
  await db.table('entities').update(saved.state.playerEntryId, { archivedAt: undefined })
  await click('Retry')
  assert.doesNotMatch(line(), /detective/)
  assert.equal(app.replay((await read()).story).progressions.length, 0)
  await click('Next')
  await click('Finish scene')
  await render(null)
  await render()
  assert.match(document.body.textContent, /Scene complete/)
  const complete = await read()
  assert.equal(complete.state.phase, 'finished')
  assert.equal(complete.result, undefined)
  assert.equal(complete.story.turns.length, 2)
})

test('the live picker warns about missing earlier endings and tracks main draft changes', async t => {
  const { key, props, click, render } = await mount(t, 990)
  const first = await app.changeSceneDrafts(props.scene, { type: 'promote', id: key.draftId })
  const later = await app.createStructuralEntity('scene', key.bookId, first.parentId, 'Afterwards', 'visualNovel')
  await render({ ...props, scene: later, draftId: 'original' })
  assert.ok(!find('.vn-continuity'), 'The demo ignores live continuity')
  await click('Live AI')
  await waitFor(() => find('.vn-continuity')?.textContent.includes('One earlier scene'), 'Show the earlier gap')
  await act(async () => { await app.changeSceneDrafts(first, { type: 'promote', id: 'original' }) })
  await waitFor(() => !find('.vn-continuity'), 'Returning to prose closes the gap without remounting')
})

test('mobile play keeps Codex comparisons inside play controls without interrupting the reader', async t => {
  const { key, read, click, select, render, perform } = await mount(t, 375)
  app.saveAiSettings({ ...app.initialAiSettings, provider: 'fake', mainModel: 'fake/test' })
  const profiles = await app.getBookProfileSelections(key.bookId)
  const text = app.createSettingsProfile('text', 'Offline review', profiles.text)
  app.saveSettingsProfile({ ...text, settings: { ...text.settings, mainModel: 'fake/test' } })
  await app.saveBookProfileSelections(key.bookId, { ...profiles, text: text.id })
  await select('John')
  await click('Live AI')
  await waitFor(() => button('Generate') && !button('Generate').disabled, 'Text model ready')
  await click('Generate')
  const original = await read()
  const edit = content => act(async () => {
    await db.table('entities').update(original.state.playerEntryId, { content })
  })
  const compare = async content => {
    await perform(() => find('.vn-play-toggle').click())
    await waitFor(() => find('.vn-review-details'), 'Changes are available from play controls')
    assert.ok(!find('.vn-continuity') && !find('.vn-review-details[open]'))
    await perform(() => find('.vn-review-details summary').click())
    await waitFor(() => find('.vn-review-details[open] .vn-change[open]')?.textContent.includes(content), 'Latest comparison')
  }
  await edit('He collects tickets.')
  await compare('He collects tickets.')
  assert.equal(find('.vn-change summary').textContent, 'Codex · John · Description')
  assert.deepEqual([...document.querySelectorAll('.vn-change dd')].map(row => row.textContent), ['Empty', 'He collects tickets.'])
  await click('Close play controls')
  assert.ok(!find('.vn-continuity'))
  await render(null)
  await render()
  await compare('He collects tickets.')
  await click('Close play controls')
  assert.deepEqual(await read(), original)
  await edit('He collects coins.')
  await compare('He collects coins.')
  await edit('He collects stamps.')
  await waitFor(() => find('.vn-review-details[open] .vn-change')?.textContent.includes('He collects stamps.'),
    'An open comparison refreshes in place when another edit arrives')
  await edit('')
  await waitFor(() => !find('.vn-review-details'), 'Restoring the original entry clears the comparison')
  await click('Close play controls')
  assert.deepEqual(await read(), original)
})

test('compact live controls persist illustration opt-in without submitting on resume and support cancellation', async t => {
  const { key, read, click, select, render, props, perform, flush } = await mount(t, 1000)
  const openControls = async () => {
    assert.equal(find('.vn-play-toggle').getAttribute('aria-expanded'), 'false')
    assert.ok(!find('.vn-model') && !find('.vn-art-options') && !button('Play as someone else'))
    await perform(() => find('.vn-play-toggle').click())
    assert.equal(find('.vn-play-toggle').getAttribute('aria-expanded'), 'true')
    assert.ok(find('dialog.vn-play-panel[open]'))
  }
  app.saveAiSettings({ ...app.initialAiSettings, provider: 'fake', mainModel: 'fake/test' })
  const model = app.imageFavorite(app.documentedImageModels.find(row => row.id === 'gpt-image-1'), [])
  const media = { defaultAlias: model.alias, favorites: [model] }
  localStorage.setItem(app.IMAGE_SETTINGS_KEY, JSON.stringify({ ...media, keys: { openai: 'fake-key' } }))
  const profiles = await app.getBookProfileSelections(key.bookId)
  const textProfile = app.createSettingsProfile('text', 'Offline story', profiles.text)
  const imageProfile = app.createSettingsProfile('image', 'Test scene art', profiles.image)
  app.saveSettingsProfile({ ...textProfile, settings: { ...textProfile.settings, mainModel: 'fake/test' } })
  app.saveSettingsProfile({ ...imageProfile, media })
  await app.saveBookProfileSelections(key.bookId, { ...profiles, text: textProfile.id, image: imageProfile.id })
  const ready = () => waitFor(() => find('.vn-model')?.textContent.includes('offline') && find('.vn-art-options input'),
    'The selected model and illustration switch should be available')
  await select('John')
  assert.ok(!find('.vn-art-options'))
  await click('Live AI')
  await openControls()
  await ready()
  assert.match(find('.vn-model').textContent, /Thinking effort: Provider default \(from Main\)/)
  assert.match(find('.vn-generation-summary').textContent, /Memory and endings/)
  const toggle = find('.vn-art-options input')
  assert.equal(toggle.checked, false)
  await act(async () => toggle.click())
  await waitFor(() => find('.vn-art-options input')?.checked && find('.vn-model')?.textContent.includes('offline')
    && find('.vn-art-options')?.textContent.includes(model.alias), 'Illustrations approved for the active profile')
  await click('Close play controls')
  await click('Generate')
  const first = await read()
  assert.match(first.story.opening.inputRevision, /^live-1:/)
  assert.equal(first.story.turns.length, 1)
  assert.ok(button('Continue') && button('Say') && button('Actions for turn'))
  await click('Scene gallery')
  await waitFor(() => find('.vn-gallery')?.textContent.includes('Turn 1 · Line 1'), 'The opening has a shot even without model direction')
  const jobs = () => db.table('imageJobs').where('bookId').equals(key.bookId)
  const job = await jobs().first()
  assert.equal(job.vnShot.elementIndex, 0)
  assert.equal(job.status, 'queued')
  await act(async () => { await db.table('imageJobs').update(job.id, { status: 'failed', error: 'Offline' }) })
  await waitFor(() => find('.vn-gallery')?.textContent.includes('Offline'), 'A failed image leaves the story readable')
  await click('Close scene gallery')
  assert.deepEqual((await read()).state, first.state)
  // External writes must update a locked authored player without remounting
  // or changing either the reading position or the frozen opening.
  const editPlayer = changes => act(async () => { await db.table('entities').update(first.state.playerEntryId, changes) })
  await editPlayer({ title: 'Jonathan' })
  await waitFor(() => find('.vn-demo-bar')?.textContent.includes('Playing as Jonathan'), 'Show the new player name')
  await editPlayer({ archivedAt: 1 })
  await waitFor(() => button('Restore character in Codex'), 'Offer to restore the archived player')
  assert.match(find('.vn-demo-bar').textContent, /unavailable character/)
  await editPlayer({ archivedAt: undefined, title: 'John' })
  await waitFor(() => find('.vn-demo-bar')?.textContent.includes('Playing as John'), 'The original player returns')
  assert.ok(!button('Restore character in Codex'))
  const restored = await read()
  assert.deepEqual(restored.state.cursor, first.state.cursor)
  assert.deepEqual(restored.story.opening, first.story.opening)
  assert.equal(await jobs().count(), 1, 'External edits cannot requeue the opening')
  await render(null)
  await render()
  await openControls()
  await ready()
  assert.equal(find('.vn-art-options input').checked, true)
  assert.equal(await jobs().count(), 1, 'Reopening play does not request illustrations')
  await perform(() => find('.vn-quick-profiles summary').click())
  await waitFor(() => button('Edit turn prompt') && button('Edit image prompt'), 'Both prompt editors are available in play')
  await click('Close play controls')
  assert.equal((await read()).state.headTurnId, first.state.headTurnId)

  // Hold the first durable read, then cancel from the play sheet.
  const transaction = db.transaction
  let release
  const gate = new Promise(resolve => { release = resolve })
  t.after(release)
  const hold = t.mock.method(db, 'transaction', function (...args) {
    return args[0] === 'r' && Array.isArray(args[1]) && args[1].some(row => row.name === 'vnStates')
      ? gate.then(() => transaction.apply(this, args)) : transaction.apply(this, args)
  })
  let pending
  await act(async () => {
    button('Continue').click()
    pending = flush()
  })
  assert.match(find('.vn-play-toggle').textContent, /Waiting [0-9]+s/)
  await act(async () => find('.vn-play-toggle').click())
  await act(async () => {
    button('Cancel generation').click()
    release()
    assert.equal(await pending, false)
  })
  hold.mock.restore()
  assert.match(find('.vn-play-panel').textContent, /Generation cancelled/)
  await click('Close play controls')
  assert.ok(!find('.vn-activity'))
  assert.equal((await read()).state.headTurnId, first.state.headTurnId)
  await click('Continue')
  assert.equal((await read()).story.turns.length, 2)
  await click('Actions for turn')
  await click('Finish scene')
  await click('Cancel')
  assert.equal((await read()).state.phase, 'playing')
  await click('Actions for turn')
  await click('Finish scene')
  await click('Summarize and finish')
  await render(null)
  await render()
  const done = await read()
  assert.equal(done.state.phase, 'finished')
  assert.equal(done.result.headTurnId, done.state.headTurnId)
  await openControls()
  assert.ok(find('.vn-result')?.textContent.includes(done.result.summary))
  assert.ok(!button('Continue') && !button('Finish scene'))
  assert.equal(await db.table('vnResults').where('bookId').equals(key.bookId).count(), 1)

  // A sibling tab changes the Book. The private ending remains readable.
  const overview = async value => act(async () => { await db.table('entities').update(key.bookId, { overview: value }) })
  await overview('A different meeting.')
  await waitFor(() => find('.vn-review-details'), 'The comparison is available in play controls')
  assert.ok(!find('.vn-continuity'))
  assert.ok(button('Start new draft') && button('History'))
  await perform(() => find('.vn-review-details summary').click())
  await waitFor(() => find('.vn-change')?.textContent.includes('Book overview'), 'Show the changed Book field')
  assert.deepEqual([...document.querySelectorAll('.vn-change dd')].map(row => row.textContent),
    [props.book.overview, 'A different meeting.'])
  await click('Close play controls')
  await click('History')
  assert.equal(find('.vn-history').querySelectorAll('li').length, 2)
  await click('Close history')
  await openControls()
  await overview(props.book.overview)
  await waitFor(() => !find('.vn-review-details'), 'Restoring the original overview clears the comparison')
  assert.deepEqual((await read()).result, done.result)

  await overview('A different meeting.')
  await waitFor(() => find('.vn-review-details'), 'The saved ending has optional actions')
  await perform(() => find('.vn-review-details summary').click())
  await waitFor(() => button('Regenerate summary') && !button('Regenerate summary').disabled, 'Summary model is available')
  await click('Regenerate summary')
  assert.match(find('.vn-ending-actions').textContent, /charge credits/)
  await click('Cancel')
  assert.deepEqual((await read()).result, done.result)
  assert.match(find('.vn-ending-actions').textContent, /alternate draft/)
  await click('Mark as seen')
  await waitFor(() => !find('.vn-review-details'), 'Acknowledgement clears the comparison')
  const kept = await read()
  assert.equal(kept.result.summary, done.result.summary)
  assert.deepEqual(kept.story.turns, done.story.turns)
  await click('Close play controls')

  await click('History')
  await click('Delete from here, turn 1')
  await click('Delete 2 turns')
  await openControls()
  await ready()
  await click('Close play controls')
  await overview('An airport instead of a station.')
  await waitFor(() => find('.vn-continuity')?.textContent.includes('original opening'), 'Warn before restarting a stale opening')
  await click('Dismiss restart notice')
  assert.ok(!find('.vn-continuity'))
  assert.ok(button('Generate').disabled && button('New draft'))
  assert.ok(!trigger(), 'The player stays locked')
  await overview(props.book.overview)
  await waitFor(() => !find('.vn-continuity') && !button('Generate').disabled, 'Restart after restoring the inputs')
})

test('live retry belongs only to the unchanged action, including a one-time direction', async t => {
  const sent = []
  let fail = false
  const { key, read, click, select, perform } = await mount(t, 360, async (_, init) => {
    assert.doesNotMatch(init.body, /PRIVATE_THOUGHT/)
    const body = JSON.parse(init.body)
    const payload = JSON.parse(body.messages.at(-1).content)
    assert.equal(body.model, payload.turns ? 'recap-model' : 'test-story')
    assert.equal(body.reasoning_effort, payload.turns ? 'medium' : 'low')
    sent.push(payload)
    if (fail) {
      fail = false
      return Response.json({ error: { message: 'Interrupted' } }, { status: 503 })
    }
    const result = payload.turns ? { summary: 'The train left.' }
      : { schemaVersion: 2,
          playerResponse: payload.fixedResponse ?? payload.action?.parts?.map(({ kind, text }) => ({
            speaker: kind === 'say' ? 'player' : 'narrator', text,
          })),
          elements: [{ speaker: 'narrator', text: 'The train waits.' }] }
    const events = [
      { choices: [{ delta: { reasoning_content: 'PRIVATE_THOUGHT' } }] },
      { choices: [{ delta: { content: JSON.stringify(result) } }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
    ]
    return new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('') + 'data: [DONE]\n\n')
  })
  app.saveAiSettings({ ...app.initialAiSettings, provider: 'litellm', apiKey: 'test', baseUrl: 'https://text.invalid/v1' })
  const refs = await app.getBookProfileSelections(key.bookId)
  const model = app.createSettingsProfile('visualNovel', 'Retry test', refs.visualNovel)
  app.saveSettingsProfile({ ...model, visualNovel: { ...model.visualNovel, textModel: 'test-story', automaticIllustrations: false,
    thinkingEffort: 'low', summary: { textModel: 'recap-model', thinkingEffort: 'medium' }, showTurnDetails: true } })
  await app.saveBookProfileSelections(key.bookId, { ...refs, visualNovel: model.id })
  await select('John')
  await click('Live AI')
  await waitFor(() => button('Generate') && !button('Generate').disabled, 'Text model ready')
  const type = (value, selector = '.vn-composer textarea') => perform(() => {
    const input = find(selector)
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await type('PRIVATE_OPENING_ONE', '.vn-setup textarea')
  await click('Expand Opening direction')
  const expanded = '.expandable-text-dialog textarea'
  assert.equal(find(expanded).value, 'PRIVATE_OPENING_ONE')
  await type('Discard this change', expanded)
  await click('Close expanded editor')
  assert.equal(find('.vn-setup textarea').value, 'PRIVATE_OPENING_ONE')
  assert.equal(sent.length, 0)
  fail = true
  await click('Generate', false)
  assert.equal(sent.at(-1).direction, 'PRIVATE_OPENING_ONE')
  assert.equal(find('.vn-setup textarea').value, 'PRIVATE_OPENING_ONE')
  await click('Expand Opening direction')
  await type('  PRIVATE_OPENING_TWO  ', expanded)
  await click('Apply')
  assert.equal(sent.length, 1)
  await click('Generate')
  assert.deepEqual(sent.at(-1).action, { kind: 'start' })
  assert.equal(sent.at(-1).direction, 'PRIVATE_OPENING_TWO')
  assert.ok(!find('.vn-setup textarea'))
  const opening = await read()
  assert.doesNotMatch(JSON.stringify(opening), /PRIVATE_THOUGHT|PRIVATE_OPENING/)
  await perform(() => find('.vn-play-toggle').click())
  assert.match(find('.vn-model').textContent, /Thinking effort: Low/)
  assert.match(find('.vn-generation-summary').textContent, /recap-model · Thinking effort: Medium/)
  assert.equal(find('.vn-turn-details').open, false)
  assert.equal(find('.vn-turn-details pre').textContent, 'PRIVATE_THOUGHT')
  await click('Close play controls')
  async function interrupt(name) {
    fail = true
    await click(name, false)
    assert.ok(button('Retry'))
  }
  async function twice(name) {
    const before = sent.length
    await perform(() => {
      const control = button(name)
      control.click()
      control.click()
    })
    assert.equal(sent.length, before + 1)
  }
  const offer = 'Offer the ticket.'
  const keep = 'Keep the ticket.'
  await click('Say')
  await type(offer)
  await interrupt('Say')
  assert.equal(find('.vn-composer textarea').value, offer)
  assert.deepEqual(sent.at(-1).action, { kind: 'respond', parts: [{ kind: 'say', text: offer }] })
  assert.deepEqual((await read()).story, opening.story)
  assert.equal(await db.table('imageJobs').count(), 0)
  await click('Expand Say')
  await type(keep, expanded)
  await click('Apply')
  assert.equal(find('.vn-composer textarea').value, keep)
  assert.ok(!button('Retry') && !find('.vn-demo [role="alert"]'))
  await twice('Say')
  assert.deepEqual(sent.at(-1).action, { kind: 'respond', parts: [{ kind: 'say', text: keep }] })
  const history = () => read().then(saved => app.replay(saved.story).history)
  assert.deepEqual((await history()).map(item => item.action), [{ kind: 'start' }, sent.at(-1).action])
  await click('History')
  assert.ok(find('.vn-history').textContent.includes(keep) && !find('.vn-history').textContent.includes(offer))
  await click('Close history')
  assert.equal(find('.vn-copy strong').textContent, 'John · You')
  await click('Next')

  await click('Say')
  await type(offer)
  await interrupt('Say')
  await click('Cancel')
  assert.ok(!button('Retry') && !find('.vn-composer') && !find('.vn-error'))
  await interrupt('Continue')
  await click('Actions for turn')
  await click('Regenerate reaction')
  assert.ok(!button('Retry'))
  await type('At night')
  await interrupt('Regenerate turn')
  assert.equal(sent.at(-1).direction, 'At night')
  await type('At dawn')
  assert.ok(!button('Retry'))
  await twice('Regenerate turn')
  assert.equal(sent.at(-1).direction, 'At dawn')
  assert.deepEqual(sent.at(-1).fixedResponse, [{ speaker: 'player', text: keep }])
  await click('Next')
  const regenerated = await read()
  assert.equal(regenerated.story.turns.find(turn => turn.id === regenerated.state.headTurnId).direction, 'At dawn')
  assert.equal((await history()).at(-1).action.parts[0].text, keep)

  await click('Say')
  await type('Wave goodbye.')
  await interrupt('Say')
  await twice('Retry')
  assert.deepEqual(sent.at(-1), sent.at(-2))
  assert.equal((await history()).at(-1).action.parts[0].text, 'Wave goodbye.')
  await click('Next')
  await interrupt('Continue')
  await twice('Retry')
  assert.deepEqual(sent.at(-1), {
    action: { kind: 'continue' }, currentSituation: { location: null, present: ['player'], remote: [] },
  })
  assert.deepEqual(sent.at(-1), sent.at(-2))
  await click('Actions for turn')
  await click('Finish scene')
  await interrupt('Summarize and finish')
  assert.equal((await read()).state.phase, 'playing')
  await twice('Retry')
  assert.deepEqual(sent.at(-1), sent.at(-2))
  assert.equal((await read()).state.phase, 'finished')
})

test('phone gallery saves private artwork, reviews credit use, and queues only on explicit approval', async t => {
  viewerLayout(t)
  let calls = 0
  const { key, read, click, select, perform } = await mount(t, 360, async () => {
    calls++
    const raw = JSON.stringify({ schemaVersion: 1, elements: [{ speaker: 'narrator', text: 'At the station.', shot: { direction: 'A train.', focus: 'player' } }] })
    return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: raw } }] }) + '\n\ndata: [DONE]\n\n')
  })
  app.saveAiSettings({ ...app.initialAiSettings, provider: 'litellm', apiKey: 'test', baseUrl: 'https://text.invalid/v1' })
  const refs = await app.getBookProfileSelections(key.bookId)
  const model = app.createSettingsProfile('visualNovel', 'Gallery test', refs.visualNovel)
  app.saveSettingsProfile({ ...model, visualNovel: { ...model.visualNovel, textModel: 'test-story', automaticIllustrations: false } })
  const im = app.imageFavorite(app.documentedImageModels.find(row => row.id === 'gpt-image-1'), [])
  const media = { defaultAlias: im.alias, favorites: [im] }
  localStorage.setItem(app.IMAGE_SETTINGS_KEY, JSON.stringify({ ...media, keys: { openai: 'fake-key' } }))
  const image = app.createSettingsProfile('image', 'Gallery images', refs.image)
  app.saveSettingsProfile({ ...image, media })
  await app.saveBookProfileSelections(key.bookId, { ...refs, visualNovel: model.id, image: image.id })
  await select('John')
  await click('Live AI')
  await waitFor(() => button('Generate') && !button('Generate').disabled, 'Text model ready')
  await click('Generate')
  const { state } = await read()
  const assetId = crypto.randomUUID()
  const blob = new Blob(['station'], { type: 'image/png' })
  const requestId = JSON.stringify([key.bookId, key.sceneId, key.draftId, state.headTurnId, 0])
  await click('History')
  const preview = () => find('.vn-history-picture img')?.src
  assert.match(find('.vn-history-line').textContent, /At the station/)
  assert.ok(!preview())
  await act(async () => {
    await db.table('galleryImages').add({ bookId: key.bookId, id: assetId, kept: false, createdAt: 12, image: blob,
      thumbnail: new Blob(['preview'], { type: 'image/png' }), width: 820, height: 1280, prompt: 'A train.' })
    await db.table('vnShots').add({ ...key, turnId: state.headTurnId, elementIndex: 0, requestId, assetId })
  })
  await waitFor(preview, 'An illustration arriving while History is open adds its thumbnail')
  const thumb = preview()
  assert.equal(await resolveObjectURL(thumb).text(), 'preview')
  assert.match(find('.vn-history-line').textContent, /At the station/)
  const list = find('.vn-history ol')
  list.scrollTop = 51
  await click('Illustration for turn 1, line 1')
  await waitFor(viewerImage, 'Open the original in a viewer above History')
  const full = viewerImage()
  assert.equal(await resolveObjectURL(full).text(), 'station')
  assert.equal(find('.image-download').href, full)
  await click('Close illustration')
  assert.ok(find('.vn-history').open && document.activeElement === find('.vn-history-picture'))
  assert.equal(list.scrollTop, 51)
  assert.equal(preview(), thumb)
  assert.equal(resolveObjectURL(full), undefined)
  await click('Close history')
  assert.equal(resolveObjectURL(thumb), undefined)
  await click('Scene gallery')
  await waitFor(() => button('Save to Gallery'), 'A restored shot is visible in the gallery')
  await click('Save to Gallery')
  await waitFor(() => button('Saved to Gallery')?.disabled, 'Saving updates the open gallery')
  await click('Regenerate image')
  await waitFor(() => button('Generate image') && !button('Generate image').disabled, 'Wait for model and size')
  assert.match(find('.vn-gallery').textContent, /cost credits/)
  assert.match(find('.vn-gallery').textContent, /No reference images will be sent/)
  await click('Expand One-time instructions')
  assert.equal(find('.expandable-text-dialog textarea').maxLength, 2000)
  await click('Close expanded editor')
  assert.ok(find('.vn-gallery[open]') && button('Generate image'))
  await click('Cancel')
  const jobs = () => db.table('imageJobs').where('bookId').equals(key.bookId).toArray()
  assert.equal((await jobs()).length, 0)
  await click('Regenerate image')
  await waitFor(() => button('Generate image') && !button('Generate image').disabled, 'Review again')
  await perform(() => {
    const control = button('Generate image')
    control.click()
    control.click()
  })
  await waitFor(() => find('.vn-gallery')?.textContent.includes('Regenerating image'), 'Original stays visible while waiting')
  assert.equal((await jobs()).length, 1)
  await click('Close scene gallery')
  assert.deepEqual((await read()).state, state)
  assert.equal(calls, 1)
})

test('play controls explain the visible line, inspect actual requests and keep unread lines private', async t => {
  const changes = ['Anna', 'Rose'].flatMap(title => [
    { kind: 'introduce', alias: title.toLowerCase(), title, loreType: 'character', description: 'A traveler.' },
    { kind: 'enter', target: title.toLowerCase() },
  ])
  const raw = JSON.stringify({ schemaVersion: 2, elements: [
    { speaker: 'anna', text: 'Which train?', changes },
    { speaker: 'rose', text: 'The midnight train.', changes: [{ kind: 'progress', target: 'rose', change: 'Found a ticket.' }] },
    { speaker: 'anna', text: 'Hurry!' },
  ] })
  const requests = []
  const { key, read, click, select, perform, render } = await mount(t, 378, async (_, init) => {
    requests.push(JSON.parse(init.body).messages)
    const events = [
      { choices: [{ delta: { reasoning_content: 'PRIVATE_NOTES' } }] },
      { choices: [{ delta: { content: requests.length === 1 ? raw : '{"schemaVersion":2,"elements":[]}' } }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
    ]
    return new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('') + 'data: [DONE]\n\n')
  })
  app.saveAiSettings({ ...app.initialAiSettings, provider: 'litellm', apiKey: 'secret-key', baseUrl: 'https://text.invalid/v1' })
  const refs = await app.getBookProfileSelections(key.bookId)
  const model = app.createSettingsProfile('visualNovel', 'Inspection test', refs.visualNovel)
  app.saveSettingsProfile({ ...model, visualNovel: { ...model.visualNovel, textModel: 'inspect-story',
    automaticIllustrations: true, illustrationMode: 'speaker', illustrationFrequency: 'all', showTurnDetails: false } })
  const favorite = app.imageFavorite(app.documentedImageModels.find(row => row.id === 'gpt-image-1'), [])
  const media = { defaultAlias: favorite.alias, favorites: [favorite] }
  localStorage.setItem(app.IMAGE_SETTINGS_KEY, JSON.stringify({ ...media, keys: { openai: 'fake-key' } }))
  const image = app.createSettingsProfile('image', 'Inspector images', refs.image)
  app.saveSettingsProfile({ ...image, media })
  await app.saveBookProfileSelections(key.bookId, { ...refs, visualNovel: model.id, image: image.id })
  const open = () => perform(() => find('.vn-play-toggle').click())
  const inspect = async label => {
    const summary = [...document.querySelectorAll('.vn-inspector summary')].find(item => item.textContent === label)
    assert.ok(summary, 'Missing ' + label)
    await perform(() => summary.click())
    return summary.parentElement
  }
  const jobs = () => db.table('imageJobs').where('bookId').equals(key.bookId).toArray()
  await select('John')
  await click('Live AI')
  await waitFor(() => button('Generate') && !button('Generate').disabled, 'Wait for the profile')
  await open()
  await inspect('Turn details')
  assert.equal(find('.vn-inspector input').checked, false)
  await perform(() => find('.vn-inspector input').click())
  await waitFor(() => find('.vn-inspector input')?.checked && !button('Generate').disabled, 'Enable details in play')
  assert.equal(requests.length, 0)
  await click('Close play controls')
  await click('Generate')
  const saved = await read()
  assert.doesNotMatch(JSON.stringify(saved), /PRIVATE_NOTES/)
  assert.match(find('.vn-play-toggle').textContent, /Turn 1 · Line 1 of 3/)
  await open()
  await waitFor(() => find('.vn-inspector').textContent.includes('Image prompt'), 'Show the queued shot')
  const panel = await inspect('Turn details')
  assert.match(panel.textContent, /Introduced Anna/)
  assert.match(find('.vn-inspector').textContent, /Image queued.*Speaker focused.*Focus on Anna/)
  assert.doesNotMatch(panel.textContent, /Found a ticket|midnight train|PRIVATE_NOTES|Model response/)
  const prompt = await inspect('Prompt sent')
  await waitFor(() => prompt.querySelector('pre'), 'Expand ordered messages')
  assert.deepEqual([...prompt.querySelectorAll('pre')].map(item => item.textContent), requests[0].map(item => item.content))
  const art = await inspect('Image prompt')
  await waitFor(() => art.querySelector('pre'), 'Expand the actual job prompt')
  const first = (await jobs()).find(job => job.vnShot.elementIndex === 0)
  assert.equal(art.querySelector('pre').textContent, first.prompt)
  assert.doesNotMatch(panel.textContent, /secret-key|fake-key|text.invalid|PRIVATE_NOTES/)
  await act(async () => { await db.table('imageJobs').update(first.id, { status: 'failed', error: 'Offline' }) })
  await waitFor(() => find('.vn-inspector').textContent.includes('Offline'), 'Show job failures in place')
  await click('Close play controls')
  await click('Next')
  await click('Next')
  await open()
  assert.match(find('.vn-inspector').textContent, /Reusing the portrait from line 1/)
  await inspect('Turn details')
  assert.match(find('.vn-inspector').textContent, /Found a ticket/)
  const answer = await inspect('Model response')
  await waitFor(() => answer.querySelector('pre'), 'Expand the completed answer')
  assert.equal(answer.querySelector('pre').textContent, raw)
  assert.equal(requests.length, 1)
  assert.equal((await jobs()).length, 2)
  await click('Close play controls')
  await click('Continue', false)
  await open()
  assert.match(find('.vn-request').textContent, /Continue · Failed/)
  assert.equal((await read()).state.headTurnId, saved.state.headTurnId)
  await render(null)
  await render()
  await open()
  await waitFor(() => find('.vn-inspector input')?.checked, 'Saved preference survives reload')
  assert.ok(!find('.vn-request'), 'Private text request details do not survive reload')
  assert.equal(requests.length, 2)
  assert.equal((await jobs()).length, 2)
})

async function manualReader(t) {
  const reader = await mount(t, 320)
  const { key, select, render } = reader
  await select('John')
  assert.ok(!button('Illustrate this moment'))
  await render(null)
  const { bookId } = key
  const refs = await app.getBookProfileSelections(bookId)
  const visual = app.createSettingsProfile('visualNovel', 'Manual only', refs.visualNovel)
  app.saveSettingsProfile({ ...visual, visualNovel: { ...visual.visualNovel, automaticIllustrations: false } })
  const favorite = app.imageFavorite(app.documentedImageModels.find(row => row.id === 'nai-diffusion-5-full'), [])
  const image = app.createSettingsProfile('image', 'Manual reader', refs.image)
  app.saveSettingsProfile({ ...image, media: { defaultAlias: favorite.alias, favorites: [favorite] } })
  await app.saveBookProfileSelections(bookId, { ...refs, visualNovel: visual.id, image: image.id })
  return { ...reader, favorite }
}

function viewerLayout(t) {
  const previous = globalThis.ResizeObserver
  t.after(() => {
    if (previous === undefined) delete globalThis.ResizeObserver
    else globalThis.ResizeObserver = previous
  })
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
}

const viewerImage = () => find('.vn-viewer img')?.src

test('the viewer follows revealed private lines and live replacements without changing the reader or Gallery', async t => {
  viewerLayout(t)
  const { key, read, render, click, perform } = await manualReader(t)
  const elements = ['The bell rings.', 'A pause.', 'The train arrives.'].map(text => ({ speaker: 'narrator', text }))
  await app.playLiveTurn((await read()).state, { kind: 'start' }, new AbortController().signal, {
    fits: () => true, generate: async () => ({ raw: JSON.stringify({ schemaVersion: 2, elements }) }),
  })
  const { bookId, sceneId, draftId } = key
  const turnId = (await read()).state.headTurnId
  const images = db.table('galleryImages')
  const recipe = {
    submittedSeed: 0, seedReturned: false, sampler: 'k_euler_ancestral', noiseSchedule: 'karras',
    sampling: { steps: 23, scale: 7 }, negative: 'watermark', characters: [{ positive: 'blue coat', negative: 'hat' }],
  }
  const blob = text => new Blob([text], { type: 'image/webp' })
  async function add(elementIndex, prompt, draft = draftId) {
    const assetId = crypto.randomUUID()
    const requestId = JSON.stringify([bookId, sceneId, draft, turnId, elementIndex])
    if (prompt) await images.add({ id: assetId, bookId, kept: false, createdAt: 1, width: 1216, height: 832,
      provider: 'novelai', task: 'text-to-image', model: 'nai-diffusion-5-full', prompt, seed: 0,
      image: blob(prompt), thumbnail: blob('thumbnail'), novelaiRecipe: recipe })
    await db.table('vnShots').add({ ...key, draftId: draft, turnId, elementIndex, requestId, manual: true, assetId })
    return assetId
  }
  await add(0, 'station')
  await add(1) // No original available
  const last = await add(2, 'arrival')
  await add(0, 'other draft', crypto.randomUUID())
  await render()
  const preview = () => find('button.vn-gallery-preview')
  const open = async () => {
    await click('Scene gallery')
    await waitFor(preview, 'Revealed image')
    await perform(() => preview().click())
    await waitFor(viewerImage, 'Full-resolution image')
  }
  const press = key => perform(() => find('.image-modal').dispatchEvent(new window.KeyboardEvent('keydown', {
    key, cancelable: true, bubbles: true,
  })))
  await open()
  await press('ArrowRight')
  assert.equal(await resolveObjectURL(viewerImage()).text(), 'station')
  assert.ok(!find('.vn-viewer-versions'))
  assert.equal(button('Next illustration').getAttribute('aria-disabled'), 'true')
  assert.ok(!find('.vn-viewer-details'))
  await click('Generation details')
  const details = () => find('.vn-viewer-details')?.textContent
  assert.match(details(), /station.*blue coat.*hat.*watermark.*nai-diffusion-5-full.*1216 × 832.*Seed0.*k_euler_ancestral/)
  assert.doesNotMatch(find('.image-modal').textContent, /arrival|other draft|Regenerate|Save to Gallery|Edit|Media/)
  await click('Generation details')
  assert.ok(!details())
  await click('Close illustration')
  await click('Close scene gallery')
  await click('Next')
  await click('Next')
  const { state } = await read()
  await click('Say')
  await perform(() => {
    const input = find('.vn-composer textarea')
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(input, 'Wait!')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await open()
  const original = viewerImage()
  assert.equal(await resolveObjectURL(original).text(), 'arrival')
  await press('+')
  await press('ArrowLeft')
  assert.equal(viewerImage(), original, 'Arrows pan while zoomed')
  assert.equal(find('.vn-viewer output').textContent, '125%')
  await press('0')
  find('.image-gesture-surface').focus()
  await press('ArrowLeft')
  assert.ok(document.activeElement === find('.image-gesture-surface'), 'Keep keyboard focus after changing pictures')
  assert.equal(await resolveObjectURL(viewerImage()).text(), 'station', 'Skip the missing picture')
  assert.equal(resolveObjectURL(original), undefined)
  const gallery = find('.vn-gallery')
  gallery.scrollTop = 32
  await perform(() => find('.image-modal').dispatchEvent(new Event('cancel', { cancelable: true })))
  assert.ok(gallery.open && document.activeElement === preview(), 'Return focus to the open Gallery')
  assert.equal(gallery.scrollTop, 32)
  assert.equal(find('.vn-gallery-thumb[aria-pressed=true]').textContent, 'Turn 1 · Line 3')
  await perform(() => preview().click())
  await waitFor(viewerImage, 'Reopen the same selection')
  const old = viewerImage()
  await click('Zoom in')
  await click('Generation details')
  await act(async () => images.update(last, { createdAt: 2, image: blob('new bytes'), prompt: 'replacement',
    novelaiRecipe: { ...recipe, negative: 'invalid recipe', submittedSeed: -1 } }))
  await waitFor(() => details()?.includes('replacement') && viewerImage() && viewerImage() !== old, 'Same-ID delivery')
  assert.equal(resolveObjectURL(old), undefined)
  assert.equal(find('.vn-viewer output').textContent, '100%')
  assert.doesNotMatch(details(), /invalid recipe|blue coat|arrival/)
  const download = find('.vn-viewer-nav a')
  assert.equal(download.href, viewerImage())
  assert.match(download.download, /\.webp$/)
  const replacement = download.href
  assert.equal(await resolveObjectURL(replacement).text(), 'new bytes')
  const current = await images.get(last)
  const shot = await db.table('vnShots').filter(row => row.assetId === last).first()
  const previousAssetId = crypto.randomUUID()
  await act(async () => {
    await images.add({ ...current, id: previousAssetId, prompt: 'sunrise', image: blob('old bytes'),
      thumbnail: blob('old thumb'), createdAt: 1, novelaiRecipe: recipe })
    await db.table('vnShots').put({ ...shot, previousAssetId })
  })
  await waitFor(() => find('.vn-viewer-versions'), 'Compare two deliveries')
  await perform(() => find('.vn-viewer-versions [aria-checked=true]').dispatchEvent(new window.KeyboardEvent('keydown', {
    key: 'ArrowLeft', cancelable: true, bubbles: true,
  })))
  await waitFor(() => details()?.includes('sunrise') && viewerImage(), 'Inspect previous')
  assert.equal(await resolveObjectURL(find('.vn-viewer-nav a').href).text(), 'old bytes')
  assert.equal(await resolveObjectURL(find('.vn-gallery-preview img').src).text(), 'new bytes')
  await click('Current')
  await waitFor(() => details()?.includes('replacement') && viewerImage(), 'Inspect current')
  assert.ok(!button('Use this version'))
  await click('Previous')
  const before = find('.vn-still').src
  await click('Use this version')
  await waitFor(() => !button('Use this version') && viewerImage() && find('.vn-gallery-preview img')
    && find('.vn-still') && find('.vn-still').src !== before, 'Use previous')
  assert.equal(await resolveObjectURL(find('.vn-gallery-preview img').src).text(), 'old bytes')
  assert.equal(await resolveObjectURL(find('.vn-still').src).text(), 'old bytes')
  assert.match(details(), /sunrise.*blue coat/)
  await act(async () => images.delete(last))
  await waitFor(() => !find('.image-modal'), 'Deletion closes the viewer instead of showing a neighbor')
  assert.equal(resolveObjectURL(replacement), undefined)
  assert.ok(gallery.open)
  await click('Close scene gallery')
  assert.equal(line(), 'The train arrives.')
  assert.equal(find('.vn-composer textarea').value, 'Wait!')
  assert.deepEqual((await read()).state, state)
  assert.equal(await db.table('imageJobs').where('bookId').equals(bookId).count(), 0)
  assert.ok((await images.where('bookId').equals(bookId).toArray()).every(row => !row.kept))
})

test('Illustrate this moment edits local tags on the displayed line without disturbing a pending reply or Media', async t => {
  const { key: { bookId }, read, click, perform, render, favorite } = await manualReader(t)
  const media = { key: 'media-draft-v2:book:' + bookId, value: { alias: favorite.alias, size: favorite.defaultSize, prompt: 'Keep this' } }
  await db.table('meta').put(media)
  const elements = [
    { speaker: 'guest', text: 'Good evening.', expression: 'Smile', changes: [
      { kind: 'introduce', alias: 'guest', loreType: 'character', title: 'Ada', description: 'Guest', appearance: 'Red scarf' },
      { kind: 'situation', location: null, present: ['player', 'guest'], time: 'Dusk' },
    ] },
    { speaker: 'narrator', text: 'The moon rose.', changes: [
      { kind: 'situation', location: null, present: ['player'], time: 'Night' },
    ] },
  ]
  await app.playLiveTurn((await read()).state, { kind: 'start' }, new AbortController().signal, {
    fits: () => true, generate: async () => ({ raw: JSON.stringify({ schemaVersion: 2, elements }) }),
  })
  await render()
  await click('Next')
  const { state } = await read()
  await click('Say')
  const type = (input, value) => perform(() => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await type(find('.vn-composer textarea'), 'Wait for me.')
  await click('Back')
  const open = async () => {
    await click('Illustrate this moment')
    await waitFor(() => find('.vn-moment textarea'), 'Local prompt editor')
    return [...document.querySelectorAll('.vn-moment textarea')]
  }
  const fields = await open()
  assert.deepEqual(fields.map(item => item.value), ['game cg, dusk', 'red scarf, smile', 'lowres, blurry, text, watermark'])
  assert.match(find('.vn-moment').textContent, /Turn 1 · Line 1.*Anlas/)
  assert.equal(document.querySelectorAll('dialog[open] button').length, 1, 'Only Close, no submission')
  await type(fields[0], 'café, rain')
  await type(fields[1], '')
  await type(fields[2], 'blur')
  assert.deepEqual(fields.map(item => item.value), ['café, rain', '', 'blur'])
  await click('Close illustrate this moment')
  assert.equal(line(), 'Good evening.')
  await click('Return to latest')
  const current = await open()
  assert.equal(current[0].value, 'game cg, night')
  assert.equal(current[1].value, '')
  await perform(() => find('dialog[open]').dispatchEvent(new Event('cancel', { cancelable: true })))
  assert.equal(find('.vn-composer textarea').value, 'Wait for me.')
  assert.equal(line(), 'The moon rose.')
  assert.deepEqual((await read()).state, state)
  assert.deepEqual(await db.table('meta').get(media.key), media)
  assert.equal(await db.table('imageJobs').where('bookId').equals(bookId).count(), 0)
})

test('one manual status follows the displayed line through read-ahead, stop, review and replacement', async t => {
  const { read, click, perform, render } = await manualReader(t)
  app.saveAiSettings({ ...app.initialAiSettings, provider: 'novelai', apiKey: 'SIMULATED_TOKEN' })
  const elements = [
    { speaker: 'narrator', text: 'The train arrives.', shot: { focus: 'player', direction: 'Train at dusk.' } },
    { speaker: 'narrator', text: 'The doors open.' },
  ]
  await app.playLiveTurn((await read()).state, { kind: 'start' }, new AbortController().signal, {
    fits: () => true, generate: async () => ({ raw: JSON.stringify({ schemaVersion: 2, elements }) }),
  })
  await render()
  const still = () => find('.vn-still')?.src
  const progress = () => find('.vn-illustrate').textContent === 'Illustrating…'
  const ready = () => button('Illustrate this moment')
  const checkPending = () => {
    assert.ok(progress())
    assert.doesNotMatch(find('.vn-demo-bar').textContent, /Visualizing|Image queued|ready|failed|No image|Previous image/)
    assert.ok(!find('.vn-art-state'))
  }
  const approve = async () => {
    if (!find('.vn-moment')) await perform(() => find('.vn-illustrate').click())
    await waitFor(() => button('Generate 1 image'), 'Show a fresh local review')
    await click('Generate 1 image')
    await waitFor(() => progress() && !find('.vn-moment'), 'Show the queued request on its own line')
    checkPending()
  }
  // Hold each simulated provider response after the normal submission guard.
  const submit = async () => {
    let job
    await act(async () => {
      job = await app.claimImageJob('novelai', 'simulation')
      assert.ok(job)
      await app.markNovelAiSubmission(job, job.owner)
    })
    return job
  }
  const deliver = async (job, text) => {
    const image = new Blob([text], { type: 'image/png' })
    await act(async () => app.completeImageJob(job, { image, thumbnail: image, width: 1, height: 1 }))
  }
  await approve()
  const first = await submit()
  await perform(() => find('.vn-play-toggle').click())
  await waitFor(() => find('.vn-inspector').textContent.includes('Illustrating'), 'Inspector follows the pending job')
  checkPending()
  await click('Close play controls')
  await click('Next')
  await click('Say')
  await perform(() => {
    const input = find('.vn-composer textarea')
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(input, 'Wait!')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await approve()
  await click('Back')
  await waitFor(progress, 'Revisit running first line')
  await click('Return to latest')
  await waitFor(progress, 'Return to queued second line')
  await deliver(first, 'first')
  await click('Back')
  await waitFor(() => ready() && still(), 'Late completion belongs to the first line')
  await click('Return to latest')
  await waitFor(progress, 'The second line is still queued')
  checkPending()
  await perform(() => find('.vn-illustrate').click())
  await click('Stop generation')
  await waitFor(() => find('.vn-moment-warning'), 'Review the stopped queue entry against the newly held picture')
  assert.doesNotMatch(find('.vn-moment-warning').textContent, /may have charged/)
  await approve()
  const second = await submit()
  await perform(() => find('.vn-illustrate').click())
  await waitFor(() => find('.vn-moment')?.textContent.includes('Generating one image'), 'Only the second job is active')
  assert.match(find('.vn-moment').textContent, /may still cost Anlas/)
  await click('Stop generation')
  await waitFor(() => find('.vn-moment-warning')?.textContent.includes('may have charged'), 'Warn before retrying')
  await deliver(second, 'cancelled')
  await approve()
  await deliver(await submit(), 'second')
  await waitFor(() => ready() && still(), 'Deliver the undirected line')
  const original = still()
  assert.equal(await resolveObjectURL(original).text(), 'second')
  await click('Back')
  await waitFor(() => ready() && still() && still() !== original, 'The first picture is separate')
  await approve()
  const earlier = await submit()
  await click('Return to latest')
  await waitFor(() => ready() && still(), 'The earlier replacement does not claim the latest line')
  const held = still()
  await approve()
  await deliver(earlier, 'late replacement')
  const replacement = await submit()
  checkPending()
  assert.equal(still(), held)
  await act(async () => { await app.patchOwnedImageJob(replacement.id, replacement.owner, { status: 'failed', error: 'Timed out' }) })
  await waitFor(() => button('Review illustration'), 'Offer review after failure')
  await click('Review illustration')
  await waitFor(() => find('.vn-moment-warning'), 'Keep the uncertain charge warning')
  assert.match(find('.vn-moment-warning').textContent, /Timed out.*may have charged/)
  assert.equal(still(), held)
  await approve()
  assert.equal(still(), held)
  await deliver(await submit(), 'replacement')
  await waitFor(() => ready() && still() && still() !== held, 'Refresh the previous picture only after success')
  assert.equal(await resolveObjectURL(still()).text(), 'replacement')
  assert.equal(find('.vn-composer textarea').value, 'Wait!')
  assert.equal((await read()).state.cursor.elementIndex, 1)
})
