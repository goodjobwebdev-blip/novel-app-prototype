import { useRef, useState } from 'react'
import { createImageWorkspaceState, type ImageWorkspaceState } from './ImageWorkspace'
import { loadBookImageSettings } from './book-image-settings'
import { emptyImageSettings } from './book-image-settings'
import { loadMediaWorkspaceDraft, saveMediaWorkspaceDraft } from './media-draft-storage'

type Visit = { bookId?: string; state: ImageWorkspaceState; saved?: ImageWorkspaceState; error?: string }

export function useMediaWorkspaceDraft() {
  const [visit, setVisit] = useState<Visit>()
  const opening = useRef(0)
  // Keep failed writes available even after switching Books. Successful drafts
  // are read from IndexedDB on the next visit, so other tabs' edits are visible.
  const pending = useRef(new Map<string | undefined, Visit>())

  async function open(bookId: string | undefined, stillHere: () => boolean) {
    const id = ++opening.current
    const saved = await loadMediaWorkspaceDraft(bookId)
    const previous = pending.current.get(bookId)
    const state = previous?.state ?? saved ?? createImageWorkspaceState(await loadBookImageSettings(bookId).catch(emptyImageSettings))
    if (opening.current !== id || !stillHere()) return false
    setVisit({ bookId, saved, error: previous?.error, state: {
      draft: state.draft, tab: 'gallery', gallery: { ...state.gallery, scope: bookId ? 'book' : 'all' },
    } })
    return true
  }

  function update(state: ImageWorkspaceState) {
    if (!visit) return
    const { bookId } = visit
    const next = { ...visit, state }
    setVisit(next)
    pending.current.set(bookId, next)
    // Diff against the last committed version. A failed source write must be
    // retried even if the next change only edits the prompt.
    void saveMediaWorkspaceDraft(state, bookId, visit.saved).then(() => {
      if (pending.current.get(bookId) !== next) return
      pending.current.delete(bookId)
      setVisit(current => current === next ? { bookId, state, saved: state } : current)
    }).catch(() => {
      if (pending.current.get(bookId) !== next) return
      const failed = { ...next, error: 'Could not save your media draft. Keep this page open and edit again to retry.' }
      pending.current.set(bookId, failed)
      setVisit(current => current === next ? failed : current)
    })
  }
  return { visit, update, open }
}
