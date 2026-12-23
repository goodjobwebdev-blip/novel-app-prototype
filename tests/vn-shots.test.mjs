import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import { resolveObjectURL } from 'node:buffer'
import { after, test } from 'node:test'
import { JSDOM } from 'jsdom'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'
import { acceptTurn, continueStory, regenerate, replay, revealNext, start } from '../src/features/interactive-story/engine.ts'
import { scriptedScene } from '../src/features/interactive-story/scripted.ts'
import { planShots, shotRequestId, visibleBindings, visibleShot } from '../src/features/visual-novel/media/shots.ts'

// Install the TypeScript resolver and finish async setup before registering
// any cases. Otherwise the file's cleanup can race the hook's imports.
const { db } = await persistenceTestEnvironment()
const { useSceneArt } = await import('../src/features/visual-novel/media/useSceneArt.ts')
const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/' })
after(() => dom.window.close())
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')

function revealAll(story) {
  while (replay(story).canReveal) story = revealNext(story)
  return story
}

function cue(speaker, label, direction) {
  return { speaker, speakerLabel: label, text: 'Private dialogue', shot: { direction } }
}

function candidate(elements, changes = []) {
  return { schemaVersion: 1, assistantJson: JSON.stringify({ elements, changes }), elements, changes }
}

function picture(plan, assetId) {
  const { prompt, references, ...shot } = plan
  return { ...shot, jobId: shot.requestId + '-job', assetId }
}

function severalShots(frequency) {
  const { story, first } = scriptedScene()
  const elements = structuredClone(first.elements)
  elements[2].shot = { direction: 'A pair of steaming cups.' }
  elements[3].shot = { direction: 'Looking across the table.' }
  return acceptTurn(story, start(story), 'opening', candidate(elements, first.changes), frequency)
}

test('planning sees the whole turn, but only the latest revealed shot can arrive on screen', () => {
  const story = severalShots()
  const [a, b, c] = planShots(story)
  const ready = picture(a, 'A')
  const rows = [picture(c, 'C'), picture(b, 'B'), ready]
  story.shots = [ready]
  assert.equal(visibleShot(story), undefined)
  const second = revealNext(story)
  const secondView = visibleShot(second)
  assert.equal(visibleBindings(second, secondView, rows).current.assetId, 'A')
  assert.deepEqual(planShots(second).map(row => row.requestId), [a.requestId, b.requestId, c.requestId])
  const final = revealAll(second)
  const view = visibleShot(final)
  const late = visibleBindings(final, view, [ready, picture(b, 'B')])
  assert.equal(late.current, undefined)
  assert.equal(late.fallback.assetId, 'A', 'An older shot that was still loading when we advanced cannot replace A')
  assert.equal(visibleBindings(final, view, rows).current.assetId, 'C')
  assert.equal(visibleShot(final, { turnIndex: 0, elementIndex: 0 }), undefined)
  const earlier = visibleShot(final, { turnIndex: 0, elementIndex: 1 })
  assert.equal(visibleBindings(final, earlier, rows).current.assetId, 'A')
  assert.deepEqual([...earlier.visible], [a.requestId])
  const other = { ...picture(c, 'foreign'), sceneId: 'other' }
  assert.equal(visibleBindings(final, view, [other, { ...picture(c, 'stale'), requestId: 'stale' }]).current, undefined)
  assert.notEqual(c.requestId, shotRequestId({ ...story.state, draftId: 'other' }, c.turnId, c.elementIndex))
})

test('a saved binding cannot override a skipped shot, and only the app can set the frequency', () => {
  const story = severalShots('first')
  const skipped = planShots(severalShots('all'))[1]
  assert.throws(() => replay({ ...story, shots: [picture(skipped, 'unexpected')] }), /illustration limit/)
  const demo = scriptedScene()
  assert.throws(() => acceptTurn(demo.story, start(demo.story), 'opening', {
    ...demo.first, illustrationFrequency: 'all',
  }), /Unexpected field/)
})

test('the first local portrait and location stay on their selected branch after regeneration', () => {
  const demo = scriptedScene()
  const opening = revealAll(acceptTurn(demo.story, start(demo.story), 'first', demo.first))
  const [station] = planShots(opening)
  opening.shots = [picture(station, 'station')]
  const arrival = revealAll(acceptTurn(opening, continueStory(opening), 'arrival', demo.second))
  const [waitress] = planShots(arrival)
  assert.match(waitress.prompt, /Nina.*striped apron/)
  assert.match(waitress.prompt, /Station café/)
  assert.deepEqual(waitress.references, [{ kind: 'asset', role: 'previous', assetId: 'station' }])
  arrival.shots = [...arrival.shots, picture(waitress, 'first-nina')]
  assert.equal(visibleShot(arrival, { turnIndex: 0, elementIndex: opening.state.cursor.elementIndex }).target, station.requestId)
  const nina = cue({ kind: 'local', localId: 'local-waitress' }, 'Nina', 'Nina places the envelope on the table.')
  const later = acceptTurn(arrival, continueStory(arrival), 'later', candidate([nina]))
  later.shots = [...later.shots, picture(planShots(later)[0], 'second-nina')]
  const final = acceptTurn(later, continueStory(later), 'question', candidate([nina]))
  const [plan] = planShots(final)
  assert.deepEqual(plan.references.map(ref => ref.assetId), ['first-nina', 'second-nina', 'station'])
  assert.doesNotMatch(plan.prompt, /Private dialogue|assistantJson|local-waitress/)
  const replacement = acceptTurn(arrival, regenerate(arrival), 'rewrite', demo.alternate)
  assert.deepEqual(planShots(replacement), [])
  assert.equal(visibleShot(replacement).target, station.requestId, 'Narration holds the previous picture')
  const kate = cue(demo.story.opening.referenceMap.friend, 'Kate', 'Kate leans forward.')
  const next = acceptTurn(revealAll(replacement), continueStory(revealAll(replacement)), 'next', candidate([kate]))
  assert.deepEqual(planShots(next)[0].references, [{ ...kate.speaker, role: 'focus' }, { kind: 'asset', role: 'previous', assetId: 'station' }])
})

test('speaker, previous still and location are prioritized, and moving drops the former setting', () => {
  const demo = scriptedScene()
  const cafe = { kind: 'codex', entryId: 'cafe' }
  const station = { kind: 'codex', entryId: 'station' }
  const { player, friend } = demo.story.opening.referenceMap
  const story = { ...demo.story, entries: [...demo.story.entries,
    { entryId: cafe.entryId, loreTypeId: 'lore-place', title: 'The café' },
    { entryId: station.entryId, loreTypeId: 'lore-place', title: 'The station' }] }
  const changes = [cafe, station].map((location, i) => ({
    atElement: i * 2, value: { kind: 'situation', value: { location, present: [player, friend] } },
  }))
  const kate = cue(friend, 'Kate', 'A wry smile.')
  const scene = acceptTurn(story, start(story), 'scene', candidate([kate, kate, kate], changes))
  scene.shots = [picture(planShots(scene)[0], 'previous')]
  const [, same, moved] = planShots(scene)
  const place = (ref, subject) => ({ ...ref, role: 'location', subject })
  assert.deepEqual(same.references, [{ ...friend, role: 'focus' }, { kind: 'asset', role: 'previous', assetId: 'previous' }, place(cafe, 'The café')])
  assert.deepEqual(moved.references, [{ ...friend, role: 'focus' }, place(station, 'The station')])
  const options = { focus: true, previous: false, location: true, characterSheet: true, environment: true }
  const [, withSlots] = planShots(scene, undefined, { preferences: options })
  assert.deepEqual(withSlots.references.map(ref => ref.slot), ['lore-character:character-sheet', 'lore-place:environment'])
  const [, noFocus] = planShots(scene, undefined, { preferences: { ...options, focus: false, previous: true } })
  assert.deepEqual(noFocus.references.map(ref => ref.role), ['previous', 'location'])
  const absent = acceptTurn(story, start(story), 'letter', candidate([
    { ...cue('narrator', 'Narrator', 'A letter from Kate.'), shot: { direction: 'A letter.', focus: friend } },
  ], [{ atElement: 0, value: { kind: 'situation', value: { location: cafe, present: [player] } } }]))
  const [letter] = planShots(absent, undefined, { preferences: options })
  assert.equal(letter.references[0].slot, undefined, 'A named but absent character cannot send a sheet')
  assert.match(moved.prompt, /The station/)
  assert.doesNotMatch(moved.prompt, /The café/)
})

function Display({ story }) {
  const { image } = useSceneArt(story)
  return createElement('output', { 'data-url': image?.src ?? '', 'data-status': image?.status ?? '' })
}

async function reader(t, story) {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Reading must never submit a job'))
  const root = createRoot(document.querySelector('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  t.after(async () => {
    for (const table of ['vnShots', 'vnTurns', 'vnStates', 'imageJobs', 'galleryImages']) await db.table(table).clear()
  })
  const output = () => document.querySelector('output').dataset
  async function save(plan, status, assetId) {
    const row = picture(plan, assetId)
    await db.transaction('rw', db.table('vnShots'), db.table('imageJobs'), db.table('galleryImages'), async () => {
      await db.table('vnShots').put(row)
      await db.table('imageJobs').put({ id: row.jobId, bookId: row.bookId, submissionId: row.requestId, vnShot: row, status, assetId })
      if (assetId) await db.table('galleryImages').put({ id: assetId, bookId: row.bookId, image: new Blob([assetId], { type: 'image/png' }) })
    })
  }
  async function render(story) {
    await act(async () => {
      await db.table('vnStates').put(story.state)
      root.render(createElement(Display, { story }))
    })
  }
  async function waitFor(check) {
    for (let i = 0; i < 100; i++) {
      if (check()) return
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) })
    }
    assert.fail('The current illustration did not update')
  }
  await db.table('vnTurns').bulkPut(story.turns)
  return { fetch, save, render, output, waitFor }
}

for (const timing of ['early', 'late', 'failed']) {
  test('the first shot remains selected past skipped directions when ' + timing, async t => {
    const story = severalShots('first')
    const { fetch, save, render, output, waitFor } = await reader(t, story)
    const [plan] = planShots(story)
    assert.equal(plan.elementIndex, 1)
    assert.equal(visibleShot(story), undefined)
    const first = revealNext(story)
    const last = revealAll(first)
    assert.deepEqual([...visibleShot(last).visible], [plan.requestId])
    await save(plan, 'running')
    await render(first)
    await waitFor(() => output().status === 'pending')
    if (timing === 'early') {
      await act(async () => { await save(plan, 'completed', 'train') })
      await waitFor(() => output().url)
    }
    await render(last)
    if (timing !== 'early') {
      assert.equal(output().status, 'pending')
      await act(async () => {
        if (timing === 'failed') await save(plan, 'failed')
        else await save(plan, 'completed', 'train')
      })
    }
    if (timing === 'failed') {
      await waitFor(() => output().status === 'unavailable')
      assert.equal(output().url, '')
    } else {
      await waitFor(() => output().url)
      assert.equal(await resolveObjectURL(output().url).text(), 'train')
      assert.equal(output().status, '')
    }
    assert.equal(fetch.mock.callCount(), 0)
    assert.equal(await db.table('imageJobs').count(), 1)
  })
}

test('the live reader holds a still during a pending or failed job and revokes it on branch change', async t => {
  const story = severalShots('all')
  const { fetch, save, render, output, waitFor } = await reader(t, story)
  const [a, b, c] = planShots(story)
  await save(a, 'completed', 'first')
  await save(b, 'running')
  await save(c, 'running')
  await render(story)
  assert.equal(output().url, '')
  const first = revealNext(story)
  await render(first)
  await waitFor(() => output().url)
  const prior = output().url
  assert.equal(await resolveObjectURL(prior).text(), 'first')
  const second = revealNext(first)
  await render(second)
  await waitFor(() => output().status === 'pending')
  assert.equal(output().url, prior)
  const last = revealNext(second)
  await render(last)
  await act(async () => { await save(b, 'completed', 'late'); await save(c, 'failed') })
  await waitFor(() => output().status === 'unavailable')
  assert.equal(output().url, prior)
  await act(async () => { await save(c, 'completed', 'last') })
  await waitFor(() => output().url && output().url !== prior)
  const current = output().url
  assert.equal(await resolveObjectURL(current).text(), 'last')
  assert.ok(!resolveObjectURL(prior))
  const replacement = acceptTurn(last, regenerate(last), 'replacement', scriptedScene().first)
  await render(replacement)
  assert.equal(output().url, '')
  assert.ok(!resolveObjectURL(current))
  assert.equal(fetch.mock.callCount(), 0)
  assert.equal(await db.table('imageJobs').count(), 3)
})
