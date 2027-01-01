import { useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Bookmark, ChevronDown, ChevronUp, Settings2 } from 'lucide-react'
import { IconButton } from '../../shared/ui/Button'
import Composer from '../chat/Composer'
import ArcPresetSheet from './ArcPresetSheet'
import { useArcPress } from './useArcPress'
import './arc-drawer.css'

type DrawerProps = {
  value: string
  collapsed: boolean
  onCollapse: (collapsed: boolean) => void
  input: ReactNode
  inputRef: RefObject<HTMLTextAreaElement | null>
  children: ReactNode
}

type StoryProps = DrawerProps & {
  savedAsBeat?: boolean
  bookId: string
  onChange: (value: string) => void
  focused: boolean
  busy: boolean
  requesting: boolean
}

type ChatProps = DrawerProps & { onSettings: () => void; attachments?: ReactNode }

export function useArcViewport(anchor: RefObject<HTMLElement | null>, enabled = true) {
  useLayoutEffect(() => {
    if (!enabled) return
    const page = anchor.current?.closest('main')
    const viewport = window.visualViewport
    if (!page || !viewport) return
    const resize = () => {
      const offset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
      page.style.setProperty('--arc-keyboard', `${offset}px`)
      page.style.setProperty('--arc-viewport', `${viewport.height}px`)
    }
    resize()
    viewport.addEventListener('resize', resize)
    viewport.addEventListener('scroll', resize)
    return () => {
      viewport.removeEventListener('resize', resize)
      viewport.removeEventListener('scroll', resize)
      page.style.removeProperty('--arc-keyboard')
      page.style.removeProperty('--arc-viewport')
    }
  }, [anchor, enabled])
}

export default function ArcDrawer(props: StoryProps) {
  return <Drawer {...props} kind="story" />
}

export function ChatDrawer(props: ChatProps) {
  return <Drawer {...props} kind="chat" />
}

function Drawer(props: (StoryProps & { kind: 'story' }) | (ChatProps & { kind: 'chat' })) {
  const { value, collapsed, onCollapse, input, inputRef, children } = props
  const story = props.kind === 'story'
  const busy = story && props.busy
  const focused = story && props.focused
  const [presets, setPresets] = useState(false)
  const fieldId = useId()
  const row = useRef<HTMLDivElement>(null)
  const focusAfterExpand = useRef<'insert' | 'resume' | null>(null)
  const openOptions = story ? () => setPresets(true) : props.onSettings
  const swipe = (up: boolean) => onCollapse(!up)
  const toggle = useArcPress(() => onCollapse(!collapsed), openOptions, swipe)
  const preview = useArcPress(() => {
    if (!story) focusAfterExpand.current = 'resume'
    onCollapse(false)
  }, openOptions, swipe)

  useArcViewport(row)

  useLayoutEffect(() => {
    const field = inputRef.current
    if (!field || collapsed || busy) return
    const fit = () => {
      field.style.height = 'auto'
      field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`
    }
    fit()
    if (focusAfterExpand.current) {
      const insert = focusAfterExpand.current === 'insert'
      focusAfterExpand.current = null
      const start = insert ? field.value.length : field.selectionStart
      const end = insert ? field.value.length : field.selectionEnd
      field.focus({ preventScroll: true })
      field.setSelectionRange(start, end)
    }
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [value, collapsed, busy, presets, inputRef])

  function insert(text: string) {
    if (!story) return
    focusAfterExpand.current = 'insert'
    props.onChange(text)
    onCollapse(false)
    setPresets(false)
  }

  const inputLabel = story ? 'Arc instructions' : 'chat message'
  return <Composer className={`workspace-composer scene-arc${story ? '' : ' chat-message-composer'}${collapsed ? ' is-collapsed' : ''}`}
    rowClassName="scene-arc-grid" strip={null}>
    <div id={fieldId} className="arc-prompt-field" hidden={collapsed || busy} inert={focused}>{input}</div>
    <div className="scene-arc-tools" ref={row} hidden={busy} inert={focused}>
      <IconButton className="scene-arc-toggle" aria-label={`${collapsed ? 'Show' : 'Hide'} ${inputLabel}`}
        aria-expanded={!collapsed} aria-controls={fieldId} {...toggle}>
        {collapsed ? <ChevronUp /> : <ChevronDown />}
      </IconButton>
      {props.kind === 'chat' && !collapsed && props.attachments}
      {collapsed ? value.trim() && <button className="scene-arc-preview" type="button"
        aria-label={story ? 'Show current Arc' : 'Resume chat draft'} {...preview}>{story && props.savedAsBeat ? 'Arc' : value.trim()}</button> :
        <IconButton className={story ? 'scene-arc-presets' : 'scene-arc-settings'} aria-haspopup="dialog"
          aria-label={story ? 'Arc presets' : 'Chat settings'} onClick={openOptions}>
          {story ? <Bookmark /> : <Settings2 />}
        </IconButton>}
    </div>
    {story && props.requesting && !busy && !focused && <span className="autocomplete-request-status" role="status">Auto completing…</span>}
    {children}
    {story && presets && !busy && <ArcPresetSheet bookId={props.bookId} value={value} onClose={() => setPresets(false)} onInsert={insert} />}
  </Composer>
}
