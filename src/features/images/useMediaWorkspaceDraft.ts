import { useRef, useState } from 'react'
import { createImageWorkspaceState, type ImageWorkspaceState } from './ImageWorkspace'
import { loadBookImageSettings } from './book-image-settings'
import { emptyImageSettings } from './book-image-settings'
import { DraftConflict, type DraftCursor, loadMediaWorkspaceDraft, saveMediaWorkspaceDraft } from './media-draft-storage'
import type { DiscussionPassage } from '../chat/discussion-passage'
import { prepareSceneDraft } from './scene-composer'
import { applyPromptEdit } from './media-composer'
import { revisePrompt } from './media-prompt'
import { textFingerprint } from '../../shared/text-fingerprint'

type Visit = { cursor: DraftCursor; conflict?: boolean; bookId?: string; state: ImageWorkspaceState; saved?: ImageWorkspaceState; error?: string }

export function useMediaWorkspaceDraft() {
  const [visit, setVisit] = useState<Visit>()
  const latest = useRef(visit)
  latest.current = visit
  const opening = useRef(0)
  // Keep failed writes available even after switching Books. Successful drafts
  // are read from IndexedDB on the next visit, so other tabs' edits are visible.
  const pending = useRef(new Map<string | undefined, Visit>())

  async function open(bookId: string | undefined, stillHere: () => boolean,
    { passage, prompt }: { passage?: DiscussionPassage & { draftId: string }; prompt?: string } = {}) {
    const id = ++opening.current
    const cursor: DraftCursor = {}
    const [saved, fingerprint] = await Promise.all([
      loadMediaWorkspaceDraft(bookId, cursor), passage && textFingerprint(passage.text),
    ])
    const previous = pending.current.get(bookId)
    const state = previous?.state ?? saved ?? createImageWorkspaceState(await loadBookImageSettings(bookId).catch(emptyImageSettings))
    if (opening.current !== id || !stillHere()) return false
    const next: Visit = { bookId, saved, cursor, ...previous, state: {
      ...state, tab: 'gallery', fromGallery: false, gallery: { ...state.gallery, scope: bookId ? 'book' : 'all' },
    } }
    if (passage) {
      if (!bookId || passage.bookId !== bookId) return false
      const { sceneId, draftId } = passage
      // Persist the handoff even if the writer leaves before editing the prompt.
      update(prepareSceneDraft(next.state, { sceneId, draftId }, passage, fingerprint), next)
    } else if (prompt !== undefined) {
      // Chat revises the active draft in place, including its normal prompt history.
      const draft = applyPromptEdit(state.draft, revisePrompt(state.draft, prompt))
      update({ ...next.state, tab: 'generate', draft }, next)
    } else setVisit(next)
    return true
  }

  function update(state: ImageWorkspaceState, openingVisit?: Visit) {
    // A queue commit can finish after the writer opens a different Book.
    if (!openingVisit && latest.current?.cursor !== visit?.cursor) return
    const current = openingVisit ?? visit
    if (!current) return
    const { bookId } = current
    const next = { ...current, state }
    setVisit(next)
    pending.current.set(bookId, next)
    // Diff against the last committed version. A failed source write must be
    // retried even if the next change only edits the prompt.
    if (current.conflict) return
    void saveMediaWorkspaceDraft(state, bookId, current.saved, current.cursor).then(() => {
      if (pending.current.get(bookId) !== next) return
      pending.current.delete(bookId)
      setVisit(current => current === next ? { bookId, state, saved: state, cursor: next.cursor } : current)
    }).catch(reason => {
      if (pending.current.get(bookId) !== next) return
      const conflict = reason instanceof DraftConflict
      const failed = { ...next, conflict, error: conflict
        ? 'Another tab changed this draft. Keep both to save this one and put the other in Other drafts.'
        : 'Could not save your media draft. Keep this page open and edit again to retry.' }
      pending.current.set(bookId, failed)
      setVisit(current => current === next ? failed : current)
    })
  }
  async function keepBoth() {
    if (!visit?.conflict) return
    const cursor: DraftCursor = {}
    const { bookId, state, saved } = visit
    try {
      const remote = await loadMediaWorkspaceDraft(bookId, cursor)
      if (latest.current !== visit) return
      // Keep newly parked local work and the other tab's complete list. Do
      // not resurrect parked drafts that were deleted in the other tab.
      const added = state.parked?.filter(row => !saved?.parked?.includes(row)) ?? []
      const parked = [...added, ...(remote ? [remote.draft, ...remote.parked ?? []] : [])]
      update({ ...state, parked }, { bookId, state, saved: remote, cursor })
    } catch {
      setVisit(current => current === visit ? { ...visit, error: 'Could not load the other draft. Keep this page open and try again.' } : current)
    }
  }
  return { visit, update, open, keepBoth }
}
