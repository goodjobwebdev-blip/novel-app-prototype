import {
  cloneElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type ReactElement, type RefObject, type TextareaHTMLAttributes,
} from 'react'
import { createPortal } from 'react-dom'
import { BookOpen, FileText, StickyNote, X } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import Button, { IconButton } from '../../shared/ui/Button'
import MarkdownTable from '../editor/MarkdownTable'
import type { ChatEntity } from './chat-service'
import { insertMention, mentionQuery, removeMention, type ChatMention } from './chat-mentions'
import { listMentionSources, rememberMention, resolveMentionSources, type MentionSource } from './mention-sources'
import './mention-composer.css'

type Scope = { chat: ChatEntity; currentSceneId?: string | null }
type Draft = { value: string; mentions: ChatMention[]; inputRef: RefObject<HTMLTextAreaElement | null> }
type ComposerProps = Scope & Draft & {
  pickerRequest?: number
  onChange: (text: string, mentions: ChatMention[], caret: number) => void
  children: ReactElement<TextareaHTMLAttributes<HTMLTextAreaElement>>
}

const icons = { codexEntry: BookOpen, scene: FileText, note: StickyNote }

function estimate(source: MentionSource) {
  return '~' + source.tokens.toLocaleString() + (source.tokens === 1 ? ' token' : ' tokens')
}

export function MentionComposer({ chat, currentSceneId, value, mentions, inputRef, pickerRequest, onChange, children }: ComposerProps) {
  const listId = useId()
  const list = useRef<HTMLDivElement>(null)
  const composing = useRef(false)
  const restoreCaret = useRef<number | null>(null)
  const [caret, setCaret] = useState<number | null>(null)
  const [index, setIndex] = useState(0)
  const [sources, setSources] = useState<MentionSource[] | null>()
  const [preview, setPreview] = useState<ChatMention>()
  const editable = !children.props.readOnly && !children.props.disabled
  const range = editable && caret !== null ? mentionQuery(value, caret) : undefined
  const open = !!range && !mentions.some(item => item.from <= range.from && range.from < item.to)
  const query = range?.query.trim().toLocaleLowerCase()
  const matches = useMemo(() => query
    ? sources?.filter(item => (item.title + ' ' + item.subtitle).toLocaleLowerCase().includes(query))
    : sources, [sources, query])
  const active = matches?.[index]

  // The attachment sheet restores focus on close. Open the same suggestions
  // as typing @ once that cleanup has run, preserving any earlier mentions.
  const lastRequest = useRef(pickerRequest)
  useEffect(() => {
    if (pickerRequest === lastRequest.current) return
    lastRequest.current = pickerRequest
    if (!editable) return
    const text = /(?:^|\s)@$/.test(value) ? value : value + (value && !/\s$/.test(value) ? ' @' : '@')
    restoreCaret.current = text.length
    setIndex(0)
    setCaret(text.length)
    if (text !== value) onChange(text, mentions, text.length)
  }, [pickerRequest, editable, value, mentions, onChange])

  useEffect(() => {
    setSources(undefined)
    if (!open) return
    let live = true
    void listMentionSources(chat, currentSceneId).then(items => {
      if (live) setSources(items)
    }).catch(() => { if (live) setSources(null) })
    return () => { live = false }
  }, [open, chat, currentSceneId])

  useLayoutEffect(() => {
    if (open && active) list.current?.children[index]?.scrollIntoView?.({ block: 'nearest' })
  }, [open, active, index])

  useLayoutEffect(() => {
    const field = inputRef.current
    if (field && restoreCaret.current !== null) {
      field.focus({ preventScroll: true })
      field.setSelectionRange(restoreCaret.current, restoreCaret.current)
      restoreCaret.current = null
    }
  })

  function track(field: HTMLTextAreaElement) {
    setIndex(0)
    setCaret(!composing.current && field.selectionStart === field.selectionEnd ? field.selectionStart : null)
  }

  function apply(result: ReturnType<typeof removeMention>) {
    setCaret(null)
    setPreview(undefined)
    restoreCaret.current = result.caret
    onChange(result.text, result.mentions, result.caret)
  }

  function choose(source: MentionSource) {
    if (!open || !range) return
    rememberMention(chat.bookId, source.entityId)
    apply(insertMention(value, mentions, range, source))
  }

  // Track events on the compact field only. Expanded editing and dictation
  // keep their own selection and keyboard handling.
  return <div className="chat-mention-composer">
    {cloneElement(children, {
      'aria-autocomplete': 'list',
      'aria-controls': open ? listId : undefined,
      'aria-activedescendant': open && active ? listId + '-' + index : undefined,
      // Do not render from input capture: the browser can flush that render
      // before React's bubbling onChange, restoring the old controlled value.
      onInput: event => track(event.currentTarget),
      onSelectCapture: event => {
        const field = event.currentTarget
        if (caret !== null && (field.selectionStart !== caret || field.selectionEnd !== caret)) track(field)
      },
      onBlurCapture: () => { composing.current = false; setCaret(null) },
      onCompositionStartCapture: () => { composing.current = true; setCaret(null) },
      onCompositionEndCapture: event => { composing.current = false; track(event.currentTarget) },
      onKeyDownCapture: event => {
        if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) {
          if (event.key === 'Enter') event.stopPropagation()
          return
        }
        if (!open || event.shiftKey) return
        const { key } = event
        if (key === 'Escape') setCaret(null)
        else if (key === 'Enter' || (key === 'Tab' && active)) {
          if (active) choose(active)
          else if (sources !== undefined) setCaret(null)
        } else if ((key === 'ArrowDown' || key === 'ArrowUp') && matches?.length) {
          setIndex((index + (key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length)
        } else return
        event.preventDefault()
        event.stopPropagation()
      },
    })}
    {!!mentions.length && <MentionMirror value={value} mentions={mentions} inputRef={inputRef} onPreview={setPreview} />}
    {open && <div ref={list} id={listId} role="listbox" aria-label="Reference suggestions" className="chat-mention-suggestions"
      onPointerDown={event => event.preventDefault()}>
      {matches?.length ? matches.map((source, i) => {
        const Icon = icons[source.kind]
        return <button key={source.entityId} id={listId + '-' + i} type="button" role="option" tabIndex={-1}
          aria-selected={i === index} onClick={() => choose(source)}>
          <Icon aria-hidden="true" />
          <span><strong>{source.title}</strong><small>{source.subtitle}</small></span>
          <small>{estimate(source)}</small>
        </button>
      }) : <p role="status">{sources === undefined ? 'Loading references…' : sources === null ? 'Could not load references.' : 'No matching references.'}</p>}
    </div>}
    {preview && mentions.includes(preview) && <MentionPreview chat={chat} currentSceneId={currentSceneId} mention={preview}
      onClose={() => setPreview(undefined)} onRemove={editable ? () => apply(removeMention(value, mentions, preview)) : undefined} />}
  </div>
}

// Keep native textarea selection, IME and scrolling. Only the matching spans
// paint a background and receive taps. The textarea still paints all text.
function MentionMirror({ value, mentions, inputRef, onPreview }: Draft & { onPreview: (item: ChatMention) => void }) {
  const mirror = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const field = inputRef.current
    const node = mirror.current
    if (!field || !node) return
    const syncScroll = () => {
      node.scrollTop = field.scrollTop
      node.scrollLeft = field.scrollLeft
    }
    const resize = () => {
      const style = window.getComputedStyle(field)
      for (const property of ['font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing',
        'word-spacing', 'word-break', 'tab-size', 'text-align', 'direction', 'padding']) {
        node.style.setProperty(property, style.getPropertyValue(property))
      }
      Object.assign(node.style, {
        left: field.clientLeft + 'px', top: field.clientTop + 'px',
        width: field.clientWidth + 'px', height: field.clientHeight + 'px',
      })
      syncScroll()
    }
    resize()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : undefined
    observer?.observe(field)
    field.addEventListener('scroll', syncScroll)
    return () => {
      field.removeEventListener('scroll', syncScroll)
      observer?.disconnect()
    }
  }, [inputRef])

  return <div ref={mirror} className="chat-mention-mirror">
    {mentions.map((item, index) => <span key={item.from}>
      <span aria-hidden="true">{value.slice(mentions[index - 1]?.to ?? 0, item.from)}</span>
      <span className="chat-mention-inline" role="button" tabIndex={0} aria-haspopup="dialog" aria-label={'Preview ' + item.label}
        onClick={() => onPreview(item)} onKeyDown={event => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          onPreview(item)
        }}>{item.label}</span>
    </span>)}
    <span aria-hidden="true">{value.slice(mentions.at(-1)!.to)}{'\u200b'}</span>
  </div>
}

type PreviewProps = Scope & { mention: ChatMention; onClose: () => void; onRemove?: () => void }

export function MentionPreview({ chat, currentSceneId, mention, onClose, onRemove }: PreviewProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [source, setSource] = useState<MentionSource | null>()
  useLayoutEffect(() => {
    const node = dialog.current!
    if (node.showModal) node.showModal()
    else node.open = true
    return () => node.close?.()
  }, [])
  useEffect(() => {
    let live = true
    setSource(undefined)
    void resolveMentionSources(chat, [mention.entityId], currentSceneId).then(items => {
      if (live) setSource(items[0] ?? null)
    }).catch(() => { if (live) setSource(null) })
    return () => { live = false }
  }, [chat, currentSceneId, mention.entityId])

  return createPortal(<dialog ref={dialog} role="dialog" aria-modal="true" aria-label={'Preview ' + mention.label}
    className="chat-mention-preview" onCancel={event => { event.preventDefault(); onClose() }}
    onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <section>
      <header>
        <div><h2>{source?.title ?? mention.label}</h2>{source && <small>{source.subtitle} · {estimate(source)}</small>}</div>
        <IconButton aria-label="Close reference preview" onClick={onClose}><X /></IconButton>
      </header>
      <div className="chat-mention-content chat-markdown">
        {source?.literal ? <div style={{ whiteSpace: 'pre-wrap' }}>{source.content}</div>
          : source ? <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ table: MarkdownTable }}>{source.content}</ReactMarkdown>
          : <p role="status">{source === null ? 'This reference is unavailable.' : 'Loading reference…'}</p>}
      </div>
      {onRemove && <Button variant="danger" onClick={onRemove}>Remove mention</Button>}
    </section>
  </dialog>, document.body)
}
