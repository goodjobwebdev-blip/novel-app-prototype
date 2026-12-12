import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Sparkles, X } from 'lucide-react'
import { isCodexEntryArchived, type BookEntity, type CodexEntryEntity, type StructuralEntity } from '../../data/persistence'
import Button, { IconButton } from '../../shared/ui/Button'
import Input from '../../shared/ui/Input'
import Select from '../../shared/ui/Select'
import { entityAvailableInBook } from '../worlds/world-service'
import type { QuickToolCapture } from '../writing/quick-tools'
import { placeholderSentence, validDescription, validReplacement, type PlaceholderOccurrence } from './placeholders'
import { planPlaceholderReplacement, type PlaceholderPlan } from './placeholder-book'
import { suggestPlaceholders } from './placeholder-suggestions'
import './placeholders.css'

export type PlaceholderEdit =
  | { kind: 'describe'; description: string }
  | { kind: 'resolve'; text: string; origin: 'writer' | 'ai' }
  | { kind: 'all'; plan: PlaceholderPlan; origin: 'writer' | 'ai' }

type Props = {
  capture: QuickToolCapture
  item?: PlaceholderOccurrence
  alternateDraft?: boolean
  book: BookEntity
  entities: StructuralEntity[]
  entries: CodexEntryEntity[]
  onApply: (edit: PlaceholderEdit) => Promise<void> | void
  onClose: () => void
  onSuggest?: typeof suggestPlaceholders
}

export default function PlaceholderSheet({ alternateDraft, capture, item, book, entities, entries, onApply, onClose, onSuggest = suggestPlaceholders }: Props) {
  const titleId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const [description, setDescription] = useState(item?.description ?? '')
  const [replacement, setReplacement] = useState('')
  const [suggestions, setSuggestions] = useState<string[]>([])
  const [choice, setChoice] = useState('')
  const [confirm, setConfirm] = useState<PlaceholderPlan | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState(false)
  const request = useRef<AbortController | null>(null)
  const sentence = useMemo(() => placeholderSentence(capture.snapshot.document, capture.snapshot), [capture.snapshot])
  const codex = useMemo(() => entries.filter(entry =>
    entityAvailableInBook(entry, book) && !isCodexEntryArchived(entry) && validReplacement(entry.title)), [book, entries])
  const editing = !item || item.description !== description.trim()
  const valid = validDescription(description)
  const canReplace = validReplacement(replacement)
  const origin = choice && replacement === choice ? 'ai' : 'writer'
  const busy = saving || running

  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    const viewport = window.visualViewport
    function resize() {
      node.style.height = (viewport?.height ?? window.innerHeight) + 'px'
      node.style.top = (viewport?.offsetTop ?? 0) + 'px'
      node.querySelector<HTMLElement>('input:focus')?.scrollIntoView?.({ block: 'nearest' })
    }
    resize()
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    window.addEventListener('resize', resize)
    return () => {
      request.current?.abort()
      request.current = null
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      window.removeEventListener('resize', resize)
      node.close()
    }
  }, [])

  useLayoutEffect(() => {
    dialog.current?.querySelector<HTMLElement>(item || confirm ? 'h2' : 'input')?.focus({ preventScroll: true })
  }, [item, confirm])

  function dismiss() {
    if (saving) return
    if (confirm) { setConfirm(null); setError(''); return }
    onClose()
  }

  async function apply(edit: PlaceholderEdit) {
    if (busy) return
    setSaving(true)
    setError('')
    try {
      await onApply(edit)
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The placeholder could not be updated.')
      setSaving(false)
    }
  }

  function reviewAll() {
    if (!item || !canReplace || busy) return
    const plan = planPlaceholderReplacement(book.id, entities, item.description, replacement)
    const active = plan.changes.find(change => change.sceneId === capture.document.id)
    if (!active || active.before.replace(/\r\n?/g, '\n') !== capture.snapshot.document) {
      setError('The scene changed. Open the placeholder again.')
      return
    }
    setError('')
    setConfirm(plan)
  }

  async function suggest() {
    if (request.current || busy || editing) return
    const controller = new AbortController()
    request.current = controller
    setRunning(true)
    setError('')
    setSuggestions([])
    try {
      const result = await onSuggest(capture, controller.signal)
      if (!controller.signal.aborted) setSuggestions(result)
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Could not suggest replacements.')
    } finally {
      if (request.current === controller) {
        request.current = null
        setRunning(false)
      }
    }
  }

  return createPortal(<dialog ref={dialog} className="placeholder-backdrop" aria-labelledby={titleId}
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); dismiss() }}
    onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) dismiss() }}>
    <section className="placeholder-sheet">
      <header>
        <h2 tabIndex={-1} id={titleId}>{confirm ? 'Replace across this book?' : item ? 'Resolve placeholder' : 'Insert placeholder'}</h2>
        <IconButton aria-label={confirm ? 'Back to placeholder' : 'Close placeholder'} disabled={saving} onClick={dismiss}><X /></IconButton>
      </header>
      {error && <p role="alert">{error}</p>}
      {confirm ? <>
        <p>Replace <mark>{confirm.description}</mark> with <strong>{confirm.replacement}</strong> in “{book.title}”?</p>
        <p>{confirm.count} {confirm.count === 1 ? 'occurrence' : 'occurrences'} in {confirm.changes.length} {confirm.changes.length === 1 ? 'scene' : 'scenes'}</p>
        <footer>
          <Button disabled={saving} onClick={dismiss}>Cancel</Button>
          <Button variant="primary" loading={saving} onClick={() => void apply({ kind: 'all', plan: confirm, origin })}>Confirm replacement</Button>
        </footer>
      </> : <>
        <p className="placeholder-sentence">{sentence.before}<mark>{description.trim() || '…'}</mark>{sentence.after}</p>
        <Input label="Description" value={description} disabled={busy} placeholder="e.g. tavern name"
          error={description && !valid ? 'Use one line without square brackets or private blocks.' : undefined}
          onChange={event => { setDescription(event.target.value); setError('') }} />
        {editing ? <footer>
          <Button onClick={() => item ? setDescription(item.description) : dismiss()} disabled={saving}>Cancel</Button>
          <Button variant="primary" disabled={!valid} loading={saving} onClick={() => void apply({ kind: 'describe', description })}>
            {item ? 'Save description' : 'Insert placeholder'}
          </Button>
        </footer> : <>
          <Input label="Replacement" value={replacement} disabled={busy}
            error={replacement && !canReplace ? 'Enter plain text without placeholders or private blocks.' : undefined}
            onChange={event => { setReplacement(event.target.value); setChoice(''); setError('') }} />
          <div className="placeholder-options">
            {running ? <Button onClick={() => request.current?.abort()}>Stop</Button>
              : <Button leadingIcon={<Sparkles />} disabled={saving} onClick={() => void suggest()}>Suggest</Button>}
            <Select aria-label="Link to Codex" value="" disabled={busy || !codex.length} onChange={event => {
              const entry = codex.find(candidate => candidate.id === event.target.value)
              if (entry) void apply({ kind: 'resolve', text: entry.title, origin: 'writer' })
            }}>
              <option value="" disabled>Link to Codex</option>
              {codex.map(entry => <option key={entry.id} value={entry.id}>{entry.title} · {entry.category}</option>)}
            </Select>
          </div>
          {running && <p role="status">Requesting five suggestions…</p>}
          {suggestions.length > 0 && <div role="group" aria-label="Suggestions">
            {suggestions.map(text => <Button key={text} size="small" disabled={saving} aria-pressed={choice === text}
              onClick={() => { setReplacement(text); setChoice(text); setError('') }}>{text}</Button>)}
          </div>}
          <footer>
            <Button variant="ghost" disabled={busy} onClick={() => void apply({ kind: 'resolve', text: '', origin: 'writer' })}>Remove</Button>
            {!alternateDraft && <Button disabled={!canReplace || busy} onClick={reviewAll}>Replace all</Button>}
            <Button variant="primary" disabled={!canReplace || busy}
              onClick={() => void apply({ kind: 'resolve', text: replacement, origin })}>Replace</Button>
          </footer>
        </>}
      </>}
    </section>
  </dialog>, document.body)
}
