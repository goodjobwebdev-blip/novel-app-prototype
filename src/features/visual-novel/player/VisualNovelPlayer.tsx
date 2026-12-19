import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronRight, History, RotateCcw } from 'lucide-react'
import Button from '../../../shared/ui/Button'
import { SceneHistory } from './SceneHistory'
import { TurnActions } from './TurnActions'
import './player.css'

export type PlayerElement = { speakerLabel?: string; text: string }
export type PlayerTurn = {
  id: string
  elements: readonly PlayerElement[]
  playerResponse?: string
  /** Total removed by deleting here, including any inactive versions. */
  deletionCount?: number
}

export type PlayerImage = {
  /** The controller can keep supplying the last visible still while another is pending. */
  src?: string
  alt?: string
  status?: 'pending' | 'unavailable'
}

export type VisualNovelPlayerProps = {
  title: string
  /** Complete earlier turns in reading order. Never include the current turn here. */
  history: readonly PlayerTurn[]
  /** Only the revealed prefix is needed. elementCount includes unrevealed lines. */
  turn: PlayerTurn & { elementCount: number }
  elementIndex: number
  image?: PlayerImage
  /** Acknowledge each command with a status or position change, even on failure. */
  status?: 'idle' | 'pending' | 'failed' | 'finished'
  /** A finite script can stop accepting new turns and still support regeneration. */
  canExtend?: boolean
  onNext: () => void
  onRespond: (text: string) => void
  onContinue: () => void
  onRegenerate: (direction?: string) => void
  onFinish?: () => void
  finishPrompt?: string
  onDeleteFromHere: (turnId: string) => void
  onRetry: () => void
  onDismissRetry?: () => void
}

function SceneStill({ src, alt, status }: PlayerImage) {
  const [broken, setBroken] = useState(false)
  const unavailable = broken || status === 'unavailable'
  return <>
    {src && !broken && <img className="vn-still" src={src} alt={alt ?? ''} onError={() => setBroken(true)} />}
    {(unavailable || status === 'pending') && <small className="vn-art-state" role="status">
      {unavailable ? 'Illustration unavailable' : 'Illustrating…'}
    </small>}
  </>
}

export function VisualNovelPlayer(props: VisualNovelPlayerProps) {
  const { turn, elementIndex, history, image, title, status = 'idle', onNext } = props
  const [showHistory, setShowHistory] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const locked = useRef(false)
  const reader = useRef<HTMLElement>(null)
  const line = turn.elements[elementIndex]
  const atEnd = elementIndex + 1 === turn.elementCount
  const busy = submitted || status === 'pending'
  const canAdvance = !atEnd && !busy && !showHistory

  useLayoutEffect(() => {
    locked.current = false
    setSubmitted(false)
  }, [status, turn.id, elementIndex])

  useLayoutEffect(() => {
    if (reader.current) reader.current.scrollTop = 0
  }, [turn.id, elementIndex])

  // Close the gap between a tap/submit and the controller acknowledging the intent.
  function submit(action: () => void) {
    if (locked.current || busy) return
    locked.current = true
    setSubmitted(true)
    action()
  }

  function advance() {
    if (!canAdvance || locked.current) return
    // Keep focus on the reader even when advancing removes the Next button.
    reader.current?.focus({ preventScroll: true })
    submit(onNext)
  }

  function readKey(event: KeyboardEvent<HTMLElement>) {
    if (!canAdvance || event.defaultPrevented || event.nativeEvent.isComposing
      || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    if (event.target !== event.currentTarget && !(event.target as HTMLElement).hasAttribute('data-next')) return
    if (!['ArrowRight', 'Enter', ' '].includes(event.key)) return
    event.preventDefault()
    if (!event.repeat) advance()
  }

  if (!line || !Number.isSafeInteger(elementIndex) || elementIndex < 0
    || !Number.isSafeInteger(turn.elementCount) || turn.elements.length > turn.elementCount) {
    return <p role="alert">This reading position is unavailable.</p>
  }

  return <section ref={reader} className="vn-player" aria-label={title} onKeyDown={readKey}
    tabIndex={canAdvance ? 0 : -1}>
    <div className="vn-scene">
      <header className="vn-header">
        <h2>{title}</h2>
        <Button variant="ghost" leadingIcon={<History />} aria-haspopup="dialog"
          onClick={() => setShowHistory(true)}>History</Button>
      </header>
      {image && <SceneStill key={image.src} {...image} />}
      {canAdvance && <button className="vn-tap" type="button" aria-label="Read next line"
        data-next="" tabIndex={-1} onClick={advance} />}
      <div className="vn-caption">
        <div className="vn-copy" aria-live="polite" aria-atomic="true">
          <strong>{line.speakerLabel?.trim() || 'Narrator'}</strong>
          <p>{line.text}</p>
        </div>
        <div className="vn-controls">
          {busy && <span role="status">Working…</span>}
          {!busy && status === 'failed' && <div className="vn-row vn-error">
            <span role="alert">The last action failed. Retry it unchanged?</span>
            <Button leadingIcon={<RotateCcw />} onClick={() => submit(props.onRetry)}>Retry</Button>
          </div>}
          {!atEnd ? <div className="vn-row vn-progress">
            <span>Line {elementIndex + 1} of {turn.elementCount}</span>
            <Button data-next="" disabled={!canAdvance} variant="ghost" trailingIcon={<ChevronRight />}
              onClick={advance}>Next</Button>
          </div> : status === 'finished' ? <span role="status">Scene complete</span>
            : <TurnActions key={turn.id} submit={submit} busy={busy} onRespond={props.onRespond}
                canExtend={props.canExtend} onContinue={props.onContinue} onDismissRetry={props.onDismissRetry}
                onRegenerate={props.onRegenerate} onFinish={props.onFinish} finishPrompt={props.finishPrompt} />}
        </div>
      </div>
    </div>
    {showHistory && <SceneHistory key={turn.id} busy={busy} onClose={() => setShowHistory(false)}
      turns={[...history, { ...turn, elements: turn.elements.slice(0, elementIndex + 1) }]}
      onDelete={id => {
        setShowHistory(false)
        submit(() => props.onDeleteFromHere(id))
      }} />}
  </section>
}
