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

// Keep the revision we edited against. A retry must never replace a different
// tab's draft (or undo its clear). A missing draft is a pending deletion.
type Pending = { base: string | null; draft?: Draft; retirePrevious?: boolean }
type Entry = {
  raw?: string | null
  saved?: Draft
  pending?: Pending
  blocked?: boolean
  restored?: boolean
}
const entries = new Map<string, Entry>()
const listeners = new Set<() => void>()

export function draftKey(bookId: string, chatId: string) {
  return 'arc:chat-draft:v1:' + JSON.stringify([bookId, chatId])
}

function isDraft(value: unknown): value is Draft {
  return !!value && typeof value === 'object' && 'text' in value && 'revision' in value &&
    typeof value.text === 'string' && typeof value.revision === 'string'
}

// If even the tab copy failed, warn before leaving, including after a
// conversation switch. Browsers can skip beforeunload, especially on mobile.
const memoryOnly = new Set<string>()
function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault()
  event.returnValue = ''
}

// sessionStorage survives a same-tab reload, but may itself be blocked or
// full. Never let an older tab copy stand in for a more recent failed edit.
function checkpoint(key: string, pending?: Pending) {
  if (typeof window === 'undefined') return
  memoryOnly.delete(key)
  try {
    if (pending) window.sessionStorage.setItem(key, JSON.stringify(pending))
    else window.sessionStorage.removeItem(key)
  } catch {
    try { window.sessionStorage.removeItem(key) } catch { /* Storage blocked. */ }
    if (pending && pending.draft?.revision !== pending.base) memoryOnly.add(key)
  }
  if (memoryOnly.size) window.addEventListener('beforeunload', warnBeforeUnload)
  else window.removeEventListener('beforeunload', warnBeforeUnload)
}

function restore(key: string): Pending | undefined {
  try {
    const raw = window.sessionStorage.getItem(key)
    if (!raw) return
    const copy = JSON.parse(raw)
    if ((copy?.base === null || typeof copy?.base === 'string') &&
        (copy.draft === undefined || isDraft(copy.draft))) return copy
  } catch { /* No usable tab copy. */ }
}

function entryFor(key: string): Entry {
  let entry = entries.get(key)
  if (!entry) {
    entry = { pending: restore(key), restored: true }
    entries.set(key, entry)
  }
  // Keep the last readable snapshot if permissions change while editing.
  let raw: string | null
  try { raw = window.localStorage.getItem(key) } catch {
    entry.blocked = true
    return entry
  }
  entry.blocked = false
  if (raw !== entry.raw) {
    // Subscribers check on every input. Parse only when the stored copy changes.
    entry.raw = raw
    let saved: unknown
    try { saved = raw && JSON.parse(raw) } catch { /* Ignore malformed drafts. */ }
    entry.saved = isDraft(saved) ? saved : undefined
  }
  const pending = entry.pending
  if (pending && pending.base !== (entry.saved?.revision ?? null) &&
      (!pending.draft || pending.draft.revision === pending.base || pending.draft.revision === entry.saved?.revision)) {
    // A clear or cursor movement belongs only to its original revision.
    entry.pending = undefined
    checkpoint(key)
  }
  return entry
}

function currentDraft({ pending, saved }: Entry) {
  return pending ? pending.draft : saved
}

export function readDraft(key: string) {
  return currentDraft(entryFor(key))
}

export function draftStatus(key: string) {
  const { pending, saved, blocked, restored } = entryFor(key)
  if (pending) {
    if (!pending.draft) return 'clearing'
    if (!blocked && pending.base !== (saved?.revision ?? null)) return 'conflict'
    return pending.draft.revision === pending.base ? 'position' : 'pending'
  }
  if (blocked) return 'blocked'
  return restored && saved ? 'restored' : 'saved'
}

export function subscribeToDrafts(notify: () => void) {
  listeners.add(notify)
  window.addEventListener('storage', notify)
  return () => {
    listeners.delete(notify)
    window.removeEventListener('storage', notify)
  }
}

function removeSaved(key: string) {
  try { window.localStorage.removeItem(key) } catch {
    // Some browsers deny deletion but still permit replacing the value.
    window.localStorage.setItem(key, 'null')
  }
}

function store(key: string, entry: Entry, draft?: Draft, options: { retirePrevious?: boolean; replace?: boolean } = {}) {
  const revision = entry.saved?.revision ?? null
  const base = entry.pending && !options.replace ? entry.pending.base : revision
  const conflict = !entry.blocked && base !== revision
  const retirePrevious = options.retirePrevious || (!options.replace && entry.pending?.retirePrevious)
  let pending: Pending | undefined
  if (entry.blocked || conflict) {
    // Clearing a conflicting local edit abandons only this tab's version.
    if (draft || !conflict) pending = { draft, base, retirePrevious: !draft || retirePrevious }
  } else {
    try {
      const raw = draft ? JSON.stringify(draft) : null
      if (raw) window.localStorage.setItem(key, raw)
      else removeSaved(key)
      entry.raw = raw
      entry.saved = draft
      if (draft?.revision !== revision) entry.restored = false
    } catch {
      pending = { draft, base, retirePrevious: !draft || retirePrevious }
      // A submitted message or deliberately detached passage is no longer
      // a valid fallback, even if saving the *next* question failed.
      if (draft && retirePrevious && base) {
        try {
          removeSaved(key)
          pending.base = null
          entry.raw = null
          entry.saved = undefined
        } catch { /* Retry with the original base. */ }
      }
    }
  }
  if (pending || entry.pending) checkpoint(key, pending)
  entry.pending = pending
  listeners.forEach(notify => notify())
}

export function resumeDrafts() {
  // Other conversations may have been left with edits in memory too.
  for (const [key, entry] of entries) {
    if (entry.pending) retryDraft(key)
  }
  // Recheck previously blocked reads even when there was nothing to save.
  listeners.forEach(notify => notify())
}

export function retryDraft(key: string, replace = false) {
  const entry = entryFor(key)
  if (entry.pending) store(key, entry, entry.pending.draft, { replace })
  else listeners.forEach(notify => notify())
}

// Attaching or replacing a quote creates a fresh UUID. Text edits retain that
// UUID alongside their own revision, so an in-flight send can acknowledge the
// quote independently. Existing drafts with a single UUID are already valid.
function passageRevision(revision: string) {
  return revision.split(':', 1)[0]
}

export function draftBase(key: string) {
  const { pending, saved } = entryFor(key)
  return pending ? pending.base : saved?.revision
}

export function clearDraft(key: string, submittedRevision?: string, submittedBase: string | null = submittedRevision ?? null) {
  const entry = entryFor(key)
  const current = currentDraft(entry)
  if (submittedRevision !== undefined && current?.revision !== submittedRevision) {
    // Typing the next question preserves its text. Retire only the exact quote
    // consumed by this send, even when the same passage was attached again.
    if (!current) return
    const base = entry.pending?.base
    const retirePrevious = !!base && (base === submittedRevision || base === submittedBase)
    if (current.discussion && passageRevision(current.revision) === passageRevision(submittedRevision)) {
      const next = current.text ? { ...current, discussion: undefined, revision: crypto.randomUUID() } : undefined
      store(key, entry, next, { retirePrevious: retirePrevious || !!entry.saved?.discussion })
    } else if (retirePrevious) {
      store(key, entry, current, { retirePrevious })
    }
    return
  }
  store(key, entry)
}

export function setDraftPassage(key: string, discussion?: DiscussionPassage) {
  const entry = entryFor(key)
  const draft = currentDraft(entry)
  if (!discussion && !draft?.text) return store(key, entry)
  store(key, entry, {
    text: '', start: 0, end: 0, scrollTop: 0, ...draft,
    discussion, revision: crypto.randomUUID(),
  }, { retirePrevious: !!entry.saved?.discussion && !discussion })
}

export function writeDraft(key: string, text: string, input: HTMLTextAreaElement | null, selected?: ChatMention[], caret?: number) {
  const entry = entryFor(key)
  const prior = currentDraft(entry)
  const discussion = prior?.discussion
  if (!text && !discussion) return store(key, entry)
  const field = input?.value === text ? input : null
  const position = caret ?? (field && field.selectionStart === field.selectionEnd ? field.selectionStart : undefined)
  const mentions = selected ? validMentions(text, selected) : moveMentions(prior?.text ?? '', text, prior?.mentions, position)
  store(key, entry, {
    text, discussion, mentions: mentions.length ? mentions : undefined,
    revision: discussion ? passageRevision(prior.revision) + ':' + crypto.randomUUID() : crypto.randomUUID(),
    start: caret ?? field?.selectionStart ?? text.length, end: caret ?? field?.selectionEnd ?? text.length,
    scrollTop: field?.scrollTop ?? 0,
  })
}

// Cancel before Send commits must restore the exact submitted revision.
// Never roll back a passage that was consumed or replaced independently.
export function restoreDraft(key: string, opening: Draft) {
  const entry = entryFor(key)
  const current = currentDraft(entry)
  if ((opening.discussion || current?.discussion) &&
      (!current || passageRevision(opening.revision) !== passageRevision(current.revision))) {
    return writeDraft(key, opening.text, null, opening.mentions)
  }
  store(key, entry, opening)
}

export function rememberDraftPosition(key: string, input: HTMLTextAreaElement) {
  const entry = entryFor(key)
  const saved = currentDraft(entry)
  if (!saved || saved.text !== input.value) return
  const { selectionStart: start, selectionEnd: end, scrollTop } = input
  if (start !== saved.start || end !== saved.end || scrollTop !== saved.scrollTop) {
    store(key, entry, { ...saved, start, end, scrollTop })
  }
}
