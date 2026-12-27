import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'

// A fresh module drops the in-memory overlay, just like reloading a tab.
const reload = () => import('../src/features/chat/chat-drafts.ts?' + crypto.randomUUID())
function storage() {
  const values = new Map()
  return {
    getItem(key) {
      if (this.blocked) throw new DOMException('Denied', 'SecurityError')
      return values.get(key) ?? null
    },
    setItem(key, value) {
      if (this.blocked || this.full) throw new DOMException('Full', 'QuotaExceededError')
      values.set(key, value)
    },
    removeItem(key) {
      if (this.blocked || this.noDelete) throw new DOMException('Denied', 'SecurityError')
      values.delete(key)
    },
  }
}

async function fixture(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else delete globalThis.window
  })
  const local = storage(), session = storage()
  globalThis.window = Object.assign(new EventTarget(), { localStorage: local, sessionStorage: session })
  const drafts = await reload()
  return { drafts, key: drafts.draftKey('book', 'chat'), local, session }
}

test('quota retains the last device copy and the full latest draft through reload and retry', async t => {
  const { drafts, key, local, session } = await fixture(t)
  drafts.writeDraft(key, '@Ada', null, [{ entityId: 'ada', label: '@Ada', from: 0, to: 4 }])
  drafts.setDraftPassage(key, { bookId: 'book', text: 'The tide turned.' })
  const durable = local.getItem(key)
  local.full = true
  drafts.writeDraft(key, 'Ask @Ada', null)
  drafts.writeDraft(key, 'Ask @Ada why', null)
  drafts.rememberDraftPosition(key, { value: 'Ask @Ada why', selectionStart: 2, selectionEnd: 7, scrollTop: 16 })
  const latest = drafts.readDraft(key)
  assert.equal(drafts.draftStatus(key), 'pending')
  assert.equal(local.getItem(key), durable)
  assert.equal(drafts.readDraft(drafts.draftKey('book', 'another')), undefined)
  assert.equal(drafts.readDraft(drafts.draftKey('another', 'chat')), undefined)
  const tab = await reload()
  assert.equal(tab.readDraft(key).text, 'Ask @Ada why')
  assert.equal(tab.readDraft(key).mentions[0].from, 4)
  assert.equal(tab.readDraft(key).discussion.text, 'The tide turned.')
  assert.deepEqual([latest.start, latest.end, latest.scrollTop], [2, 7, 16])
  tab.retryDraft(key)
  assert.equal(local.getItem(key), durable)
  local.full = false
  tab.retryDraft(key)
  assert.deepEqual(JSON.parse(local.getItem(key)), JSON.parse(JSON.stringify(latest)))
  assert.equal(tab.draftStatus(key), 'saved')
  assert.equal(session.getItem(key), null)
  assert.equal((await reload()).readDraft(key).revision, latest.revision)
})

test('blocked reads keep the open draft editable and a cold start identifies the older saved copy', async t => {
  const { drafts, key, local, session } = await fixture(t)
  drafts.setDraftPassage(key, { bookId: 'book', text: 'Before the storm' })
  drafts.writeDraft(key, 'Saved', null)
  local.blocked = session.blocked = true
  assert.equal(drafts.draftStatus(key), 'blocked')
  drafts.writeDraft(key, 'Unstored', null)
  assert.equal(drafts.readDraft(key).discussion.text, 'Before the storm')
  assert.equal(drafts.draftStatus(key), 'pending')
  local.blocked = session.blocked = false
  const cold = await reload()
  assert.equal(cold.readDraft(key).text, 'Saved')
  assert.equal(cold.draftStatus(key), 'restored')
  drafts.retryDraft(key)
  assert.equal(cold.readDraft(key).text, 'Unstored')
})

test('failed removal masks a sent or cleared draft through reload, then retries only that revision', async t => {
  const { drafts, key, local, session } = await fixture(t)
  drafts.writeDraft(key, 'Old', null)
  local.full = local.noDelete = true
  drafts.writeDraft(key, 'Submitted', null)
  drafts.clearDraft(key, drafts.readDraft(key).revision)
  assert.equal(drafts.readDraft(key), undefined)
  const tab = await reload()
  assert.equal(tab.readDraft(key), undefined)
  assert.equal(tab.draftStatus(key), 'clearing')
  local.noDelete = false
  tab.retryDraft(key)
  assert.equal(local.getItem(key), null)
  assert.equal(session.getItem(key), null)

  local.full = false
  tab.writeDraft(key, 'Discard me', null)
  local.blocked = true
  tab.writeDraft(key, '', null)
  local.blocked = false
  assert.equal(tab.readDraft(key), undefined)
  local.setItem(key, JSON.stringify({ revision: 'elsewhere', text: 'Another tab' }))
  tab.retryDraft(key)
  assert.equal(tab.readDraft(key).text, 'Another tab')
})

test('a stale retry cannot replace another tab or undo a remote clear on cursor movement', async t => {
  const { drafts, key, local } = await fixture(t)
  drafts.writeDraft(key, 'First', null)
  local.full = true
  drafts.writeDraft(key, 'Mine', null)
  local.full = false
  local.setItem(key, JSON.stringify({ text: 'Theirs', revision: 'other' }))
  window.dispatchEvent(new Event('storage'))
  drafts.retryDraft(key)
  drafts.writeDraft(key, 'Mine again', null)
  assert.equal(drafts.draftStatus(key), 'conflict')
  assert.equal(drafts.readDraft(key).text, 'Mine again')
  assert.equal(JSON.parse(local.getItem(key)).text, 'Theirs')
  drafts.clearDraft(key)
  assert.equal(drafts.readDraft(key).text, 'Theirs')
  local.full = true
  drafts.rememberDraftPosition(key, { value: 'Theirs', selectionStart: 1, selectionEnd: 1, scrollTop: 0 })
  assert.equal(drafts.draftStatus(key), 'position')
  local.removeItem(key)
  local.full = false
  drafts.retryDraft(key)
  assert.equal(drafts.readDraft(key), undefined)
  assert.equal(local.getItem(key), null)
})

test('acknowledging a send retires its fallback while keeping the new unsaved revision', async t => {
  const { drafts, key, local } = await fixture(t)
  drafts.writeDraft(key, 'First', null)
  local.full = true
  drafts.writeDraft(key, 'First question', null)
  const submitted = drafts.readDraft(key)
  const base = drafts.draftBase(key)
  drafts.writeDraft(key, 'Next question', null)
  const next = drafts.readDraft(key)
  drafts.clearDraft(key, submitted.revision, base)
  assert.equal(local.getItem(key), null)
  const tab = await reload()
  assert.equal(tab.readDraft(key).revision, next.revision)
  local.full = false
  tab.retryDraft(key)
  assert.equal(JSON.parse(local.getItem(key)).text, 'Next question')
})
