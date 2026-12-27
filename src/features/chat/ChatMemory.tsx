import { useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { RefreshCw, X } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import Checkbox from '../../shared/ui/Checkbox'
import './chat-memory.css'

type MemorySettingsProps = {
  auto: boolean
  manualOnly: boolean
  onAuto: (enabled: boolean) => void
  disabled: boolean
  onCompress: () => void
  onView?: () => void
  canCompress: boolean
}

export function MemorySettings({ auto, manualOnly, onAuto, disabled, onCompress, onView, canCompress }: MemorySettingsProps) {
  return <section className="chat-memory-settings" aria-label="Chat memory">
    <div>
      <Button disabled={disabled || !canCompress} onClick={onCompress}>Compress history</Button>
      {onView && <Button disabled={disabled} onClick={onView}>View memory</Button>}
    </div>
    {!canCompress && <small>Keep chatting to build up more history. Recent messages stay in full.</small>}
    {manualOnly ? <small>NovelAI requires manual history compression.</small> : <Checkbox label="Automatically compress history" aria-label="Automatically compress history"
      description="At 85% of the usable context, let the model summarize earlier messages without asking for approval. Generating summaries uses model tokens and may cost extra."
      checked={auto} disabled={disabled} onChange={event => onAuto(event.target.checked)} />}
  </section>
}

type SuggestionProps = { percent: number; disabled: boolean; onCompress: () => void }

export function MemorySuggestion({ percent, disabled, onCompress }: SuggestionProps) {
  return <div className="chat-memory-suggestion">
    <span>Context {Math.round(percent)}% full</span>
    <Button size="small" variant="ghost" disabled={disabled} onClick={onCompress}>Compress history</Button>
  </div>
}

function earlierMessages(count: number) {
  return count.toLocaleString() + (count === 1 ? ' earlier message' : ' earlier messages')
}

export function MemoryDivider({ count, onView }: { count: number; onView: () => void }) {
  return <div className="chat-memory-divider">
    <span>{earlierMessages(count)} summarized</span>
    <Button size="small" variant="ghost" onClick={onView}>View memory</Button>
  </div>
}

type MemoryDialogProps = {
  text: string
  onChange: (text: string) => void
  onSave: () => void
  onClose: () => void
  onRegenerate: () => void
  onDisable?: () => void
  count: number
  before: number
  after: number
  busy: boolean
  error?: string
  saved: boolean
}

export function MemoryDialog({ text, onChange, onSave, onClose, onRegenerate, onDisable,
  count, before, after, busy, error, saved }: MemoryDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const node = dialog.current!
    const viewport = window.visualViewport
    const resize = () => {
      node.style.height = (viewport?.height ?? window.innerHeight) + 'px'
      node.style.top = (viewport?.offsetTop ?? 0) + 'px'
    }
    resize()
    if (node.showModal) node.showModal()
    else node.open = true
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    window.addEventListener('resize', resize)
    return () => {
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      window.removeEventListener('resize', resize)
      node.close?.()
    }
  }, [])

  const saving = before > 0 ? Math.round((before - after) / before * 100) : 0
  const ready = !busy && Boolean(text.trim())
  return createPortal(<dialog ref={dialog} className="chat-memory-dialog" aria-label="Chat memory"
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); onClose() }}>
    <section>
      <header>
        <h2>{saved ? 'Chat memory' : 'Review summary'}</h2>
        <IconButton aria-label="Close chat memory" onClick={onClose}><X /></IconButton>
      </header>
      <p>This summary {saved ? 'covers' : 'will cover'} {earlierMessages(count)}. You can still read and search every message.</p>
      <label className="arc-field">
        <span className="arc-field__label">Conversation summary</span>
        <textarea className="arc-input" aria-label="Conversation summary" value={text} readOnly={busy}
          onChange={event => onChange(event.currentTarget.value)} />
      </label>
      {busy && <p role="status">Preparing summary…</p>}
      {error && <p role="alert">{error}</p>}
      {ready && <div className="chat-memory-estimate" role="status">
        <span>Estimated history tokens</span>
        <strong>{saving < 0 ? Math.abs(saving) + '% more' : saving + '% saved'}</strong>
        <span>Before {before.toLocaleString()} · After {after.toLocaleString()}</span>
      </div>}
      <div className="chat-memory-actions">
        <Button variant="ghost" leadingIcon={<RefreshCw />} onClick={onRegenerate} disabled={busy}>Regenerate</Button>
        {onDisable && <Button variant="danger" onClick={onDisable} disabled={busy}>Disable memory</Button>}
      </div>
      <footer>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" onClick={onSave} disabled={!ready}>Use summary</Button>
      </footer>
    </section>
  </dialog>, document.body)
}
