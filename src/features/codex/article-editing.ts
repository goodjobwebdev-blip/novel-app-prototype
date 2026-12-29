import { placeholder, ViewPlugin, type EditorView } from '@codemirror/view'

// All coordinates are relative to the layout viewport. A phone can pan the
// visual viewport as well as shrink it when the keyboard appears.
function measure(view: EditorView) {
  const { main } = view.state.selection
  const workspace = view.dom.closest('[data-article-editor]')
  if (!workspace) return
  // At a soft wrap, measure the character inside each end of the selection.
  const backward = main.head < main.anchor
  const head = view.coordsAtPos(main.head, main.empty ? main.assoc || 1 : backward ? 1 : -1)
  if (!head) return
  const anchor = main.empty ? null : view.coordsAtPos(main.anchor, backward ? -1 : 1)
  const viewport = window.visualViewport
  const offset = viewport?.offsetTop ?? 0
  const header = workspace.querySelector('.floating-controls')
  const composer = workspace.querySelector('.workspace-composer')
  // Only a pinned manuscript clips the editor independently of the page.
  const pane = view.dom.closest('.writing-surfaces.is-pinned > .story-editor')
  const bounds = pane?.getBoundingClientRect()
  const top = Math.max(offset, header?.getBoundingClientRect().bottom ?? 0, bounds?.top ?? 0)
  const bottom = Math.min(offset + (viewport?.height ?? window.innerHeight),
    composer?.getBoundingClientRect().top ?? Infinity, bounds?.bottom ?? Infinity)
  if (bottom <= top) return

  const rangeTop = Math.min(head.top, anchor?.top ?? head.top)
  const rangeBottom = Math.max(head.bottom, anchor?.bottom ?? head.bottom)
  const fits = rangeBottom - rangeTop <= bottom - top
  const start = fits ? rangeTop : head.top
  const end = fits ? rangeBottom : head.bottom
  // Keep the existing caret margin only when there's room. If even one
  // line is too tall, center it instead of alternating between its edges.
  const spare = bottom - top - (end - start)
  const margin = Math.min(8, spare / 2)
  const delta = end > bottom ? end - bottom + margin : start < top ? start - top - margin : 0
  const page = pane ?? document.scrollingElement ?? document.documentElement
  const { scrollTop } = page
  return {
    page, scrollTop, delta: Math.round(delta),
    linksOpen: Boolean(workspace.querySelector('.codex-article-links[open]')),
    // Remember where scrolling alone would take the head out of sight.
    minScroll: scrollTop + head.top - bottom,
    maxScroll: scrollTop + head.bottom - top,
  }
}

const keepSelectionVisible = ViewPlugin.define(view => {
  const workspace = view.dom.closest<HTMLElement>('[data-article-editor]')
  const viewport = window.visualViewport
  let writing: ReturnType<typeof measure>
  const request = {
    read: measure,
    write(result: ReturnType<typeof measure>) {
      if (!result || !view.hasFocus) return
      const { page, scrollTop, delta } = result
      // Don't pull a reader back from Links on the next resize. A new
      // selection, edit or focus (including Close/Back) resumes following.
      if (delta && writing?.page === page && scrollTop !== writing.scrollTop &&
          (scrollTop < writing.minScroll || scrollTop > writing.maxScroll)) return
      if (delta) page.scrollTop = scrollTop + delta
      writing = { ...result, scrollTop: page.scrollTop }
    },
  }
  const follow = () => {
    if (view.hasFocus) view.requestMeasure(request)
  }
  const resize = () => {
    const height = viewport?.height ?? window.innerHeight
    const keyboard = Math.max(0, window.innerHeight - height - (viewport?.offsetTop ?? 0))
    workspace?.style.setProperty('--article-keyboard', `${keyboard}px`)
    workspace?.toggleAttribute('data-short-viewport', height < 440)
    follow()
  }
  resize()
  viewport?.addEventListener('resize', resize)
  viewport?.addEventListener('scroll', resize)
  window.addEventListener('resize', resize)
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(follow)
  // Save warnings enter the normal flow above the manuscript. Observe the
  // workspace as well as the fixed bars and independently scrolling pane.
  if (workspace && observer) {
    observer.observe(workspace)
    for (const element of workspace.querySelectorAll('.floating-controls, .workspace-composer, .story-editor, .codex-article-tools')) {
      observer.observe(element, { box: 'border-box' })
    }
  }

  return {
    // Reaching Links can scroll the writing line entirely out of CodeMirror's
    // rendered viewport. Prefer the live scroll whenever the line is still visible.
    writingViewport() {
      if (writing && measure(view)?.delta !== 0) {
        return { scrollTop: writing.scrollTop, linksOpen: writing.linksOpen }
      }
    },
    update(update) {
      if (update.selectionSet || update.docChanged || (update.focusChanged && view.hasFocus)) {
        writing = undefined
        follow()
      }
    },
    destroy() {
      observer?.disconnect()
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      window.removeEventListener('resize', resize)
      workspace?.style.removeProperty('--article-keyboard')
      workspace?.removeAttribute('data-short-viewport')
    },
  }
})

export const articleEditing = [placeholder('Start writing…'), keepSelectionVisible]

export function articleWritingViewport(view: EditorView) {
  return view.plugin(keepSelectionVisible)?.writingViewport()
}
