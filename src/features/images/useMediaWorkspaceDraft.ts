import { useRef, useState } from 'react'
import { createImageWorkspaceState, type ImageWorkspaceState } from './ImageWorkspace'
import { loadBookImageSettings } from './book-image-settings'
import { emptyImageSettings } from './book-image-settings'
import { loadMediaWorkspaceDraft, saveMediaWorkspaceDraft } from './media-draft-storage'
import type { DiscussionPassage } from '../chat/discussion-passage'
import { prepareSceneDraft } from './scene-composer'
import { textFingerprint } from '../../shared/text-fingerprint'

type Visit = { bookId?: string; state: ImageWorkspaceState; saved?: ImageWorkspaceState; error?: string }

export function useMediaWorkspaceDraft() {
  const [visit, setVisit] = useState<Visit>()
  const opening = useRef(0)
  // Keep failed writes available even after switching Books. Successful drafts
  // are read from IndexedDB on the next visit, so other tabs' edits are visible.
  const pending = useRef(new Map<string | undefined, Visit>())

  async function open(bookId: string | undefined, stillHere: () => boolean, passage?: DiscussionPassage & { draftId: string }) {
    const id = ++opening.current
    const [saved, fingerprint] = await Promise.all([
      loadMediaWorkspaceDraft(bookId), passage && textFingerprint(passage.text),
    ])
    const previous = pending.current.get(bookId)
    const state = previous?.state ?? saved ?? createImageWorkspaceState(await loadBookImageSettings(bookId).catch(emptyImageSettings))
    if (opening.current !== id || !stillHere()) return false
    const next: Visit = { bookId, saved, error: previous?.error, state: {
      ...state, tab: 'gallery', fromGallery: false, gallery: { ...state.gallery, scope: bookId ? 'book' : 'all' },
    } }
    if (passage) {
      if (!bookId || passage.bookId !== bookId) return false
      const { sceneId, draftId } = passage
      // Persist the handoff even if the writer leaves before editing the prompt.
      update(prepareSceneDraft(next.state, { sceneId, draftId }, passage, fingerprint), next)
    } else setVisit(next)
    return true
  }

  function update(state: ImageWorkspaceState, current = visit) {
    if (!current) return
    const { bookId } = current
    const next = { ...current, state }
    setVisit(next)
    pending.current.set(bookId, next)
    // Diff against the last committed version. A failed source write must be
    // retried even if the next change only edits the prompt.
    void saveMediaWorkspaceDraft(state, bookId, current.saved).then(() => {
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
