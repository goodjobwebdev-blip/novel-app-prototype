import { useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronLeft, ChevronRight, X } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import type { ReplyVersion } from './chat-versions'
import './reply-versions.css'

type Props = {
  versions: ReplyVersion[]
  activeId: string
  disabled: boolean
  onSelect: (id: string) => void
}

function canSwipe(target: EventTarget | null, article: HTMLElement) {
  if (!(target instanceof HTMLElement) || window.getSelection()?.isCollapsed === false) return false
  if (target.closest('a, button, input, textarea, select, summary, [contenteditable], [role="button"], [role="slider"], .chat-media-card')) return false
  for (let node: HTMLElement | null = target; node && node !== article; node = node.parentElement) {
    if (node.scrollWidth > node.clientWidth && /auto|scroll/.test(window.getComputedStyle(node).overflowX)) return false
  }
  return true
}

export function ReplyVersions({ versions, activeId, disabled, onSelect }: Props) {
  const bar = useRef<HTMLDivElement>(null)
  const countId = useId()
  const [open, setOpen] = useState(false)
  const index = versions.findIndex(item => item.id === activeId)
  const previous = versions[index - 1]?.id
  const next = versions[index + 1]?.id

  // Chat renders can replace the callback between touchstart and touchend.
  // Keep the gesture for the same answer and use its latest committed handler.
  const select = useRef(onSelect)
  useLayoutEffect(() => { select.current = onSelect }, [onSelect])

  useLayoutEffect(() => {
    const article = bar.current?.closest('article')
    if (!article || disabled || open) return
    let start: Touch | undefined
    const cancel = () => {
      start = undefined
      document.removeEventListener('touchstart', cancel, true)
    }
    // Keep vertical scrolling, text selection and embedded media gestures native.
    const begin = (event: TouchEvent) => {
      if (event.touches.length !== 1 || !canSwipe(event.target, article)) return
      start = event.touches[0]
      // A second finger can land outside this reply and lift before the first.
      document.addEventListener('touchstart', cancel, { capture: true, passive: true })
    }
    const end = (event: TouchEvent) => {
      const first = start, last = event.changedTouches[0]
      cancel()
      if (event.touches.length || event.changedTouches.length !== 1) return
      if (!first || !last || first.identifier !== last.identifier || window.getSelection()?.isCollapsed === false) return
      const dx = last.clientX - first.clientX, dy = last.clientY - first.clientY
      if (Math.abs(dx) < 44 || Math.abs(dx) < Math.abs(dy) * 1.5) return
      const target = dx < 0 ? next : previous
      if (target) select.current(target)
    }
    article.addEventListener('touchstart', begin, { passive: true })
    article.addEventListener('touchcancel', cancel)
    article.addEventListener('touchend', end, { passive: true })
    return () => {
      cancel()
      article.removeEventListener('touchstart', begin)
      article.removeEventListener('touchcancel', cancel)
      article.removeEventListener('touchend', end)
    }
  }, [activeId, previous, next, disabled, open])

  if (versions.length < 2 || index < 0) return null
  return <>
    <div ref={bar} className="chat-reply-versions" role="group" aria-label="Reply version navigation"
      onKeyDown={event => {
        if (disabled || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        const target = event.key === 'ArrowLeft' ? previous : event.key === 'ArrowRight' ? next : undefined
        if (!target) return
        event.preventDefault()
        onSelect(target)
      }}>
      <IconButton aria-label="Previous version" disabled={disabled || !previous} onClick={() => onSelect(previous)}>
        <ChevronLeft />
      </IconButton>
      <Button variant="ghost" size="small" aria-label="Browse reply versions" aria-haspopup="dialog"
        aria-expanded={open} aria-describedby={countId} disabled={disabled} onClick={() => setOpen(true)}>
        <span id={countId} aria-live="polite" aria-atomic="true">{index + 1} / {versions.length}</span>
      </Button>
      <IconButton aria-label="Next version" disabled={disabled || !next} onClick={() => onSelect(next)}>
        <ChevronRight />
      </IconButton>
    </div>
    {open && <VersionSheet versions={versions} activeId={activeId} disabled={disabled} onSelect={onSelect} onClose={() => setOpen(false)} />}
  </>
}

function VersionSheet({ versions, activeId, disabled, onSelect, onClose }: Props & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const descriptionId = useId()
  useLayoutEffect(() => {
    const node = dialog.current!
    if (node.showModal) node.showModal()
    else node.open = true
    node.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true })
    node.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest' })
    return () => node.close?.()
  }, [])

  return createPortal(<dialog ref={dialog} className="chat-version-sheet" aria-label="Reply versions"
    onKeyDown={event => event.stopPropagation()}
    onClick={event => { if (event.target === event.currentTarget) onClose() }}
    onCancel={event => { event.preventDefault(); onClose() }}>
    <header>
      <h2>Reply versions</h2>
      <IconButton aria-label="Close reply versions" onClick={onClose}><X /></IconButton>
    </header>
    <ol>
      {versions.map((version, index) => {
        const selected = version.id === activeId
        const date = new Date(version.createdAt)
        const id = descriptionId + '-' + index
        return <li key={version.id}>
          <button type="button" aria-label={'Use version ' + (index + 1)} aria-pressed={selected}
            aria-describedby={id} disabled={disabled}
            onClick={() => { onClose(); if (!selected) onSelect(version.id) }}>
            <strong>Version {index + 1}{selected && <span><Check aria-hidden="true" /> Selected</span>}</strong>
            <span id={id}>
              <span className="chat-version-preview">{version.preview}</span>
              <small>{version.model} · <time dateTime={date.toISOString()}>{date.toLocaleString()}</time></small>
            </span>
          </button>
        </li>
      })}
    </ol>
  </dialog>, document.body)
}
