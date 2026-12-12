import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import { transpileSourceTree } from './transpile-source-tree.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'
import { assignBookTestProfiles } from './settings-profile-fixture.mjs'

const dom = new JSDOM('<html><body><div id="root"></div></body></html>', { url: 'https://arc.test/', pretendToBeVisual: true })
for (const key of ['window', 'document', 'HTMLElement', 'HTMLDialogElement', 'sessionStorage', 'localStorage', 'Event', 'CustomEvent']) globalThis[key] = dom.window[key]
dom.window.HTMLElement.prototype.scrollIntoView = function () {}
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const visualViewport = new dom.window.EventTarget()
visualViewport.height = 700
visualViewport.offsetTop = 0
Object.defineProperty(dom.window, 'visualViewport', { value: visualViewport })
Object.defineProperty(dom.window.HTMLElement.prototype, 'clientWidth', { get: () => 300 })
Object.defineProperty(dom.window.HTMLElement.prototype, 'clientHeight', { get: () => 300 })
dom.window.HTMLElement.prototype.setPointerCapture = function () {}
dom.window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
dom.window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
globalThis.ResizeObserver = class { constructor(callback) { this.callback = callback } observe() { this.callback() } disconnect() {} }
const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { act } = React
const directory = mkdtempSync(new URL('../node_modules/.arc-generation-ui-test-', import.meta.url))
transpileSourceTree(directory)
const moduleAt = (name) => import(pathToFileURL(`${directory}/${name}.mjs`))
writeFileSync(`${directory}/features/chat/chat-api.mjs`, `
export let calls = [];
let mode = 'tools';
let toolsPerRound = 1;
export let beforeReturn;
export function configure(next, callback, count = 1) { calls = []; mode = next; beforeReturn = callback; toolsPerRound = count; }
export function setMode(next) { mode = next; }
export async function streamChatCompletion(request, onChunk, signal) {
  calls.push(structuredClone(request));
  if (beforeReturn) await beforeReturn(calls.length, onChunk, signal);
  signal.throwIfAborted();
  if (mode === 'failed-thoughts') { onChunk({ thoughts: 'Planning the new scene' }); throw new Error('The provider hit its output token limit (length).'); }
  if (mode === 'failed-empty') throw new Error('The provider did not complete the response.');
  onChunk({ content: 'Round ' + calls.length });
  if (mode === 'brainstorm') { mode = 'complete'; return { toolCalls: [{ id: 'brainstorm-call', type: 'function', function: { name: 'present_brainstorm', arguments: JSON.stringify({ topic: 'The next scene', options: [{ title: 'Explore', description: 'Follow the river' }, { title: 'Wait', description: 'Watch the gate' }] }) } }] }; }
  if (mode === 'reads') return { toolCalls: [{ id: 'read-' + calls.length, type: 'function', function: { name: 'read_outline', arguments: '{}' } }] };
  if (mode === 'earlier-passages') return { toolCalls: [{ id: 'lookup', type: 'function', function: { name: 'search_passages', arguments: JSON.stringify({ query: 'brass key', before_current_scene: true }) } }] };
  return mode === 'complete' ? { toolCalls: [] } : { toolCalls: Array.from({ length: toolsPerRound }, (_, index) => ({ id: 'call-' + calls.length + '-' + index, type: 'function', function: { name: 'propose_note_create', arguments: JSON.stringify({ title: 'Draft ' + calls.length + '-' + index, content: 'Unapplied body' }) } })) };
}
`)
const p = await moduleAt('data/persistence')
const ai = await moduleAt('shared/ai/ai-settings')
const profiles = await moduleAt('features/settings/settings-profiles')
const chatService = await moduleAt('features/chat/chat-service')
const api = await moduleAt('features/chat/chat-api')
const { ChatView, ChatSidebar } = await moduleAt('features/chat/ChatFeature')
const { ChatResponseToast, ChatWorkspaceButton } = await moduleAt('features/chat/ChatActivity')
const { chatStatus, onResponseReady } = await moduleAt('features/chat/chat-activity')
const { normalizeChatRoundLimit, validateChatRoundLimit } = await moduleAt('features/chat/chat-round-limit')
after(async () => { (await p.database()).close(); dom.window.close(); rmSync(directory, { recursive: true, force: true }) })
const h = React.createElement
const button = text => [...document.querySelectorAll('button')].find(item => item.textContent.trim() === text)
async function click(text) { assert.ok(button(text), `Missing ${text}: ${document.body.textContent}`); await act(async () => button(text).click()) }
async function settle(predicate) { for (let i = 0; i < 500 && !predicate(); i++) await act(async () => new Promise(resolve => setTimeout(resolve, 10))); assert.ok(predicate(), document.body.textContent) }
const composer = () => document.querySelector('textarea[aria-label="Chat message"]')
async function typeDraft(text) {
  await settle(() => Boolean(composer()))
  const input = composer()
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(input, text)
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
}
async function send() {
  await typeDraft('Please help')
  await click('Send')
}
async function fixture(limit) {
  const settings = ai.copyAiSettings(ai.initialAiSettings)
  settings.provider = 'fake'; settings.mainModel = 'fake/test'; settings.mainModelContextLength = 100000
  ai.saveAiSettings(settings)
  const { book } = await p.createBook(settings, 'Round test')
  await assignBookTestProfiles({ persistence: p, ai, profiles }, book.id, settings)
  let chat = await chatService.createChat(book.id)
  chat = await chatService.updateChat(chat.id, { maxModelRounds: limit, modelContextLength: 100000 })
  return { book, chat }
}
function view(f) { return h(ChatView, { bookId: f.book.id, chatId: f.chat.id, bookPromptValues: { title: f.book.title }, onChatChange() {}, onToast(message) { if (!/^(Created|Applied|Approved|Regenerated|Renamed|Deleted|Updated)/.test(message)) throw new Error(message) } }) }

test('drafts follow the chat across books and remounts without changing chat order or saved previews', async t => {
  const first = await fixture(1)
  await chatService.createChatMessage(first.chat, 'assistant', 'Saved answer')
  const second = { book: first.book, chat: await chatService.createChat(first.book.id, 'Other conversation') }
  const differentBook = await fixture(1)
  const rows = () => [...document.querySelectorAll('.chat-sidebar-list .arc-resource-row__copy')]
  const titles = () => rows().map(row => row.querySelector('strong').textContent)
  const preview = () => document.querySelector('.chat-sidebar-list .selected .arc-resource-row__copy small')?.textContent ?? ''
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const open = async f => {
    await act(async () => root.render(h(React.Fragment, null, view(f),
      h(ChatSidebar, { bookId: f.book.id, activeChatId: f.chat.id, onOpen() {} }))))
    await settle(() => Boolean(composer()) && Boolean(preview()))
  }
  await open(first)
  const order = titles()
  assert.match(preview(), /Saved answer/)
  const firstText = 'Unsent opening\nwith another line'
  await typeDraft(firstText)
  await act(async () => {
    composer().focus()
    composer().setSelectionRange(2, 8)
    composer().dispatchEvent(new dom.window.KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }))
    composer().blur()
  })
  await settle(() => /Draft.*Unsent opening/s.test(preview()))
  assert.doesNotMatch(preview(), /Saved answer/)
  assert.deepEqual(titles(), order)
  assert.doesNotMatch(JSON.stringify(await chatService.getChat(first.chat.id)), /Unsent opening/)
  await open(second)
  assert.equal(composer().value, '')
  await typeDraft('Private second draft')
  await open(differentBook)
  assert.equal(composer().value, '')
  await act(async () => root.render(null))
  await open(first)
  assert.equal(composer().value, firstText)
  assert.ok(document.activeElement !== composer(), 'restoring a draft should not focus the textarea')
  assert.deepEqual([composer().selectionStart, composer().selectionEnd], [2, 8])
  assert.deepEqual(titles(), order)
  assert.match(preview(), /Draft.*Unsent opening/s)
  await typeDraft('')
  await settle(() => /Saved answer/.test(preview()))
  await open(second)
  assert.equal(composer().value, 'Private second draft')
  await open(first)
  assert.equal(composer().value, '')
  assert.match(JSON.stringify(localStorage), /Private second draft/)
  await act(async () => { await chatService.deleteChat(second.chat.id) })
  await settle(() => rows().length === 1)
  assert.doesNotMatch(JSON.stringify(localStorage), /Private second draft|Unsent opening/)
})

test('preflight failure keeps the original untrimmed draft and saves no message', async t => {
  const f = await fixture(1)
  api.configure('complete')
  const toasts = []
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(React.cloneElement(view(f), {
    onBeforeGeneration: async () => false, onToast: text => toasts.push(text),
  })))
  const text = '  Please help\n '
  await typeDraft(text)
  await click('Send')
  await settle(() => toasts.length > 0 && Boolean(button('Send')))
  assert.equal(composer().value, text)
  assert.equal(api.calls.length, 0)
  assert.equal((await chatService.listChatMessages(f.book.id, f.chat.id)).length, 0)
})

test('sending does not discard newer edits during preflight or leak them to later model rounds', async t => {
  const f = await fixture(2)
  const preflight = Promise.withResolvers()
  const stream = Promise.withResolvers()
  api.configure('reads', async count => {
    if (count === 1) await stream.promise
    else api.setMode('complete')
  })
  const root = createRoot(document.getElementById('root'))
  t.after(async () => {
    await act(async () => root.unmount())
    preflight.resolve(false)
    stream.resolve()
  })
  await act(async () => root.render(React.cloneElement(view(f), { onBeforeGeneration: () => preflight.promise })))
  await send()
  await typeDraft('Newer draft')
  await act(async () => { preflight.resolve(true) })
  await settle(() => api.calls.length === 1)
  assert.equal(composer().value, 'Newer draft')
  assert.ok(!composer().disabled && !composer().readOnly, 'the next draft remains editable while streaming')
  await typeDraft('Next unsent question')
  await act(async () => { stream.resolve() })
  await settle(() => api.calls.length === 2 && Boolean(button('Send')))
  assert.equal(composer().value, 'Next unsent question')
  assert.doesNotMatch(JSON.stringify(api.calls), /Newer draft|Next unsent question/)
  const messages = await chatService.listChatMessages(f.book.id, f.chat.id)
  assert.deepEqual(messages.filter(m => m.role === 'user').map(m => m.content), ['Please help'])
})

test('two live chats reconnect after editor navigation and can stop or finish independently', async t => {
  const first = await fixture(1)
  const otherChat = await chatService.createChat(first.book.id, 'Second chat')
  const second = { book: first.book, chat: await chatService.updateChat(otherChat.id, { maxModelRounds: 1, modelContextLength: 100000 }) }
  const status = f => chatStatus(f.book.id, f.chat.id)
  const stop = () => document.querySelector('button[aria-label="Stop chat generation"]')
  const streams = []
  api.configure('complete', (count, push, signal) => {
    const gate = Promise.withResolvers()
    streams.push({ push, signal, finish: gate.resolve })
    push({ content: count === 1 ? 'First reply' : 'Second reply' })
    return gate.promise
  })
  const ready = []
  t.after(onResponseReady(({ bookId, chatId, title }) => ready.push([bookId, chatId, title])))
  const root = createRoot(document.getElementById('root'))
  t.after(async () => {
    for (const stream of streams) stream.finish()
    await act(async () => root.unmount())
  })
  const open = async f => {
    await act(async () => root.render(view(f)))
    await settle(() => Boolean(composer()))
  }
  await open(first)
  await send()
  await settle(() => streams.length === 1)
  await open(second)
  await send()
  await settle(() => streams.length === 2)
  await act(async () => root.render(null))
  assert.equal(status(first), 'generating')
  assert.equal(status(second), 'generating')
  await act(async () => {
    streams[0].push({ content: ' from the editor' })
    streams[1].push({ content: ' while away. ' })
  })
  for (const [chat, expected, other] of [
    [first, 'First reply from the editor', 'Second reply'],
    [second, 'Second reply while away.', 'First reply'],
    [first, 'First reply from the editor', 'Second reply'],
  ]) {
    await open(chat)
    await settle(() => Boolean(stop()) && document.body.textContent.includes(expected))
    assert.ok(!document.body.textContent.includes(other), 'only this chat’s stream should be rendered')
    assert.equal(api.calls.length, 2, 'reopening a live chat must not resend a request')
  }
  await act(async () => stop().click())
  assert.equal(streams[0].signal.aborted, true)
  assert.equal(streams[1].signal.aborted, false)
  await act(async () => { streams[0].finish() })
  await settle(() => Boolean(button('Send')))
  assert.equal(status(second), 'generating')
  const opened = []
  await act(async () => root.render(h(React.Fragment, null,
    h('textarea', { id: 'editor' }),
    h(ChatWorkspaceButton, { bookId: first.book.id, world: false, focused: false, onOpen() {} }),
    h(ChatResponseToast, { bookId: first.book.id, onOpen: id => opened.push(id) }),
  )))
  const editor = document.querySelector('#editor')
  editor.focus()
  const dot = () => document.querySelector('.chat-activity-dot')?.dataset.status
  assert.equal(dot(), 'generating')
  await act(async () => { streams[1].finish() })
  await settle(() => status(second) === 'unread' && ready.length > 0)
  assert.deepEqual(ready, [[second.book.id, second.chat.id, second.chat.title]])
  await settle(() => Boolean(button('Open')) && dot() === 'unread')
  assert.ok(document.activeElement === editor, 'completion should not take focus')
  assert.match(document.querySelector('.arc-toast').textContent, /Response ready.*Second chat/)
  await click('Open')
  assert.deepEqual(opened, [second.chat.id])
  const firstHistory = await chatService.listChatMessages(first.book.id, first.chat.id)
  const secondHistory = await chatService.listChatMessages(second.book.id, second.chat.id)
  assert.equal(firstHistory.at(-1).status, 'stopped')
  assert.equal(firstHistory.at(-1).content, 'First reply from the editor')
  assert.equal(secondHistory.at(-1).status, 'complete')
  assert.match(secondHistory.at(-1).content, /^Second reply while away\./)
  await open(first)
  assert.equal(status(second), 'unread')
  await open(second)
  await settle(() => status(second) === undefined)
  assert.equal(api.calls.length, 2)
})

test('a background proposal waits for an explicit decision before another provider request', async t => {
  const f = await fixture(1)
  const gate = Promise.withResolvers()
  const ready = []
  t.after(onResponseReady(event => ready.push(event.chatId)))
  api.configure('tools', () => gate.promise)
  const root = createRoot(document.getElementById('root'))
  t.after(async () => {
    gate.resolve()
    await act(async () => root.unmount())
  })
  await act(async () => root.render(view(f)))
  await send()
  await settle(() => api.calls.length === 1)
  await act(async () => root.render(null))
  await act(async () => { gate.resolve() })
  await settle(() => chatStatus(f.book.id, f.chat.id) === 'approval')
  const history = await chatService.listChatMessages(f.book.id, f.chat.id)
  assert.equal(history.at(-1).status, 'waiting')
  assert.equal(history.at(-1).entityActions[0].status, 'proposed')
  await act(async () => root.render(view(f)))
  await settle(() => Boolean(button('Reject')))
  assert.equal(api.calls.length, 1)
  assert.equal(ready.length, 0)
  api.setMode('complete')
  await click('Reject')
  await settle(() => api.calls.length === 2 && Boolean(button('Send')))
  assert.equal(chatStatus(f.book.id, f.chat.id), undefined)
  assert.equal(ready.length, 0, 'a visible response should not send a background notification')
})

test('a continued passage search keeps the writing scene from the original request', async t => {
  const f = await fixture(1)
  const [first] = await p.listEntitiesByBook(f.book.id, 'scene')
  const second = await p.createStructuralEntity('scene', f.book.id, first.parentId, 'Handoff')
  const third = await p.createStructuralEntity('scene', f.book.id, first.parentId, 'Departure')
  await p.saveDocumentContent(first.id, 'A brass key lay on the desk.')
  await p.saveDocumentContent(second.id, 'The brass key was missing.')
  api.configure('reads')
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const render = sceneId => React.cloneElement(view(f), { currentSceneId: sceneId })
  await act(async () => root.render(render(second.id)))
  await send()
  await settle(() => Boolean(button('Continue')))
  await act(async () => root.render(render(third.id)))
  api.setMode('earlier-passages')
  await click('Continue')
  await settle(() => Boolean(document.querySelector('.chat-passage-results button')) && Boolean(button('Continue')))
  const saved = (await chatService.listChatMessages(f.book.id, f.chat.id)).at(-1)
  const result = JSON.parse(saved.toolExecutions[0].result)
  assert.deepEqual(result.results.map(item => item.sceneId), [first.id])
})

test('failed rounds keep their error in the answer after reload, including an empty second round', async t => {
  for (const mode of ['failed-thoughts', 'failed-empty']) {
    const f = await fixture(8)
    const toasts = []
    api.configure(mode === 'failed-empty' ? 'reads' : mode, count => {
      if (mode === 'failed-empty' && count === 2) api.setMode(mode)
    })
    let root = createRoot(document.getElementById('root'))
    t.after(async () => { if (root) await act(async () => root.unmount()) })
    const render = () => h(ChatView, { bookId: f.book.id, chatId: f.chat.id, bookPromptValues: { title: f.book.title }, onChatChange() {}, onToast: message => toasts.push(message) })
    await act(async () => root.render(render()))
    await send()
    await settle(() => toasts.length > 0 && Boolean(button('Send')) && !button('Send').disabled)
    const saved = await chatService.listChatMessages(f.book.id, f.chat.id)
    const failed = saved.at(-1)
    assert.equal(failed.status, 'failed')
    assert.equal(composer().value, '', 'a failed reply should not restore the submitted user message')
    assert.deepEqual(saved.filter(message => message.role === 'user').map(message => message.content), ['Please help'])
    assert.ok(api.calls.every(request => request.validateChatResponse === true), 'Every real chat round enables completion validation')
    assert.deepEqual(api.calls.map(request => request.diagnosticRound), mode === 'failed-empty' ? [1, 2] : [1])
    assert.equal(failed.generationError, toasts.at(-1))
    assert.equal(document.querySelector('[role="alert"].chat-generation-error')?.textContent, toasts.at(-1))
    if (mode === 'failed-empty') {
      assert.equal(saved.filter(message => message.role === 'assistant').length, 2)
      assert.equal(saved.at(-2).content, 'Round 1')
      assert.equal(saved.at(-2).status, 'complete')
    } else assert.equal(failed.thoughts, 'Planning the new scene')
    await act(async () => root.unmount())
    root = createRoot(document.getElementById('root'))
    await act(async () => root.render(render()))
    await settle(() => document.querySelector('[role="alert"].chat-generation-error')?.textContent === failed.generationError)
    assert.equal(document.querySelectorAll('.chat-answer-group').length, 1)
    await act(async () => root.unmount())
    root = null
  }
})

test('malformed stored limits resolve to eight; explicit invalid saves are rejected', () => {
  for (const value of [0, -1, 1.5, NaN, Infinity, '8', undefined, 33]) {
    assert.equal(normalizeChatRoundLimit(value), 8)
    assert.throws(() => validateChatRoundLimit(value), /whole number/)
  }
})

test('limits 1, 8 and 32 stop actual ChatView sends exactly at the configured model count', async () => {
  for (const limit of [1, 8, 32]) {
    const f = await fixture(limit)
    api.configure('reads', limit === 1 ? async () => { await chatService.updateChat(f.chat.id, { maxModelRounds: 32 }) } : undefined)
    const root = createRoot(document.getElementById('root'))
    try {
      await act(async () => root.render(view(f)))
      await send()
      await settle(() => Boolean(button('Continue')) && !button('Continue').disabled)
      assert.equal(api.calls.length, limit)
      const saved = await chatService.listChatMessages(f.book.id, f.chat.id)
      assert.equal(saved.at(-1).status, 'limited')
      assert.equal(saved.at(-1).continuation.maxRounds, limit)
      assert.equal(saved.at(-1).continuation.runtimeParts.filter(part => part.role === 'tool').length, limit)
      assert.equal(saved.filter(message => message.toolActivity?.length).length, limit)
    } finally { await act(async () => root.unmount()) }
  }
})

test('reload then approval auto-continues with saved results without recreating proposals', async () => {
  const f = await fixture(1)
  api.configure('tools')
  let root = createRoot(document.getElementById('root'))
  try {
    await act(async () => root.render(view(f)))
    await send()
    await settle(() => Boolean(button('Create')) && document.body.textContent.includes('Waiting for your approval'))
    const saved = await chatService.listChatMessages(f.book.id, f.chat.id)
    const last = saved.at(-1), proposal = last.entityActions[0]
    await chatService.saveChatProposalDraft(f.book.id, f.chat.id, last.id, 'entityActions', proposal.id, { newTitle: 'Writer edited title', content: 'Writer edited body' }, 0)
    await act(async () => root.unmount())
    root = createRoot(document.getElementById('root'))
    api.setMode('complete')
    await act(async () => root.render(view(f)))
    await settle(() => Boolean(button('Create')))
    await click('Create')
    await settle(() => api.calls.length === 2 && Boolean(button('Send')) && !document.body.textContent.includes('Waiting for your approval'))
    const after = await chatService.listChatMessages(f.book.id, f.chat.id)
    assert.equal(after.filter(message => message.entityActions?.length).length, 1)
    assert.equal(after.at(-1).status, 'complete')
    assert.equal(api.calls[1].messages.filter(message => message.role === 'tool').length, 1)
    assert.match(JSON.stringify(api.calls[1].messages), /Writer edited title/)
    assert.match(JSON.stringify(api.calls[1].messages), /proposed/)
    await assert.rejects(() => chatService.claimChatContinuation(f.book.id, f.chat.id, last.id), /no longer available/)
  } finally { await act(async () => root.unmount()) }
})


test('approval continuations preserve every earlier provider prefix byte-for-byte', async () => {
  const f = await fixture(8)
  api.configure('tools')
  const root = createRoot(document.getElementById('root'))
  try {
    await act(async () => root.render(view(f)))
    await send()
    await settle(() => api.calls.length === 1 && Boolean(button('Create')))

    await click('Create')
    await settle(() => api.calls.length === 2 && Boolean(button('Create')) && document.body.textContent.includes('Draft 2-0'))
    assert.deepEqual(api.calls[1].messages.slice(0, api.calls[0].messages.length), api.calls[0].messages)
    assert.deepEqual(api.calls[1].tools, api.calls[0].tools)

    api.setMode('complete')
    await click('Create')
    await settle(() => api.calls.length === 3 && Boolean(button('Send')) && !document.body.textContent.includes('Waiting for your approval'))
    assert.deepEqual(api.calls[2].messages.slice(0, api.calls[1].messages.length), api.calls[1].messages)
    assert.deepEqual(api.calls[2].tools, api.calls[1].tools)
    const rounds = (await chatService.listChatMessages(f.book.id, f.chat.id)).filter(message => message.role === 'assistant')
    assert.deepEqual(rounds.map(message => message.roundNumber), [1, 2, 3])
    await act(async () => new Promise(resolve => setTimeout(resolve, 50)))
  } finally { await act(async () => root.unmount()) }
})

test('several tools in one completion consume one round and all proposals survive', async () => {
  const f = await fixture(1)
  api.configure('tools', undefined, 2)
  const root = createRoot(document.getElementById('root'))
  try {
    await act(async () => root.render(view(f)))
    await send()
    await settle(() => document.querySelectorAll('.chat-entity-action').length === 2 && document.body.textContent.includes('Waiting for your approval'))
    const saved = (await chatService.listChatMessages(f.book.id, f.chat.id)).at(-1)
    assert.equal(api.calls.length, 1)
    assert.equal(saved.entityActions.length, 2)
    assert.equal(saved.toolExecutions.length, 2)
    assert.match(saved.toolExecutions[0].arguments, /Draft 1-0/)
    assert.match(saved.toolExecutions[0].result, /"ok":true/)
    assert.equal(saved.continuation.runtimeParts.filter(part => part.role === 'tool').length, 2)
    assert.equal(saved.status, 'waiting')
    assert.equal(api.calls.length, 1)
  } finally { await act(async () => root.unmount()) }
})

test('tool rounds remain one stable answer with one toolbar during generation and after reload', async t => {
  const errors = [], originalError = console.error
  t.mock.method(console, 'error', (...args) => { errors.push(args.join(' ')); originalError(...args) })
  const f = await fixture(8)
  api.configure('reads', count => { if (count === 2) api.setMode('complete') })
  let root = createRoot(document.getElementById('root'))
  const body = text => [...document.querySelectorAll('.chat-assistant-body')].find(element => element.textContent === text)
  const assertFullAnswer = () => {
    const first = body('Round 1'), second = body('Round 2')
    assert.ok(first && second, 'Both rounds are rendered as answer prose')
    assert.equal(document.querySelectorAll('.chat-answer-group').length, 1)
    assert.equal(document.querySelectorAll('.chat-answer-group .chat-answer-tools').length, 1)
    assert.equal(document.querySelectorAll('.chat-answer-activity').length, 0, 'There is no separate activity drawer')
    assert.equal(document.querySelectorAll('.chat-answer-round').length, 2)
    assert.equal(document.querySelectorAll('.chat-tool-execution').length, 1)
    const tool = document.querySelector('.chat-tool-execution')
    assert.match(tool.textContent, /read_outlineSucceeded/)
    assert.match(tool.querySelector('pre').textContent, /{}/)
    assert.match(tool.querySelectorAll('pre')[1].textContent, /"ok": true/)
  }
  try {
    await act(async () => root.render(view(f)))
    await send()
    await settle(() => api.calls.length === 2 && Boolean(button('Send')) && !button('Send').disabled && Boolean(body('Round 2')))
    const first = body('Round 1')
    assertFullAnswer()
    assert.equal(first.isConnected, true, 'New rounds do not replace or move earlier rendered prose')
    await act(async () => root.unmount())
    root = createRoot(document.getElementById('root'))
    await act(async () => root.render(view(f)))
    await settle(() => Boolean(body('Round 2')))
    assertFullAnswer()
    assert.ok(!errors.some(message => /same key/.test(message)))
  } finally {
    await act(async () => root.unmount())
  }
})

test('new chats snapshot selected text-role rounds while saved and legacy chats remain predictable', async () => {
  const config = ai.copyAiSettings(ai.initialAiSettings)
  config.chatMaxModelRounds = 3
  ai.saveAiSettings(config)
  const { book } = await p.createBook(config, 'Default limit book')
  const selections = await assignBookTestProfiles({ persistence: p, ai, profiles }, book.id, config)
  const selected = profiles.loadSettingsProfiles().profiles.find(profile => profile.id === selections.text)
  const first = await chatService.createChat(book.id)
  assert.equal(first.maxModelRounds, 3)
  config.chatMaxModelRounds = 9; ai.saveAiSettings(config)
  assert.equal((await chatService.createChat(book.id)).maxModelRounds, 3)
  profiles.saveSettingsProfile({ ...selected, settings: { ...selected.settings, chatMaxModelRounds: 9 } })
  assert.equal((await chatService.createChat(book.id)).maxModelRounds, 9)
  assert.equal((await chatService.getChat(first.id)).maxModelRounds, 3)
  await p.putEntity({ ...first, maxModelRounds: undefined })
  assert.equal((await chatService.getChat(first.id)).maxModelRounds, 8)
  await assert.rejects(() => chatService.updateChat(first.id, { maxModelRounds: 1.5 }), /whole number/)
  ai.saveAiSettings(ai.initialAiSettings)
})


test('brainstorm selection and saved edits cause no request; explicit submission uses chosen values once', async () => {
  const f = await fixture(8)
  api.configure('brainstorm')
  const root = createRoot(document.getElementById('root'))
  try {
    await act(async () => root.render(view(f)))
    await send()
    await settle(() => Boolean(button('Send selection')) && Boolean(button('Send')))
    assert.equal(api.calls.length, 1)
    await act(async () => document.querySelector('.chat-brainstorm input[type=checkbox]').click())
    await settle(() => !button('Generate more').disabled)
    const input = document.querySelector('textarea[aria-label="Your own brainstorm option"]')
    await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(input, 'Also look for footprints'); input.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    await click('Save option edits')
    await settle(() => !button('Generate more').disabled)
    assert.equal(api.calls.length, 1)
    let history = await chatService.listChatMessages(f.book.id, f.chat.id)
    const card = history.find(message => message.brainstorms?.length).brainstorms[0]
    assert.equal(card.selectedIds.length, 1)
    assert.equal(card.customOption, 'Also look for footprints')
    await click('Send selection')
    await settle(() => api.calls.length === 2 && Boolean(button('Send')))
    history = await chatService.listChatMessages(f.book.id, f.chat.id)
    assert.equal(history.filter(message => message.role === 'user').length, 2)
    assert.match(history.filter(message => message.role === 'user').at(-1).content, /Explore\nFollow the river/)
    assert.match(history.filter(message => message.role === 'user').at(-1).content, /Also look for footprints/)
    assert.doesNotMatch(history.filter(message => message.role === 'user').at(-1).content, /Watch the gate/)
    await settle(() => !button('Generate more').disabled)
    await click('Generate more')
    await settle(() => api.calls.length === 3 && Boolean(button('Send')))
    assert.equal(document.querySelectorAll('.chat-brainstorm-options article').length, 2)
  } finally { await act(async () => root.unmount()) }
})

test('actual chat sends capture ordered skill content once across rounds and refresh it on the next send', async () => {
  const f = await fixture(8)
  const skills = await moduleAt('features/chat/chat-skills')
  const note = await skills.copyStarterChatSkill(f.book.id, 'copy')
  await p.saveDocumentContent(note.id, 'Captured skill sentinel')
  f.chat = await chatService.updateChat(f.chat.id, { skillNoteIds: [note.id], contextProfile: { ...f.chat.contextProfile, noteIds: [note.id] } })
  api.configure('reads', async count => { if (count === 1) await p.saveDocumentContent(note.id, 'Next request sentinel'); if (count === 2) api.setMode('complete') })
  const root = createRoot(document.getElementById('root'))
  try {
    await act(async () => root.render(view(f)))
    await send()
    await settle(() => api.calls.length === 2 && Boolean(button('Send')))
    for (const request of api.calls) {
      assert.equal(JSON.stringify(request.messages).split('Captured skill sentinel').length - 1, 1)
      assert.doesNotMatch(JSON.stringify(request.messages), /Next request sentinel/)
    }
    await send()
    await settle(() => api.calls.length === 3 && Boolean(button('Send')))
    assert.match(JSON.stringify(api.calls[2].messages), /Next request sentinel/)
    assert.doesNotMatch(JSON.stringify(api.calls[2].messages), /Captured skill sentinel/)
  } finally { await act(async () => root.unmount()) }
})

const thinkingEffortSelect = () => document.querySelector('.chat-thinking-settings select')
async function chooseThinkingEffort(value) {
  const select = thinkingEffortSelect()
  assert.ok(select)
  await act(async () => { select.value = value; select.dispatchEvent(new dom.window.Event('change', { bubbles: true })) })
  await settle(() => thinkingEffortSelect()?.value === value)
}

test('chat effort controls persist across reloads, retain the choice when disabled, and apply to sends and regeneration', async () => {
  const f = await fixture(8)
  api.configure('complete')
  let root = createRoot(document.getElementById('root'))
  try {
    await act(async () => root.render(view(f)))
    await settle(() => Boolean(thinkingEffortSelect()))
    assert.equal(thinkingEffortSelect().disabled, true)
    await act(async () => document.querySelector('.chat-thinking-enabled input').click())
    await settle(() => !thinkingEffortSelect().disabled)
    await chooseThinkingEffort('high')
    assert.equal((await chatService.getChat(f.chat.id)).thinkingEffort, 'high')
    await act(async () => root.unmount())
    root = createRoot(document.getElementById('root'))
    await act(async () => root.render(view(f)))
    await settle(() => thinkingEffortSelect()?.value === 'high')
    await send()
    await settle(() => api.calls.length === 1 && Boolean(button('Send')))
    assert.equal(api.calls[0].thinkingEffort, 'high')
    assert.equal(api.calls[0].thinking, true)
    await chooseThinkingEffort('low')
    const regenerate = document.querySelector('button[aria-label="Regenerate answer"]')
    assert.ok(regenerate)
    await act(async () => regenerate.click())
    await settle(() => api.calls.length === 2 && Boolean(button('Send')))
    assert.equal(api.calls[1].thinkingEffort, 'low')
    await act(async () => document.querySelector('.chat-thinking-enabled input').click())
    await settle(() => thinkingEffortSelect().disabled)
    assert.equal((await chatService.getChat(f.chat.id)).thinkingEffort, 'low')
    await send()
    await settle(() => api.calls.length === 3 && Boolean(button('Send')))
    assert.equal(api.calls[2].thinking, false)
  } finally { await act(async () => root.unmount()) }
})

test('a response snapshots effort across tool rounds; Continue uses the updated chat setting', async () => {
  const f = await fixture(2)
  f.chat = await chatService.updateChat(f.chat.id, { thinking: true, thinkingEffort: 'high' })
  api.configure('reads', async count => {
    if (count !== 1) return
    const select = thinkingEffortSelect()
    assert.ok(select)
    select.value = 'low'
    select.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
    for (let i = 0; i < 100 && (await chatService.getChat(f.chat.id)).thinkingEffort !== 'low'; i++) {
      await new Promise(resolve => setTimeout(resolve, 10))
    }
  })
  const root = createRoot(document.getElementById('root'))
  try {
    await act(async () => root.render(view(f)))
    await send()
    await settle(() => Boolean(button('Continue')) && !button('Continue').disabled)
    assert.deepEqual(api.calls.map(request => request.thinkingEffort), ['high', 'high'])
    assert.equal((await chatService.getChat(f.chat.id)).thinkingEffort, 'low')
    api.setMode('complete')
    await click('Continue')
    await settle(() => api.calls.length === 3 && Boolean(button('Send')))
    assert.equal(api.calls[2].thinkingEffort, 'low')
    await act(async () => new Promise(resolve => setTimeout(resolve, 50)))
  } finally { await act(async () => root.unmount()) }
})
