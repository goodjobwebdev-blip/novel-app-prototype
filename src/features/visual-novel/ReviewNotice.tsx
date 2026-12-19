import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import type { DraftKey, Story } from '../interactive-story/types'
import { readOpeningChanges, type OpeningChange } from './live/opening-changes'

type NoticeProps = {
  draft: DraftKey
  noticeId: string
  restart: boolean
  onView: () => void
}

export function ReviewNotice({ draft, noticeId, restart, onView }: NoticeProps) {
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
    <span role="status"><strong>Needs review.</strong> {restart
      ? 'This draft still uses its original opening.' : 'Later scenes exclude this outcome.'}</span>
    <Button size="small" variant="ghost" aria-haspopup="dialog" onClick={onView}>View changes</Button>
    <IconButton aria-label="Dismiss review notice" onClick={dismiss}><X /></IconButton>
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

export function ReviewDetails({ story, expanded, restart }: { story: Story; expanded: boolean; restart: boolean }) {
  const [open, setOpen] = useState(expanded)
  return <details className="vn-review-details" open={open}
    onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>View changes</summary>
    {open && <>
      <p>{restart
        ? 'To restart, restore the original Book and scene settings and earlier endings, or start a new draft.'
        : 'This draft keeps its original opening. History stays available. Later scenes exclude this outcome.'}</p>
      <Comparison story={story} />
    </>}
  </details>
}
