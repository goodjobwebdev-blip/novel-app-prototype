import { useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Bookmark, ChevronDown, ChevronUp } from 'lucide-react'
import { IconButton } from '../../shared/ui/Button'
import Composer from '../chat/Composer'
import ArcPresetSheet from './ArcPresetSheet'
import { useArcPress } from './useArcPress'
import './arc-drawer.css'

type Props = {
  bookId: string
  value: string
  onChange: (value: string) => void
  collapsed: boolean
  onCollapse: (collapsed: boolean) => void
  focused: boolean
  busy: boolean
  requesting: boolean
  input: ReactNode
  inputRef: RefObject<HTMLTextAreaElement | null>
  children: ReactNode
}

export default function ArcDrawer({ bookId, value, onChange, collapsed, onCollapse, focused, busy, requesting, input, inputRef, children }: Props) {
  const [presets, setPresets] = useState(false)
  const fieldId = useId()
  const row = useRef<HTMLDivElement>(null)
  const focusAfterInsert = useRef(false)
  const toggle = useArcPress(() => onCollapse(!collapsed), () => setPresets(true), up => onCollapse(!up))

  useLayoutEffect(() => {
    const page = row.current?.closest('main')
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
  }, [])

  useLayoutEffect(() => {
    const field = inputRef.current
    if (!field || collapsed || busy) return
    const fit = () => {
      field.style.height = 'auto'
      field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`
    }
    fit()
    if (focusAfterInsert.current) {
      focusAfterInsert.current = false
      field.focus({ preventScroll: true })
      field.setSelectionRange(field.value.length, field.value.length)
    }
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [value, collapsed, busy, presets, inputRef])

  function insert(text: string) {
    focusAfterInsert.current = true
    onChange(text)
    onCollapse(false)
    setPresets(false)
  }

  return <Composer className={`workspace-composer scene-arc ${collapsed ? 'is-collapsed' : ''}`}
    rowClassName="scene-arc-grid" strip={null}>
    <div id={fieldId} className="arc-prompt-field" hidden={collapsed || busy} inert={focused}>{input}</div>
    <div className="scene-arc-tools" ref={row} hidden={busy} inert={focused}>
      <IconButton className="scene-arc-toggle" aria-label={collapsed ? 'Show Arc instructions' : 'Hide Arc instructions'}
        aria-expanded={!collapsed} aria-controls={fieldId} {...toggle}>
        {collapsed ? <ChevronUp /> : <ChevronDown />}
      </IconButton>
      {collapsed ? value.trim() && <button className="scene-arc-preview" type="button" aria-label="Show current Arc"
        {...toggle}>{value.trim()}</button> :
        <IconButton className="scene-arc-presets" aria-label="Arc presets" aria-haspopup="dialog"
          onClick={() => setPresets(true)}><Bookmark /></IconButton>}
    </div>
    {requesting && !busy && !focused && <span className="autocomplete-request-status" role="status">Auto completing…</span>}
    {children}
    {presets && !busy && <ArcPresetSheet bookId={bookId} value={value} onClose={() => setPresets(false)} onInsert={insert} />}
  </Composer>
}
