// Device-only state. Never write drafts to chat entities, book archives or request history.
type Draft = {
  text: string
  revision: string
  start: number
  end: number
  scrollTop: number
  height: number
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

export function clearDraft(key: string, submittedRevision?: string) {
  if (submittedRevision !== undefined && readDraft(key)?.revision !== submittedRevision) return
  store(key)
}

export function writeDraft(key: string, text: string, input: HTMLTextAreaElement | null) {
  if (!text) return clearDraft(key)
  const field = input?.value === text ? input : null
  store(key, {
    text, revision: crypto.randomUUID(),
    start: field?.selectionStart ?? text.length, end: field?.selectionEnd ?? text.length,
    scrollTop: field?.scrollTop ?? 0, height: input?.offsetHeight ?? 0,
  })
}

export function rememberDraftPosition(key: string, input: HTMLTextAreaElement) {
  const saved = readDraft(key)
  if (!saved || saved.text !== input.value) return
  const { selectionStart: start, selectionEnd: end, scrollTop, offsetHeight: height } = input
  if (start !== saved.start || end !== saved.end || scrollTop !== saved.scrollTop || height !== saved.height) {
    store(key, { ...saved, start, end, scrollTop, height })
  }
}
