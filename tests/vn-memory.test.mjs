import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  acceptTurn, continueStory, createStory, deleteFrom, previewDeletion, regenerate, respond, start,
} from '../src/features/interactive-story/index.ts'
import { parseTurn } from '../src/features/visual-novel/live/protocol.ts'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

await persistenceTestEnvironment()
const { liveMessages } = await import('../src/features/visual-novel/live/prompt.ts')
const { prepareMemory } = await import('../src/features/visual-novel/live/memory.ts')

const player = { kind: 'codex', entryId: 'PRIVATE_PLAYER' }
const station = { kind: 'codex', entryId: 'PRIVATE_PLACE' }
function opening() {
  return createStory({
    bookId: 'PRIVATE_BOOK', sceneId: 'PRIVATE_SCENE', draftId: 'PRIVATE_DRAFT', id: 'PRIVATE_OPENING',
    inputRevision: 'live-1:revision', throughTurnId: null, referenceMap: { player, e1: station },
    initialSituation: { location: null, present: [player] },
    orderedMessages: [{ role: 'system', content: 'John (player) visits the station (e1).' }],
  }, [
    { ...player, loreTypeId: 'lore-character', title: 'John' },
    { ...station, loreTypeId: 'lore-place', title: 'Station' },
  ], player.entryId)
}

function raw(element) {
  return ' \n' + JSON.stringify({ schemaVersion: 1, elements: [element] }, null, 2) + '\n'
}

function add(story, id, element, request = continueStory(story)) {
  return acceptTurn(story, request, id, parseTurn(raw(element), story, request))
}

const line = text => ({ speaker: 'narrator', text })
const promise = 'Mira promised to return the ticket.'
const arrival = {
  speaker: 'guest', text: 'I promise to return the ticket.', shot: { direction: 'PRIVATE_DRAWING' },
  changes: [
    { kind: 'introduce', alias: 'guest', loreType: 'character', title: 'Mira', description: 'A conductor.' },
    { kind: 'situation', location: 'e1', present: ['player', 'guest'], time: 'Dusk' },
    { kind: 'progress', target: 'guest', change: 'Found a red ticket.' },
  ],
}

function journey() {
  let story = opening()
  story = add(story, 'old', line('DISCARDED'), start(story))
  story = add(story, 'one', arrival, regenerate(story, 'PRIVATE_DIRECTION'))
  story = add(story, 'two', line('The bell rings.'), respond(story, 'I nod.'))
  return add(story, 'three', {
    speaker: 'guest', text: 'I must leave.',
    changes: [
      { kind: 'situation', location: null, present: ['player', 'guest'], time: 'Dawn' },
      { kind: 'progress', target: 'e1', change: 'The station closed.' },
    ],
  })
}

const twoRecent = messages => messages.length <= 6
const noCall = () => assert.fail('Unexpected summary call')
const recap = async () => JSON.stringify({ summary: 'Mira arrived.', unresolved: [promise] })
const facts = frame => JSON.parse(frame.orderedMessages.at(-1).content.split('\n').at(-1))

test('compaction preserves exact facts, aliases, commitments and a reusable verbatim suffix', async () => {
  const story = add(journey(), 'four', line('A train leaves.'))
  const request = continueStory(story)
  const full = liveMessages(story, request)
  assert.deepEqual(await prepareMemory(story, request, [], () => true, noCall), { messages: full })

  const first = await prepareMemory(story, request, [], twoRecent, async messages => {
    assert.doesNotMatch(JSON.stringify(messages), /PRIVATE_|DISCARDED|must leave/)
    const { exchanges } = JSON.parse(messages.at(-1).content)
    assert.deepEqual(exchanges.map(turn => turn.action), [{ kind: 'start' }, { kind: 'respond', text: 'I nod.' }])
    assert.equal(exchanges[0].elements[0].speaker, 'guest')
    return recap()
  })
  const { frame } = first
  assert.equal(frame.inputRevision, story.opening.inputRevision)
  assert.equal(frame.openingId, story.opening.id)
  assert.equal(frame.throughTurnId, 'two')
  const guest = story.turns[1].elements[0].speaker
  assert.deepEqual(frame.referenceMap.guest, guest)
  assert.deepEqual(frame.initialSituation, { location: station, present: [player, guest], time: 'Dusk' })
  assert.deepEqual(facts(frame), {
    summary: 'Mira arrived.', unresolved: [promise],
    discoveries: [{ alias: 'guest', loreType: 'character', title: 'Mira', description: 'A conductor.' }],
    progressions: [{ target: 'guest', change: 'Found a red ticket.' }],
    situation: { location: 'e1', present: ['player', 'guest'], time: 'Dusk' },
  })
  assert.deepEqual(first.messages.slice(1), full.slice(5))
  assert.doesNotMatch(JSON.stringify(first.messages), /PRIVATE_|DISCARDED/)
  assert.ok(!JSON.stringify(first.messages).includes(guest.localId))

  const restored = structuredClone(story)
  const next = add(restored, 'five', { speaker: 'guest', text: 'Wait!' }, continueStory(restored))
  assert.deepEqual(next.turns.at(-1).elements[0].speaker, guest)
  const later = continueStory(next)
  const cached = await prepareMemory(next, later, [structuredClone(frame)], () => true, noCall)
  assert.deepEqual(cached.messages.slice(0, first.messages.length), first.messages)
  assert.equal(cached.frame, undefined)
  const second = await prepareMemory(next, later, [frame], twoRecent, async messages => {
    const { previous, exchanges } = JSON.parse(messages.at(-1).content)
    assert.deepEqual(previous, { summary: frame.summary, unresolved: [promise] })
    assert.deepEqual(exchanges.map(turn => turn.elements[0].text), ['I must leave.'])
    return JSON.stringify({ summary: 'The station closed.', unresolved: [] })
  })
  assert.equal(second.frame.throughTurnId, 'three')
  assert.deepEqual(facts(second.frame).unresolved, [promise])
  assert.deepEqual(facts(second.frame).situation, { location: null, present: ['player', 'guest'], time: 'Dawn' })
  assert.deepEqual(facts(second.frame).progressions.at(-1), { target: 'e1', change: 'The station closed.' })
  assert.deepEqual(second.messages.slice(1), liveMessages(next, later).slice(7))
  const reused = await prepareMemory(next, later, [frame, second.frame], twoRecent, noCall)
  assert.deepEqual(reused, { messages: second.messages })

  // Only the earlier frame fits. Neither full replay nor paying for a new
  // request is necessary after the budget changes.
  const fitsEarlier = messages => messages.length <= 8 && !messages[0].content.includes('The station closed.')
  const earlier = await prepareMemory(next, later, [second.frame, frame], fitsEarlier, noCall)
  assert.deepEqual(earlier, cached)
})

function remove(story, id) {
  return deleteFrom(story, { ...previewDeletion(story, id), confirmed: true })
}

test('deletion and regeneration resume from a valid ancestor and discard replaced introductions', async () => {
  let story = journey()
  const early = await prepareMemory(story, continueStory(story), [], twoRecent, recap)
  story = add(add(story, 'four', line('Later.')), 'five', line('Even later.'))
  const late = await prepareMemory(story, continueStory(story), [early.frame], twoRecent, async () =>
    JSON.stringify({ summary: 'The station closed.', unresolved: [] }))
  const frames = [late.frame, early.frame]

  story = remove(story, 'four')
  const retry = regenerate(story, 'Use another route.')
  const before = await prepareMemory(story, retry, frames, twoRecent, noCall)
  assert.deepEqual(before.messages[0], early.messages[0])
  assert.match(before.messages[0].content, /mandatory JSON Schema/)
  assert.ok(before.messages[0].content.startsWith(story.opening.orderedMessages[0].content))
  assert.doesNotMatch(early.frame.orderedMessages[0].content, /\$schema/)
  assert.doesNotMatch(JSON.stringify(before.messages), /station closed|must leave|Dawn|Later/)
  assert.equal(JSON.parse(before.messages.at(-1).content).direction, retry.direction)
  for (const mismatch of [
    { openingId: 'different' }, { inputRevision: 'different' }, { draftId: 'different' },
    { orderedMessages: [{ role: 'system', content: 'Untrusted prefix' }] },
  ]) {
    const ignored = await prepareMemory(story, retry, [{ ...early.frame, ...mismatch }], () => true, noCall)
    assert.deepEqual(ignored.messages, liveMessages(story, retry))
  }

  story = remove(story, 'two')
  const replace = regenerate(story)
  const fresh = await prepareMemory(story, replace, frames, twoRecent, noCall)
  assert.deepEqual(fresh.messages, liveMessages(story, replace))
  assert.throws(() => parseTurn(raw({ speaker: 'guest', text: 'Hello!' }), story, replace), /alias/)
  story = add(story, 'alternative', {
    speaker: 'guest', text: 'Welcome.', changes: [
      { ...arrival.changes[0], title: 'Tina', description: 'A porter.' }, arrival.changes[1],
    ],
  }, replace)
  story = add(add(story, 'another', line('Rain.')), 'last', line('Sun.'))
  const rebuilt = await prepareMemory(story, continueStory(story), frames, twoRecent, async messages => {
    assert.deepEqual(messages.map(message => message.role), ['system', 'user'])
    assert.doesNotMatch(messages[0].content, /Mira|promise to return|ticket|PRIVATE_/)
    assert.deepEqual(JSON.parse(messages[1].content), {
      exchanges: [{ action: { kind: 'start' }, elements: [{ speaker: 'guest', text: 'Welcome.' }] }],
    })
    return JSON.stringify({ summary: 'Tina arrived.', unresolved: [] })
  })
  assert.notEqual(rebuilt.frame.referenceMap.guest.localId, early.frame.referenceMap.guest.localId)
  assert.doesNotMatch(JSON.stringify(rebuilt.messages), /Mira|promise to return|ticket|PRIVATE_/)
})

test('small budgets split only at complete exchanges without duplicate calls or dropped text', async () => {
  let story = opening()
  const lines = Array.from({ length: 7 }, (_, i) => String(i) + 'x'.repeat(700))
  for (const [index, text] of lines.entries()) {
    story = add(story, String(index), line(text), index ? continueStory(story) : start(story))
  }
  const request = continueStory(story)
  // Keep the original small allowance for history and the summary batches
  // independent of the fixed protocol now sent even for free-form openings.
  const prefix = JSON.stringify(liveMessages(story, request)[0]).length - JSON.stringify(story.opening.orderedMessages[0]).length
  const summaryFits = messages => JSON.stringify(messages).length <= 1800
  const fits = messages => JSON.stringify(messages).length <= prefix + 1800
  const chunks = []
  const { messages } = await prepareMemory(story, request, [], fits, async chunk => {
    assert.ok(summaryFits(chunk))
    chunks.push(JSON.parse(chunk.at(-1).content).exchanges.map(turn => turn.elements[0].text))
    return JSON.stringify({ summary: 'A journey.', unresolved: [] })
  }, undefined, summaryFits)
  assert.ok(chunks.length > 1)
  assert.ok(fits(messages))
  const recent = messages.filter(message => message.role === 'assistant')
  assert.ok(recent.length >= 1)
  assert.deepEqual(chunks.flat(), lines.slice(0, -recent.length))
  assert.deepEqual(recent.map(message => message.content), story.turns.slice(-recent.length).map(turn => turn.assistantJson))
  assert.equal(story.turns.length, lines.length)
})

test('unfit requests, invalid summaries and cancellation do not change the last good state', async () => {
  const story = journey()
  const request = continueStory(story)
  const snapshot = structuredClone(story)
  await assert.rejects(prepareMemory(story, request, [], () => false, noCall), /context budget/)
  const impossibleSummary = messages => twoRecent(messages) && !messages[0].content.startsWith('Condense')
  await assert.rejects(prepareMemory(story, request, [], impossibleSummary, noCall), /context budget/)
  for (const bad of ['{', 'null', '{}', '{"summary":" ","unresolved":[]}', '{"summary":"a","unresolved":[""]}',
    '{"summary":"a","unresolved":"b"}', '{"summary":"a","unresolved":[],"extra":1}']) {
    await assert.rejects(prepareMemory(story, request, [], twoRecent, async () => bad), /Invalid scene memory/)
  }
  await assert.rejects(prepareMemory(story, request, [], twoRecent, async () => { throw new Error('Cancelled') }), /Cancelled/)
  assert.deepEqual(story, snapshot)
})

test('a smaller summary model splits compaction without reducing the turn budget', async () => {
  const story = add(journey(), 'four', line('A train leaves.'))
  const batches = []
  const result = await prepareMemory(story, continueStory(story), [], twoRecent, async messages => {
    batches.push(JSON.parse(messages.at(-1).content).exchanges.length)
    return recap()
  }, undefined, messages => JSON.parse(messages.at(-1).content).exchanges.length <= 1)
  assert.deepEqual(batches, [1, 1])
  assert.equal(result.frame.throughTurnId, 'two')
  assert.ok(twoRecent(result.messages))
})
