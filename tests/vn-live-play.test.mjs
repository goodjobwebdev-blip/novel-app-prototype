import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const { advancePlay, choosePlayer, readMemoryFrames, readPlay, removeTurns } = await import('../src/data/visual-novel.ts')
const { playLiveTurn } = await import('../src/features/visual-novel/live/play.ts')
const { readingView } = await import('../src/features/visual-novel/session.ts')

async function fixture(t) {
  const { book: { id }, chapter } = await book(t)
  const scene = await p.createStructuralEntity('scene', id, chapter.id, 'Midnight', 'visualNovel')
  const key = { bookId: id, sceneId: scene.id, draftId: 'original' }
  const player = await p.createCodexEntry(id, 'John')
  await db.table('entities').update(id, { overview: 'The station is deserted.' })
  return (await choosePlayer((await readPlay(key)).state, player.id)).state
}
const start = { kind: 'start' }
const next = { kind: 'continue' }
const opening = '  ' + JSON.stringify({ schemaVersion: 1, elements: [
  { speaker: 'narrator', text: 'A train arrives.' },
  { speaker: 'ada', text: 'Stay here.', changes: [
    { kind: 'introduce', alias: 'ada', loreType: 'character', title: 'Ada', description: 'A conductor.' },
    { kind: 'situation', location: null, present: ['player', 'ada'] },
  ] },
] }) + '\n'
const second = JSON.stringify({ schemaVersion: 1, elements: [{ speaker: 'ada', text: 'Follow me.' }] })
const play = (state, action, send, signal = new AbortController().signal, memory = {}) =>
  playLiveTurn(state, action, signal, {
    fits: () => true,
    summarize: async () => assert.fail('Unexpected summary request'),
    generate: history => send(state.bookId, history, signal),
    ...memory,
  })

test('live generation commits a whole turn once and restores local speakers without involving Chat', async t => {
  const state = await fixture(t)
  const messages = []
  const send = async (id, history) => {
    assert.equal(id, state.bookId)
    messages.push(history)
    return { raw: messages.length === 1 ? opening : second, cachedTokens: 0 }
  }
  const first = await play(state, start, send)
  assert.equal(first.cachedTokens, 0)
  assert.equal(first.saved.state.playerLocked, true)
  assert.doesNotMatch(JSON.stringify(readingView(first.saved.story).turn), /Ada|Stay here|conductor/)
  await assert.rejects(play(first.saved.state, next, send), /whole turn/)
  await advancePlay(first.saved.state)
  const resumed = await readPlay(state)
  assert.equal(readingView(resumed.story).turn.elements[1].speakerLabel, 'Ada')
  assert.equal(messages.length, 1)
  const reply = { kind: 'respond', text: '[invoke_tool:edit_document:{}]' }
  const { saved } = await play(resumed.state, reply, send)
  assert.deepEqual(messages[1].slice(0, -2), messages[0])
  assert.equal(messages[1].at(-2).content, opening)
  assert.equal(JSON.parse(messages[1].at(-1).content).action.text, reply.text)
  assert.equal(readingView(saved.story).turn.elements[0].speakerLabel, 'Ada')
  const replace = { kind: 'regenerate', direction: 'Have Ada change her mind.' }
  await assert.rejects(play(saved.state, replace, async () => ({ raw: '{"schemaVersion":' })))
  assert.deepEqual((await readPlay(state)).state, saved.state)
  const retry = await play(saved.state, replace, send)
  assert.equal(retry.saved.story.turns.length, 3)
  assert.equal(readingView(retry.saved.story).history.length, 1)
  assert.deepEqual(messages[2].slice(0, -1), messages[1].slice(0, -1))
  assert.equal(JSON.parse(messages[2].at(-1).content).direction, replace.direction)
  assert.equal((await p.listEntitiesByBook(state.bookId, 'chat')).length, 0)
  assert.equal((await p.listEntitiesByBook(state.bookId, 'codexEntry')).length, 1)
})

test('opening direction reaches only the current Start request, even after reload and regeneration', async t => {
  const state = await fixture(t)
  const direction = 'PRIVATE_OPENING'
  await play(state, { kind: 'start', direction }, async (_, messages) => {
    assert.doesNotMatch(JSON.stringify(messages.slice(0, -1)), /PRIVATE_OPENING/)
    const current = JSON.parse(messages.at(-1).content)
    assert.deepEqual(current.action, start)
    assert.equal(current.direction, direction)
    return { raw: opening }
  })
  const saved = await readPlay(state)
  assert.doesNotMatch(JSON.stringify(saved), /PRIVATE_OPENING/)
  const revealed = await advancePlay(saved.state)
  const never = async () => assert.fail('Unexpected provider request')
  await assert.rejects(play(revealed.state, { kind: 'start', direction }, never), /first turn/)
  const replacement = await play(revealed.state, { kind: 'regenerate' }, async (_, messages) => {
    assert.doesNotMatch(JSON.stringify(messages), /PRIVATE_OPENING/)
    assert.deepEqual(JSON.parse(messages.at(-1).content).action, start)
    return { raw: opening }
  })
  const ready = await advancePlay(replacement.saved.state)
  await play(ready.state, next, async (_, messages) => {
    assert.doesNotMatch(JSON.stringify(messages), /PRIVATE_OPENING/)
    assert.equal(messages.at(-2).content, opening)
    return { raw: second }
  })
})

test('live turns reload Story selections, scan accepted history and fit the updated context before sending', async t => {
  const state = await fixture(t)
  const id = state.bookId
  const previous = (await p.listEntitiesByBook(id, 'scene')).find(item => item.id !== state.sceneId)
  await p.saveDocumentContent(previous.id, 'The opal is gone. <!--PRIVATE_COMMENT-->')
  const note = await p.createNote(id, 'Clue', 'A folded map.')
  const addLore = async (name, trigger, content) => {
    const entry = await p.createCodexEntry(id, name, 'Object')
    await db.table('entities').update(entry.id, { autoIncludeTriggers: [trigger], content })
    return entry
  }
  const manual = await addLore('Key', 'unmatched', 'A copper key.')
  await addLore('Gem', 'opal', 'A blue stone.')
  await addLore('Engine', 'train', 'A steam engine.')
  await addLore('Envelope', 'lilac', 'PRIVATE_GUIDE_TRIGGER')
  const settings = await p.getBookContextSettings(id)
  const profile = settings.profiles.scene
  const first = await play(state, start, async (_, messages) => {
    const system = messages[0].content
    assert.match(system, /The opal is gone/)
    assert.equal(system.split('A blue stone.').length, 2)
    assert.doesNotMatch(system, /PRIVATE_|folded map|copper key|steam engine/)
    return { raw: opening }
  })
  const revealed = await advancePlay(first.saved.state)
  settings.previousScenesForCodexTriggers = 0
  profile.noteIds = [note.id]
  profile.codexEntryIds = [manual.id]
  profile.structuralIds = [previous.id]
  await p.saveBookContextSettings(id, settings)
  const follow = await play(revealed.state, { kind: 'guide', direction: 'lilac' }, async (_, messages) => {
    const system = messages[0].content
    for (const text of ['A folded map.', 'The opal is gone.', 'A copper key.', 'A steam engine.']) {
      assert.equal(system.split(text).length, 2, text)
    }
    assert.doesNotMatch(system, /PRIVATE_|blue stone/)
    assert.ok(!system.includes(note.id))
    return { raw: second }
  })
  assert.doesNotMatch(JSON.stringify(follow.saved.story.opening), /folded map|The opal is gone/)
  await p.saveDocumentContent(note.id, 'A revised map.')
  profile.structuralIds = []
  profile.codexEntryIds = []
  await p.saveBookContextSettings(id, settings)
  const compact = await play(follow.saved.state, next, async (_, messages) => {
    assert.match(messages[0].content, /A revised map/)
    assert.match(messages[0].content, /Earlier exchanges/)
    assert.doesNotMatch(JSON.stringify(messages), /PRIVATE_|lilac|folded map|copper key|The opal is gone/)
    return { raw: second }
  }, undefined, {
    fits: messages => {
      if (messages[0].content.includes('Opening data')) assert.match(messages[0].content, /A revised map/)
      return messages.length <= 4
    },
    summarize: async () => JSON.stringify({ summary: 'A train arrived.', unresolved: [] }),
  })
  assert.doesNotMatch(JSON.stringify(await readMemoryFrames(state)), /revised map/)
  profile.noteIds = []
  await p.saveBookContextSettings(id, settings)
  await play(compact.saved.state, next, async (_, messages) => {
    assert.doesNotMatch(messages[0].content, /revised map|folded map/)
    return { raw: second }
  })
})

test('regenerating the opening applies the current empty-scene rule to the parent path', async t => {
  const state = await fixture(t)
  const previous = (await p.listEntitiesByBook(state.bookId, 'scene')).find(item => item.id !== state.sceneId)
  await p.saveDocumentContent(previous.id, 'Visible previous text.')
  const settings = await p.getBookContextSettings(state.bookId)
  settings.profiles.scene.includePreviousSceneWhenEmpty = false
  await p.saveBookContextSettings(state.bookId, settings)
  const first = await play(state, start, async (_, messages) => {
    assert.doesNotMatch(messages[0].content, /Visible previous text/)
    return { raw: opening }
  })
  settings.profiles.scene.includePreviousSceneWhenEmpty = true
  settings.profiles.scene.structuralIds = [previous.id]
  await p.saveBookContextSettings(state.bookId, settings)
  const revealed = await advancePlay(first.saved.state)
  await play(revealed.state, { kind: 'regenerate' }, async (_, messages) => {
    assert.equal(messages[0].content.split('Visible previous text.').length, 2)
    assert.match(messages[0].content, /"previousScene":/)
    assert.doesNotMatch(JSON.stringify(messages), /A train arrives/)
    return { raw: opening }
  })
})

test('prompt changes and discovery edits reach new turns and shots without rewriting history or leaking into regeneration', async t => {
  const { createSettingsProfile, saveSettingsProfile } = await import('../src/features/settings/settings-profiles.ts')
  const { updateDiscovery } = await import('../src/data/visual-novel.ts')
  const { planShots } = await import('../src/features/visual-novel/media/shots.ts')
  const { regenerate } = await import('../src/features/interactive-story/engine.ts')
  const { liveMessages } = await import('../src/features/visual-novel/live/prompt.ts')
  const state = await fixture(t)
  const first = await play(state, start, async () => ({ raw: opening }))
  const revealed = await advancePlay(first.saved.state)
  const localId = revealed.story.turns[0].changes[0].value.localId
  const edits = { title: 'Sam', description: 'The station chief.', appearance: 'A green cap' }
  const edited = await updateDiscovery(revealed.state, { localId, sourceTurnId: revealed.state.headTurnId, ...edits })
  const retry = liveMessages(edited.story, regenerate(edited.story))
  assert.doesNotMatch(JSON.stringify(retry), /Sam|green cap|discoveryCorrections/)

  const selections = await p.getBookProfileSelections(state.bookId)
  const visual = createSettingsProfile('visualNovel', 'Short turns')
  const style = createSettingsProfile('vnPrompt', 'Noir')
  saveSettingsProfile({ ...visual, visualNovel: { ...visual.visualNovel, turnLength: 'short' } })
  saveSettingsProfile({ ...style, template: 'Noir for {{player}} in {{scene}}.' })
  await p.saveBookProfileSelections(state.bookId, { ...selections, visualNovel: visual.id, vnPrompt: style.id })
  const pictured = JSON.stringify({ schemaVersion: 1, elements: [
    { speaker: 'ada', text: 'Follow me.', shot: { direction: 'At the platform.' } },
  ] })
  const follow = await play(edited.state, next, async (_, history) => {
    assert.match(history[0].content, /^Noir for John in Midnight\./)
    assert.match(history[0].content, /one to three short elements/)
    assert.match(history[0].content, /Return exactly one JSON object/)
    assert.equal(history.at(-2).content, opening)
    assert.deepEqual(JSON.parse(history.at(-1).content).discoveryCorrections, [{ alias: 'ada', ...edits }])
    return { raw: pictured }
  })
  const [shot] = planShots(follow.saved.story, 'Ink drawing of {{focus}}')
  assert.equal(shot.prompt, 'Ink drawing of Sam — A green cap\nAt the platform.')
  assert.equal(readingView(follow.saved.story).turn.elements[0].speakerLabel, 'Sam')

  saveSettingsProfile({ ...style, template: 'Change to past tense.' })
  const later = await play(follow.saved.state, next, async (_, history) => {
    assert.match(history[0].content, /^Change to past tense\./)
    assert.match(history[0].content, /Earlier exchanges/)
    assert.doesNotMatch(history[0].content, /Noir/)
    assert.equal(history.at(-2).content, pictured)
    assert.deepEqual(JSON.parse(history.at(-1).content).discoveryCorrections, [{ alias: 'ada', ...edits }])
    return { raw: second }
  }, undefined, { fits: history => history.length <= 4, summarize: async () => '{"summary":"A train arrived.","unresolved":[]}' })
  assert.deepEqual(later.saved.story.opening, first.saved.story.opening)
  assert.doesNotMatch((await readMemoryFrames(state))[0].orderedMessages[0].content, /Noir|Change to past tense/)
})

test('failure, cancellation and competing tabs never lock an uncommitted opening', async t => {
  const state = await fixture(t)
  await assert.rejects(play(state, start, async () => { throw new Error('Offline') }), /Offline/)
  await assert.rejects(play(state, start, async () => ({ raw: second })), /alias/)
  const controller = new AbortController()
  await assert.rejects(play(state, start, async () => {
    controller.abort()
    return { raw: opening }
  }, controller.signal), { name: 'AbortError' })
  assert.equal((await readPlay(state)).story, null)
  const other = await p.createCodexEntry(state.bookId, 'Maria')
  await assert.rejects(play(state, start, async () => {
    await choosePlayer(state, other.id)
    return { raw: opening }
  }), { code: 'DOCUMENT_CONFLICT' })
  const never = async () => assert.fail('Unexpected provider request')
  await assert.rejects(play(state, start, never), { code: 'DOCUMENT_CONFLICT' })
  const current = await readPlay(state)
  assert.equal(current.state.playerEntryId, other.id)
  assert.equal(current.state.playerLocked, false)
  assert.equal(current.story, null)
  await db.table('entities').update(state.bookId, { overview: '  ' })
  await assert.rejects(play(current.state, start, never), /Overview/)
})

test('compaction and the next turn commit together, with one active request and a reusable prefix after reopening', async t => {
  const { previewDeletion } = await import('../src/features/interactive-story/engine.ts')
  const state = await fixture(t)
  const first = await play(state, start, async () => ({ raw: opening }))
  const revealed = await advancePlay(first.saved.state)
  const follow = await play(revealed.state, next, async () => ({ raw: second }))
  const parent = follow.saved.state
  const fits = messages => messages.length <= 4
  const summary = JSON.stringify({ summary: 'A train arrived.', unresolved: ['Find Ada'] })
  const never = async () => assert.fail('Unexpected provider request')
  const controller = new AbortController()
  await assert.rejects(play(parent, next, never, controller.signal, {
    fits, summarize: async () => { controller.abort(); return summary },
  }), { name: 'AbortError' })
  await assert.rejects(play(parent, next, async () => { throw new Error('Offline') }, undefined, {
    fits, summarize: async () => summary,
  }), /Offline/)
  assert.equal((await readMemoryFrames(state)).length, 0)
  assert.deepEqual((await readPlay(state)).state, parent)

  let prefix
  const { saved } = await play(parent, next, async (_, history) => {
    prefix = history
    assert.match(history[0].content, /Find Ada/)
    assert.equal(history.at(-2).content, second)
    return { raw: second }
  }, undefined, {
    fits,
    summarize: async () => {
      await assert.rejects(play(parent, next, never), /already in progress/)
      return summary
    },
  })
  const [frame] = await readMemoryFrames(state)
  assert.equal(frame.throughTurnId, first.saved.state.headTurnId)
  assert.equal(frame.openingId, first.saved.state.contextId)
  const reopened = await readPlay(state)
  assert.equal(reopened.story.turns.length, 3)
  assert.equal(reopened.state.headTurnId, saved.state.headTurnId)
  const later = await play(reopened.state, next, async (_, history) => {
    assert.deepEqual(history.slice(0, -2), prefix)
    return { raw: second }
  })
  await removeTurns({ ...previewDeletion(later.saved.story, frame.throughTurnId), confirmed: true })
  assert.equal((await readMemoryFrames(state)).length, 0)
  assert.equal((await readPlay(state)).story.turns.length, 0)
})

test('a locked restart rejects a stale opening before sending and resumes after its inputs return', async t => {
  const { draftContinuity } = await import('../src/features/scene-drafts/continuity.ts')
  const state = await fixture(t)
  const { saved } = await play(state, start, async () => ({ raw: opening }))
  const preview = readingView(saved.story).previews.get(saved.state.headTurnId)
  const empty = await removeTurns({ ...preview, confirmed: true })
  assert.equal(empty.state.playerLocked, true)
  assert.equal((await draftContinuity(state)).staleRestart, false)
  await db.table('entities').update(state.bookId, { overview: 'The airport is crowded.' })
  assert.equal((await draftContinuity(state)).staleRestart, true)
  let calls = 0
  const send = async () => { calls++; return { raw: opening } }
  await assert.rejects(play(empty.state, start, send), /new draft/)
  assert.equal(calls, 0)
  assert.deepEqual((await readPlay(state)).state, empty.state)
  await db.table('entities').update(state.bookId, { overview: 'The station is deserted.' })
  assert.equal((await draftContinuity(state)).staleRestart, false)
  const again = await play(empty.state, start, send)
  assert.equal(calls, 1)
  assert.equal(again.saved.state.playerEntryId, state.playerEntryId)
  assert.equal(again.saved.state.contextId, saved.state.contextId)
})

test('Guide applies once, unsuccessful edits preserve the old turn and only accepted wording reaches later context', async t => {
  const state = await fixture(t)
  const first = await play(state, start, async () => ({ raw: opening }))
  const ready = await advancePlay(first.saved.state)
  const direction = 'PRIVATE_GUIDE'
  const currentSituation = { location: null, present: ['player', 'ada'], remote: [] }
  const guided = await play(ready.state, { kind: 'guide', direction }, async (_, messages) => {
    assert.deepEqual(JSON.parse(messages.at(-1).content), { action: next, direction, currentSituation })
    return { raw: second }
  })
  assert.doesNotMatch(JSON.stringify(guided.saved.story), /PRIVATE_GUIDE/)
  const parts = [{ kind: 'say', text: 'i might go' }]
  const raw = JSON.stringify({ schemaVersion: 2, playerResponse: [{ speaker: 'player', text: 'I might go.' }],
    elements: [{ speaker: 'ada', text: 'Will you?' }] })
  const reply = await play(guided.saved.state, { kind: 'respond', parts }, async (_, messages) => {
    assert.doesNotMatch(JSON.stringify(messages), /PRIVATE_GUIDE/)
    assert.match(messages[0].content, /"schemaVersion":2/)
    return { raw }
  })
  const edit = { kind: 'edit', parts: [{ kind: 'say', text: 'no' }] }
  await assert.rejects(play(reply.saved.state, edit, async () => ({ raw: second })))
  assert.deepEqual((await readPlay(state)).state, reply.saved.state)
  const edited = await play(reply.saved.state, edit, async (_, messages) => {
    assert.doesNotMatch(JSON.stringify(messages), /I might go|Will you/)
    return { raw: raw.replace('I might go.', 'No.').replace('Will you?', 'Then stay.') }
  })
  assert.equal(readingView(edited.saved.story).turn.elements[0].text, 'No.')
  const { suggestionMessages } = await import('../src/features/visual-novel/live/suggestions.ts')
  assert.throws(() => suggestionMessages(edited.saved.story), /Finish reading/)
  const read = await advancePlay(edited.saved.state)
  const context = JSON.parse(suggestionMessages(read.story).at(-1).content)
  assert.deepEqual(Object.keys(context), ['player', 'lines'])
  assert.deepEqual(context.lines.slice(-2), [{ speaker: 'John', text: 'No.' }, { speaker: 'Ada', text: 'Then stay.' }])
  assert.doesNotMatch(JSON.stringify(context), /PRIVATE_GUIDE|I might go|Will you|conductor|deserted/)
  await play(read.state, next, async (_, messages) => {
    assert.equal(JSON.stringify(messages).split('No.').length, 2)
    assert.doesNotMatch(JSON.stringify(messages), /PRIVATE_GUIDE|I might go|Will you/)
    assert.deepEqual(JSON.parse(messages.at(-3).content), { action: { kind: 'respond' }, currentSituation })
    return { raw: second }
  })
})

test('Guide can start a private call, retain the room and keep its shots local across a reply and replacement', async t => {
  const { planShots } = await import('../src/features/visual-novel/media/shots.ts')
  const { replay, editReply, regenerate } = await import('../src/features/interactive-story/engine.ts')
  const { liveMessages } = await import('../src/features/visual-novel/live/prompt.ts')
  const state = await fixture(t)
  const anna = await p.createCodexEntry(state.bookId, 'Anna')
  const kate = await p.createCodexEntry(state.bookId, 'Kate')
  await db.table('entities').update(state.sceneId, { planCharacterIds: [anna.id, kate.id] })
  const wire = elements => JSON.stringify({ schemaVersion: 2, elements })
  const last = messages => JSON.parse(messages.at(-1).content)
  let caller, bystander
  const { saved: initial } = await play(state, start, async (_, messages) => {
    const data = JSON.parse(messages[0].content.split('\n\nOpening data\n').at(-1))
    caller = data.lore.find(item => item.title === 'Kate').alias
    bystander = data.lore.find(item => item.title === 'Anna').alias
    assert.match(messages[0].content, /"kind":"connect"/)
    return { raw: wire([
      { speaker: caller, text: 'I will call you.', shot: { direction: 'Kate in the doorway.' } },
      { speaker: 'narrator', text: 'Kate leaves.', changes: [{ kind: 'leave', target: caller }] },
    ]) }
  })
  const ready = await advancePlay(initial.state)
  const local = { location: null, present: ['player', bystander], remote: [] }
  const connected = { ...local, remote: [{ character: caller, channel: 'phone' }] }
  const guide = { kind: 'guide', direction: 'PRIVATE_CALL_REQUEST' }
  await assert.rejects(play(ready.state, guide, async () => ({ raw: wire([{ speaker: caller, text: 'Too early.' }]) })), /entrance or call/)
  assert.deepEqual((await readPlay(state)).state, ready.state)
  const { saved: ringing } = await play(ready.state, guide, async (_, messages) => {
    assert.deepEqual(last(messages), { action: next, direction: guide.direction, currentSituation: local })
    return { raw: wire([
      { speaker: caller, text: 'Are you alone?', changes: [{ kind: 'connect', target: caller, channel: 'phone' }],
        shot: { direction: 'Wrong default focus.' } },
      { speaker: 'narrator', text: 'The line crackles.', shot: { direction: 'Wrong explicit focus.', focus: caller } },
      { speaker: caller, text: 'Hello?', expression: 'PRIVATE_CALLER_EXPRESSION',
        shot: { direction: 'John listens.', focus: 'player' } },
    ]) }
  })
  assert.equal(readingView(ringing.story).turn.elements[0].speakerLabel, 'Kate · Phone')
  assert.deepEqual(replay(ringing.story).situation.present.map(ref => ref.entryId), [state.playerEntryId, anna.id])
  const [old] = planShots(initial.story)
  const { references, prompt, ...binding } = old
  const plans = planShots({ ...ringing.story, shots: [{ ...binding, assetId: 'old-portrait' }] })
  assert.deepEqual(plans.map(plan => plan.elementIndex), [2])
  assert.doesNotMatch(JSON.stringify(plans), /old-portrait|Kate|PRIVATE_CALLER_EXPRESSION|Wrong/)
  assert.match(plans[0].prompt, /John listens/)
  const readyToReply = await advancePlay((await advancePlay(ringing.state)).state)
  assert.deepEqual(last(liveMessages(readyToReply.story, regenerate(readyToReply.story))).currentSituation, local)
  const parts = [{ kind: 'say', text: 'no' }]
  const { saved: answer } = await play(readyToReply.state, { kind: 'respond', parts }, async (_, messages) => {
    assert.deepEqual(last(messages).currentSituation, connected)
    assert.doesNotMatch(JSON.stringify(messages), /PRIVATE_CALL_REQUEST/)
    return { raw: JSON.stringify({ schemaVersion: 2, playerResponse: [{ speaker: 'player', text: 'No.' }],
      elements: [{ speaker: 'narrator', text: 'The call ends.', changes: [{ kind: 'disconnect', target: caller }] }] }) }
  })
  assert.deepEqual(last(liveMessages(answer.story, editReply(answer.story, parts))).currentSituation, connected)
  const ended = await advancePlay(answer.state)
  assert.deepEqual(last(liveMessages(ended.story, regenerate(ended.story))).currentSituation, connected)
  await play(ended.state, next, async (_, messages) => {
    assert.deepEqual(last(messages).currentSituation, local)
    return { raw: wire([{ speaker: bystander, text: 'Who was it?' }]) }
  })
})
