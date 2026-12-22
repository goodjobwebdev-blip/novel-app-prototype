import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import type { DraftKey, Story } from '../interactive-story/types'
import { readOpeningChanges, type OpeningChange } from './live/opening-changes'

type NoticeProps = {
  draft: DraftKey
  noticeId: string
  onView: () => void
}

export function RestartNotice({ draft, noticeId, onView }: NoticeProps) {
  const storageKey = 'arc.vn.dismissedReview.' + JSON.stringify([draft.bookId, draft.sceneId, draft.draftId])
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(storageKey) === noticeId } catch { return false }
  })

  function dismiss() {
    setDismissed(true)
    try { localStorage.setItem(storageKey, noticeId) } catch { /* Still hide it for this visit. */ }
  }

  if (dismissed) return null
  return <div className="vn-continuity vn-review-notice">
    <span role="status"><strong>Restart unavailable.</strong> This draft still uses its original opening.</span>
    <Button size="small" variant="ghost" aria-haspopup="dialog" onClick={onView}>View changes</Button>
    <IconButton aria-label="Dismiss restart notice" onClick={dismiss}><X /></IconButton>
  </div>
}

function Comparison({ story }: { story: Story }) {
  const [changes, setChanges] = useState<OpeningChange[] | null>()
  useEffect(() => {
    let active = true
    readOpeningChanges(story).then(rows => {
      if (active) setChanges(rows)
    }).catch(() => { if (active) setChanges(null) })
    return () => { active = false }
  }, [story])

  if (changes === undefined) return <p role="status">Comparing with the current Book…</p>
  if (!changes) return <p role="status">Could not load the comparison. Reopen this section to try again.</p>
  if (!changes.length) return <p>This draft doesn’t have enough saved detail to identify the exact change.
    Some earlier scenes and endings have no saved text to compare.</p>
  return <>{changes.map(({ label, before, now }, index) =>
    <details className="vn-change" key={index} open={changes.length === 1}>
      <summary>{label}</summary>
      <dl>
        <dt>Before</dt><dd>{before || <em>Empty</em>}</dd>
        <dt>Now</dt><dd>{now || <em>Empty</em>}</dd>
      </dl>
    </details>)}</>
}

type EndingActionsProps = {
  main: boolean
  disabled: boolean
  model: string
  modelError: string
  onAcknowledge: () => void
  onRegenerate: () => void
}

export function EndingActions({ main, disabled, model, modelError, onAcknowledge, onRegenerate }: EndingActionsProps) {
  const [confirmModel, setConfirmModel] = useState('')
  return <div className="vn-ending-actions">
    <p>{main
      ? 'Later scenes still use this ending. No action is needed.'
      : 'This ending stays in the alternate draft. Only the main draft supplies later scenes.'}</p>
    {confirmModel && confirmModel === model ? <>
      <p>Replace the summary with one generated from your saved playthrough? {model} may use several requests and charge credits.</p>
      <Button size="small" variant="primary" disabled={disabled} onClick={onRegenerate}>Replace summary</Button>
      <Button size="small" variant="ghost" disabled={disabled} onClick={() => setConfirmModel('')}>Cancel</Button>
    </> : <>
      <Button size="small" variant="primary" disabled={disabled} onClick={onAcknowledge}>Mark as seen</Button>
      <Button size="small" disabled={disabled || !model} onClick={() => setConfirmModel(model)}>Regenerate summary</Button>
      {modelError && <small>{modelError}</small>}
    </>}
  </div>
}

export function ReviewDetails({ story, noticeId, expanded, restart, children }: {
  story: Story; noticeId: string; expanded: boolean; restart: boolean; children?: ReactNode
}) {
  const [open, setOpen] = useState(expanded)
  return <details className="vn-review-details" open={open}
    onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>View changes</summary>
    {/* Refresh the comparison and reset any paid confirmation without closing the section. */}
    {open && <Fragment key={noticeId}>
      <p>{restart
        ? 'To restart, restore the original Book and scene settings and earlier endings, or start a new draft.'
        : 'Compare the original opening with the current Book. Your saved lines stay in History.'}</p>
      <Comparison story={story} />
      {children}
    </Fragment>}
  </details>
}
