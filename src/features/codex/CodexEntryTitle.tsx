import { useEffect, useRef, useState } from 'react'
import './codex-entry-title.css'

export default function CodexEntryTitle({ title, disabled, readOnly, onSave, onEditRequested, onEnter, kind = 'codexEntry', headingClassName }: {
  kind?: 'scene' | 'note' | 'codexEntry'
  headingClassName?: string
  title: string
  disabled: boolean
  readOnly: boolean
  onSave: (title: string) => Promise<void>
  onEditRequested?: () => void
  onEnter?: () => void
}) {
  const name = kind === 'codexEntry' ? 'entry name' : `${kind} title`
  const label = kind === 'codexEntry' ? 'Codex entry name' : kind === 'scene' ? 'Scene title' : 'Note title'
  const [draft, setDraft] = useState<string | null>(null)
  const editing = draft !== null
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const savingRef = useRef(false)
  const cancelRef = useRef(false)

  // Consume the request once. Opening the same article later stays keyboard-free.
  useEffect(() => {
    if (!onEditRequested) return
    onEditRequested()
    if (!readOnly && !disabled) setDraft(title)
  }, [onEditRequested, readOnly, disabled, title])

  useEffect(() => {
    if (editing) { inputRef.current?.focus(); inputRef.current?.select() }
  }, [editing])

  async function save(enter = false) {
    if (draft === null || cancelRef.current || savingRef.current || disabled || readOnly) return
    const next = draft.trim()
    if (!next) { setError(`Enter ${kind === 'codexEntry' ? 'an' : 'a'} ${name}.`); return }
    savingRef.current = true
    setSaving(true)
    setError('')
    try {
      if (next !== title) await onSave(next)
      setDraft(null)
      if (enter && document.activeElement === inputRef.current) onEnter?.()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not save the ${name}.`)
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return <div className="codex-entry-title">
    <h1 className={headingClassName}>{editing && !readOnly ? <input ref={inputRef} className="codex-entry-title__input" aria-label={label} aria-invalid={Boolean(error)} aria-describedby={error ? 'codex-title-error' : undefined} value={draft} disabled={disabled} readOnly={saving} onChange={event => { setDraft(event.target.value); setError('') }} onBlur={() => { void save() }} onKeyDown={event => {
      if (event.nativeEvent.isComposing || savingRef.current) return
      if (event.key === 'Enter') { event.preventDefault(); void save(true) }
      if (event.key === 'Escape') { event.preventDefault(); cancelRef.current = true; setDraft(null); setError('') }
    }} /> : readOnly ? title : <button type="button" className="codex-entry-title__button" disabled={disabled || saving} aria-label={`Edit ${name}: ${title}`} title={kind === 'codexEntry' ? 'Click to edit name' : 'Click to edit title'} onClick={() => { cancelRef.current = false; setDraft(title) }}>{title}</button>}</h1>
    {editing && <span className="codex-entry-title__hint" role="status">{saving ? 'Saving…' : 'Saves on Enter or when you leave the field · Esc to cancel'}</span>}
    {error && <span id="codex-title-error" className="codex-entry-title__error" role="alert">{error}</span>}
  </div>
}
