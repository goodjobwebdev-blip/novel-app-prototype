import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react'

// Every gesture also has a visible button alternative. Let list scrolling cancel
// a hold, and consume the click browsers synthesize after a hold or swipe.
export function useArcPress(tap: () => void, hold: () => void, swipe?: (up: boolean) => void) {
  const pointer = useRef<{ id: number; x: number; y: number } | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const consumed = useRef(false)
  const cancel = () => {
    window.clearTimeout(timer.current)
    pointer.current = null
  }
  useEffect(() => cancel, [])
  return {
    onPointerDown(event: PointerEvent<HTMLButtonElement>) {
      if (event.button !== 0 || !event.isPrimary) return
      cancel()
      consumed.current = false
      pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
      event.currentTarget.setPointerCapture?.(event.pointerId)
      timer.current = window.setTimeout(() => {
        consumed.current = true
        pointer.current = null
        hold()
      }, 450)
    },
    onPointerMove(event: PointerEvent<HTMLButtonElement>) {
      const start = pointer.current
      if (!start || start.id !== event.pointerId) return
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) {
        window.clearTimeout(timer.current)
        consumed.current = true
      }
    },
    onPointerUp(event: PointerEvent<HTMLButtonElement>) {
      const start = pointer.current
      cancel()
      if (!start || start.id !== event.pointerId || !swipe) return
      const dy = event.clientY - start.y
      if (Math.abs(dy) > 32 && Math.abs(event.clientX - start.x) < Math.abs(dy)) {
        consumed.current = true
        swipe(dy < 0)
      }
    },
    onPointerCancel: cancel,
    onContextMenu(event: MouseEvent) { event.preventDefault() },
    onClick(event: MouseEvent) {
      if (!consumed.current || event.detail === 0) tap()
      consumed.current = false
    },
  }
}
