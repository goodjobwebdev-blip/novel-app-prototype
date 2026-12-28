import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { ExternalLink, Pin, PinOff, X } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import Button, { IconButton } from '../../shared/ui/Button'
import SegmentedControl from '../../shared/ui/SegmentedControl'
import { FullImage, useBlobUrl, useIllustration } from '../codex/CodexIllustration'
import MarkdownTable from './MarkdownTable'
import './reference-panel.css'

export type ReferencePreview = {
  entryId: string
  kind: 'codexEntry' | 'note'
  title: string
  category: string
  summary: string
  content: string
}

type Props = {
  reference: ReferencePreview
  pinned: boolean
  linked?: boolean
  placeholder?: boolean
  onPinnedChange: (pinned: boolean) => void
  onOpen: () => void
  onClose: (restoreFocus?: boolean) => void
}

const sizes = [25, 50, 85] as const
type Height = typeof sizes[number]
const labels = { 25: 'Compact', 50: 'Standard', 85: 'Expanded' }
const sizeKey = 'arc.reference-height.v1'
const views = [{ value: 'summary', label: 'Summary' }, { value: 'full', label: 'Full entry' }] as const

function savedHeight(): Height {
  try {
    const saved = Number(localStorage.getItem(sizeKey))
    return sizes.find(value => value === saved) ?? 50
  } catch { return 50 }
}

function Thumbnail({ entryId, title }: { entryId: string; title: string }) {
  const { image } = useIllustration(entryId)
  const src = useBlobUrl(image?.thumbnail)
  const [enlarged, setEnlarged] = useState(false)
  if (!src || !image) return null
  return <>
    <button type="button" className="reference-panel__thumbnail" aria-label="Enlarge illustration" aria-haspopup="dialog" onClick={() => setEnlarged(true)}>
      <img src={src} alt="" width={44} height={44} />
    </button>
    {enlarged && <FullImage image={image} title={title} onClose={() => setEnlarged(false)} />}
  </>
}

// A pinned reference can stay open through many manuscript edits.
const ReferenceText = memo(function ReferenceText({ text }: { text: string }) {
  return <div className="reference-panel__body">
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ table: MarkdownTable }}>{text || '_No description provided._'}</ReactMarkdown>
  </div>
})

export function ReferencePanel({ reference, pinned, linked, placeholder, onPinnedChange, onOpen, onClose }: Props) {
  const panel = useRef<HTMLElement>(null)
  const open = useRef<HTMLButtonElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; start: number; available: number } | null>(null)
  const [height, setHeight] = useState(savedHeight)
  const [view, setView] = useState<'summary' | 'full'>(() => height === 85 ? 'full' : 'summary')
  const { entryId, title, category, kind, summary, content } = reference

  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
  }, [entryId, view])

  useLayoutEffect(() => {
    if (linked) (placeholder ? close : open).current?.focus({ preventScroll: true })
  }, [linked, placeholder, entryId, pinned])

  useLayoutEffect(() => {
    if (pinned) return
    const element = panel.current!
    const viewport = window.visualViewport
    if (!viewport) return
    const resize = () => {
      element.style.setProperty('--reference-vh', `${viewport.height / 100}px`)
      element.style.setProperty('--reference-keyboard', `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px`)
    }
    resize()
    viewport.addEventListener('resize', resize)
    viewport.addEventListener('scroll', resize)
    return () => {
      viewport.removeEventListener('resize', resize)
      viewport.removeEventListener('scroll', resize)
    }
  }, [pinned])

  useEffect(() => {
    const outside = (event: globalThis.PointerEvent) => {
      if (pinned || !(event.target instanceof Element) || panel.current?.contains(event.target)) return
      if (linked && event.target.closest('.codex-article-links__list')) return
      if (!event.target.closest('.cm-codex-mention, dialog[open]')) onClose(false)
    }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return
      if (linked || !pinned || panel.current?.contains(event.target as Node)) onClose()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape)
    }
  }, [pinned, linked, onClose])

  function chooseSize(next: Height) {
    if (next === height) return
    setHeight(next)
    setView(next === 85 ? 'full' : 'summary')
    try { localStorage.setItem(sizeKey, String(next)) } catch { /* Optional device preference. */ }
  }

  function resizeByKey(event: KeyboardEvent) {
    const index = sizes.indexOf(height)
    const keys: Record<string, number> = {
      Home: 0, End: sizes.length - 1, ArrowUp: index + 1, ArrowRight: index + 1,
      ArrowDown: index - 1, ArrowLeft: index - 1,
    }
    if (!(event.key in keys)) return
    event.preventDefault()
    chooseSize(sizes[keys[event.key]] ?? height)
  }

  function beginDrag(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || drag.current) return
    event.preventDefault()
    const area = pinned ? panel.current?.parentElement?.clientHeight : window.visualViewport?.height
    drag.current = { id: event.pointerId, start: event.clientY, available: area || window.innerHeight }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function resize(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current
    if (!active || active.id !== event.pointerId) return
    const delta = (event.clientY - active.start) * (pinned ? 1 : -1)
    const percent = height + 100 * delta / active.available
    if (event.type === 'pointermove') {
      panel.current?.style.setProperty('--reference-drag', String(Math.max(pinned ? 25 : 0, Math.min(85, percent))))
      return
    }
    drag.current = null
    panel.current?.style.removeProperty('--reference-drag')
    if (event.type !== 'pointerup') return
    if (!pinned && percent < 14) return onClose()
    chooseSize(sizes.reduce((a, b) => Math.abs(percent - a) <= Math.abs(percent - b) ? a : b))
  }

  const sheet = <section ref={panel} className={`reference-panel reference-panel--${pinned ? 'pinned' : 'floating'}`}
    data-linked={linked || undefined} role={pinned ? 'region' : 'dialog'} aria-label={title} style={{ '--reference-height': height } as CSSProperties}>
    <div className="reference-panel__handle" role="slider" tabIndex={0} aria-label="Reference panel height"
      aria-orientation="vertical" aria-valuemin={25} aria-valuemax={85} aria-valuenow={height}
      aria-valuetext={labels[height]} title="Drag or use arrow keys to resize" onKeyDown={resizeByKey}
      onPointerDown={beginDrag} onPointerMove={resize} onPointerUp={resize} onPointerCancel={resize} onLostPointerCapture={resize} />
    <div ref={scroll} className="reference-panel__scroll" tabIndex={0}>
      <header className="reference-panel__header">
        {!placeholder && kind === 'codexEntry' && <Thumbnail key={entryId} entryId={entryId} title={title} />}
        <div className="reference-panel__identity" aria-live="polite">
          <small>{category}</small>
          <strong title={title}>{title}</strong>
        </div>
        <IconButton aria-label={pinned ? 'Unpin reference' : 'Pin reference'} aria-pressed={pinned}
          onClick={() => onPinnedChange(!pinned)}>{pinned ? <PinOff /> : <Pin />}</IconButton>
        {linked ? <>
          <Button ref={open} size="small" disabled={placeholder} onClick={onOpen}>Open article</Button>
          <Button ref={close} size="small" variant="ghost" onClick={() => onClose()}>Close</Button>
        </> : <>
          <IconButton aria-label="Open full entry" onClick={onOpen}><ExternalLink /></IconButton>
          <IconButton aria-label="Close reference" onClick={() => onClose()}><X /></IconButton>
        </>}
      </header>
      {!placeholder && <div className="reference-panel__views">
        <SegmentedControl label="Reference view" options={[...views]} value={view} onChange={setView} />
        <small>{labels[height]}</small>
      </div>}
      {!placeholder && <ReferenceText text={view === 'full' ? content : summary} />}
    </div>
  </section>
  return pinned ? sheet : createPortal(sheet, document.body)
}
