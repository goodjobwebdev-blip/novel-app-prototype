import { liveQuery } from 'dexie'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, ArrowRight, BookOpenText, ChevronDown, EyeOff, Milestone, NotebookPen } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import SegmentedControl from '../../shared/ui/SegmentedControl'
import { readCharacterTimeline, type CharacterEvent, type CharacterTimelineData, type TimelineRequest } from './character-timeline'
import { hideAppearance, saveEventNote } from './event-notes'
import { ProfileChanges } from './ProfileChanges'
import '../book-plan/book-plan.css'
import './character-timeline.css'

type Filter = 'all' | CharacterEvent['kind']
const filters: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All events' }, { value: 'appearance', label: 'Appearances' }, { value: 'checkpoint', label: 'Checkpoints' },
]
export type TimelinePosition = { filter: Filter; expanded: string; top: number; preview: boolean }
type Props = {
  request: TimelineRequest
  initial?: TimelinePosition
  onClose: () => void
  onOpenScene: (event: CharacterEvent, position: TimelinePosition, limited: boolean) => Promise<void>
}

function count(n: number, noun: string) {
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}

export default function CharacterTimeline({ request, initial, onClose, onOpenScene }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const restored = useRef(false)
  const [data, setData] = useState<CharacterTimelineData>()
  const [loadError, setLoadError] = useState('')
  const [retry, setRetry] = useState(0)
  const [filter, setFilter] = useState<Filter>(initial?.filter ?? 'all')
  const [expanded, setExpanded] = useState(initial?.expanded ?? '')
  const [preview, setPreview] = useState(initial?.preview ?? false)
  const [draft, setDraft] = useState<{ key: string; text: string; original: string }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    const viewport = window.visualViewport
    function resize() {
      if (!viewport) return
      node.style.height = viewport.height + 'px'
      node.style.top = viewport.offsetTop + 'px'
    }
    resize()
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    return () => {
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      node.close()
    }
  }, [])

  useEffect(() => {
    // Committed entity notifications also refresh nested transaction reads
    // and recover the subscription after a transient database error.
    const refresh = () => setRetry(value => value + 1)
    window.addEventListener('arc-entity-changed', refresh)
    window.addEventListener('arc-worlds-changed', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      window.removeEventListener('arc-entity-changed', refresh)
      window.removeEventListener('arc-worlds-changed', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  useEffect(() => {
    const subscription = liveQuery(async () => readCharacterTimeline(request)).subscribe({
      next: value => { setData(value); setLoadError('') },
      error: reason => {
        setData(undefined)
        setLoadError(reason instanceof Error ? reason.message : 'Could not load the timeline.')
      },
    })
    return () => subscription.unsubscribe()
  }, [request, retry])

  useLayoutEffect(() => {
    if (!data || restored.current) return
    restored.current = true
    if (initial) {
      dialog.current!.scrollTop = initial.top
      dialog.current!.querySelector<HTMLButtonElement>('.plan-scene-toggle[aria-expanded=true]')?.focus({ preventScroll: true })
    }
  }, [data, initial])

  function leaveNote() {
    if (busy || (draft && draft.original !== draft.text && !window.confirm('Discard your unsaved event note?'))) return false
    setDraft(undefined)
    setError('')
    setNotice('')
    return true
  }
  function close() {
    if (leaveNote()) onClose()
  }

  async function actOn(event: CharacterEvent, action: 'open' | 'hide' | 'save') {
    if (busy || (action === 'open' && !leaveNote())) return
    if (action === 'hide' && !window.confirm('Hide this appearance in Book Plan and the timeline? You can attach the character again in Book Plan.')) return
    setBusy(true)
    setNotice('')
    setError('')
    const position = { filter, expanded, preview, top: dialog.current!.scrollTop }
    try {
      // A pull or another tab can revoke access while an event is expanded.
      const latest = await readCharacterTimeline(request)
      const target = latest.events.find(item => item.key === event.key && item.sceneCreatedAt === event.sceneCreatedAt)
      if (!target) throw new Error('This event is no longer available at the current story position.')
      if (action === 'open') {
        await onOpenScene(target, position, latest.limited)
      } else if (action === 'hide') {
        await hideAppearance(target.bookId, target.sceneId, request.entryId, target.sceneCreatedAt)
        setExpanded('')
        setNotice('Appearance hidden in Book Plan and the timeline.')
      } else if (draft && draft.key === event.key) {
        await saveEventNote(target.bookId, target.sceneId, request.entryId, target.checkpointId, draft.text, draft.original, target.sceneCreatedAt)
        setDraft(undefined)
        setNotice(draft.text.trim() ? 'Note saved.' : 'Note removed.')
      }
      if (action !== 'open') setRetry(value => value + 1)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not update this event.')
    } finally { setBusy(false) }
  }

  const events = data?.events.filter(event => filter === 'all' || event.kind === filter) ?? []
  const selected = events.find(event => event.key === expanded)
  const status = error ? <p className="plan-error" role="alert">{error}</p> : notice && <p className="plan-notice" role="status">{notice}</p>

  function details(event: CharacterEvent) {
    return <div className="plan-details">
      {event.comparison && <div className="plan-detail-section"><ProfileChanges {...event.comparison} /></div>}
      <section className="plan-detail-section">
        <button className="plan-summary-toggle" type="button" aria-expanded={preview} onClick={() => setPreview(!preview)}>
          <BookOpenText aria-hidden="true" /><strong>Scene preview</strong><ChevronDown aria-hidden="true" />
        </button>
        {preview && <p className="character-preview" dir="auto" tabIndex={0}>{event.preview || 'No draft or description yet.'}</p>}
      </section>
      {draft?.key === event.key ? <form className="plan-form" onSubmit={e => { e.preventDefault(); void actOn(event, 'save') }}>
        <label>Personal note<textarea autoFocus rows={3} disabled={busy} value={draft.text}
          onChange={e => setDraft({ ...draft, text: e.target.value })} /></label>
        <div className="plan-actions">
          <Button type="submit" variant="primary" loading={busy} disabled={draft.original === draft.text}>{draft.original && !draft.text.trim() ? 'Remove note' : 'Save note'}</Button>
          <Button variant="ghost" disabled={busy} onClick={leaveNote}>Cancel</Button>
        </div>
      </form> : <>
        {event.note && <p className="character-note" dir="auto">{event.note}</p>}
        <div className="plan-actions">
          <Button size="small" leadingIcon={<NotebookPen />} disabled={busy} onClick={() => {
            setError(''); setNotice(''); setDraft({ key: event.key, original: event.note, text: event.note })
          }}>{event.note ? 'Edit note' : 'Add note'}</Button>
          <Button size="small" variant="primary" trailingIcon={<ArrowRight />} disabled={busy} onClick={() => { void actOn(event, 'open') }}>Open in editor</Button>
          {event.source && event.source !== 'manual' && <Button variant="ghost" size="small" leadingIcon={<EyeOff />} disabled={busy}
            onClick={() => { void actOn(event, 'hide') }}>Hide appearance</Button>}
        </div>
      </>}
      {status}
    </div>
  }

  return createPortal(<dialog ref={dialog} className="character-timeline book-plan" aria-label="Character timeline" aria-busy={busy}
    onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); close() }}>
    <header className="plan-header"><div>
      <IconButton aria-label="Back to workspace" variant="secondary" disabled={busy} onClick={close}><ArrowLeft /></IconButton>
      <div className="plan-heading"><h1>{data?.title ?? 'Timeline'}</h1>
        {data && <small>{count(data.appearances, 'appearance')} · {count(data.checkpoints, 'checkpoint')}</small>}
      </div>
    </div></header>
    <div className="plan-body">
      {loadError ? <><p className="plan-error" role="alert">{loadError}</p><Button onClick={() => { setLoadError(''); setRetry(retry + 1) }}>Retry</Button></>
        : !data ? <p role="status" className="plan-muted">Loading timeline…</p> : <>
          <SegmentedControl<Filter> label="Timeline events" options={filters} value={filter} disabled={busy} fullWidth onChange={value => {
            if (value !== filter && leaveNote()) { setFilter(value); setExpanded(''); dialog.current!.scrollTop = 0 }
          }} />
          {data.limited && <p className="plan-muted">Through the current story position</p>}
          {data.warning && <p className="plan-notice" role="status">{data.warning}</p>}
          {!selected && status}
          {!events.length && <p className="plan-muted">{filter === 'checkpoint' ? 'No checkpoints here. Add a story checkpoint in the Codex entry.'
            : filter === 'appearance' ? 'No appearances here. Attach this character to a scene in Book Plan.'
              : 'No events here. Attach this character in Book Plan or add a story checkpoint in Codex.'}</p>}
          <ol className="plan-timeline">
            {events.map((event, index) => {
              const open = event.key === expanded
              const checkpoint = event.kind === 'checkpoint'
              return <li key={event.key} data-future={event.future || undefined} data-current={event.current || undefined}>
                {event.bookId !== events[index - 1]?.bookId && <h2>{event.bookTitle}</h2>}
                {Boolean(event.chapterGap || event.gap) && <p className="character-gap">
                  {event.chapterGap ? count(event.chapterGap, 'chapter') : count(event.gap, 'scene')} without an appearance
                </p>}
                <article className={`plan-scene${open ? ' is-expanded' : ''}`} aria-current={event.current ? 'step' : undefined}>
                  <button type="button" className="plan-scene-toggle" aria-expanded={open} disabled={busy} onClick={() => {
                    if (leaveNote()) { setExpanded(open ? '' : event.key); setPreview(!checkpoint) }
                  }}>
                    <span className="plan-scene-meta"><span>{event.chapterLabel} · Scene {event.sceneNumber}</span>
                      <span>{event.current ? 'Current scene' : event.future ? 'Future' : ''}</span></span>
                    <strong>{checkpoint ? <><Milestone aria-hidden="true" /> {event.label || 'Checkpoint'}</> : event.sceneTitle}</strong>
                    <span className="character-kind">{checkpoint ? `Checkpoint · ${event.sceneTitle}`
                      : `Appearance · ${event.source === 'manual' ? 'Manual' : event.source === 'plan' ? 'From plan' : 'From draft'}`}
                      {event.note && <NotebookPen aria-label="Has note" />}<ChevronDown aria-hidden="true" /></span>
                  </button>
                  {open && details(event)}
                </article>
              </li>
            })}
          </ol>
        </>}
    </div>
  </dialog>, document.body)
}
