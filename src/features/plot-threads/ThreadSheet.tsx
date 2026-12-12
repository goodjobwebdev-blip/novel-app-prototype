import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Clock3, Pencil, Plus, X } from 'lucide-react'
import type { StructuralEntity } from '../../data/persistence'
import { sceneDisplayTitle } from '../../data/outline-order'
import Button, { IconButton } from '../../shared/ui/Button'
import Input from '../../shared/ui/Input'
import Select from '../../shared/ui/Select'
import { isThreadColor, isThreadStatus, threadStatuses, type PlotThread, type ThreadTimeline } from './threads'
import './thread-sheet.css'

type Props = {
  timelines: ThreadTimeline[]
  onSave: (thread: PlotThread, previous?: PlotThread) => Promise<void>
  onOpenScene: (scene: StructuralEntity) => Promise<void>
  onClose: () => void
}

type DialogProps = {
  title: string
  focusKey?: string
  busy: boolean
  children: ReactNode
  onClose: () => void
  closeLabel?: string
  onBack?: () => void
}

export function ThreadDialog({ title, focusKey, busy, onClose, closeLabel = 'Close threads', onBack, children }: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  useLayoutEffect(() => {
    const node = dialog.current!
    const viewport = window.visualViewport
    const resize = () => {
      node.style.height = (viewport?.height ?? window.innerHeight) + 'px'
      node.style.top = (viewport?.offsetTop ?? 0) + 'px'
    }
    resize()
    node.showModal()
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    window.addEventListener('resize', resize)
    return () => {
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      window.removeEventListener('resize', resize)
      node.close()
    }
  }, [])

  useLayoutEffect(() => {
    const node = dialog.current!
    node.querySelector('section')!.scrollTop = 0
    const field = node.querySelector<HTMLInputElement>('[data-thread-focus]')
    if (field) { field.focus(); field.select() }
    else node.querySelector('h2')?.focus({ preventScroll: true })
  }, [focusKey])

  function dismiss() {
    if (!busy) (onBack ?? onClose)()
  }
  return createPortal(<dialog className="plot-thread-dialog" ref={dialog} aria-labelledby={heading} aria-busy={busy}
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); dismiss() }}
    onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) dismiss() }}>
    <section className="plot-thread-sheet">
      <header>
        {onBack && <IconButton aria-label="Back to threads" disabled={busy} onClick={onBack}><ChevronLeft /></IconButton>}
        <h2 id={heading} title={title} tabIndex={-1}>{title}</h2>
        <IconButton aria-label={closeLabel} disabled={busy} onClick={onClose}><X /></IconButton>
      </header>
      {children}
    </section>
  </dialog>, document.body)
}

const defaultColor = '#c6a86b'
const newThread = { name: '', description: '', status: 'Active', color: defaultColor } as const
type Page = { kind: 'list' } | { kind: 'timeline'; id: string } | { kind: 'form'; draft: PlotThread; previous?: PlotThread }

function ThreadForm({ thread, onChange, busy, back, save }: {
  thread: PlotThread
  onChange: (draft: PlotThread) => void
  busy: boolean
  back: () => void
  save: (thread: PlotThread) => void
}) {
  const validColor = isThreadColor(thread.color)
  const valid = Boolean(thread.name.trim()) && validColor && isThreadStatus(thread.status)
  function update(change: Partial<PlotThread>) {
    onChange({ ...thread, ...change })
  }
  return <form className="plot-thread-form" onSubmit={event => {
    event.preventDefault()
    if (valid && !busy) save({ ...thread, name: thread.name.trim() })
  }}>
    <Input data-thread-focus label="Name" aria-label="Thread name" autoComplete="off" disabled={busy} required
      value={thread.name} onChange={event => update({ name: event.target.value })} />
    <div className="plot-thread-fields">
      <Input type="color" label="Color" aria-label="Thread color" disabled={busy}
        value={validColor ? thread.color : defaultColor} onChange={event => update({ color: event.target.value })} />
      <Input label="Hex" aria-label="Thread color hex" aria-invalid={!validColor} disabled={busy} spellCheck={false}
        value={thread.color} onChange={event => update({ color: event.target.value })} />
      <Select label="Status" aria-label="Thread status" disabled={busy} value={thread.status}
        onChange={event => {
          const status = event.target.value
          if (isThreadStatus(status)) update({ status })
        }}>
        {threadStatuses.map(status => <option key={status} value={status}>{status}</option>)}
      </Select>
    </div>
    {!validColor && <p role="alert">Use # followed by six hexadecimal digits.</p>}
    <label className="arc-field">
      <span className="arc-field__label">Description</span>
      <textarea className="arc-input" aria-label="Thread description" rows={3} disabled={busy}
        value={thread.description} onChange={event => update({ description: event.target.value })} />
    </label>
    <footer>
      <Button disabled={busy} onClick={back}>Cancel</Button>
      <Button type="submit" variant="primary" aria-label="Save thread" disabled={!valid} loading={busy}>Save thread</Button>
    </footer>
  </form>
}

function Summary({ timeline, detailsId }: { timeline: ThreadTimeline; detailsId?: string }) {
  const { thread, events, gap, overdue } = timeline
  return <>
    <span className="plot-thread-color" style={{ backgroundColor: thread.color }} aria-hidden="true" />
    <span>
      {detailsId && <strong>{thread.name}</strong>}
      <span className="plot-thread-meta" id={detailsId}>
        {thread.status} · {events.length} {events.length === 1 ? 'scene' : 'scenes'}
        {overdue && <span className="plot-thread-overdue"><Clock3 aria-hidden="true" />No appearance in {gap} chapters</span>}
      </span>
    </span>
  </>
}

export default function ThreadSheet({ timelines, onSave, onOpenScene, onClose }: Props) {
  const [page, setPage] = useState<Page>({ kind: 'list' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const alert = useRef<HTMLParagraphElement>(null)
  const pending = useRef(false)
  const id = useId()
  const timeline = page.kind === 'timeline' ? timelines.find(item => item.thread.id === page.id) : undefined
  const title = page.kind === 'form' ? (page.previous ? 'Edit thread' : 'New thread') : timeline?.thread.name ?? 'Threads'

  useLayoutEffect(() => {
    if (error) alert.current?.scrollIntoView?.({ block: 'center' })
  }, [error])

  function navigate(next: Page) {
    setError('')
    setPage(next)
  }
  function dismiss(action: () => void) {
    if (pending.current) return
    if (page.kind === 'form') {
      const { draft, previous = newThread } = page
      const dirty = draft.name !== previous.name || draft.description !== previous.description
        || draft.color !== previous.color || draft.status !== previous.status
      if (dirty && !window.confirm('Discard your unsaved thread changes?')) return
    }
    action()
  }
  function back() { dismiss(() => navigate({ kind: 'list' })) }

  async function run(operation: () => Promise<void>) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await operation()
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : 'Could not complete the action. Try again.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return <ThreadDialog title={title} focusKey={page.kind} busy={busy}
    onClose={() => dismiss(onClose)} onBack={page.kind === 'list' ? undefined : back}>
    {error && <p role="alert" ref={alert}>{error}</p>}
    {page.kind === 'list' && <>
      {!timelines.length ? <p>Create a thread to follow a storyline across scenes.</p> :
        <ul className="plot-thread-list" aria-label="Plot threads">
          {timelines.map((item, index) => {
            const details = id + '-thread-' + index
            return <li key={item.thread.id}>
              <button type="button" className="plot-thread-row" aria-label={`Open thread ${item.thread.name}`}
                aria-describedby={details} disabled={busy} onClick={() => navigate({ kind: 'timeline', id: item.thread.id })}>
                <Summary timeline={item} detailsId={details} />
                <ChevronRight aria-hidden="true" />
              </button>
            </li>
          })}
        </ul>}
      <footer>
        <Button aria-label="New thread" leadingIcon={<Plus />} variant="primary" disabled={busy}
          onClick={() => navigate({ kind: 'form', draft: { ...newThread, id: crypto.randomUUID() } })}>New thread</Button>
      </footer>
    </>}
    {page.kind === 'timeline' && !timeline && <p role="alert">This thread is no longer available.</p>}
    {timeline && <>
      <div className="plot-thread-summary">
        <Summary timeline={timeline} />
        <Button size="small" aria-label="Edit thread" leadingIcon={<Pencil />} disabled={busy}
          onClick={() => navigate({ kind: 'form', draft: timeline.thread, previous: timeline.thread })}>Edit thread</Button>
      </div>
      {timeline.thread.description && <p className="plot-thread-description">{timeline.thread.description}</p>}
      {!timeline.events.length ? <p>Link this thread in a scene’s planning details to start its timeline.</p> :
        <ol className="plot-thread-timeline" aria-label="Thread timeline">
          {timeline.events.map(({ scene, chapterLabel, note }, index) => {
            const details = id + '-scene-' + index
            const sceneTitle = sceneDisplayTitle(scene)
            return <li key={scene.id}>
              <button type="button" className="plot-thread-event" aria-label={`Open scene ${sceneTitle}`}
                aria-describedby={details} disabled={busy} onClick={() => void run(() => onOpenScene(scene))}>
                <span className="plot-thread-color" style={{ backgroundColor: timeline.thread.color }} aria-hidden="true" />
                <span id={details}>
                  <span className="plot-thread-meta">{chapterLabel}</span>
                  <strong>{sceneTitle}</strong>
                  {note && <span className="plot-thread-note">{note}</span>}
                </span>
                <ChevronRight aria-hidden="true" />
              </button>
            </li>
          })}
        </ol>}
    </>}
    {page.kind === 'form' && <ThreadForm thread={page.draft} onChange={draft => setPage({ ...page, draft })}
      busy={busy} back={back} save={thread => void run(async () => {
        await onSave(thread, page.previous)
        navigate({ kind: 'list' })
      })} />}
  </ThreadDialog>
}
