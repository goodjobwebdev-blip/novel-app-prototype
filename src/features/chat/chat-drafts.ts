import { moveMentions, validMentions, type ChatMention } from './chat-mentions.ts'
import type { DiscussionPassage } from './discussion-passage'
// Device-only state. Never write drafts to chat entities, book archives or request history.
type Draft = {
  mentions?: ChatMention[]
  discussion?: DiscussionPassage
  text: string
  revision: string
  start: number
  end: number
  scrollTop: number
}

const volatile = new Map<string, Draft>()
const listeners = new Set<() => void>()

export function draftKey(bookId: string, chatId: string) {
  return 'arc:chat-draft:v1:' + JSON.stringify([bookId, chatId])
}

export function readDraft(key: string): Draft | undefined {
  if (volatile.has(key)) return volatile.get(key)
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return
    const saved = JSON.parse(raw)
    if (typeof saved?.text === 'string' && typeof saved.revision === 'string') return saved
  } catch { /* Storage blocked or malformed. Keep the composer usable. */ }
}

export function subscribeToDrafts(notify: () => void) {
  listeners.add(notify)
  window.addEventListener('storage', notify)
  return () => {
    listeners.delete(notify)
    window.removeEventListener('storage', notify)
  }
}

function store(key: string, value?: Draft) {
  volatile.delete(key)
  try {
    if (value) window.localStorage.setItem(key, JSON.stringify(value))
    else window.localStorage.removeItem(key)
  } catch {
    // When over quota, do not resurrect an older version on the next launch.
    try { window.localStorage.removeItem(key) } catch { /* Private browsing */ }
    if (value) volatile.set(key, value)
  }
  listeners.forEach(notify => notify())
}

// Attaching or replacing a quote creates a fresh UUID. Text edits retain that
// UUID alongside their own revision, so an in-flight send can acknowledge the
// quote independently. Existing drafts with a single UUID are already valid.
function passageRevision(revision: string) {
  return revision.split(':', 1)[0]
}

export function clearDraft(key: string, submittedRevision?: string) {
  const current = readDraft(key)
  if (submittedRevision !== undefined && current?.revision !== submittedRevision) {
    // Typing the next question preserves its text. Retire only the exact quote
    // consumed by this send, even when the same passage was attached again.
    if (current?.discussion && passageRevision(current.revision) === passageRevision(submittedRevision)) setDraftPassage(key)
    return
  }
  store(key)
}

export function setDraftPassage(key: string, discussion?: DiscussionPassage) {
  const draft = readDraft(key)
  if (!discussion && !draft?.text) return clearDraft(key)
  store(key, {
    text: '', start: 0, end: 0, scrollTop: 0, ...draft,
    discussion, revision: crypto.randomUUID(),
  })
}

export function writeDraft(key: string, text: string, input: HTMLTextAreaElement | null, selected?: ChatMention[], caret?: number) {
  const prior = readDraft(key)
  const discussion = prior?.discussion
  if (!text && !discussion) return clearDraft(key)
  const field = input?.value === text ? input : null
  const position = caret ?? (field && field.selectionStart === field.selectionEnd ? field.selectionStart : undefined)
  const mentions = selected ? validMentions(text, selected) : moveMentions(prior?.text ?? '', text, prior?.mentions, position)
  store(key, {
    text, discussion, mentions: mentions.length ? mentions : undefined,
    revision: discussion ? passageRevision(prior.revision) + ':' + crypto.randomUUID() : crypto.randomUUID(),
    start: caret ?? field?.selectionStart ?? text.length, end: caret ?? field?.selectionEnd ?? text.length,
    scrollTop: field?.scrollTop ?? 0,
  })
}

export function rememberDraftPosition(key: string, input: HTMLTextAreaElement) {
  const saved = readDraft(key)
  if (!saved || saved.text !== input.value) return
  const { selectionStart: start, selectionEnd: end, scrollTop } = input
  if (start !== saved.start || end !== saved.end || scrollTop !== saved.scrollTop) {
    store(key, { ...saved, start, end, scrollTop })
  }
}
