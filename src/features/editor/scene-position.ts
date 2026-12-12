import { ViewPlugin, type ViewUpdate } from '@codemirror/view'

type ScenePosition = { anchor: number; head: number; scrollTop: number }

/** Keep the writing position on this device, independent of the book's autosave and undo. */
export function scenePosition(bookId: string, sceneId: string) {
  const key = 'arc.scene-position.v1.' + JSON.stringify([bookId, sceneId])
  let saved: ScenePosition | undefined
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null') as ScenePosition | null
    if (value && Number.isSafeInteger(value.anchor) && value.anchor >= 0 && Number.isSafeInteger(value.head) && value.head >= 0 && Number.isFinite(value.scrollTop) && value.scrollTop >= 0) {
      saved = value
    }
  } catch { /* Optional device storage may be unavailable. */ }

  const extension = ViewPlugin.define(view => {
    const doc = view.dom.ownerDocument
    const page = () => view.dom.closest<HTMLElement>('.writing-surfaces.is-pinned > .story-editor') ?? doc.scrollingElement ?? doc.documentElement
    let pending: ScenePosition | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const flush = () => {
      clearTimeout(timer)
      timer = undefined
      if (!pending) return
      try { localStorage.setItem(key, JSON.stringify(pending)) } catch { /* Writing remains available. */ }
      pending = undefined
    }
    const capture = () => {
      const { anchor, head } = view.state.selection.main
      pending = { anchor, head, scrollTop: Math.max(0, page().scrollTop) }
      if (timer === undefined) timer = setTimeout(flush, 200)
    }
    const onScroll = (event: Event) => { if (event.target === page() || (event.target === doc && page() === (doc.scrollingElement ?? doc.documentElement))) capture() }
    const onVisibility = () => { if (doc.visibilityState === 'hidden') flush() }
    doc.addEventListener('scroll', onScroll, true)
    doc.addEventListener('visibilitychange', onVisibility)
    doc.defaultView?.addEventListener('pagehide', flush)
    if (saved) {
      const scrollTop = saved.scrollTop
      view.requestMeasure({ read: () => scrollTop, write: top => { if (!pending) page().scrollTop = top } })
    }
    return {
      update(update: ViewUpdate) { if (update.selectionSet || update.docChanged) capture() },
      destroy() {
        doc.removeEventListener('scroll', onScroll, true)
        doc.removeEventListener('visibilitychange', onVisibility)
        doc.defaultView?.removeEventListener('pagehide', flush)
        flush()
      },
    }
  })

  return {
    selectionForLength: (length: number) => saved && { anchor: Math.min(saved.anchor, length), head: Math.min(saved.head, length) },
    extension,
  }
}
