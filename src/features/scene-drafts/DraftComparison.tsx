import { useMemo } from 'react'
import type { SceneDraft } from './drafts'
import { compareDrafts } from './draft-diff'
import './draft-comparison.css'

export function DraftComparison({ left, right }: { left: SceneDraft; right: SceneDraft }) {
  const changes = useMemo(() => compareDrafts(left.content, right.content), [left.content, right.content])
  if (changes.every(item => item.kind === 'same')) {
    return <p className="draft-diff-equal" role="status">Both drafts have the same prose.</p>
  }
  return <section className="draft-diff" aria-label="Draft comparison">
    <div className="draft-diff-key">
      <span><span className="draft-diff-removed">Removed</span> from {left.name}</span>
      <span><span className="draft-diff-added">Added</span> in {right.name}</span>
    </div>
    <div className="draft-diff-text" dir="auto">
      {changes.map(({ kind, text }, index) => {
        if (kind === 'same') return text
        const Mark = kind === 'added' ? 'ins' : 'del'
        return <span key={index} className="draft-diff-change">
          <span className="draft-diff-cue">{kind === 'added' ? 'Added ' : 'Removed '}</span>
          <Mark data-space={!text.trim() || undefined}>{text}</Mark>
          <span className="draft-diff-cue"> End of change. </span>
        </span>
      })}
    </div>
  </section>
}
