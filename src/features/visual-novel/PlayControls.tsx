import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { BookOpen, ChevronDown, Image, X } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'

const stages = {
  waiting: 'Waiting',
  generating: 'Generating',
  summarizing: 'Summarizing',
  queued: 'Image queued',
  visualizing: 'Visualizing',
}

type Props = {
  label: string
  progress?: string
  activity?: keyof typeof stages
  hint?: string
  illustrated: boolean
  gallery?: ReactNode
  discoveryCount: number
  open: boolean
  onChange: (open: boolean) => void
  children: (leave: (next: () => void) => void) => ReactNode
}

export function PlayControls({ label, progress, activity, hint, illustrated, gallery, discoveryCount, open, onChange, children }: Props) {
  const panelId = useId()
  const heading = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const lastField = useRef<HTMLElement | null>(null)
  const keep = useRef<HTMLButtonElement>(null)
  const [confirm, setConfirm] = useState<() => void>()
  const [elapsed, setElapsed] = useState(0)
  const work = activity === 'visualizing' || activity === 'queued' ? 'art' : activity ? 'text' : undefined

  // Keep the text timer running across preparation, memory and streaming.
  useEffect(() => {
    setElapsed(0)
    if (!work) return
    const start = Date.now()
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [work])

  useLayoutEffect(() => {
    const node = dialog.current
    if (!node) return
    node.showModal()
    return () => {
      node.close()
      lastField.current = null
      toggle.current?.focus()
    }
  }, [open])

  useLayoutEffect(() => {
    if (confirm) {
      keep.current?.focus()
      return
    }
    const field = dialog.current?.contains(lastField.current) && lastField.current?.closest('[data-unsaved]') ? lastField.current
      : dialog.current?.querySelector<HTMLElement>('[data-unsaved] :is(input, textarea)')
    const section = field?.closest('details')
    if (section) section.open = true
    field?.focus()
  }, [confirm])

  // All ways out share the same check. Keep even collapsed editors mounted
  // while asking, so declining restores their exact text and selection.
  function leave(next?: () => void) {
    const close = () => {
      setConfirm(undefined)
      onChange(false)
      next?.()
    }
    if (dialog.current?.querySelector('[data-unsaved]')) setConfirm(() => close)
    else close()
  }
  function dismiss() {
    if (confirm) setConfirm(undefined)
    else leave()
  }

  const status = activity && <span className="vn-activity" role="status">
    {stages[activity]}<span aria-hidden="true"> {elapsed}s</span>
  </span>

  return <div className="vn-demo-bar">
    <button className="vn-play-toggle" ref={toggle} type="button" aria-expanded={open} aria-haspopup="dialog"
      aria-controls={open ? panelId : undefined} onClick={() => onChange(true)}>
      <span className="vn-play-label">{label}{progress && <small>{progress}</small>}</span>
      {status || (hint && <span className="vn-play-hint">{hint}</span>)}
      {!activity && illustrated && <Image size={16} aria-label="Automatic illustrations on" />}
      {discoveryCount > 0 && <span className="vn-found-count">
        <BookOpen size={16} aria-label="Discoveries" /> {discoveryCount}
      </span>}
      <ChevronDown size={18} aria-hidden="true" />
    </button>
    {gallery}
    {open && <dialog id={panelId} className="vn-play-panel" ref={dialog} aria-labelledby={heading}
      onFocusCapture={event => {
        // The expanded editor lives in a portal and disappears before focus returns.
        if (event.currentTarget.contains(event.target) && event.target.matches('input:not([type=checkbox]), textarea')) {
          lastField.current = event.target
        }
      }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat) dismiss()
      }}
      onCancel={event => { event.preventDefault(); dismiss() }}>
      <header>
        <h2 id={heading}>{confirm ? 'Discard unsaved changes?' : label}</h2>
        {!confirm && <IconButton aria-label="Close play controls" onClick={dismiss}><X /></IconButton>}
      </header>
      {confirm && <div className="vn-play-options">
        <span>You’ll lose all unsaved prompt and discovery edits in these controls.</span>
        <div className="vn-play-identity">
          <Button ref={keep} onClick={dismiss}>Keep editing</Button>
          <Button variant="danger" onClick={confirm}>Discard changes</Button>
        </div>
      </div>}
      <div className="vn-play-options" hidden={!!confirm}>
        {status}
        {children(leave)}
      </div>
    </dialog>}
  </div>
}
