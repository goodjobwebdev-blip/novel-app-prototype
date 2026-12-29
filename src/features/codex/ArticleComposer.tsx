import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp, FileText, Link2, Sparkles } from 'lucide-react'
import Button from '../../shared/ui/Button'
import Composer from '../chat/Composer'
import { useMobileArticle } from './ArticleTool'

export default function ArticleComposer({
  input, hasInstruction, selection, busy, result, onOpenDetails, desktopCollapsed, onToggleDesktop, controls, children,
}: {
  input: ReactNode
  hasInstruction: boolean
  selection?: { top: number; bottom: number }
  busy: boolean
  result: string | null
  onOpenDetails: () => void
  children: ReactNode
  desktopCollapsed: boolean
  onToggleDesktop: () => void
  controls: (collapsed: boolean, onToggleDrawer?: () => void) => ReactNode
}) {
  const fieldId = useId()
  const field = useRef<HTMLDivElement>(null)
  const mobile = useMobileArticle()
  const [shortcut, setShortcut] = useState<HTMLButtonElement | null>(null)
  const [expanded, setExpanded] = useState(false)
  const collapsed = mobile ? !expanded || busy : desktopCollapsed
  const compact = mobile && collapsed

  // The floating Rewrite menu normally measures to the viewport edge. Reserve
  // the drawer first so neither control intercepts taps on the other.
  useLayoutEffect(() => {
    const composer = field.current?.closest<HTMLElement>('.workspace-composer')
    const page = composer?.closest('main')
    if (!mobile || !selection || !composer || !page) return
    const viewport = window.visualViewport
    const place = () => {
      const header = page.querySelector('.floating-controls')?.getBoundingClientRect().bottom ?? 0
      const top = Math.max(header, viewport?.offsetTop ?? 0) + 8
      const bottom = composer.getBoundingClientRect().top - 8
      const above = selection.top - 8 - top
      const below = bottom - selection.bottom - 8
      const room = Math.max(50, Math.min(bottom - top, Math.max(above, below)))
      page.dataset.articleSelection = above > below ? 'above' : 'below'
      page.style.setProperty('--article-tools-y', `${above > below ? top + room : bottom - room}px`)
      page.style.setProperty('--article-tools-room', `${room}px`)
    }
    place()
    viewport?.addEventListener('resize', place)
    return () => {
      viewport?.removeEventListener('resize', place)
      delete page.dataset.articleSelection
      page.style.removeProperty('--article-tools-y')
      page.style.removeProperty('--article-tools-room')
    }
  }, [mobile, selection, collapsed, busy])

  useLayoutEffect(() => {
    const composer = field.current?.closest<HTMLElement>('.workspace-composer')
    const article = composer?.closest('main')?.querySelector('.story-editor')
    if (!mobile || !composer || !article) return

    const onFocus = (event: Event) => {
      setExpanded(false)
      const target = event.target
      if (target instanceof HTMLElement && target.closest('.codex-article-tools') && !target.closest('dialog, .article-tool-trigger')) {
        target.scrollIntoView({ block: 'nearest' })
      }
    }
    // Reuse the existing row and the same opener when writing below the title.
    const links = article.querySelector<HTMLButtonElement>('.article-tool-trigger[data-tool="links"]')
    const header = composer.closest('main')?.querySelector('.floating-controls')?.getBoundingClientRect().bottom ?? 0
    const visibility = links && typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(([entry]) => {
          setShortcut(entry.boundingClientRect.top < header ? links : null)
        }, { rootMargin: '-' + header + 'px 0px 0px', threshold: 1 })
      : null
    if (links) visibility?.observe(links)

    // Only compensate for space just lost to the drawer or keyboard. Never
    // pull the page back to a cursor the writer has already scrolled past.
    const viewport = window.visualViewport
    let previousTop = composer.getBoundingClientRect().top
    const onResize = () => {
      // The action menu must fit even when the visual viewport has panned.
      composer.style.setProperty('--article-viewport-height', `${viewport?.height ?? window.innerHeight}px`)
      const top = composer.getBoundingClientRect().top
      const oldTop = previousTop
      previousTop = top
      if (top >= oldTop) return
      if (article.querySelector('.article-tool-sheet[open]')) return
      const selection = window.getSelection()
      const range = selection?.rangeCount && article.querySelector('.cm-content')?.contains(selection.focusNode)
        ? selection.getRangeAt(0) : null
      const covered = [article.querySelector('.codex-article-tools :focus'), range]
        .map(item => item?.getBoundingClientRect())
        .find(rect => rect && rect.bottom <= oldTop && rect.bottom > top - 8)
      if (!covered) return
      const page = article.matches('.is-pinned > .story-editor') ? article : document.scrollingElement
      if (page) page.scrollTop += covered.bottom - top + 8
    }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onResize)
    onResize()
    observer?.observe(composer)
    article.addEventListener('focusin', onFocus)
    viewport?.addEventListener('resize', onResize)
    return () => {
      observer?.disconnect()
      article.removeEventListener('focusin', onFocus)
      visibility?.disconnect()
      setShortcut(null)
      viewport?.removeEventListener('resize', onResize)
      composer.style.removeProperty('--article-viewport-height')
    }
  }, [mobile])

  const mobileHeader = !busy && <div className="article-instruction-header">
    <Button className="article-instructions" aria-expanded={expanded} aria-controls={fieldId}
      leadingIcon={<Sparkles />} trailingIcon={expanded ? <ChevronDown /> : <ChevronUp />}
      onClick={() => setExpanded(!expanded)}>
      AI instructions{!expanded && hasInstruction && !result && ' · Draft'}
    </Button>
    {shortcut && <Button className="article-links-shortcut" leadingIcon={<Link2 />} aria-label="Links"
      aria-haspopup="dialog" aria-controls={shortcut.getAttribute('aria-controls') ?? undefined} onClick={() => shortcut.click()}>{!result && 'Links'}</Button>}
    {result && <Button className="article-generation-result" leadingIcon={<FileText />}
      aria-haspopup="dialog" aria-label={`${result} · Open generation details`} title="Open generation details" onClick={onOpenDetails}>
      <span role="status">{result}</span>
    </Button>}
  </div>
  const desktopHeader = !collapsed && <div className="workspace-composer-header">{children}</div>

  const layout = compact ? 'article-compact' : collapsed ? 'is-collapsed' : ''
  return <Composer className={`workspace-composer ${layout}`} strip={mobile ? mobileHeader : desktopHeader}>
    <div ref={field} id={fieldId} className="arc-prompt-field" hidden={collapsed}>{input}</div>
    {(!compact || busy) && controls(collapsed, mobile ? undefined : onToggleDesktop)}
  </Composer>
}
