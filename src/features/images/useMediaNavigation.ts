import { useLayoutEffect, useRef } from 'react'
import { lockScroll } from './IllustrationModal'

// One browser entry for the entire visit. Consume Back locally while a modal,
// settings editor or a Gallery shortcut is above the originating screen.
export function useMediaNavigation(active: boolean, closeLayer: () => boolean, exit: () => void) {
  const latest = useRef({ closeLayer, exit })
  latest.current = { closeLayer, exit }
  useLayoutEffect(() => {
    if (!active) return
    const releaseScroll = lockScroll(document.documentElement)
    const history = window.history
    const arm = () => history.pushState({ arcMedia: true }, '')
    if (!history.state?.arcMedia) arm()
    const back = () => {
      const dialog = Array.from(document.querySelectorAll('dialog[open]')).at(-1)
      if (dialog) {
        arm()
        dialog.dispatchEvent(new window.Event('cancel', { cancelable: true }))
      } else if (latest.current.closeLayer()) arm()
      else latest.current.exit()
    }
    window.addEventListener('popstate', back)
    return () => {
      window.removeEventListener('popstate', back)
      releaseScroll()
      if (history.state?.arcMedia) history.back()
      queueMicrotask(() => document.querySelector<HTMLElement>('.image-destination-button')?.focus({ preventScroll: true }))
    }
  }, [active])
}
