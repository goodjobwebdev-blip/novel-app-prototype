import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, X } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import Disclosure from '../../shared/ui/Disclosure'
import { lockScroll } from '../images/IllustrationModal'

export function useMobileArticle() {
  const [media] = useState(() => window.matchMedia?.('(max-width: 720px)'))
  const [mobile, setMobile] = useState(media?.matches ?? false)
  useLayoutEffect(() => {
    if (!media) return
    const resize = () => setMobile(media.matches)
    media.addEventListener('change', resize)
    return () => media.removeEventListener('change', resize)
  }, [media])
  return mobile
}

export function useArticleTool() {
  const mobile = useMobileArticle()
  const [open, setOpen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    if (!mobile) setOpen(false)
  }, [mobile])

  function show() {
    const sheet = dialog.current
    if (!sheet) return
    sheet.showModal()
    setOpen(true)
  }
  function close() {
    dialog.current?.close()
    setOpen(false)
  }
  return { mobile, dialog, open, show, close }
}

export default function ArticleTool({ name, title, tool, children, footer }: {
  name: 'details' | 'links'
  title: string
  tool: ReturnType<typeof useArticleTool>
  children: ReactNode
  footer?: ReactNode
}) {
  const id = useId()
  const { mobile, dialog, open, show, close } = tool
  // Keep the same form subtree (including unsaved voice/checkpoint drafts)
  // when rotating between a sheet and the desktop disclosure.
  const [content] = useState(() => {
    const host = document.createElement('div')
    host.className = 'codex-article-' + name + '__body'
    return host
  })
  const attach = useCallback((node: HTMLDivElement | null) => {
    if (node) node.append(content)
  }, [content])
  const className = 'codex-article-' + name

  useLayoutEffect(() => {
    const sheet = dialog.current
    if (!sheet || !open) return
    const list = sheet.querySelector<HTMLElement>('.article-tool-scroll')
    if (name === 'links' && list) list.scrollTop = 0
    const viewport = window.visualViewport
    const resize = () => {
      const height = viewport?.height ?? window.innerHeight
      sheet.style.setProperty('--sheet-height', height + 'px')
      sheet.style.bottom = Math.max(0, window.innerHeight - height - (viewport?.offsetTop ?? 0)) + 'px'
      const field = document.activeElement
      if (field && sheet.contains(field)) field.scrollIntoView({ block: 'nearest' })
    }
    resize()
    const unlock = lockScroll(document.documentElement)
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    window.addEventListener('resize', resize)
    return () => {
      unlock()
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      window.removeEventListener('resize', resize)
    }
  }, [dialog, name, open])

  return <>
    {mobile ? <>
      <Button variant="ghost" className="article-tool-trigger" data-tool={name} aria-haspopup="dialog"
        aria-controls={id} trailingIcon={<ChevronDown />} onClick={show}>{title}</Button>
      <dialog className="article-tool-sheet" ref={dialog} id={id} aria-label={title}
        onClose={event => { if (event.target === event.currentTarget && !event.currentTarget.open) close() }}
        onClick={event => { if (event.target === event.currentTarget) close() }}>
        <header>
          <h2>{title}</h2>
          <IconButton aria-label={'Close ' + name} onClick={close}><X /></IconButton>
        </header>
        <div ref={attach} className="article-tool-scroll" />
        {footer && <footer>{footer}</footer>}
      </dialog>
    </> : <Disclosure className={className} title={title}
      aria-label={name === 'links' ? 'Article links, backlinks and dependencies' : undefined}>
      <div ref={attach} />
    </Disclosure>}
    {createPortal(children, content)}
  </>
}
