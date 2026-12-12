import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Mic, Play, Square, X } from 'lucide-react'
import { getBookAiSettings } from '../../data/persistence'
import { loadAiSettings } from '../../shared/ai/ai-settings'
import Button, { IconButton } from '../../shared/ui/Button'
import { defaultBookProfileSelections, resolveProfileSettings } from '../settings/settings-profiles'
import { cancelSttSession, getSttState, normalizeTranscriptForInsertion, startSttSession, stopSttSession, subscribeSttState, type SttStatus } from '../speech/stt-service'
import '../writing/arc-drawer.css'
import './area-instructions.css'

type AreaInstructionsProps = {
  bookId?: string
  value: string
  onChange: (value: string) => void
  disabled: boolean
  canGenerate: boolean
  onGenerate: () => void
}

export default function AreaInstructions({ bookId, value, onChange, disabled, canGenerate, onGenerate }: AreaInstructionsProps) {
  const field = useRef<HTMLTextAreaElement>(null)
  const fieldId = useId()
  const [collapsed, setCollapsed] = useState(false)
  const [status, setStatus] = useState<SttStatus>('idle')
  const [error, setError] = useState('')
  // Keep live words out of the committed prompt until the provider finishes.
  const [provisional, setProvisional] = useState<string>()
  const owner = useRef<{ started: boolean } | null>(null)
  const cursor = useRef<number | null>(null)
  const busy = status !== 'idle'
  const recording = status === 'recording' || status === 'recording-live'

  function release() {
    const current = owner.current
    owner.current = null
    if (current?.started) cancelSttSession()
  }

  useLayoutEffect(() => {
    setStatus('idle')
    setProvisional(undefined)
    setError('')
    return release
  }, [bookId, disabled, value])

  useLayoutEffect(() => {
    if (cursor.current === null || !field.current) return
    field.current.focus({ preventScroll: true })
    field.current.setSelectionRange(cursor.current, cursor.current)
    cursor.current = null
  }, [value, busy])

  useEffect(() => subscribeSttState(next => {
    if (!owner.current?.started || next.target !== 'media-prompt') return
    if (next.status === 'cancelled' || next.status === 'failed' || next.status === 'completed') {
      owner.current = null
      setStatus('idle')
      setProvisional(undefined)
      if (next.status === 'failed') setError(next.error || 'Dictation failed. Try again.')
    } else setStatus(next.status)
  }), [])

  async function dictate() {
    if (disabled || owner.current || !field.current) return
    const session = { started: false }
    owner.current = session
    const valid = () => owner.current === session && Boolean(field.current?.isConnected && !field.current.disabled)
    const before = value.slice(0, field.current.selectionStart)
    const after = value.slice(field.current.selectionEnd)
    const insert = (words: string) => before + normalizeTranscriptForInsertion(words, before, after) + after
    setError('')
    setCollapsed(false)
    setStatus('requesting-permission')
    try {
      const settings = bookId ? await getBookAiSettings(bookId, loadAiSettings().favorites) : resolveProfileSettings(defaultBookProfileSelections())
      if (!valid()) return
      const other = getSttState()
      if (other.canRetry || !['idle', 'completed', 'cancelled', 'failed'].includes(other.status)) throw new Error('Another dictation session is already active.')
      session.started = true
      await startSttSession(settings.speech, {
        kind: 'media-prompt', presentation: 'expanded', label: 'Dictate instructions', isValid: valid,
        onProvisional: words => { if (valid()) setProvisional(insert(words)) },
        onFinal: words => {
          if (!valid()) return
          const next = insert(words)
          cursor.current = next.length - after.length
          owner.current = null
          setStatus('idle')
          setProvisional(undefined)
          onChange(next)
        },
        onCancel: () => { if (valid()) setProvisional(undefined) },
      })
    } catch (reason) {
      if (!valid()) return
      owner.current = null
      setStatus('idle')
      setError(reason instanceof Error ? reason.message : 'Could not start dictation.')
    }
  }

  return <section className="scene-arc area-instructions" aria-label="Edit instructions">
    <div className="scene-arc-grid">
      <div className="arc-prompt-field" hidden={collapsed}>
        <textarea id={fieldId} ref={field} rows={2} aria-label="Area instructions" placeholder="Describe the change…"
          value={provisional ?? value} disabled={disabled} readOnly={busy} onChange={event => onChange(event.currentTarget.value)} />
      </div>
      <div className="scene-arc-tools">
        {busy ? <>
          <IconButton aria-label="Cancel dictation" onClick={() => { release(); setStatus('idle'); setProvisional(undefined) }}><X /></IconButton>
          <span role="status">{recording ? 'Listening…' : status === 'requesting-permission' ? 'Starting…' : 'Transcribing…'}</span>
        </> : <IconButton aria-label={collapsed ? 'Show instructions' : 'Hide instructions'} aria-controls={fieldId}
          aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>{collapsed ? <ChevronUp /> : <ChevronDown />}</IconButton>}
      </div>
      <div className="scene-arc-tools">
        {busy ? <IconButton aria-label="Stop dictation" disabled={!recording} onClick={() => { if (owner.current?.started) stopSttSession() }}><Square /></IconButton>
          : <IconButton aria-label="Dictate instructions" disabled={disabled} onClick={() => void dictate()}><Mic /></IconButton>}
        <Button className="area-generate" leadingIcon={<Play />} disabled={disabled || busy || !canGenerate || !value.trim()}
          onClick={() => { if (!owner.current) onGenerate() }}>Generate</Button>
      </div>
    </div>
    {error && <p className="illustration-error" role="alert">{error}</p>}
  </section>
}
