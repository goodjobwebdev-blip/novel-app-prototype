import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import { transpileSourceTree } from './transpile-source-tree.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'
import { assignBookTestProfiles } from './settings-profile-fixture.mjs'

const dom = new JSDOM('<html><body><div id="root"></div></body></html>', { url: 'https://arc.test/', pretendToBeVisual: true })
after(() => dom.window.close())
for (const key of ['window', 'document', 'Node', 'NodeFilter', 'Text', 'HTMLElement', 'HTMLDialogElement', 'sessionStorage', 'localStorage', 'Event', 'CustomEvent']) globalThis[key] = dom.window[key]
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window)
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window)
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
after(() => rmSync(directory, { recursive: true, force: true }))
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
after(async () => { (await p.database()).close() })
const ai = await moduleAt('shared/ai/ai-settings')
const profiles = await moduleAt('features/settings/settings-profiles')
const chatService = await moduleAt('features/chat/chat-service')
const api = await moduleAt('features/chat/chat-api')
const { ChatView, ChatSidebar } = await moduleAt('features/chat/ChatFeature')
const { ChatResponseToast, ChatWorkspaceButton } = await moduleAt('features/chat/ChatActivity')
const { chatStatus, onResponseReady } = await moduleAt('features/chat/chat-activity')
const { normalizeChatRoundLimit, validateChatRoundLimit } = await moduleAt('features/chat/chat-round-limit')
const h = React.createElement
const button = text => [...document.querySelectorAll('button')].find(item => item.getAttribute('aria-label') === text || item.textContent.trim() === text)
async function click(text) { assert.ok(button(text), `Missing ${text}: ${document.body.textContent}`); await act(async () => button(text).click()) }
async function settle(predicate) { for (let i = 0; i < 500 && !predicate(); i++) await act(async () => new Promise(resolve => setTimeout(resolve, 10))); assert.ok(predicate(), document.body.textContent) }
const composer = () => document.querySelector('textarea[aria-label="Chat message"]')
async function typeValue(input, text) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, text)
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
}
async function typeDraft(text) {
  await settle(() => Boolean(composer()))
  await typeValue(composer(), text)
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

for (const scope of ['book', 'world']) {
  test(scope + ' chat saves a complete Markdown reply once, keeping the draft and reading position', async t => {
    api.configure('complete')
    const { createWorld } = await moduleAt('features/worlds/world-service')
    const owner = scope === 'world' ? await createWorld('Reply notes') : (await fixture(1)).book
    const chat = await chatService.createChat(owner.id, 'Travel plans')
    await chatService.createChatMessage(chat, 'user', 'Where next?')
    const opening = '## The crossing\n\n- **Dawn**\n- Pack supplies'
    const closing = '| Time | Place |\n| --- | --- |\n| Noon | Bridge |'
    const first = await chatService.createChatMessage(chat, 'assistant', opening, {
      responseId: 'trip', roundNumber: 1, thoughts: 'Private reasoning',
      toolExecutions: [{ callId: 'lookup', name: 'read_outline', arguments: '{}', ok: true, result: 'Private lookup' }],
    })
    await chatService.createChatMessage(chat, 'assistant', closing, { responseId: 'trip', roundNumber: 2 })
    await chatService.createChatMessage(chat, 'user', 'What else?')
    await chatService.createChatMessage(chat, 'assistant', 'A different answer.', { responseId: 'later' })
    const opened = [], scrolls = []
    const renderChat = extra => React.cloneElement(view({ book: owner, chat }), {
      onOpenNote: id => opened.push(id), ...extra,
    })
    const toast = () => [...document.querySelectorAll('.arc-toast')].find(item => item.querySelector('strong')?.textContent === 'Saved to Notes')
    t.mock.method(dom.window.HTMLElement.prototype, 'scrollIntoView', function () { scrolls.push(this.dataset.messageId ?? 'other') })
    const root = createRoot(document.getElementById('root'))
    t.after(async () => { await act(async () => root.unmount()) })
    await act(async () => root.render(renderChat()))
    await typeDraft('My next question')
    await settle(() => document.querySelectorAll('.chat-answer-tools').length === 2)
    const row = document.querySelector('.chat-answer-tools')
    const save = row.querySelector('button[aria-label="Save to Notes"]')
    assert.ok(save && save.previousElementSibling?.getAttribute('aria-label') === 'Copy answer')
    await act(async () => new Promise(resolve => requestAnimationFrame(resolve)))
    scrolls.length = 0
    const timer = t.mock.method(window, 'setTimeout')
    await act(async () => { save.click(); save.click(); save.click() })
    await settle(() => Boolean(toast()) && Boolean(row.querySelector('[aria-label="Saved to Notes"]')))
    const expiry = timer.mock.calls.filter(call => call.arguments[1] === 3000)
    assert.ok(expiry.length, 'The toast expires after three seconds')
    const notes = await p.listEntitiesByBook(owner.id, 'note')
    assert.equal(notes.length, 1)
    const [note] = notes
    assert.equal(note.bookId, owner.id)
    if (scope === 'world') assert.equal(note.worldId, owner.id)
    assert.equal(note.title, 'The crossing')
    assert.equal(note.content, opening + '\n\n' + closing)
    assert.equal(note.sourceChat?.chatId, chat.id)
    assert.equal(note.sourceChat?.messageId, first.id)
    assert.equal(api.calls.length, 0)
    assert.equal(composer().value, 'My next question')
    assert.deepEqual(opened, [])
    assert.deepEqual(scrolls, [])
    if (scope === 'world') {
      await act(async () => { for (const call of expiry) call.arguments[0]() })
      assert.ok(!toast())
      assert.ok(row.querySelector('[aria-label="Save to Notes"]'))
      assert.deepEqual(opened, [])
      return
    }
    const open = toast().querySelector('button.arc-toast__action')
    assert.equal(open?.textContent, 'Open')
    await act(async () => open.click())
    assert.deepEqual(opened, [note.id])
  })
}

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

test('another tab advancing history during preflight keeps the unsent draft and makes no request', async t => {
  const f = await fixture(1)
  api.configure('complete')
  const toasts = []
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(React.cloneElement(view(f), {
    onBeforeGeneration: async () => {
      await chatService.createChatMessage(f.chat, 'user', 'From another tab')
      return true
    },
    onToast: text => toasts.push(text),
  })))
  await send()
  await settle(() => toasts.some(message => /history changed/i.test(message)) && Boolean(button('Send')))
  assert.equal(composer().value, 'Please help')
  assert.equal(api.calls.length, 0)
  assert.deepEqual((await chatService.listChatMessages(f.book.id, f.chat.id)).map(row => row.content), ['From another tab'])
})

for (const interrupted of [false, true]) {
  test('a ' + (interrupted ? 'failed' : 'completed') + ' stream cannot append to or mark another tab’s reply', async t => {
    const f = await fixture(1)
    const toasts = []
    api.configure('complete', async (_, push) => {
      push({ content: 'Shared text' })
      await chatService.createChatMessage(f.chat, 'user', 'From another tab')
      await chatService.createChatMessage(f.chat, 'assistant', 'Shared text', { responseId: 'other', roundNumber: 1 })
      if (interrupted) throw new Error('Interrupted stream')
    })
    const root = createRoot(document.getElementById('root'))
    t.after(async () => { await act(async () => root.unmount()) })
    await act(async () => root.render(React.cloneElement(view(f), { onToast: text => toasts.push(text) })))
    await send()
    await settle(() => toasts.length > 0 && Boolean(button('Send')) && !button('Send').disabled)
    assert.equal(api.calls.length, 1)
    const rows = await chatService.listChatMessages(f.book.id, f.chat.id)
    assert.deepEqual(rows.map(row => row.content), ['Please help', 'From another tab', 'Shared text'])
    assert.equal(rows.at(-1).responseId, 'other')
    assert.equal(rows.at(-1).status, 'complete')
    assert.equal((await chatService.getChat(f.chat.id)).lastMessagePreview, 'Shared text')
  })
}

test('a failed save during Send keeps the next draft editable, copyable and retryable', async t => {
  const f = await fixture(1)
  const { draftKey, readDraft, setDraftPassage } = await moduleAt('features/chat/chat-drafts')
  const key = draftKey(f.book.id, f.chat.id)
  setDraftPassage(key, { bookId: f.book.id, sceneId: 'original', text: 'The tide turned.', wordCount: 3 })
  const gate = Promise.withResolvers()
  api.configure('complete')
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { gate.resolve(false); await act(async () => root.unmount()) })
  await act(async () => root.render(React.cloneElement(view(f), { onBeforeGeneration: () => gate.promise })))
  await send()
  const original = window.Storage.prototype.setItem
  let full = true
  t.mock.method(window.Storage.prototype, 'setItem', function (name, value) {
    if (full && this === localStorage && name === key) throw new DOMException('Full', 'QuotaExceededError')
    original.call(this, name, value)
  })
  await click('Expand Chat message')
  await typeValue(document.querySelector('textarea[aria-label="Expanded Chat message"]'), 'Next question')
  assert.match(document.querySelector('.expandable-text-dialog').textContent, /Only in this tab/)
  assert.equal(JSON.parse(localStorage.getItem(key)).text, 'Please help')
  await act(async () => { gate.resolve(true) })
  await settle(() => api.calls.length === 1 && Boolean(button('Send')))
  await click('Close expanded editor')
  assert.equal(localStorage.getItem(key), null)
  assert.equal(readDraft(key).discussion, undefined)
  assert.equal(composer().value, 'Next question')
  const revision = readDraft(key).revision
  const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  t.after(() => {
    if (previous) Object.defineProperty(navigator, 'clipboard', previous)
    else delete navigator.clipboard
  })
  let copied
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { async writeText(text) { copied = text } } })
  const recovery = () => document.querySelector('.chat-draft-recovery')
  await act(async () => recovery().querySelector('button').click())
  assert.equal(copied, 'Next question')
  await click('Retry')
  assert.ok(recovery())
  full = false
  await click('Retry')
  assert.ok(!recovery())
  assert.equal(JSON.parse(localStorage.getItem(key)).revision, revision)
  assert.equal(api.calls.length, 1)
  assert.doesNotMatch(JSON.stringify(api.calls), /Next question/)
})

test('sending does not discard newer edits during preflight or leak them to later model rounds', async t => {
  const f = await fixture(2)
  const { draftKey, readDraft, setDraftPassage } = await moduleAt('features/chat/chat-drafts')
  const key = draftKey(f.book.id, f.chat.id)
  setDraftPassage(key, { bookId: f.book.id, sceneId: 'original', text: 'Once in the snow.', wordCount: 4 })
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
  assert.equal(readDraft(key).discussion, undefined)
  assert.match(JSON.stringify(api.calls[0].messages), /Once in the snow/)
  assert.ok(!composer().disabled && !composer().readOnly, 'the next draft remains editable while streaming')
  await typeDraft('Next unsent question')
  await act(async () => { stream.resolve() })
  await settle(() => api.calls.length === 2 && Boolean(button('Send')))
  assert.equal(composer().value, 'Next unsent question')
  assert.doesNotMatch(JSON.stringify(api.calls), /Newer draft|Next unsent question/)
  const messages = await chatService.listChatMessages(f.book.id, f.chat.id)
  assert.deepEqual(messages.filter(m => m.role === 'user').map(m => m.content), ['Please help'])
  await click('Send')
  await settle(() => api.calls.length === 3 && button('Send'))
  assert.doesNotMatch(JSON.stringify(api.calls[2].messages), /Once in the snow/)
})

test('a chat reopened during regeneration receives the newly committed branch', async t => {
  const f = await fixture(1)
  await chatService.createChatMessage(f.chat, 'user', 'Continue?')
  await chatService.createChatMessage(f.chat, 'assistant', 'Original ending')
  const gate = Promise.withResolvers()
  api.configure('complete', () => gate.promise)
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { gate.resolve(); await act(async () => root.unmount()) })
  await act(async () => root.render(view(f)))
  await settle(() => Boolean(button('Regenerate answer')))
  await click('Regenerate answer')
  await settle(() => api.calls.length === 1)
  await act(async () => root.render(null))
  await act(async () => root.render(view(f)))
  await settle(() => document.querySelector('.chat-assistant-body')?.textContent === 'Original ending')
  await act(async () => { gate.resolve() })
  await settle(() => Boolean(button('Browse reply versions')) && Boolean(button('Send')))
  assert.equal(document.querySelector('.chat-assistant-body').textContent, 'Round 1')
  assert.equal(document.querySelectorAll('.chat-answer-group').length, 1)
  assert.equal(api.calls.length, 1)
})

test('reply switching protects inline edits and cannot send a draft to the incoming branch', async t => {
  const f = await fixture(1)
  const { commitRegeneration } = await moduleAt('features/chat/chat-versions')
  const prompt = await chatService.createChatMessage(f.chat, 'user', 'Where?')
  const original = await chatService.createChatMessage(f.chat, 'assistant', 'By the river.')
  const alternate = chatService.prepareChatMessage(f.chat, 'assistant', 'At the mill.')
  await commitRegeneration(f.chat, [prompt, original], original.id, [alternate])
  const warnings = []
  api.configure('complete')
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(React.cloneElement(view(f), { onToast: text => warnings.push(text) })))
  await settle(() => Boolean(button('Previous version')))
  await typeDraft('An unsent follow-up')
  await click('Edit answer')
  const edit = () => document.querySelector('textarea[aria-label="Edit chat message"]')
  await typeValue(edit(), 'An unfinished edit')
  assert.ok(button('Previous version').disabled && button('Browse reply versions').disabled)
  await click('Send')
  assert.equal(edit()?.value, 'An unfinished edit')
  assert.match(warnings.at(-1), /message edit/)
  const cancel = [...document.querySelectorAll('.chat-inline-edit button')].find(item => item.textContent.trim() === 'Cancel')
  assert.ok(cancel)
  await act(async () => cancel.click())
  await settle(() => !edit() && !button('Previous version').disabled)
  await act(async () => {
    button('Previous version').click()
    button('Send').click()
  })
  await settle(() => document.querySelector('.chat-assistant-body')?.textContent === original.content)
  assert.match(warnings.at(-1), /reply version/)
  assert.equal(composer().value, 'An unsent follow-up')
  assert.equal(api.calls.length, 0)
  assert.deepEqual((await chatService.listChatMessages(f.book.id, f.chat.id)).map(row => row.id), [prompt.id, original.id])
})

test('reply versions preserve later turns and restore citations without sending another request', async t => {
  const f = await fixture(4)
  const [scene] = await p.listEntitiesByBook(f.book.id, 'scene')
  const quote = 'A brass key opened the gate.'
  const citation = { bookId: f.book.id, sceneId: scene.id, sceneTitle: scene.title, href: 'arc-passage:key', quote, from: 0, to: quote.length }
  await chatService.createChatMessage(f.chat, 'user', 'How did she get inside?')
  await chatService.createChatMessage(f.chat, 'assistant', 'Original answer', {
    responseId: 'original', toolExecutions: [{ callId: 'lookup', name: 'search_passages', arguments: '{}',
      result: JSON.stringify({ ok: true, results: [citation] }), ok: true }],
  })
  await chatService.createChatMessage(f.chat, 'assistant', 'She used the key.', { responseId: 'original' })
  await chatService.createChatMessage(f.chat, 'user', 'Original follow-up')
  await chatService.createChatMessage(f.chat, 'assistant', 'Original continuation')
  const history = async () => (await chatService.listChatMessages(f.book.id, f.chat.id)).map(message => message.content)
  const original = await history()
  const answers = () => [...document.querySelectorAll('.chat-answer-group .chat-assistant-body')].map(el => el.textContent)
  const version = () => button('Browse reply versions')?.textContent.trim()
  const ready = count => Boolean(button('Send')) && version() === count && !button('Browse reply versions').disabled
  const passage = () => document.querySelector('.chat-passage-results button')?.textContent
  api.configure('complete')
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(view(f)))
  await settle(() => passage()?.includes(quote))
  assert.ok(!version())
  for (const n of [1, 2]) {
    await click('Regenerate answer')
    await settle(() => ready((n + 1) + ' / ' + (n + 1)))
    assert.equal(api.calls.length, n)
    assert.deepEqual(answers(), ['Round ' + n])
    assert.ok(!passage())
    const request = api.calls[n - 1].messages
    assert.equal(request.at(-1).content, original[0])
    assert.ok(!request.some(m => m.role === 'tool' || original.slice(1).includes(m.content)))
  }
  await click('Previous version')
  await settle(() => ready('2 / 3'))
  assert.deepEqual(answers(), ['Round 1'])
  await typeDraft('Alternative follow-up')
  await click('Send')
  await settle(() => api.calls.length === 3 && button('Send') && answers().includes('Round 3'))
  assert.deepEqual(api.calls[2].messages.slice(-3).map(m => m.content), [original[0], 'Round 1', 'Alternative follow-up'])
  assert.doesNotMatch(JSON.stringify(api.calls[2].messages), /Original continuation|Original follow-up|Round 2|brass key opened/)
  const alternative = await history()
  await click('Next version')
  await settle(() => ready('3 / 3'))
  assert.deepEqual(answers(), ['Round 2'])
  await click('Browse reply versions')
  const sheet = () => document.querySelector('dialog[open][aria-label="Reply versions"]')
  await settle(() => Boolean(sheet()))
  assert.ok(sheet().textContent.includes(f.chat.model))
  assert.equal(sheet().querySelectorAll('time[datetime]').length, 3)
  assert.equal(button('Use version 3').getAttribute('aria-pressed'), 'true')
  for (const preview of ['Original answer', 'Round 1', 'Round 2']) assert.ok(sheet().textContent.includes(preview))
  await click('Use version 1')
  await settle(() => !sheet() && ready('1 / 3') && passage()?.includes(quote))
  assert.deepEqual(await history(), original)
  assert.equal(document.querySelectorAll('.chat-tool-execution').length, 1)
  await act(async () => {
    const article = document.querySelector('.chat-answer-group')
    for (const [type, x] of [['touchstart', 160], ['touchend', 70]]) {
      const touch = new dom.window.Event(type, { bubbles: true })
      const point = { identifier: 1, clientX: x, clientY: 100 }
      Object.assign(touch, { touches: type === 'touchstart' ? [point] : [], changedTouches: [point] })
      article.dispatchEvent(touch)
    }
  })
  await settle(() => ready('2 / 3'))
  assert.deepEqual(await history(), alternative)
  await act(async () => root.render(null))
  await act(async () => root.render(view(f)))
  await settle(() => ready('2 / 3'))
  assert.deepEqual(answers(), ['Round 1', 'Round 3'])
  assert.ok(!passage())
  assert.equal(api.calls.length, 3)
  await send()
  await settle(() => api.calls.length === 4 && button('Send'))
  assert.deepEqual(api.calls.at(-1).messages.slice(-5).map(m => m.content), [...alternative, 'Please help'])
})

test('a provider failure after a tool round keeps the previous answer and its entire discussion', async t => {
  const f = await fixture(4)
  const original = ['Initial prompt', 'Keep this answer', 'Later question', 'Later answer']
  for (const [i, text] of original.entries()) await chatService.createChatMessage(f.chat, i % 2 ? 'assistant' : 'user', text)
  const toasts = []
  api.configure('reads', count => { if (count === 2) api.setMode('failed-empty') })
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const render = () => React.cloneElement(view(f), { onToast: text => toasts.push(text) })
  await act(async () => root.render(render()))
  await settle(() => Boolean(button('Regenerate answer')))
  await click('Regenerate answer')
  await settle(() => toasts.length && button('Send') && document.querySelectorAll('.chat-answer-group').length === 2)
  assert.equal(api.calls.length, 2)
  assert.deepEqual((await chatService.listChatMessages(f.book.id, f.chat.id)).map(m => m.content), original)
  await act(async () => root.render(null))
  await act(async () => root.render(render()))
  await settle(() => document.querySelectorAll('.chat-answer-group').length === 2)
  assert.deepEqual([...document.querySelectorAll('.chat-assistant-body')].map(el => el.textContent), [original[1], original[3]])
  assert.ok(!button('Browse reply versions'))
  assert.ok(!document.querySelector('.chat-tool-execution'))
  assert.equal(api.calls.length, 2)
})

test('reviewing chat memory leaves originals readable and replaces only the approved prefix on send', async t => {
  const f = await fixture(1)
  const other = await chatService.createChat(f.book.id, 'Independent chat')
  const history = () => chatService.listChatMessages(f.book.id, f.chat.id)
  for (let i = 1; i <= 5; i++) {
    await chatService.createChatMessage(f.chat, 'user', 'Question ' + i)
    await chatService.createChatMessage(f.chat, 'assistant', 'Answer ' + i + '. ' + 'Keep this decision. '.repeat(15))
  }
  const original = (await history()).map(item => item.content)
  const dialog = () => document.querySelector('dialog[open][aria-label="Chat memory"]')
  const summary = () => dialog()?.querySelector('textarea[aria-label="Conversation summary"]')
  const action = async label => {
    const control = [...dialog().querySelectorAll('button')].find(item => item.textContent.trim() === label)
    assert.ok(control, 'Missing memory action ' + label)
    await act(async () => control.click())
  }
  const divider = () => document.querySelector('.chat-memory-divider')
  const compress = async () => {
    await click('Chat settings')
    await click('Compress history')
    await settle(() => Boolean(summary()?.value) && !button('Use summary')?.disabled)
  }
  api.configure('complete')
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(view(f)))
  await settle(() => document.querySelector('.messages')?.textContent.includes('Answer 5'))
  assert.equal(document.querySelector('.chat-memory-settings input[type="checkbox"]').checked, false)
  assert.equal(api.calls.length, 0)
  await compress()
  assert.match(dialog().textContent, /tokens/i)
  assert.match(dialog().textContent, /%/)
  assert.match(JSON.stringify(api.calls[0].messages), /Answer 1/)
  assert.doesNotMatch(JSON.stringify(api.calls[0].messages), /Question 5/)
  await action('Cancel')
  await settle(() => !dialog())
  assert.ok(!divider())
  assert.ok(!(await chatService.getChat(f.chat.id)).chatMemory)

  await compress()
  const approved = 'The lighthouse stays dark.'
  await typeValue(summary(), approved)
  await action('Use summary')
  await settle(() => !dialog() && Boolean(divider()))
  const saved = (await chatService.getChat(f.chat.id)).chatMemory
  assert.equal(saved.text, approved)
  assert.ok(saved.count > 0 && saved.count < original.length)
  assert.ok(divider().textContent.includes(String(saved.count)))
  assert.ok(!(await chatService.getChat(other.id)).chatMemory)
  assert.match(document.querySelector('.messages').textContent, /Answer 1/)
  await click('Open Send actions')
  await click('Find in chat')
  const search = () => document.querySelector('input[aria-label="Find in chat"]')
  await settle(() => Boolean(search()))
  await typeValue(search(), 'Answer 1')
  await settle(() => document.querySelector('mark.chat-find-match[data-current="true"]')?.textContent === 'Answer 1')
  await click('Close search')
  await act(async () => divider().querySelector('button').click())
  await settle(() => summary()?.value === approved)
  await action('Cancel')
  assert.equal(api.calls.length, 2)

  await send()
  await settle(() => api.calls.length === 3 && button('Send'))
  const request = JSON.stringify(api.calls[2].messages)
  assert.equal(request.split(approved).length - 1, 1)
  assert.doesNotMatch(request, /Question 1|Answer 1/)
  assert.match(request, /Question 5/)
  assert.ok(request.includes(original.at(-1)))
  assert.deepEqual((await history()).slice(0, original.length).map(item => item.content), original)

  await compress()
  const incremental = JSON.stringify(api.calls[3].messages)
  assert.equal(incremental.split(approved).length - 1, 1)
  assert.doesNotMatch(incremental, /Answer 1|Please help/)
  assert.ok(incremental.includes(original[saved.count]))
  await action('Cancel')
  await act(async () => divider().querySelector('button').click())
  await settle(() => summary()?.value === approved)
  await action('Regenerate')
  await settle(() => summary()?.value === 'Round 5')
  assert.equal((await chatService.getChat(f.chat.id)).chatMemory.text, approved)
  await action('Disable memory')
  await settle(() => !dialog() && !divider())
  await send()
  await settle(() => api.calls.length === 6 && button('Send'))
  const restored = JSON.stringify(api.calls[5].messages)
  assert.ok(!restored.includes(approved))
  assert.match(restored, /Answer 1/)
})

test('the context warning waits for opt-in before automatically compressing at send time', async t => {
  const f = await fixture(1)
  f.chat = await chatService.updateChat(f.chat.id, { effectiveContextLimit: '20k' })
  for (let i = 1; i <= 5; i++) {
    await chatService.createChatMessage(f.chat, 'user', 'Prompt ' + i)
    const content = i <= 3 ? 'Earlier decision. ' + 'The light stays on. '.repeat(970) : 'Recent decision ' + i
    await chatService.createChatMessage(f.chat, 'assistant', content)
  }
  api.configure('complete')
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(view(f)))
  await typeDraft('Continue the story')
  const suggestion = () => document.querySelector('.chat-memory-suggestion')
  await settle(() => Boolean(suggestion()))
  assert.match(suggestion().textContent, /Context \d+% full/)
  assert.match(suggestion().textContent, /Compress history/)
  assert.equal(api.calls.length, 0)
  await click('Chat settings')
  const auto = () => document.querySelector('input[aria-label="Automatically compress history"]')
  assert.equal(auto().checked, false)
  await act(async () => auto().click())
  await settle(() => auto().checked)
  await click('Close chat settings')
  assert.equal(api.calls.length, 0)
  await click('Send')
  await settle(() => api.calls.length >= 2 && button('Send') && Boolean(document.querySelector('.chat-memory-divider')))
  const chat = await chatService.getChat(f.chat.id)
  assert.equal(chat.autoCompressHistory, true)
  assert.ok(chat.chatMemory.text)
  assert.ok(!document.querySelector('.chat-memory-dialog'))
  assert.match(JSON.stringify(api.calls[0].messages), /Earlier decision/)
  const request = JSON.stringify(api.calls.at(-1).messages)
  assert.ok(request.includes(chat.chatMemory.text))
  assert.doesNotMatch(request, /Earlier decision/)
  assert.match(request, /Recent decision 5/)
  assert.match(request, /Continue the story/)
})

test('expanded edits keep the surviving same-name mention and restore removed references only on Cancel', async t => {
  const f = await fixture(1)
  const { draftKey, readDraft, writeDraft, clearDraft } = await moduleAt('features/chat/chat-drafts')
  const key = draftKey(f.book.id, f.chat.id)
  const word = '@Mara '
  const pair = [0, word.length].map((from, i) => ({ from, to: from + 5, label: '@Mara', entityId: ['first', 'second'][i] }))
  const ids = () => readDraft(key)?.mentions?.map(item => item.entityId) ?? []
  writeDraft(key, word + word, null, pair)
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { try { await act(async () => root.unmount()) } finally { clearDraft(key) } })
  await act(async () => root.render(view(f)))
  await settle(() => Boolean(composer()))
  const input = async (value, caret) => {
    const field = document.querySelector('textarea[aria-label="Expanded Chat message"]')
    assert.ok(field)
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, value)
      field.setSelectionRange(caret, caret)
      field.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
  }
  for (const [caret, survivor] of [[0, 'second'], [word.length, 'first']]) {
    await click('Expand Chat message')
    await input(word, caret)
    assert.deepEqual(ids(), [survivor])
    await click('Close expanded editor')
    assert.deepEqual(ids(), ['first', 'second'])
  }
  for (const cancel of [true, false]) {
    await click('Expand Chat message')
    await input('', 0)
    await input(word + word, word.length * 2)
    assert.deepEqual(ids(), [])
    if (cancel) await click('Close expanded editor')
    else {
      const apply = [...document.querySelectorAll('.expandable-text-dialog button')].find(item => item.textContent.trim() === 'Apply')
      assert.ok(apply)
      await act(async () => apply.click())
    }
    assert.deepEqual(ids(), cancel ? ['first', 'second'] : [])
    assert.equal(composer().value, word + word)
  }
})

test('inline mentions survive switching chats and attach only the missing references for one request', async t => {
  const f = await fixture(1)
  const other = { book: f.book, chat: await chatService.createChat(f.book.id, 'Other discussion') }
  const clock = await p.createNote(f.book.id, 'Clockmaker')
  await p.saveDocumentContent(clock.id, 'CLOCKMAKER_ONCE ' + 'Brass wheels. '.repeat(400) + '<!-- PRIVATE_CLOCK -->')
  const map = await p.createNote(f.book.id, 'Old map')
  await p.saveDocumentContent(map.id, 'MAP_REMOVED')
  const route = await p.createNote(f.book.id, 'Route')
  await p.saveDocumentContent(route.id, 'ROUTE_PINNED')
  f.chat = await chatService.updateChat(f.chat.id, { contextProfile: { ...f.chat.contextProfile, noteIds: [route.id] } })
  const { readDraft, draftKey } = await moduleAt('features/chat/chat-drafts')
  const key = draftKey(f.book.id, f.chat.id)
  const suggestions = () => [...document.querySelectorAll('.chat-mention-suggestions [role="option"]')]
  const links = () => [...document.querySelectorAll('.chat-markdown .chat-mention-link')]
  const inline = title => document.querySelector('.chat-mention-inline[aria-label="Preview @' + title + '"]')
  const preview = title => document.querySelector('[role="dialog"][aria-label="Preview @' + title + '"]')
  api.configure('complete')
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const open = async item => {
    await act(async () => root.render(view(item)))
    await settle(() => Boolean(composer()))
  }
  async function pick(input, title) {
    await typeDraft(input)
    await settle(() => suggestions().length === 1 && suggestions()[0].textContent.includes(title))
    await act(async () => suggestions()[0].click())
    await settle(() => Boolean(inline(title)))
  }

  await open(f)
  await act(async () => composer().focus())
  await pick('Compare @clock', 'Clockmaker')
  await act(async () => inline('Clockmaker').click())
  await settle(() => preview('Clockmaker')?.textContent.includes('CLOCKMAKER_ONCE'))
  assert.match(preview('Clockmaker').textContent, /[0-9][\d,\s]* tokens/i)
  assert.doesNotMatch(preview('Clockmaker').textContent, /PRIVATE_CLOCK/)
  await click('Close reference preview')
  await typeDraft(composer().value.trimEnd() + ' @')
  await settle(() => suggestions().length > 1)
  assert.match(suggestions()[0].textContent, /Clockmaker/, 'The recent source precedes newer Notes')
  await pick(composer().value + 'old map', 'Old map')
  await pick(composer().value.trimEnd() + ' @route', 'Route')
  await act(async () => inline('Old map').click())
  await settle(() => Boolean(button('Remove mention')))
  await click('Remove mention')
  assert.equal(composer().value.trim(), 'Compare @Clockmaker @Route')
  const text = 'Compare @Clockmaker @Route for consistency.'
  await typeDraft(text)
  assert.deepEqual(readDraft(key).mentions.map(item => item.entityId), [clock.id, route.id])
  await open(other)
  assert.equal(composer().value, '')
  assert.ok(!inline('Clockmaker'))
  await open(f)
  assert.equal(composer().value, text)
  assert.ok(inline('Clockmaker') && inline('Route'))
  assert.equal(api.calls.length, 0)
  await click('Send')
  await settle(() => api.calls.length === 1 && button('Send') && links().length === 2)
  const request = JSON.stringify(api.calls[0].messages)
  assert.equal(request.split('CLOCKMAKER_ONCE').length - 1, 1)
  assert.equal(request.split('ROUTE_PINNED').length - 1, 1)
  assert.doesNotMatch(request, /MAP_REMOVED|PRIVATE_CLOCK/)
  assert.equal(readDraft(key), undefined)
  const [message] = await chatService.listChatMessages(f.book.id, f.chat.id)
  assert.equal(message.content, text)
  assert.deepEqual(message.mentions.map(item => item.entityId), [clock.id, route.id])
  await act(async () => links()[0].click())
  await settle(() => preview('Clockmaker')?.textContent.includes('CLOCKMAKER_ONCE'))
  assert.ok(!button('Remove mention'), 'Sent references are read-only')
  await click('Close reference preview')
  assert.equal(api.calls.length, 1)
  await send()
  await settle(() => api.calls.length === 2 && button('Send'))
  assert.doesNotMatch(JSON.stringify(api.calls[1].messages), /CLOCKMAKER_ONCE|MAP_REMOVED|PRIVATE_CLOCK/)
  assert.deepEqual((await chatService.getChat(f.chat.id)).contextProfile, f.chat.contextProfile)
})

test('a passage is sent once and its manuscript link works while the reply continues in the background', async t => {
  const f = await fixture(1)
  const { draftKey, setDraftPassage } = await moduleAt('features/chat/chat-drafts')
  const { captureDiscussionPassage } = await moduleAt('features/chat/discussion-passage')
  const [scene] = await p.listEntitiesByBook(f.book.id, 'scene')
  const source = 'Bluebells bloom. <!-- Hidden note -->At dawn.'
  const passage = captureDiscussionPassage({
    bookId: f.book.id, sceneId: scene.id, chapterTitle: 'Chapter 1', sceneTitle: scene.title, scrollTop: 140,
  }, { document: source, from: 0, to: source.length })
  setDraftPassage(draftKey(f.book.id, f.chat.id), passage)
  const gate = Promise.withResolvers()
  api.configure('complete', () => gate.promise)
  const opened = []
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { gate.resolve(); await act(async () => root.unmount()) })
  const render = () => React.cloneElement(view(f), { onOpenDiscussion: item => opened.push(item) })
  await act(async () => root.render(render()))
  await typeDraft('How does this sound?')
  assert.equal(api.calls.length, 0)
  await click('Send')
  await settle(() => api.calls.length === 1 && button('Open in manuscript'))
  const request = api.calls[0].messages.filter(message => message.role === 'user').at(-1)
  assert.match(request.content, /Bluebells bloom\.[\s\S]*At dawn\.[\s\S]*How does this sound/)
  assert.doesNotMatch(request.content, /Hidden note/)
  assert.equal(composer().value, '')
  await click('Open in manuscript')
  assert.equal(opened[0]?.sceneId, scene.id)
  assert.equal(opened[0]?.scrollTop, 140)
  await act(async () => root.render(null))
  assert.equal(chatStatus(f.book.id, f.chat.id), 'generating')
  await act(async () => { gate.resolve() })
  await settle(() => chatStatus(f.book.id, f.chat.id) === 'unread')
  const history = await chatService.listChatMessages(f.book.id, f.chat.id)
  assert.equal(history[0].content, 'How does this sound?')
  assert.equal(history[0].discussion.text, passage.text)
  assert.equal(history[1].content, 'Round 1')
  await act(async () => root.render(render()))
  await send()
  await settle(() => api.calls.length === 2 && button('Send'))
  assert.doesNotMatch(JSON.stringify(api.calls[1].messages), /Bluebells bloom/)
  assert.deepEqual((await chatService.getChat(f.chat.id)).contextProfile, f.chat.contextProfile)
})

test('streaming and typing with the request preview closed never reserialize the sent payload', async t => {
  const f = await fixture(1)
  const gate = Promise.withResolvers()
  let push
  api.configure('complete', (_, onChunk) => { push = onChunk; return gate.promise })
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { gate.resolve(); await act(async () => root.unmount()) })
  await act(async () => root.render(view(f)))
  const prompt = 'Preview sentinel ' + 'sample '.repeat(64).trim()
  await typeDraft(prompt)

  // Count this request only, without collecting serialized values or mock call graphs.
  const stringify = JSON.stringify
  let payloads = 0
  JSON.stringify = function (value, ...args) {
    if (Array.isArray(value?.messages) && value.messages.some(message => message?.content === prompt)) payloads++
    return stringify(value, ...args)
  }
  try {
    await click('Send')
    await settle(() => Boolean(push))
    assert.ok(payloads > 0, 'observed the initial request diagnostics')
    payloads = 0
    await act(async () => { push({ thoughts: 'Planning' }) })
    await act(async () => { push({ content: 'First chunk' }) })
    await typeDraft('Next question')
    await act(async () => { push({ content: ' and second chunk' }) })
    assert.ok(document.querySelector('.streaming')?.textContent.includes('First chunk and second chunk'))
    assert.equal(payloads, 0)
  } finally {
    JSON.stringify = stringify
  }
  await act(async () => { gate.resolve() })
  await settle(() => Boolean(button('Send')))
  assert.equal(api.calls.length, 1)
  assert.equal(composer().value, 'Next question')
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

test('the chat drawer shares the Story toolbar and opens quick actions, fullscreen input and chat settings', async t => {
  const f = await fixture(1)
  api.configure('complete')
  const toasts = []
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(h('main', null, React.cloneElement(view(f), { onToast: text => toasts.push(text) }))))
  await settle(() => Boolean(composer()))
  const grid = document.querySelector('.scene-arc .scene-arc-grid')
  assert.ok(grid?.contains(composer()), 'message field uses the same grid as Story')
  assert.ok(!document.querySelector('.chat-config-strip'), 'no permanent settings strip')
  const tools = ['Hide chat message', 'Chat settings', 'Dictate message', 'Open Send actions', 'Send']
  const labels = [...grid.querySelectorAll('button')].map(control => control.getAttribute('aria-label'))
  assert.deepEqual(labels.filter(label => tools.includes(label)), tools)
  assert.ok(!button('Dictate message').disabled)
  const page = document.querySelector('main')
  assert.equal(page.style.getPropertyValue('--arc-keyboard'), `${window.innerHeight - visualViewport.height}px`)
  await typeDraft('Before the storm')
  // While dictation is pending, hardware Enter can still reach a read-only
  // textarea. Exercise the keyboard path without starting a microphone.
  const field = composer()
  const enter = new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
  field.readOnly = true
  try {
    await act(async () => { field.dispatchEvent(enter) })
    assert.equal(enter.defaultPrevented, false, 'read-only input did not invoke the Send handler')
    assert.equal(api.calls.length, 0)
    assert.equal((await chatService.listChatMessages(f.book.id, f.chat.id)).length, 0)
  } finally { field.readOnly = false }
  await click('Dictate message')
  await settle(() => toasts.some(text => /Speech settings/.test(text)))
  assert.equal(composer().value, 'Before the storm', 'unconfigured dictation keeps the draft intact')
  await click('Expand Chat message')
  assert.equal(document.querySelector('[aria-label="Expanded Chat message"]')?.value, 'Before the storm')
  await click('Close expanded editor')
  await settle(() => document.activeElement === composer())

  await click('Open Send actions')
  const thinking = [...grid.querySelectorAll('.generation-action-row')].find(row => row.textContent.includes('Thinking'))
  assert.ok(thinking, 'Thinking is available from the three-dot menu')
  await act(async () => thinking.click())
  await settle(() => !thinkingEffortSelect().disabled)
  if (grid.querySelector('.generation-action-popover')) await click('Close quick actions')
  assert.ok(!grid.querySelector('.generation-action-popover'))
  await click('Chat settings')
  const sheet = document.querySelector('dialog[open]')
  assert.ok(sheet)
  for (const selector of ['.chat-model-selector', '.chat-thinking-settings select', '.chat-skills', '.chat-image-references', '.chat-round-limit select', '[aria-label="Chat effective context cap"]']) {
    assert.ok(sheet.querySelector(selector), selector)
  }
  assert.ok(sheet.contains(button('Request composition')))
  await click('Close chat settings')
  assert.ok(!sheet.open)
  assert.equal(composer().value, 'Before the storm')
  assert.equal(api.calls.length, 0)
})

test('swiping or tapping the drawer keeps its state through Send, chat switches and completion', async t => {
  const first = await fixture(1)
  const second = { book: first.book, chat: await chatService.createChat(first.book.id, 'Other conversation') }
  const gate = Promise.withResolvers()
  api.configure('complete', () => gate.promise)
  const root = createRoot(document.getElementById('root'))
  t.after(async () => {
    gate.resolve()
    await act(async () => root.unmount())
  })
  const swipe = async (label, distance) => {
    const target = button(label)
    assert.ok(target, label)
    await act(async () => {
      for (const [type, y] of [['pointerdown', 80], ['pointermove', 80 + distance], ['pointerup', 80 + distance]]) {
        target.dispatchEvent(new dom.window.PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 1, button: 0, clientY: y }))
      }
    })
  }
  await act(async () => root.render(view(first)))
  await typeDraft('Send this')
  await swipe('Hide chat message', 55)
  assert.ok(composer().closest('.arc-prompt-field').hidden)
  assert.equal(button('Resume chat draft')?.textContent, 'Send this')
  for (const label of ['Show chat message', 'Dictate message', 'Open Send actions', 'Send']) assert.ok(button(label), label)
  await click('Send')
  await settle(() => api.calls.length === 1 && Boolean(button('Stop chat generation')))
  assert.ok(!button('Send'))
  assert.match(document.querySelector('.scene-arc .generation-activity-strip .generation-time')?.textContent ?? '', /^(?:\d+s|\d+:\d\d)$/)
  assert.ok(!button('Resume chat draft'), 'submitted draft is cleared')
  await swipe('Show chat message', -55)
  assert.ok(button('Hide chat message'))
  await typeDraft('Next question')
  await click('Hide chat message')
  await act(async () => root.render(view(second)))
  await settle(() => Boolean(button('Show chat message')) && Boolean(button('Send')))
  assert.ok(!button('Resume chat draft'), 'other chat has no draft')
  await act(async () => root.render(view(first)))
  await settle(() => Boolean(button('Stop chat generation')) && Boolean(button('Resume chat draft')))
  await act(async () => { gate.resolve() })
  await settle(() => Boolean(button('Send')))
  assert.equal(button('Resume chat draft')?.textContent, 'Next question')
  await click('Resume chat draft')
  assert.ok(button('Hide chat message'))
  assert.ok(document.activeElement === composer(), 'tapping the draft resumes editing')
  assert.equal(composer().value, 'Next question')
  assert.equal(api.calls.length, 1)
})

test('message search finds older replies and user turns across chats in just the current book', async t => {
  const { book } = await fixture(1)
  const first = await chatService.createChat(book.id, 'At the harbor')
  const second = await chatService.createChat(book.id, 'On the road')
  const other = await fixture(1)
  await chatService.createChatMessage(first, 'user', 'Where did the quill go?')
  const old = await chatService.createChatMessage(first, 'assistant', 'A Quill was left behind.')
  await chatService.createChatMessage(first, 'user', 'Who put it there?')
  const recent = await chatService.createChatMessage(second, 'user', 'Pack the QUILL.')
  await chatService.createChatMessage(other.chat, 'assistant', 'Foreign quill')
  const opened = []
  let savedSearch
  const search = () => document.querySelector('input[aria-label="Search chats"]')
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const sidebar = () => h(ChatSidebar, {
    bookId: book.id, activeChatId: second.id, onOpen() {}, onOpenMessage: target => opened.push(target),
    initialSearch: savedSearch, onSearchChange: value => { savedSearch = value },
  })
  await act(async () => root.render(sidebar()))
  await settle(() => document.body.textContent.includes(first.title))
  await typeValue(search(), 'quill')
  await click('Chats')
  assert.ok(!document.body.textContent.includes(second.title), 'the Chats tab only searches titles')
  await click('Messages')
  const matches = () => [...document.querySelectorAll('.chat-message-result mark')]
  await settle(() => matches().length === 3)
  assert.deepEqual(matches().map(mark => mark.textContent).sort(), ['QUILL', 'Quill', 'quill'])
  assert.ok(!document.body.textContent.includes('Foreign'))
  const row = message => document.querySelector(`button.chat-message-result[data-message-id="${message.id}"]`)
  assert.match(row(recent).textContent, /You/)
  const result = row(old)
  assert.match(result.textContent, /AI/)
  assert.ok(result.querySelector('time')?.textContent)
  assert.match(result.textContent, /At the harbor/)
  assert.match(result.textContent, /was left behind/)
  await act(async () => result.click())
  assert.equal(opened.length, 1)
  const { bookId, chatId, messageId, query } = opened[0]
  assert.deepEqual([bookId, chatId, messageId, query], [book.id, first.id, old.id, 'quill'])
  await act(async () => root.render(React.cloneElement(view({ book, chat: first }), { searchTarget: opened[0] })))
  await settle(() => document.querySelector('mark.chat-find-match[data-current="true"]')?.textContent === 'Quill')
  await act(async () => root.render(sidebar()))
  await settle(() => matches().length === 3)
  assert.equal(search().value, 'quill')
  await typeValue(search(), 'missing text')
  await settle(() => document.body.textContent.includes('No matching messages.'))
})

test('Find in chat scrolls to each saved occurrence and protects the draft and reading position while streaming', async t => {
  const f = await fixture(1)
  await chatService.createChatMessage(f.chat, 'user', 'Who took the Lantern?')
  await chatService.createChatMessage(f.chat, 'assistant', 'The LANTERN is missing. ' + 'They searched the quay. '.repeat(60) + 'Another lantern appeared.')
  const gate = Promise.withResolvers()
  let push
  api.configure('complete', (_count, onChunk) => { push = onChunk; return gate.promise })
  const marks = () => [...document.querySelectorAll('mark.chat-find-match')]
  const current = () => marks().findIndex(mark => mark.dataset.current === 'true')
  const scrolls = []
  const originalScroll = dom.window.HTMLElement.prototype.scrollIntoView
  t.after(() => { dom.window.HTMLElement.prototype.scrollIntoView = originalScroll })
  dom.window.HTMLElement.prototype.scrollIntoView = function () { scrolls.push(marks().indexOf(this)) }
  const root = createRoot(document.getElementById('root'))
  t.after(async () => {
    gate.resolve()
    await act(async () => root.unmount())
  })
  await act(async () => root.render(view(f)))
  await send()
  await settle(() => Boolean(push))
  await typeDraft('My next message')
  await click('Open Send actions')
  await click('Find in chat')
  const search = () => document.querySelector('input[aria-label="Find in chat"]')
  await settle(() => Boolean(search()))
  await typeValue(search(), 'lantern')
  const checkOccurrence = async index => {
    await settle(() => current() === index && scrolls.at(-1) === index)
    assert.ok(document.body.textContent.includes(`${index + 1}/3`))
    assert.equal(marks().filter(mark => mark.dataset.current === 'true').length, 1)
  }
  await checkOccurrence(0)
  assert.deepEqual(marks().map(mark => mark.textContent), ['Lantern', 'LANTERN', 'lantern'])
  await click('Next match')
  await checkOccurrence(1)
  await click('Next match')
  await checkOccurrence(2)
  await click('Previous match')
  await checkOccurrence(1)
  await act(async () => { push({ content: 'New text from the provider.' }) })
  await settle(() => document.body.textContent.includes('New text from the provider.'))
  await act(async () => new Promise(resolve => requestAnimationFrame(resolve)))
  assert.equal(current(), 1)
  assert.equal(scrolls.at(-1), 1)
  assert.equal(composer().value, 'My next message')
  assert.ok(button('Stop chat generation'))
  await click('Close search')
  await act(async () => new Promise(resolve => requestAnimationFrame(resolve)))
  assert.ok(!search())
  assert.equal(marks().length, 0)
  assert.equal(scrolls.at(-1), 1, 'closing search must not jump to the bottom')
  await act(async () => { gate.resolve() })
  await settle(() => Boolean(button('Send')))
  assert.equal(api.calls.length, 1)
  assert.equal(composer().value, 'My next message')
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

test('another tab cannot trigger a duplicate send or regeneration, or consume a continuation', async t => {
  const f = await fixture(1)
  const key = 'arc:chat-generation:v1:' + JSON.stringify([f.book.id, f.chat.id])
  const held = new Set([key])
  const previous = Object.getOwnPropertyDescriptor(navigator, 'locks')
  t.after(() => {
    if (previous) Object.defineProperty(navigator, 'locks', previous)
    else delete navigator.locks
  })
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    async request(name, options, run) {
      if (typeof options === 'function') { run = options; options = {} }
      if (held.has(name)) {
        assert.equal(options.ifAvailable, true)
        return run(null)
      }
      held.add(name)
      try { return await run({ name }) }
      finally { held.delete(name) }
    },
  } })
  let preflights = 0
  const toasts = []
  const busy = () => toasts.filter(text => text.includes('another tab')).length
  const history = () => chatService.listChatMessages(f.book.id, f.chat.id)
  api.configure('reads')
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(React.cloneElement(view(f), {
    onToast: text => toasts.push(text), onBeforeGeneration: async () => { preflights++; return true },
  })))
  await send()
  await settle(() => busy() === 1 && Boolean(button('Send')))
  assert.equal(preflights, 0)
  assert.equal(api.calls.length, 0)
  assert.equal(composer().value, 'Please help')
  assert.equal((await history()).length, 0)

  held.delete(key)
  await click('Send')
  await settle(() => Boolean(button('Continue')) && !button('Continue').disabled && !held.has(key))
  assert.equal(api.calls.length, 1)
  held.add(key)
  await click('Regenerate answer')
  await settle(() => busy() === 2)
  await click('Edit message')
  await settle(() => Boolean(button('Save & regenerate')))
  await click('Save & regenerate')
  await settle(() => busy() === 3)
  assert.equal((await history()).length, 2)
  await click('Cancel')
  await click('Continue')
  await settle(() => busy() === 4 && Boolean(button('Continue')) && !button('Continue').disabled)
  assert.equal((await history()).at(-1).continuedAt, undefined)
  assert.equal(preflights, 1)
  assert.equal(api.calls.length, 1)

  held.delete(key)
  api.setMode('complete')
  await click('Continue')
  await settle(() => api.calls.length === 2 && Boolean(button('Send')) && !held.size)
  assert.equal((await history()).at(-1).status, 'complete')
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

test('chat uses the saved tool connection under NovelAI writing and switches only after a new model is chosen', async t => {
  const f = await fixture(8)
  const previous = ai.loadAiSettings()
  t.after(() => ai.saveAiSettings(previous))
  ai.saveAiSettings({ ...previous, provider: 'novelai', apiKey: 'writing-only',
    providerProfiles: { openrouter: { apiKey: 'chat-only', baseUrl: 'https://openrouter.ai/api/v1' } } })
  const selections = await p.getBookProfileSelections(f.book.id)
  const text = profiles.loadSettingsProfiles().profiles.find(row => row.id === selections.text)
  profiles.saveSettingsProfile({ ...text, settings: { ...text.settings, mainModel: 'glm-4-6', chatModel: 'my/tool-model',
    roleProviders: { main: 'novelai', chat: 'openrouter' } } })
  f.chat = await chatService.createChat(f.book.id)
  assert.equal(f.chat.provider, 'openrouter')
  api.configure('complete')
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(view(f)))
  const provider = () => document.querySelector('.chat-connection-fields select')
  await settle(() => provider()?.value === 'openrouter')
  await send()
  await settle(() => api.calls.length === 1 && Boolean(button('Send')))
  assert.equal(api.calls[0].provider, 'openrouter')
  assert.equal(api.calls[0].model, 'my/tool-model')
  assert.equal(api.calls[0].apiKey, 'chat-only')
  assert.ok(api.calls[0].tools.length > 0)
  assert.equal(api.calls[0].maxTokens, undefined)
  await act(async () => { provider().value = 'novelai'; provider().dispatchEvent(new dom.window.Event('change', { bubbles: true })) })
  assert.equal((await chatService.getChat(f.chat.id)).provider, 'openrouter')
  await act(async () => document.querySelector('.chat-model-selector').click())
  const option = () => document.querySelector('.chat-model-options [role="option"]')
  await settle(() => Boolean(option()))
  await act(async () => option().click())
  await settle(() => document.querySelector('.chat-model-selector strong')?.title === 'glm-4-6')
  assert.equal((await chatService.getChat(f.chat.id)).provider, 'novelai')
  await send()
  await settle(() => api.calls.length === 2 && Boolean(button('Send')))
  assert.equal(api.calls[1].provider, 'novelai')
  assert.equal(api.calls[1].apiKey, 'writing-only')
  assert.equal(api.calls[1].tools?.length ?? 0, 0)
  assert.ok(api.calls[1].maxTokens > 0)
})

test('switching to a text-only connection keeps a tool continuation available for a compatible model', async t => {
  const f = await fixture(1)
  const previous = ai.loadAiSettings()
  t.after(() => ai.saveAiSettings(previous))
  ai.saveAiSettings({ ...previous, providerProfiles: { novelai: { apiKey: 'writing-only' } } })
  const notices = []
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const render = key => act(async () => root.render(React.cloneElement(view(f), { key, onToast: message => notices.push(message) })))
  const ready = () => Boolean(button('Continue')) && !button('Continue').disabled
  api.configure('reads')
  await render('initial')
  await send()
  await settle(ready)
  await act(async () => { await chatService.updateChat(f.chat.id, { provider: 'novelai', model: 'glm-4-6' }) })
  await render('text-only')
  await settle(ready)
  assert.ok(!document.querySelector('[aria-label="Automatically compress history"]'))
  await click('Continue')
  await settle(() => notices.some(message => /tool-capable/.test(message)) && ready())
  assert.equal(api.calls.length, 1)
  assert.equal((await chatService.listChatMessages(f.book.id, f.chat.id)).at(-1).continuedAt, undefined)
  await act(async () => { await chatService.updateChat(f.chat.id, { provider: f.chat.provider, model: f.chat.model }) })
  api.setMode('complete')
  await render('restored')
  await settle(ready)
  await click('Continue')
  await settle(() => api.calls.length === 2 && Boolean(button('Send')))
  assert.equal(api.calls[1].provider, 'fake')
  assert.ok(api.calls[1].messages.some(message => message.role === 'tool'))
})
