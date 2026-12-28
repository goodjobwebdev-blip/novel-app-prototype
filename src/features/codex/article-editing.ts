import { placeholder, ViewPlugin, type EditorView } from '@codemirror/view'

// All coordinates are relative to the layout viewport. A phone can pan the
// visual viewport as well as shrink it when the keyboard appears.
function measure(view: EditorView) {
  const { main } = view.state.selection
  const workspace = view.dom.closest('[data-article-editor]')
  if (!workspace) return
  const caret = view.coordsAtPos(main.head, main.assoc || 1)
  if (!caret) return
  const viewport = window.visualViewport
  const offset = viewport?.offsetTop ?? 0
  const header = workspace.querySelector('.floating-controls')
  const composer = workspace.querySelector('.workspace-composer')
  const pane = view.dom.closest('.writing-surfaces.is-pinned > .story-editor')
  const bounds = pane?.getBoundingClientRect()
  const top = Math.max(offset, header?.getBoundingClientRect().bottom ?? 0, bounds?.top ?? 0) + 8
  const bottom = Math.min(offset + (viewport?.height ?? window.innerHeight),
    composer?.getBoundingClientRect().top ?? Infinity, bounds?.bottom ?? Infinity) - 8
  if (bottom <= top) return
  const delta = caret.bottom > bottom ? caret.bottom - bottom : Math.min(0, caret.top - top)
  return { page: pane ?? document.scrollingElement ?? document.documentElement, delta,
    linksOpen: Boolean(workspace.querySelector('.codex-article-links[open]')) }
}

const keepCaretVisible = ViewPlugin.define(view => {
  const workspace = view.dom.closest<HTMLElement>('[data-article-editor]')
  const viewport = window.visualViewport
  let writing: { scrollTop: number; linksOpen: boolean } | undefined
  const request = {
    read: measure,
    write(result: ReturnType<typeof measure>) {
      if (!result || !view.hasFocus) return
      const { page, delta, linksOpen } = result
      if (delta && !view.state.selection.main.empty) return
      if (delta) page.scrollTop += delta
      writing = { scrollTop: page.scrollTop, linksOpen }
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
  const composer = workspace?.querySelector('.workspace-composer')
  if (composer) observer?.observe(composer)

  return {
    // Reaching Links can scroll the writing line entirely out of CodeMirror's
    // rendered viewport. Prefer the live scroll whenever the line is still visible.
    writingViewport() {
      if (writing && measure(view)?.delta !== 0) return writing
    },
    update(update) {
      if (update.selectionSet || update.docChanged) writing = undefined
      if (update.focusChanged || update.selectionSet || update.docChanged) follow()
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

export const articleEditing = [placeholder('Start writing…'), keepCaretVisible]

export function articleWritingViewport(view: EditorView) {
  return view.plugin(keepCaretVisible)?.writingViewport()
}
