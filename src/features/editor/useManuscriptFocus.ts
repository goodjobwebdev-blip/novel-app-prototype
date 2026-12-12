import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import type { FocusModeSettings } from '../settings/ui-settings'

// A pause starts a new run. Only an edit can cross the activation threshold,
// so the controls never disappear while a writer is idle.
const typingGapMs = 800

export function useManuscriptFocus(sceneId: string | undefined, { mode, delaySeconds }: FocusModeSettings) {
  const [mobile, setMobile] = useState(() => typeof window !== 'undefined' && window.innerWidth < 760)
  const [focused, setFocused] = useState(false)
  const run = useRef<{ start: number; last: number } | null>(null)
  const enabled = mobile && Boolean(sceneId) && mode !== 'off'

  useEffect(() => {
    const resize = () => setMobile(window.innerWidth < 760)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])

  function resetTyping() { run.current = null }
  function reveal() {
    resetTyping()
    setFocused(false)
  }
  useLayoutEffect(reveal, [sceneId, mobile, mode, delaySeconds])

  function onTypingActivity(now: number | null) {
    if (now === null) return resetTyping()
    if (!run.current || now < run.current.last || now - run.current.last > typingGapMs) {
      run.current = { start: now, last: now }
      return
    }
    run.current.last = now
    if (now - run.current.start >= delaySeconds * 1000) {
      resetTyping()
      setFocused(true)
    }
  }

  return {
    mobile,
    active: enabled && focused,
    enter: enabled && mode === 'manual' ? () => setFocused(true) : undefined,
    onTypingActivity: enabled && mode === 'automatic' && !focused ? onTypingActivity : undefined,
    manuscriptProps: enabled ? {
      onBlur: resetTyping,
      onPointerDown: resetTyping,
      // Let the browser and CodeMirror handle caret placement, scrolling and selection.
      onClick(event: MouseEvent) {
        if (focused && event.button === 0 && event.detail <= 1 && !event.defaultPrevented && window.getSelection()?.isCollapsed !== false) reveal()
      },
      onKeyDown(event: KeyboardEvent) {
        if (focused && event.key === 'Escape' && !event.nativeEvent.isComposing) reveal()
      },
    } : undefined,
  }
}
