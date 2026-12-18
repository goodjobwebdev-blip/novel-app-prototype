import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, X } from 'lucide-react'
import { IconButton } from '../../shared/ui/Button'
import './drafts.css'

export default function DraftDialog({ page, title, sceneTitle, busy = false, onBack, onClose, children }: {
  page: string
  title: string
  sceneTitle?: string
  busy?: boolean
  onBack?: () => void
  onClose: () => void
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const dismiss = onBack ?? onClose
  useLayoutEffect(() => {
    const node = dialog.current!
    const viewport = window.visualViewport
    const resize = () => {
      node.style.height = (viewport?.height ?? window.innerHeight) + 'px'
      node.style.top = (viewport?.offsetTop ?? 0) + 'px'
    }
    resize()
    node.showModal()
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

  useLayoutEffect(() => {
    const node = dialog.current!
    node.querySelector('section')!.scrollTop = 0
    const input = node.querySelector('input')
    if (input) {
      input.focus()
      input.select()
    } else node.querySelector('h2')?.focus({ preventScroll: true })
    node.querySelector('[aria-current="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [page])

  return createPortal(<dialog className="scene-drafts-dialog" ref={dialog} aria-labelledby={titleId}
    aria-busy={busy} onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); if (!busy) dismiss() }}
    onClick={event => { event.stopPropagation(); if (!busy && event.target === event.currentTarget) dismiss() }}>
    <section className="scene-drafts-sheet" data-page={page}>
      <header>
        {onBack && <IconButton aria-label="Back to drafts" disabled={busy} onClick={onBack}><ChevronLeft /></IconButton>}
        <div>
          <h2 id={titleId} tabIndex={-1}>{title}</h2>
          {sceneTitle && <p title={sceneTitle}>{sceneTitle}</p>}
        </div>
        <IconButton aria-label={page === 'scene' ? 'Close new scene' : 'Close drafts'} disabled={busy} onClick={onClose}><X /></IconButton>
      </header>
      {children}
    </section>
  </dialog>, document.body)
}
