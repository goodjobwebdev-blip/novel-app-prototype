import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, Eye, EyeOff, History, RotateCcw } from 'lucide-react'
import Button, { IconButton } from '../../../shared/ui/Button'
import { LiveReplies, type LiveControls } from './LiveReplies'
import type { ReplyPart } from '../../interactive-story/types'
import type { ReadPictures } from '../media/useScenePictures'
import { SceneHistory } from './SceneHistory'
import { TurnActions } from './TurnActions'
import { useReadingPages } from './useReadingPages'
import './player.css'

export type PlayerElement = { speakerLabel?: string; text: string }
export type PlayerTurn = {
  id: string
  elements: readonly PlayerElement[]
  playerResponse?: string
  originalReply?: ReplyPart[]
  /** Total removed by deleting here, including any inactive versions. */
  deletionCount?: number
}

export type PlayerImage = {
  /** The controller can keep supplying the last visible still while another is pending. */
  src?: string
  alt?: string
  status?: 'pending' | 'unavailable'
}

/** A temporary position within the revealed lines. Undefined follows the saved cursor. */
export type ReviewPosition = { turnIndex: number; elementIndex: number }

export type VisualNovelPlayerProps = {
  title: string
  /** Complete earlier turns in reading order. Never include the current turn here. */
  history: readonly PlayerTurn[]
  /** Only the revealed prefix is needed. elementCount includes unrevealed lines. */
  turn: PlayerTurn & { elementCount: number }
  elementIndex: number
  review?: ReviewPosition
  onReview: (position?: ReviewPosition) => void
  readPictures?: ReadPictures
  illustrate?: (turnId: string, elementIndex: number) => ReactNode
  image?: PlayerImage
  /** Acknowledge each command with a status or position change, even on failure. */
  status?: 'idle' | 'pending' | 'failed' | 'finished'
  /** A finite script can stop accepting new turns and still support regeneration. */
  canExtend?: boolean
  onNext: () => void
  live?: LiveControls
  onRespond: (text: string) => void
  onContinue: () => void
  onRegenerate: (direction?: string) => void
  onFinish?: () => void
  finishPrompt?: string
  onDeleteFromHere: (turnId: string) => void
  onRetry: () => void
  onDismissRetry?: () => void
}

export function VisualNovelPlayer(props: VisualNovelPlayerProps) {
  const { turn, elementIndex, history, image, title, status = 'idle', onNext, review, onReview } = props
  const turnIndex = review?.turnIndex ?? history.length
  const shown = history[turnIndex] ?? turn
  const index = review?.elementIndex ?? elementIndex
  const count = shown === turn ? turn.elementCount : shown.elements.length
  const [brokenSrc, setBrokenSrc] = useState<string>()
  const broken = !!image?.src && image.src === brokenSrc
  const hasArt = !!image?.src && !broken
  const [artOnly, setArtOnly] = useState(false)
  // The live scene reports job status in its controls. A failed image decode
  // is local to this player and should never interrupt a pending replacement.
  const unavailable = image?.status !== 'pending' && (broken || image?.status === 'unavailable')
  const [showHistory, setShowHistory] = useState(false)
  const [editTurn, setEditTurn] = useState<string>()
  const [submitted, setSubmitted] = useState(false)
  const locked = useRef(false)
  const { reader, copy, more, revealMore, gestures, tap } = useReadingPages(shown.id, index, advance)
  const line = shown.elements[index]
  const atEnd = elementIndex + 1 === turn.elementCount
  const busy = submitted || status === 'pending'
  const earlyEdit = editTurn === turn.id
  const canMove = !busy && !showHistory && !earlyEdit
  const canBack = canMove && (turnIndex > 0 || index > 0)
  const canRead = canMove && (!!review || !atEnd || more)
  useLayoutEffect(() => { setEditTurn(undefined) }, [turn.id, elementIndex])

  useLayoutEffect(() => {
    setArtOnly(false)
  }, [shown.id, index, hasArt])

  useLayoutEffect(() => {
    locked.current = false
    setSubmitted(false)
  }, [status, turn.id, elementIndex])

  // Close the gap between a tap/submit and the controller acknowledging the intent.
  function submit(action: () => void) {
    if (locked.current || busy) return
    locked.current = true
    setSubmitted(true)
    action()
  }

  function back() {
    if (artOnly || !canBack || locked.current) return
    reader.current?.focus({ preventScroll: true })
    onReview(index > 0
      ? { turnIndex, elementIndex: index - 1 }
      : { turnIndex: turnIndex - 1, elementIndex: history[turnIndex - 1].elements.length - 1 })
  }

  function advance() {
    if (artOnly || !canRead || locked.current) return
    // Keep focus on the reader even when advancing removes the Next button.
    reader.current?.focus({ preventScroll: true })
    if (revealMore()) return
    if (!review) {
      if (!atEnd) submit(onNext)
      return
    }
    // Rereading never submits a command, even when crossing a turn boundary.
    const next = index + 1 < shown.elements.length
      ? { turnIndex, elementIndex: index + 1 }
      : { turnIndex: turnIndex + 1, elementIndex: 0 }
    onReview(next.turnIndex === history.length && next.elementIndex === elementIndex ? undefined : next)
  }

  function readKey(event: KeyboardEvent<HTMLElement>) {
    if (artOnly || !canMove || event.defaultPrevented || event.nativeEvent.isComposing
      || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    const target = event.target as HTMLElement
    const navigation = target === event.currentTarget || target.hasAttribute('data-next') || target.hasAttribute('data-back')
    if (!navigation) return
    if (event.key === 'ArrowLeft' && canBack) {
      event.preventDefault()
      if (!event.repeat) back()
      return
    }
    if (!canRead || (target.hasAttribute('data-back') && event.key !== 'ArrowRight')) return
    if (!['ArrowRight', 'Enter', ' '].includes(event.key)) return
    event.preventDefault()
    if (!event.repeat) advance()
  }

  if (!line || !Number.isSafeInteger(elementIndex) || elementIndex < 0
    || !Number.isSafeInteger(turn.elementCount) || turn.elements.length > turn.elementCount) {
    return <p role="alert">This reading position is unavailable.</p>
  }

  // The illustration fills the viewport of the reader, independent of the
  // height and scroll position of the current passage.
  return <div className="vn-stage">
    {hasArt && <>
      <img className="vn-still" key={image.src} src={image.src}
        alt={image.alt ?? ''} onError={() => setBrokenSrc(image.src)} />
      <IconButton className="vn-text-toggle" aria-label={artOnly ? 'Show turn text' : 'Hide turn text'}
        onClick={() => setArtOnly(hidden => !hidden)}
        onKeyDown={event => { if (event.key === 'Escape') setArtOnly(false) }}>
        {artOnly ? <Eye /> : <EyeOff />}
      </IconButton>
    </>}
    <section ref={reader} className="vn-player" aria-label={title} onKeyDown={readKey} inert={artOnly}
      tabIndex={canRead || canBack ? 0 : -1} {...gestures}>
      <div className="vn-scene">
        <header className="vn-header">
          <h2>{title}</h2>
          {props.illustrate?.(shown.id, index)}
          <Button className="vn-history-toggle" variant="ghost" leadingIcon={<History />} aria-label="History" aria-haspopup="dialog"
            onClick={() => setShowHistory(true)}>History</Button>
        </header>
        {(unavailable || (!props.illustrate && image?.status === 'pending')) && <small className="vn-art-state" role="status">
          {unavailable ? 'Illustration unavailable' : 'Illustrating…'}
        </small>}
        {canRead && <button className="vn-tap" type="button" aria-label={more ? 'Read more of this line' : 'Read next line'}
          data-next="" tabIndex={-1} onClick={tap} />}
        {more && canRead && <Button className="vn-more" data-next="" trailingIcon={<ChevronDown />}
          onClick={advance}>More</Button>}
        <div className="vn-caption">
          <div ref={copy} className="vn-copy" aria-live="polite" aria-atomic="true" onClick={canRead ? tap : undefined}>
            <strong>{line.speakerLabel?.trim() || 'Narrator'}</strong>
            <p>{line.text}</p>
          </div>
          <div className="vn-controls">
            {busy && <span role="status">Working…</span>}
            {!review && !busy && status === 'failed' && <div className="vn-row vn-error">
              <span role="alert">The last action failed. Retry it unchanged?</span>
              <Button leadingIcon={<RotateCcw />} onClick={() => submit(props.onRetry)}>Retry</Button>
            </div>}
            {!earlyEdit && (!atEnd || turnIndex > 0 || index > 0 || review) && <div className="vn-row vn-progress">
              <Button data-back="" disabled={!canBack} variant="ghost" leadingIcon={<ChevronLeft />}
                onClick={back}>Back</Button>
              <span>Line {index + 1} of {count}</span>
              {review || !atEnd ? <Button data-next="" disabled={!canRead} variant="ghost" trailingIcon={<ChevronRight />}
                onClick={advance}>Next</Button> : null}
            </div>}
            {review && <Button className="vn-latest" size="small" variant="ghost" disabled={!canMove}
              onClick={() => { reader.current?.focus({ preventScroll: true }); onReview() }}>Return to latest</Button>}
            {/* Keep a pending reply mounted while looking back, without exposing its actions. */}
            <div className="vn-current-actions" hidden={!!review}>
              {earlyEdit && props.live && turn.originalReply ? <LiveReplies busy={busy} live={props.live}
                original={turn.originalReply} onDismissRetry={props.onDismissRetry} submit={submit}
                closeEdit={() => { props.onDismissRetry?.(); setEditTurn(undefined) }} />
                : !atEnd ? props.live && turn.originalReply && elementIndex < turn.originalReply.length &&
                  <Button variant="ghost" disabled={!canRead} onClick={() => {
                    props.onDismissRetry?.()
                    setEditTurn(turn.id)
                  }}>Edit reply</Button>
                : status === 'finished' ? <span role="status">Scene complete</span>
                : <TurnActions key={turn.id} live={props.live} original={turn.originalReply} submit={submit} busy={busy || !!review} onRespond={props.onRespond}
                    canExtend={props.canExtend} onContinue={props.onContinue} onDismissRetry={props.onDismissRetry}
                    onRegenerate={props.onRegenerate} onFinish={props.onFinish} finishPrompt={props.finishPrompt} />}
            </div>
          </div>
        </div>
      </div>
      {showHistory && <SceneHistory key={turn.id} busy={busy} readPictures={props.readPictures} onClose={() => setShowHistory(false)}
        turns={[...history, { ...turn, elements: turn.elements.slice(0, elementIndex + 1) }]}
        onDelete={id => {
          setShowHistory(false)
          submit(() => props.onDeleteFromHere(id))
        }} />}
    </section>
  </div>
}
