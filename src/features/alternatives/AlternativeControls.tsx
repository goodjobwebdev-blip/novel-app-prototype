import { useId, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronLeft, ChevronRight, Plus, X } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import { proseText } from '../editor/document-projection.ts'
import './alternatives.css'

type Props = {
  versions: readonly { text: string; instruction: string }[]
  index: number
  open: boolean
  hidden: boolean
  disabled: boolean
  onOpen: () => void
  onClose: () => void
  onSelect: (index: number) => void
  onGenerate: () => void
}

function AlternativeBar({ versions, index, open, onOpen, onSelect, onGenerate, disabled }: Props) {
  const countId = useId()
  const pointer = useRef<{ id: number; x: number; y: number } | null>(null)
  const dragged = useRef(false)
  function move(step: number) {
    const next = index + step
    if (!disabled && next >= 0 && next < versions.length) onSelect(next)
  }

  return <div className="alternatives-bar" role="group" aria-label="Continuation alternatives"
    onKeyDown={event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      move(event.key === 'ArrowLeft' ? -1 : 1)
    }}
    onPointerDown={event => {
      if (event.button !== 0 || pointer.current) return
      dragged.current = false
      pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
      // Capture on the original button so a stationary tap still activates it.
      const target = (event.target as Element).closest('button') ?? event.currentTarget
      target.setPointerCapture?.(event.pointerId)
    }}
    onLostPointerCapture={event => { if (pointer.current?.id === event.pointerId) pointer.current = null }}
    onPointerCancel={event => { if (pointer.current?.id === event.pointerId) pointer.current = null }}
    onPointerUp={event => {
      const start = pointer.current
      if (!start || start.id !== event.pointerId) return
      pointer.current = null
      const dx = event.clientX - start.x, dy = event.clientY - start.y
      dragged.current = Math.hypot(dx, dy) > 10
      if (Math.abs(dx) >= 36 && Math.abs(dx) > Math.abs(dy)) move(dx < 0 ? 1 : -1)
    }}
    onClickCapture={event => {
      if (dragged.current && event.detail !== 0) {
        event.preventDefault()
        event.stopPropagation()
      }
      dragged.current = false
    }}>
    <IconButton aria-label="Previous continuation" disabled={disabled || index <= 0} onClick={() => move(-1)}>
      <ChevronLeft />
    </IconButton>
    <Button className="alternatives-count" aria-label="Show alternatives" aria-haspopup="dialog"
      aria-expanded={open} aria-describedby={countId} onClick={onOpen}>
      <span id={countId} aria-live="polite" aria-atomic="true">{index + 1} / {versions.length}</span>
    </Button>
    <IconButton aria-label="Next continuation" disabled={disabled || index >= versions.length - 1} onClick={() => move(1)}>
      <ChevronRight />
    </IconButton>
    <IconButton className="alternatives-add" aria-label="Generate another alternative" disabled={disabled} onClick={onGenerate}>
      <Plus />
    </IconButton>
  </div>
}

// Bound the accessible description as well as the visible three-line preview.
function excerpt(text: string) {
  return proseText(text).trim().replace(/\s+/gu, ' ').replace(/^(.{220}).+$/u, '$1…')
}

function AlternativeSheet({ versions, index, disabled, onClose, onSelect }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useLayoutEffect(() => {
    const node = dialog.current!
    const viewport = window.visualViewport
    const resize = () => {
      node.style.height = (viewport?.height ?? window.innerHeight) + 'px'
      node.style.top = (viewport?.offsetTop ?? 0) + 'px'
    }
    resize()
    node.showModal()
    node.querySelector('h2')?.focus({ preventScroll: true })
    node.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest' })
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    window.addEventListener('resize', resize)
    return () => {
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      window.removeEventListener('resize', resize)
      node.close()
    }
  }, [])

  return createPortal(<dialog ref={dialog} className="alternatives-dialog" aria-labelledby={titleId}
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); onClose() }}
    onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) onClose() }}>
    <section className="alternatives-sheet">
      <header>
        <h2 id={titleId} tabIndex={-1}>Alternatives</h2>
        <IconButton aria-label="Close alternatives" onClick={onClose}><X /></IconButton>
      </header>
      {!versions.length ? <p>Generate a continuation to see alternatives here.</p> : <>
        {disabled && <p>These continuations are available for preview only.</p>}
        <ol aria-label="Continuation previews" tabIndex={disabled ? 0 : undefined}>
          {versions.map((version, position) => {
            const selected = index === position
            const id = titleId + '-' + position
            return <li key={position}>
              <button type="button" className="alternative-preview" disabled={disabled}
                aria-label={`Use alternative ${position + 1}`} aria-pressed={selected} aria-describedby={id}
                onClick={() => { if (!selected) onSelect(position); onClose() }}>
                <strong>Alternative {position + 1}{selected && <span><Check aria-hidden="true" /> Selected</span>}</strong>
                <span id={id}>
                  <span className="alternative-excerpt">{excerpt(version.text)}</span>
                  <span className="alternative-instruction">{version.instruction.trim()
                    ? <><b>Arc</b> {version.instruction}</> : 'No Arc instructions'}</span>
                </span>
              </button>
            </li>
          })}
        </ol>
      </>}
    </section>
  </dialog>, document.body)
}

export default function AlternativeControls(props: Props) {
  return <>
    {!props.hidden && props.versions.length > 1 && <AlternativeBar {...props} />}
    {props.open && <AlternativeSheet {...props} />}
  </>
}
