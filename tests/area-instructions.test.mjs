import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import { transpileSourceTree } from './transpile-source-tree.mjs'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/' })
after(() => dom.window.close())
for (const key of ['window', 'document', 'HTMLElement', 'Event', 'CustomEvent']) globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const { act, createElement: h, useState } = await import('react')
const { createRoot } = await import('react-dom/client')
const directory = mkdtempSync(new URL('../node_modules/.area-instructions-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
transpileSourceTree(directory)
const moduleAt = name => import(pathToFileURL(`${directory}/${name}.mjs`))
const stub = (name, body) => writeFileSync(`${directory}/${name}.mjs`, body)
stub('shared/ai/ai-settings', 'export const loadAiSettings = () => ({ favorites: [] })')
stub('data/persistence', 'export const getBookAiSettings = async id => ({ speech: { profile: id } })')
stub('features/settings/settings-profiles', `
  export const defaultBookProfileSelections = () => ({})
  export const resolveProfileSettings = () => ({ speech: { profile: 'global' } })
`)
renameSync(`${directory}/features/speech/stt-service.mjs`, `${directory}/features/speech/stt-original.mjs`)
stub('features/speech/stt-service', `
  export { normalizeTranscriptForInsertion } from './stt-original.mjs'
  export let target, profile, cancels = 0
  let state = { status: 'idle' }
  const listeners = new Set()
  export const getSttState = () => state
  export function subscribeSttState(listener) {
    listeners.add(listener)
    listener(state)
    return () => listeners.delete(listener)
  }
  export function emit(status, kind = 'media-prompt', error) {
    state = { status, target: kind, error }
    listeners.forEach(listener => listener(state))
  }
  export async function startSttSession(settings, next) {
    profile = settings.profile
    target = next
    emit('recording-live')
  }
  export function stopSttSession() { target.onFinal('blue'); emit('completed') }
  export function cancelSttSession() { cancels++; target.onCancel(); emit('cancelled') }
`)
const stt = await moduleAt('features/speech/stt-service')
const { default: AreaInstructions } = await moduleAt('features/images/AreaInstructions')
const button = label => [...document.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') || item.textContent.trim()) === label)
const field = () => document.querySelector('textarea[aria-label="Area instructions"]')
const click = label => act(async () => button(label).click())

function setup(t) {
  const submitted = []
  function Editor(props) {
    const [value, setValue] = useState('')
    return h(AreaInstructions, { value, onChange: setValue, onGenerate: () => submitted.push(value), disabled: false, canGenerate: true, ...props })
  }
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  return { submitted, render: props => act(async () => root.render(props ? h(Editor, props) : null)) }
}

test('area instructions accept typing and final dictation, never provisional text', async t => {
  const { render, submitted } = setup(t)
  await render({ bookId: 'book' })
  assert.equal(button('Generate').disabled, true)
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(field(), 'A red jacket')
    field().dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click('Hide instructions')
  assert.equal(field().parentElement.hidden, true)
  await click('Show instructions')
  await click('Generate')
  field().setSelectionRange(2, 5)
  await click('Dictate instructions')
  assert.equal(stt.profile, 'book')
  await act(async () => stt.target.onProvisional('green'))
  assert.equal(field().value, 'A green jacket')
  assert.equal(field().readOnly, true)
  assert.equal(button('Generate').disabled, true)
  await click('Generate')
  await click('Cancel dictation')
  assert.equal(field().value, 'A red jacket')
  field().setSelectionRange(2, 5)
  await click('Dictate instructions')
  await click('Stop dictation')
  assert.equal(field().value, 'A blue jacket')
  assert.equal(field().selectionStart, 6)
  await render({ bookId: 'book', canGenerate: false })
  assert.equal(button('Generate').disabled, true)
  await render({ bookId: 'book' })
  await click('Generate')
  assert.deepEqual(submitted, ['A red jacket', 'A blue jacket'])
})

test('disabling and closing cancel only this area editor’s speech session and invalidate late words', async t => {
  const { render } = setup(t)
  await render({})
  const before = stt.cancels
  await click('Dictate instructions')
  assert.equal(stt.profile, 'global')
  const original = stt.target
  await render({ disabled: true })
  assert.equal(stt.cancels, before + 1)
  assert.equal(original.isValid(), false)
  assert.equal(button('Dictate instructions').disabled, true)
  await render({})
  await click('Dictate instructions')
  await act(async () => original.onFinal('stale'))
  assert.equal(field().value, '')
  await render(null)
  assert.equal(stt.cancels, before + 2)
  assert.equal(stt.target.isValid(), false)
  await act(async () => stt.emit('recording', 'chat'))
  await render({})
  await click('Dictate instructions')
  assert.match(document.querySelector('[role=alert]').textContent, /already active/)
  await render(null)
  assert.equal(stt.cancels, before + 2)
})
