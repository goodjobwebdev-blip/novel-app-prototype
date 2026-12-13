import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<html><body><main><div id="root"></div></main></body></html>', { url: 'https://arc.test/' })
after(() => dom.window.close())
for (const key of ['window', 'document', 'HTMLElement', 'HTMLTextAreaElement', 'Event']) globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const directory = mkdtempSync(new URL('../node_modules/.chat-input-test-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
buildSync({
  stdin: { contents: `
    export { MentionComposer } from './src/features/chat/MentionComposer'
    export { default as ExpandableTextInput } from './src/shared/ui/ExpandableTextInput'
    export { ChatDrawer } from './src/features/writing/ArcDrawer'
    export * from './src/features/chat/chat-drafts'
  `, resolveDir: new URL('..', import.meta.url).pathname, loader: 'tsx' },
  jsx: 'automatic', bundle: true, packages: 'external', format: 'esm',
  outfile: `${directory}/composer.mjs`, loader: { '.css': 'empty' }, logLevel: 'silent',
})
const React = await import('react')
const { act, createElement: h } = React
const { createRoot } = await import('react-dom/client')
const { flushSync } = await import('react-dom')
const { MentionComposer, ExpandableTextInput, ChatDrawer, draftKey, readDraft, writeDraft, clearDraft, subscribeToDrafts } = await import(pathToFileURL(`${directory}/composer.mjs`))
const chat = { id: 'chat', bookId: 'book', type: 'chat' }
const key = draftKey(chat.bookId, chat.id)
function Harness() {
  const revision = React.useSyncExternalStore(subscribeToDrafts, () => readDraft(key)?.revision)
  const draft = React.useMemo(() => readDraft(key), [revision])
  const value = draft?.text ?? ''
  const inputRef = React.useRef(null)
  const [collapsed, onCollapse] = React.useState(false)
  return h(ChatDrawer, { value, inputRef, collapsed, onCollapse, onSettings: () => {},
    input: h(MentionComposer, { chat, value, mentions: draft?.mentions ?? [], inputRef,
      onChange: (text, mentions, caret) => writeDraft(key, text, inputRef.current, mentions, caret),
    }, h(ExpandableTextInput, { ref: inputRef, value, onChange: text => writeDraft(key, text, inputRef.current), 'aria-label': 'Chat message' })),
  })
}

test('each native keyboard input appears on its first event in the chat drawer', async t => {
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()); clearDraft(key) })
  await act(async () => root.render(h(Harness)))
  const field = document.querySelector('textarea')
  await act(async () => field.focus())
  // Browsers can flush updates between native capture and bubble listeners.
  // JSDOM dispatch is synchronous, so explicitly exercise that checkpoint.
  const checkpoint = () => flushSync(() => {})
  field.addEventListener('input', checkpoint)
  t.after(() => field.removeEventListener('input', checkpoint))
  for (const letter of 'hello') {
    const expected = field.value + letter
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, expected)
      field.dispatchEvent(new dom.window.InputEvent('input', { bubbles: true, inputType: 'insertText', data: letter }))
    })
    assert.equal(field.value, expected, 'a single keyboard input must not be reverted')
    assert.equal(readDraft(key)?.text, expected, 'the first input must reach the draft store')
    assert.ok(document.activeElement === field, 'typing must retain focus')
  }
})
