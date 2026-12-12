import type { EditorView } from '@codemirror/view'
import type { TypewriterSettings } from '../settings/ui-settings'

type Position = TypewriterSettings['position']
const fractions = { upper: 1 / 3, center: 1 / 2, lower: 2 / 3 }

// Caret and control rectangles are relative to the layout viewport. On phones
// the visible area can be both shorter and offset when the keyboard opens.
function measure(view: EditorView, position: Position) {
  const { main } = view.state.selection
  if (!view.hasFocus || !main.empty) return
  const caret = view.coordsAtPos(main.head, main.assoc || 1)
  const workspace = view.dom.closest('.workspace-screen')
  if (!caret || !workspace) return
  const viewport = window.visualViewport
  let top = viewport?.offsetTop ?? 0
  let bottom = top + (viewport?.height ?? window.innerHeight)
  const header = workspace.querySelector('.floating-controls')
  const drawer = workspace.querySelector('.scene-arc')
  if (header?.querySelector(':scope > :not([inert])')) top = Math.max(top, header.getBoundingClientRect().bottom)
  const footer = workspace.hasAttribute('data-focus-mode')
    ? drawer?.querySelector('.generate-control-shell:not([inert])')
    : drawer
  if (footer) bottom = Math.min(bottom, footer.getBoundingClientRect().top)
  const pane = view.dom.closest<HTMLElement>('.writing-surfaces.is-pinned > .story-editor')
  if (pane) {
    const bounds = pane.getBoundingClientRect()
    top = Math.max(top, bounds.top)
    bottom = Math.min(bottom, bounds.bottom)
  }
  if (bottom <= top) return
  const line = (caret.top + caret.bottom) / 2
  const guide = top + (bottom - top) * fractions[position]
  // Let early lines reach the guide naturally. A caret above the viewport
  // after reading ahead can return to the guide on the next edit.
  if (line >= top && line <= guide + 2) return
  const page = pane ?? document.scrollingElement ?? document.documentElement
  const start = page.scrollTop
  const end = Math.max(0, Math.min(page.scrollHeight - page.clientHeight, start + line - guide))
  return { page, start, end, view, outside: caret.top < top || caret.bottom > bottom }
}

/** Measure only after a writer edit. A scroll or resize never starts a follow. */
export function installTypewriterScroll(position: Position) {
  let pending = false
  let frame: number | undefined
  let target: number | undefined

  function cancel() {
    pending = false
    if (frame !== undefined) window.cancelAnimationFrame(frame)
    frame = target = undefined
  }

  const request = {
    key: cancel,
    read: (view: EditorView) => pending ? measure(view, position) : undefined,
    write(result: ReturnType<typeof measure>) {
      if (!pending) return
      pending = false
      if (!result) return cancel()
      const { page, start, end, view } = result
      // More keystrokes on the same visual line must not restart the easing.
      if (target !== undefined && Math.abs(target - end) < 2) return
      cancel()
      if (Math.abs(end - start) < 2) return
      // A distant cursor needs to be visible before CodeMirror runs its own
      // scroll-into-view pass. Animate only the ordinary line-to-line movement.
      if (result.outside || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        page.scrollTop = end
        return
      }
      target = end
      const began = performance.now()
      let expected = start
      function step(now: number) {
        if (!view.hasFocus || Math.abs(page.scrollTop - expected) > 2) return cancel()
        const t = Math.max(0, Math.min(1, (now - began) / 120))
        expected = start + (end - start) * (1 - (1 - t) ** 3)
        page.scrollTop = expected
        if (t < 1) frame = window.requestAnimationFrame(step)
        else frame = target = undefined
      }
      frame = window.requestAnimationFrame(step)
    },
  }

  window.addEventListener('pointerdown', cancel, true)
  window.addEventListener('wheel', cancel, true)
  return {
    follow(view: EditorView) {
      pending = true
      view.requestMeasure(request)
    },
    cancel,
    destroy() {
      cancel()
      window.removeEventListener('pointerdown', cancel, true)
      window.removeEventListener('wheel', cancel, true)
    },
  }
}
