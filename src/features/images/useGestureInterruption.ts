import { useEffect, useRef } from 'react'

// A suspended page may never receive pointercancel or lostpointercapture.
export function useGestureInterruption(cancel: () => void) {
  const latest = useRef(cancel)
  latest.current = cancel
  useEffect(() => {
    const interrupt = () => latest.current()
    document.addEventListener('visibilitychange', interrupt)
    window.addEventListener('pagehide', interrupt)
    return () => {
      document.removeEventListener('visibilitychange', interrupt)
      window.removeEventListener('pagehide', interrupt)
    }
  }, [])
}
