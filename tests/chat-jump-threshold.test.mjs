import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'
import { transpileSourceTree } from './transpile-source-tree.mjs'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/', pretendToBeVisual: true })
for (const key of ['window', 'document', 'HTMLElement', 'HTMLDialogElement', 'sessionStorage', 'localStorage', 'Event', 'CustomEvent']) globalThis[key] = dom.window[key]
let jumps = 0
dom.window.HTMLElement.prototype.scrollIntoView = function () { jumps++ }
globalThis.ResizeObserver = class { observe() {} disconnect() {} }
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const { act, createElement: h } = await import('react')
const { createRoot } = await import('react-dom/client')
const directory = mkdtempSync(new URL('../node_modules/.chat-jump-', import.meta.url))
transpileSourceTree(directory)
const at = name => import(pathToFileURL(`${directory}/${name}.mjs`))
const p = await at('data/persistence')
const ai = await at('shared/ai/ai-settings')
const { createChat, createChatMessage } = await at('features/chat/chat-service')
const { ChatView } = await at('features/chat/ChatFeature')
after(async () => { (await p.database()).close(); dom.window.close(); rmSync(directory, { recursive: true, force: true }) })

test('jump button waits for three user messages below the viewport, then hides on return', async t => {
  const { book } = await p.createBook(ai.copyAiSettings(ai.initialAiSettings), 'Scroll test')
  const chat = await createChat(book.id)
  for (let i = 0; i < 5; i++) {
    await createChatMessage(chat, 'user', `Question ${i}`)
    await createChatMessage(chat, 'assistant', `Answer ${i}`)
  }
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(h(ChatView, { bookId: book.id, chatId: chat.id, bookPromptValues: { title: book.title }, onChatChange() {}, onToast() {} })))
  for (let i = 0; i < 300 && document.querySelectorAll('.message.user').length !== 5; i++) await act(async () => new Promise(resolve => setTimeout(resolve, 10)))
  const users = [...document.querySelectorAll('.message.user')]
  assert.equal(users.length, 5)
  Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 10000 })
  let below = 2
  users.forEach((element, index) => { element.getBoundingClientRect = () => ({ top: index >= users.length - below ? window.innerHeight + 100 : 100 }) })
  const scroll = async y => { await act(async () => { Object.defineProperty(window, 'scrollY', { configurable: true, value: y }); window.dispatchEvent(new Event('scroll')) }) }
  await scroll(500)
  assert.equal(Boolean(document.querySelector('.chat-follow-output')), false, 'two user messages behind is still nearby')
  below = 3
  await scroll(400)
  assert.ok(document.querySelector('.chat-follow-output'), 'three user messages behind shows the button')
  below = 1
  await scroll(600)
  assert.equal(Boolean(document.querySelector('.chat-follow-output')), false, 'approaching the latest messages hides it again')
  below = 4
  await scroll(300)
  const before = jumps
  await act(async () => document.querySelector('.chat-follow-output').click())
  assert.ok(jumps > before, 'click still jumps to the latest content')
  assert.equal(Boolean(document.querySelector('.chat-follow-output')), false)
})
