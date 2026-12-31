import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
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

async function illustrationProfiles(bookId) {
  const { imageFavorite, documentedImageModels } = await import('../src/features/images/image-settings.ts')
  const { createSettingsProfile, saveSettingsProfile } = await import('../src/features/settings/settings-profiles.ts')
  const favorite = id => imageFavorite(documentedImageModels.find(row => row.id === id), [])
  const auto = favorite('gpt-image-1')
  const manual = favorite('nai-diffusion-4-5-full')
  const image = createSettingsProfile('image', 'Scene art')
  const visual = createSettingsProfile('visualNovel', 'Reader', (await p.getBookProfileSelections(bookId)).visualNovel)
  const configure = (includeNovelAi, automaticIllustrations, illustrationMode = 'turn', illustrationFrequency = 'first') => {
    saveSettingsProfile({ ...image, media: { defaultAlias: auto.alias, favorites: includeNovelAi ? [auto, manual] : [auto] } })
    saveSettingsProfile({ ...visual, visualNovel: { ...visual.visualNovel, imageAlias: auto.alias,
      automaticIllustrations, illustrationMode, illustrationFrequency } })
  }
  configure(true, false)
  await p.saveBookProfileSelections(bookId, { ...await p.getBookProfileSelections(bookId), image: image.id, visualNovel: visual.id })
  return configure
}

test('one live request supplies five distinct manual suggestions in the same room with automatic art off', async t => {
  const { prepareMoment, reviewMoment } = await import('../src/features/visual-novel/media/moment.ts')
  const { writeCatalog } = await import('../src/features/images/media-catalog.ts')
  const state = await fixture(t)
  const { bookId, sceneId } = state
  await illustrationProfiles(bookId)
  const mara = await p.createCodexEntry(bookId, 'Mara')
  await db.table('entities').update(sceneId, { planCharacterIds: [mara.id] })
  await writeCatalog(db, bookId, { labels: [], collections: [], wardrobes: [{ entryId: mara.id, looks: [{
    id: 'watch', name: 'Night watch', anchor: { scope: 'scene', sceneId }, references: [],
    changes: { clothes: 'Grey coat', pose: 'Standing' },
  }] }] })
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected network request'))
  const send = t.mock.fn(async (_, messages) => {
    const [rules, data] = messages[0].content.split('\n\nOpening data\n')
    assert.match(rules, /meaningful actions.*appearance changes/)
    assert.match(rules, /shot\.direction/)
    assert.match(rules, /shot\.focus.*physically present.*narration/)
    assert.doesNotMatch(rules, /at most one shot|give the first element a shot/)
    assert.doesNotMatch(messages[0].content, /Night watch|Grey coat|nai-diffusion/)
    const focus = JSON.parse(data).lore.find(item => item.title === 'Mara').alias
    const changes = [
      { kind: 'introduce', alias: 'room', loreType: 'place', title: 'Lantern room', description: 'Upstairs.' },
      { kind: 'situation', location: 'room', time: 'Dusk', present: ['player', focus] },
    ]
    return { raw: JSON.stringify({ schemaVersion: 2, elements: [
      { speaker: 'narrator', text: 'She arrives.', changes, shot: { focus, direction: 'Open door' } },
      { speaker: 'narrator', text: 'She starts work.', shot: { focus, direction: 'Low angle, scissors' },
        pose: 'Kneeling, cutting a red cord', expression: 'Frown' },
      { speaker: 'narrator', text: 'She rolls up her sleeves.', shot: { focus, direction: 'Rolled sleeves' } },
      { speaker: focus, text: 'A secret.', pose: 'Pointing', shot: { focus: 'player', direction: 'Window reflection' } },
      { speaker: 'narrator', text: 'The door closes.', changes: [{ kind: 'leave', target: focus }],
        shot: { focus, direction: 'Empty doorway' }, pose: 'Walking away' },
    ] }) }
  })
  const { saved } = await play(state, start, send)
  assert.equal(saved.story.turns[0].illustrationMode, undefined)
  assert.doesNotMatch(saved.story.opening.orderedMessages[0].content, /shot\.direction/)
  const turnId = saved.state.headTurnId
  await assert.rejects(prepareMoment(saved.state, turnId, 1), /unavailable/)
  let cursor = saved.state
  const drafts = []
  for (let index = 0; index < 5; index++) {
    if (index) cursor = (await advancePlay(cursor)).state
    drafts.push(await prepareMoment(cursor, turnId, index))
  }
  assert.deepEqual(drafts.map(draft => draft.prompt),
    ['open door', 'low angle, scissors', 'rolled sleeves', 'window reflection', 'empty doorway']
      .map(direction => 'game cg, lantern room, dusk, ' + direction))
  assert.equal(drafts[0].character, 'grey coat, standing')
  assert.equal(drafts[1].source, 'Mara · Scene-wide Studio Look · Night watch')
  assert.equal(reviewMoment(drafts[1]).spec.novelaiCharacters[0].positive, 'grey coat, frown, kneeling, cutting a red cord')
  assert.equal(drafts[2].character, drafts[0].character)
  assert.equal(drafts[3].character, '', 'A speaker cannot lend a pose to the listener')
  assert.equal(drafts[4].character, '', 'The focused character has left')
  assert.equal(send.mock.callCount(), 1)
  assert.equal(network.mock.callCount(), 0)
  assert.equal(await db.table('imageJobs').where('bookId').equals(bookId).count(), 0)
})

test('only explicit local narration can pose a listener during a remote call', async t => {
  const { prepareMoment } = await import('../src/features/visual-novel/media/moment.ts')
  const state = await fixture(t)
  const changes = [
    { kind: 'introduce', alias: 'guest', loreType: 'character', title: 'Ada', description: 'Guest', appearance: 'Red scarf' },
    { kind: 'enter', target: 'guest' },
    { kind: 'introduce', alias: 'caller', loreType: 'character', title: 'Caller', description: 'Offsite' },
    { kind: 'connect', target: 'caller', channel: 'radio' },
  ]
  const shot = { focus: 'guest', direction: 'Caller at the microphone' }
  const elements = [
    { speaker: 'caller', text: 'Listen.', changes, shot, pose: 'Waving', expression: 'Smiling' },
    { speaker: 'narrator', text: 'She listens.', shot, pose: 'Holding the radio' },
    { speaker: 'narrator', text: 'The signal fades.', pose: 'Waving', shot: { ...shot, focus: 'caller' } },
  ]
  const { saved } = await play(state, start, async () => ({ raw: JSON.stringify({ schemaVersion: 2, elements }) }))
  const latest = await advancePlay((await advancePlay(saved.state)).state)
  const draft = index => prepareMoment(latest.state, latest.state.headTurnId, index)
  const listener = await draft(0)
  assert.equal(listener.prompt, 'game cg')
  assert.equal(listener.character, 'red scarf')
  const narrated = await draft(1)
  assert.equal(narrated.prompt, 'game cg')
  assert.equal(narrated.character, 'red scarf, holding the radio')
  assert.equal((await draft(2)).character, '')
})

test('optional directions follow Book eligibility, yield to the story budget and leave automatic shots alone', async t => {
  let state = await fixture(t)
  const configure = await illustrationProfiles(state.bookId)
  const manual = /shot\.direction/
  async function step(expected, fits = () => true) {
    const { saved } = await play(state, state.headTurnId ? next : start, async (_, messages) => {
      const prompt = messages[0].content
      assert.equal(manual.test(prompt), expected === 'manual')
      assert.equal(prompt.includes('Give exactly one world element a shot'), expected === 'automatic')
      return { raw: JSON.stringify({ schemaVersion: 2, elements: [{ speaker: 'narrator', text: 'A bell rings.' }] }) }
    }, undefined, { fits })
    assert.equal(!!saved.story.turns.at(-1).elements[0].shot, expected === 'automatic')
    state = saved.state
  }
  configure(false, false)
  await step('plain')
  configure(true, false)
  await step('manual')
  await step('plain', messages => !manual.test(messages[0].content))
  configure(true, true)
  await step('automatic')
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
  await illustrationProfiles(state.bookId)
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
    assert.match(history[0].content, /For manual illustrations/)
    assert.match(history[0].content, /Return exactly one JSON object/)
    assert.deepEqual(JSON.parse(history.at(-1).content).currentSituation.present, ['player', 'ada'])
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
  assert.doesNotMatch(frame.orderedMessages[0].content, /For manual illustrations/)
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

function checkTurnSchema(messages) {
  const [system] = messages
  assert.equal(system.role, 'system')
  const lines = system.content.split('\n')
  const header = lines.findIndex(line => line.includes('mandatory JSON Schema'))
  assert.ok(header >= 0)
  assert.equal(messages.map(m => m.content).join('\n').split('"$schema"').length - 1, 1)
  const schema = JSON.parse(lines[header + 1])
  // Compare with an independent read of the on-disk schema, including all
  // definitions and the conditional inside playerResponse.
  const expected = JSON.parse(readFileSync(new URL('../docs/visual-novel-turn.schema.json', import.meta.url), 'utf8'))
  assert.deepEqual(expected.properties.schemaVersion.enum, [1, 2])
  assert.deepEqual(expected.if, { properties: { schemaVersion: { const: 1 } } })
  assert.deepEqual(expected.then, { not: { required: ['playerResponse'] } })
  delete expected.if
  delete expected.then
  expected.title = 'Visual Novel turn (v2)'
  expected.properties.schemaVersion = { const: 2 }
  assert.deepEqual(schema, expected)
  const { element, shot, connect } = schema.definitions
  assert.equal(element.additionalProperties, false)
  assert.equal(element.properties.changes.type, 'array')
  assert.equal(element.properties.shot.$ref, '#/definitions/shot')
  assert.equal(element.properties.focus, undefined)
  assert.equal(shot.additionalProperties, false)
  assert.deepEqual(shot.required, ['direction'])
  assert.equal(shot.properties.focus.$ref, '#/definitions/alias')
  assert.equal(shot.properties.pose, undefined)
  assert.equal(connect.additionalProperties, false)
  assert.equal(schema.properties.playerResponse.items.additionalProperties, false)
}

// Use the real profile, budget, history, parser and commit paths. Intercept
// only fetch, after the provider has serialized the complete POST body.
async function deepSeekScene(t) {
  const ai = await import('../src/shared/ai/ai-settings.ts')
  const { createSettingsProfile, saveSettingsProfile } = await import('../src/features/settings/settings-profiles.ts')
  const { liveGenerationSettings } = await import('../src/features/visual-novel/live/provider.ts')
  const original = ai.loadAiSettings()
  t.after(() => ai.saveAiSettings(original))
  ai.saveAiSettings({ ...ai.initialAiSettings, provider: 'deepseek', apiKey: 'fixture-key' })
  let state = await fixture(t)
  const { bookId } = state
  const refs = await p.getBookProfileSelections(bookId)
  const profile = createSettingsProfile('visualNovel', 'Station')
  const configure = contextLimit => saveSettingsProfile({ ...profile, visualNovel: {
    ...profile.visualNovel, textProvider: 'deepseek', textModel: 'deepseek-v4-flash', contextLimit, thinkingEffort: 'high',
  } })
  configure('16k')
  await p.saveBookProfileSelections(bookId, { ...refs, visualNovel: profile.id })
  const responses = []
  const transport = t.mock.method(globalThis, 'fetch', async () => {
    assert.ok(responses.length, 'unexpected provider request')
    const event = { choices: [{ delta: { content: responses.shift() }, finish_reason: 'stop' }] }
    return new Response('data: ' + JSON.stringify(event) + '\n\ndata: [DONE]\n\n')
  })
  async function send(action, response, recap) {
    const { approval } = await liveGenerationSettings(bookId)
    const before = transport.mock.callCount()
    if (recap) responses.push(recap)
    if (response) responses.push(response)
    const { saved } = await playLiveTurn(state, action, t.signal, approval)
    const calls = transport.mock.calls.slice(before)
    assert.equal(calls.length, recap ? 2 : 1)
    if (recap) {
      const summary = JSON.parse(calls[0].arguments[1].body)
      assert.equal(summary.response_format, undefined)
      assert.doesNotMatch(summary.messages[0].content, /\$schema/)
    }
    const [url, init] = calls.at(-1).arguments
    assert.equal(url, 'https://api.deepseek.com/chat/completions')
    assert.equal(init.method, 'POST')
    const body = JSON.parse(init.body)
    assert.equal(body.stream, true)
    assert.equal(body.model, 'deepseek-v4-flash')
    assert.equal(body.reasoning_effort, 'high')
    assert.deepEqual(body.thinking, { type: 'enabled' })
    assert.deepEqual(body.response_format, { type: 'json_object' })
    checkTurnSchema(body.messages)
    state = saved.state
    for (let i = 1; i < readingView(saved.story).turn.elementCount; i++) state = (await advancePlay(state)).state
    return body.messages
  }
  return { bookId, send, configure }
}

const reaction = (text, playerResponse) => JSON.stringify({ schemaVersion: 2, playerResponse, elements: [{ speaker: 'narrator', text }] })
const lastInput = messages => JSON.parse(messages.at(-1).content)

test('DeepSeek sends one schema across Start, Continue, Guide, Say, Do, combined replies and Regenerate', async t => {
  const { bookId, send } = await deepSeekScene(t)
  await db.table('entities').update(bookId, { title: 'Station at midnight' })
  const first = await send(start, opening)
  assert.deepEqual(first.map(m => m.role), ['system', 'user'])
  assert.deepEqual(lastInput(first).action, start)
  assert.match(first[0].content, /^Write one visual novel turn/)
  assert.doesNotMatch(first[0].content, /Automatic timing|manual illustrations/)
  const data = JSON.parse(first[0].content.split('\n\nOpening data\n').at(-1))
  assert.equal(data.book.overview, 'The station is deserted.')
  assert.equal(data.scene.title, 'Midnight')
  const continued = await send(next, second)
  assert.equal(continued.at(-2).content, opening, 'accepted v1 stays verbatim')
  assert.deepEqual(lastInput(continued).currentSituation, { location: null, present: ['player', 'ada'], remote: [] })
  const call = JSON.stringify({ schemaVersion: 2, elements: [
    { speaker: 'dispatcher', text: 'Platform five.', changes: [
      { kind: 'introduce', alias: 'dispatcher', loreType: 'character', title: 'Dispatcher', description: 'Offsite.' },
      { kind: 'connect', target: 'dispatcher', channel: 'radio' },
    ] },
  ] })
  const guide = await send({ kind: 'guide', direction: 'Guide once.' }, call)
  assert.deepEqual(lastInput(guide).action, next)
  assert.equal(lastInput(guide).direction, 'Guide once.')

  const say = { kind: 'say', text: 'wait' }
  const act = { kind: 'do', text: 'wave' }
  const speech = { speaker: 'player', text: 'Wait!' }
  const motion = { speaker: 'narrator', text: 'You wave.' }
  for (const [parts, lines] of [[[say], [speech]], [[act], [motion]], [[act, say], [motion, speech]], [[say, act], [speech, motion]]]) {
    const action = { kind: 'respond', parts }
    const reply = await send(action, reaction('A step.', lines))
    assert.deepEqual(lastInput(reply).action, action)
    assert.deepEqual(lastInput(reply).currentSituation.remote, [{ character: 'dispatcher', channel: 'radio' }])
    assert.doesNotMatch(JSON.stringify(reply), /Guide once\./)
    assert.equal(reply[0].content, first[0].content)
  }
  const retry = await send({ kind: 'regenerate' }, reaction('A pause.', [speech, motion]))
  assert.deepEqual(lastInput(retry).fixedResponse, [speech, motion])
  assert.deepEqual(lastInput(retry).action.parts, [say, act])
  assert.deepEqual(JSON.parse(retry.at(-3).content).action, { kind: 'respond' })
  assert.equal(retry.at(-2).content, reaction('A step.', [motion, speech]))
  assert.ok(!retry.some(m => m.content === reaction('A step.', [speech, motion])))
})

test('a changed profile and a new or reused recap keep the schema in the turn POST only', async t => {
  const { createSettingsProfile, saveSettingsProfile } = await import('../src/features/settings/settings-profiles.ts')
  const { bookId, send, configure } = await deepSeekScene(t)
  await send(start, reaction('Long opening. ' + 'x'.repeat(6000)))
  const recent = reaction('A door opens.')
  await send(next, recent)
  const style = createSettingsProfile('vnPrompt', 'Noir')
  saveSettingsProfile({ ...style, template: 'Noir for {{player}} in {{scene}}.' })
  await p.saveBookProfileSelections(bookId, { ...await p.getBookProfileSelections(bookId), vnPrompt: style.id })
  configure('5k')
  const compact = await send(next, reaction('A bell.'), JSON.stringify({ summary: 'The train stopped.', unresolved: [] }))
  assert.match(compact[0].content, /^Noir for John in Midnight\./)
  assert.match(compact[0].content, /Earlier exchanges.*\n.*The train stopped\./)
  assert.doesNotMatch(JSON.stringify(compact), /Long opening/)
  assert.equal(compact.at(-2).content, recent)
  const reused = await send(next, reaction('It is quiet.'))
  assert.deepEqual(reused.slice(0, compact.length), compact)
  configure('4096')
  await assert.rejects(send(next), /context budget/)
})

test('manual NovelAI and every automatic mode and frequency preserve the HTTP turn contract', async t => {
  const { bookId, send } = await deepSeekScene(t)
  const configure = await illustrationProfiles(bookId)
  const answer = reaction('The train stops.')
  const [manual] = await send(start, answer)
  assert.match(manual.content, /For manual illustrations/)
  assert.doesNotMatch(manual.content, /Automatic timing/)
  for (const mode of ['cinematic', 'turn', 'speaker', 'line']) {
    for (const frequency of ['first', 'all']) {
      configure(true, true, mode, frequency)
      const [system] = await send(next, answer)
      assert.match(system.content, /Automatic timing/)
      assert.doesNotMatch(system.content, /manual illustrations|Hold the picture until the visual focus changes/)
      assert.equal(/at most one shot|exactly one world element/.test(system.content), frequency === 'first')
      assert.equal(system.content.includes('Give every world element a shot'), mode === 'line' && frequency === 'all')
      assert.equal(system.content.includes('first in-room speaker'), mode === 'speaker')
    }
  }
})
