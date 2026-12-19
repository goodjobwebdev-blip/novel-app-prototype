import { useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'

// Page within the current line locally. Only the player can change the saved position.
export function useReadingPages(turnId: string, elementIndex: number, advance: () => void) {
  const reader = useRef<HTMLElement>(null)
  const copy = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState(false)
  const press = useRef<{ x: number; y: number; mouse: boolean } | null>(null)
  const pendingClick = useRef<(() => void) | null>(null)
  const read = useRef(advance)
  useLayoutEffect(() => { read.current = advance })

  function unread() {
    const box = reader.current
    const text = copy.current
    // Exclude the action row and bottom padding. A short line may already be fully visible.
    return !!box && !!text && box.scrollHeight - box.clientHeight - box.scrollTop > 1
      && text.getBoundingClientRect().bottom > box.getBoundingClientRect().bottom + 1
  }

  function measure() {
    setMore(unread())
  }

  useLayoutEffect(() => {
    const box = reader.current
    const text = copy.current
    if (!box || !text) return
    box.scrollTop = 0
    measure()
    if (typeof ResizeObserver === 'undefined') return cancel
    const observer = new ResizeObserver(() => {
      // The on-screen keyboard can shrink the reader just after autofocus.
      // Keep Send in view if the focused composer still fits as a whole.
      const composer = box.querySelector<HTMLElement>('.vn-composer')
      if (composer?.contains(document.activeElement) && composer.offsetHeight <= box.clientHeight) {
        box.scrollTop = Math.max(0, box.scrollHeight - box.clientHeight)
      }
      measure()
    })
    observer.observe(box)
    observer.observe(text)
    // Header, artwork status and actions can change the layout around the same text.
    const scene = text.closest('.vn-scene')
    if (scene) observer.observe(scene)
    return () => {
      observer.disconnect()
      cancel()
    }
  }, [turnId, elementIndex])

  function revealMore() {
    const box = reader.current
    // Read the current layout even if the click beats a scroll or resize notification.
    if (!box || !unread()) {
      // A stale More button must never submit Next.
      if (more) setMore(false)
      return more
    }
    // Leave the previous page's last lines in view, including the area behind More.
    const cue = box.querySelector('.vn-more')?.clientHeight || 44
    const step = Math.max(box.clientHeight / 2, box.clientHeight - cue - 96)
    box.scrollTop = Math.min(box.scrollTop + step, box.scrollHeight - box.clientHeight)
    measure()
    return true
  }

  // Let the browser handle native scrolling and text selection. Some drags also emit click.
  function cancel() {
    press.current = null
    pendingClick.current?.()
    pendingClick.current = null
  }
  function track(event: PointerEvent) {
    const start = press.current
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) cancel()
  }
  function tap(event: MouseEvent) {
    const started = press.current
    cancel()
    if (event.defaultPrevented || event.detail > 1 || (event.detail && !started)
      || window.getSelection()?.isCollapsed === false) return
    if (!started?.mouse || event.currentTarget !== copy.current) return advance()

    // Allow a second mouse press to select a word. Touch and explicit buttons act immediately.
    const timer = window.setTimeout(() => {
      cancel()
      if (window.getSelection()?.isCollapsed !== false) read.current()
    }, 250)
    document.addEventListener('pointerdown', cancel, true)
    document.addEventListener('keydown', cancel, true)
    pendingClick.current = () => {
      window.clearTimeout(timer)
      document.removeEventListener('pointerdown', cancel, true)
      document.removeEventListener('keydown', cancel, true)
    }
  }

  const gestures = {
    onPointerDownCapture(event: PointerEvent) {
      press.current = event.isPrimary !== false && event.button === 0 && window.getSelection()?.isCollapsed !== false
        ? { x: event.clientX, y: event.clientY, mouse: event.pointerType === 'mouse' } : null
    },
    onPointerMove: track,
    onPointerUp: track,
    onPointerCancel: cancel,
    onScroll() {
      cancel()
      measure()
    },
  }

  return { reader, copy, more, revealMore, gestures, tap }
}
