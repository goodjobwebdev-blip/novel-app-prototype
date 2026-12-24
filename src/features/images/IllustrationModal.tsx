import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { IconButton } from '../../shared/ui/Button'

// A workspace switch can unmount the fullscreen view before its open sheet.
// Only the last dialog releases the original document's scroll lock.
const locks = new WeakMap<HTMLElement, { count: number; overflow: string }>()
export function lockScroll(root: HTMLElement) {
  const lock = locks.get(root) ?? { count: 0, overflow: root.style.overflow }
  locks.set(root, lock)
  lock.count++
  root.style.overflow = 'hidden'
  return () => {
    if (--lock.count) return
    root.style.overflow = lock.overflow
    locks.delete(root)
  }
}

/** Native modal focus handling, with a viewport that follows the phone keyboard. */
export default function IllustrationModal({ title, onClose, children, headerActions, footer, fullScreen = false }: {
  title: string; onClose: () => void; children: ReactNode; headerActions?: ReactNode; footer?: ReactNode; fullScreen?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current!
    const previous = document.activeElement as HTMLElement | null
    const viewport = window.visualViewport
    const resize = () => {
      element.style.setProperty('--image-viewport-height', `${viewport?.height ?? window.innerHeight}px`)
      element.style.setProperty('--image-viewport-top', `${viewport?.offsetTop ?? 0}px`)
      const input = document.activeElement
      if (viewport && viewport.height < window.innerHeight - 100 && input?.matches('.media-sheet-body textarea, .media-sheet-body input, .media-sheet-body select') && element.contains(input)) {
        input.scrollIntoView?.({ block: 'nearest' })
      }
    }
    resize()
    element.showModal()
    const releaseScroll = lockScroll(element.ownerDocument.documentElement)
    element.querySelector<HTMLButtonElement>('header button')?.focus({ preventScroll: true })
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    window.addEventListener('resize', resize)
    return () => {
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      window.removeEventListener('resize', resize)
      releaseScroll()
      element.close()
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])
  return createPortal(<dialog ref={dialog} className={`image-modal ${fullScreen ? 'image-modal-full' : 'image-modal-sheet'}`} aria-label={title}
    onCancel={event => {
      // A child picker can be portaled to body while its events still reach us.
      if (event.target !== event.currentTarget) return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="image-modal-panel">
      <header className="image-modal-header"><h2>{title}</h2>{headerActions}<IconButton className="image-modal-close" variant="secondary" onClick={onClose} aria-label={`Close ${title.toLowerCase()}`}><X aria-hidden="true" /></IconButton></header>
      <div className="image-modal-content">{children}</div>
      {footer && <footer className="image-modal-footer">{footer}</footer>}
    </section>
  </dialog>, document.body)
}
