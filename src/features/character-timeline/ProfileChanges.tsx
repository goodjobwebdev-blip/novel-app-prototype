import { useMemo } from 'react'
import { compareDrafts } from '../scene-drafts/draft-diff'
import '../scene-drafts/draft-comparison.css'

// Keep context on each side of an edit without repeating a long profile.
function context(text: string, first: boolean, last: boolean) {
  if (text.length <= 220) return text
  const head = first ? '' : text.slice(0, 100).replace(/\p{Surrogate}$/u, '')
  const tail = last ? '' : text.slice(-100).replace(/^\p{Surrogate}/u, '')
  return head + '…' + tail
}

type ProfileChangesProps = { before: string; after: string; previousLabel?: string }

export function ProfileChanges({ before, after, previousLabel }: ProfileChangesProps) {
  const changes = useMemo(() => compareDrafts(before, after), [before, after])
  const previous = previousLabel ? <bdi>{previousLabel}</bdi> : 'baseline'
  if (changes.every(change => change.kind === 'same')) {
    return <p className="draft-diff-equal">No profile changes since {previous}.</p>
  }
  return <section className="draft-diff" aria-label="Profile changes">
    <div className="draft-diff-key">
      <span>Changes since {previous}</span>
      {changes.some(change => change.kind === 'removed') && <span className="draft-diff-removed">Removed</span>}
      {changes.some(change => change.kind === 'added') && <span className="draft-diff-added">Added</span>}
    </div>
    <div className="draft-diff-text" dir="auto">
      {changes.map(({ kind, text }, index) => {
        if (kind === 'same') return context(text, index === 0, index === changes.length - 1)
        const Mark = kind === 'added' ? 'ins' : 'del'
        return <span className="draft-diff-change" key={index}>
          <span className="draft-diff-cue">{kind === 'added' ? 'Added ' : 'Removed '}</span>
          <Mark data-space={!text.trim() || undefined}>{text}</Mark>
          <span className="draft-diff-cue"> End of change. </span>
        </span>
      })}
    </div>
  </section>
}
