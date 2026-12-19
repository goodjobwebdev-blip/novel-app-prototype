import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { BookOpen, ChevronDown, Image, X } from 'lucide-react'
import { IconButton } from '../../shared/ui/Button'

const stages = {
  thinking: 'Thinking',
  generating: 'Generating',
  summarizing: 'Summarizing',
  visualizing: 'Visualizing',
}

type Props = {
  label: string
  activity?: keyof typeof stages
  hint?: string
  illustrated: boolean
  discoveryCount: number
  open: boolean
  onChange: (open: boolean) => void
  children: ReactNode
}

export function PlayControls({ label, activity, hint, illustrated, discoveryCount, open, onChange, children }: Props) {
  const panelId = useId()
  const heading = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const [elapsed, setElapsed] = useState(0)
  const work = activity === 'visualizing' ? 'art' : activity ? 'text' : undefined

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
    return () => node.close()
  }, [open])

  const status = activity && <span className="vn-activity" role="status">
    {stages[activity]}<span aria-hidden="true"> {elapsed}s</span>
  </span>

  return <div className="vn-demo-bar">
    <button className="vn-play-toggle" type="button" aria-expanded={open} aria-haspopup="dialog"
      aria-controls={open ? panelId : undefined} onClick={() => onChange(true)}>
      <span className="vn-play-label">{label}</span>
      {status || (hint && <span className="vn-activity">{hint}</span>)}
      {!activity && illustrated && <Image size={16} aria-label="Automatic illustrations on" />}
      {discoveryCount > 0 && <span className="vn-found-count">
        <BookOpen size={16} aria-label="Discoveries" /> {discoveryCount}
      </span>}
      <ChevronDown size={18} aria-hidden="true" />
    </button>
    {open && <dialog id={panelId} className="vn-play-panel" ref={dialog} aria-labelledby={heading}
      onCancel={event => { event.preventDefault(); onChange(false) }}>
      <header>
        <h2 id={heading}>{label}</h2>
        <IconButton aria-label="Close play controls" onClick={() => onChange(false)}><X /></IconButton>
      </header>
      <div className="vn-play-options">
        {status}
        {children}
      </div>
    </dialog>}
  </div>
}
