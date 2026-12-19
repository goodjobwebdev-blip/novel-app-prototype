import { useId, useLayoutEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import Button, { IconButton } from '../../../shared/ui/Button'
import type { PlayerTurn } from './VisualNovelPlayer'

type Props = {
  turns: readonly PlayerTurn[]
  busy: boolean
  onDelete: (turnId: string) => void
  onClose: () => void
}

export function SceneHistory({ turns, busy, onDelete, onClose }: Props) {
  const title = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const [target, setTarget] = useState<string | null>(null)
  const index = turns.findIndex(turn => turn.id === target)
  const activeCount = turns.length - index
  const count = Math.max(activeCount, turns[index]?.deletionCount ?? 0)
  const confirming = index >= 0
  const leave = () => confirming ? setTarget(null) : onClose()

  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])

  useLayoutEffect(() => {
    const node = dialog.current!
    if (confirming) node.querySelector('button')?.focus()
    else node.querySelector('h2')?.focus()
  }, [confirming])

  return <dialog ref={dialog} className="vn-history" aria-labelledby={title} onCancel={event => {
    event.preventDefault()
    leave()
  }}>
    {confirming ? <>
      <h2 id={title}>Delete from turn {index + 1}?</h2>
      <p>This will permanently remove {count} {count === 1 ? 'turn' : 'turns'}, including the current turn
        {count > activeCount ? ' and earlier versions' : ''}.</p>
      <div className="vn-row">
        <Button onClick={leave}>Cancel</Button>
        <Button variant="danger" disabled={busy} onClick={() => onDelete(turns[index].id)}>
          Delete {count} {count === 1 ? 'turn' : 'turns'}
        </Button>
      </div>
    </> : <>
      <header className="vn-row">
        <h2 id={title} tabIndex={-1}>History</h2>
        <IconButton aria-label="Close history" onClick={onClose}><X /></IconButton>
      </header>
      <ol>
        {turns.map((turn, i) => <li key={turn.id}>
          <div className="vn-row">
            <h3>Turn {i + 1}</h3>
            <Button variant="ghost" disabled={busy} aria-label={`Delete from here, turn ${i + 1}`}
              onClick={() => setTarget(turn.id)}>Delete from here</Button>
          </div>
          {turn.playerResponse && <p><strong>You</strong>{turn.playerResponse}</p>}
          {turn.originalReply && <details className="vn-original-reply">
            <summary>Original input</summary>
            {turn.originalReply.map(part => <div key={part.kind}>
              {part.kind === 'say' ? 'Say' : 'Do'} · {part.text}
            </div>)}
          </details>}
          {turn.elements.map((line, j) => <p key={j}>
            <strong>{line.speakerLabel?.trim() || 'Narrator'}</strong>{line.text}
          </p>)}
        </li>)}
      </ol>
    </>}
  </dialog>
}
