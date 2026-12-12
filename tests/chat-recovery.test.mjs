import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book } = await persistenceTestEnvironment()
const { createChat, createChatMessage, listChatMessages, updateChatMessage } = await import('../src/features/chat/chat-service.ts')
const { startRecovery, recoverInterruptedChat, clearChatRecovery } = await import('../src/features/chat/chat-recovery.ts')

async function fixture(t) {
  const b = await book(t)
  const chat = await createChat(b.book.id)
  const user = await createChatMessage(chat, 'user', 'Private question')
  const history = () => listChatMessages(chat.bookId, chat.id)
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  let busy = false
  const locks = {
    async request(_, options, callback) {
      if (callback) return callback(busy ? null : {})
      return options({})
    },
  }
  t.after(() => {
    clearChatRecovery(chat.bookId, chat.id)
    if (original) Object.defineProperty(globalThis, 'navigator', original)
    else delete globalThis.navigator
  })
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks } })
  function interrupt(round = 1) {
    const write = t.mock.method(localStorage, 'setItem')
    const controller = startRecovery(chat, [user], 'response', round)
    t.after(controller.finish)
    controller.update('Available', 'Some thoughts')
    controller.update('Available portion', 'Some thoughts')
    controller.interrupt()
    const [key, record] = write.mock.calls.at(-1).arguments
    write.mock.restore()
    assert.doesNotMatch(record, /Private question/)
    assert.equal(localStorage.getItem(key), record)
    return { key, record }
  }
  return { chat, user, history, interrupt, setBusy(value) { busy = value } }
}

test('recovery waits for the streaming tab and saves one failed reply without restarting the request', async t => {
  const { chat, history, interrupt, setBusy } = await fixture(t)
  const { key, record } = interrupt()
  setBusy(true)
  await recoverInterruptedChat(chat)
  assert.equal((await history()).length, 1)
  assert.equal(localStorage.getItem(key), record)
  setBusy(false)
  await Promise.all([recoverInterruptedChat(chat), recoverInterruptedChat(chat)])
  assert.equal(localStorage.getItem(key), null)
  localStorage.setItem(key, record)
  await recoverInterruptedChat(chat)
  const rows = await history()
  assert.equal(rows.length, 2)
  assert.equal(rows[1].status, 'failed')
  assert.equal(rows[1].content, 'Available portion')
  assert.equal(rows[1].thoughts, 'Some thoughts')
  assert.match(rows[1].generationError, /Regenerate answer/)
  assert.equal(rows[1].continuation, undefined)
})

test('interruption after a completed tool round recovers only the missing round', async t => {
  const { chat, history, interrupt } = await fixture(t)
  await createChatMessage(chat, 'assistant', 'Round one', { responseId: 'response', roundNumber: 1 })
  interrupt(2)
  await recoverInterruptedChat(chat)
  assert.deepEqual((await history()).map(item => item.content), ['Private question', 'Round one', 'Available portion'])
})

test('recovery rejects corrupt partial text and a changed question', async t => {
  const { chat, user, history, interrupt } = await fixture(t)
  const { key, record } = interrupt()
  localStorage.setItem(key, record.replace('Available portion', 'Broken'))
  await recoverInterruptedChat(chat)
  assert.equal((await history()).length, 1)
  localStorage.setItem(key, record)
  await updateChatMessage(user.id, { content: 'Edited question' })
  await recoverInterruptedChat(chat)
  assert.equal(localStorage.getItem(key), null)
  assert.equal((await history()).length, 1)
})
