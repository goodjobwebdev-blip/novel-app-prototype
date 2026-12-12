import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import type { StructuralEntity } from '../../data/persistence'
import Button, { IconButton } from '../../shared/ui/Button'
import { countWords, expireAfter, pauseAfter, sessionWords, writingTime, type SessionTracker, type WritingSession } from './writing-session'
import './writing-session.css'

type Props = {
  tracker: SessionTracker
  includeAI: boolean
  sceneId: string
  markdown: string
  outline: StructuralEntity[]
}

function signed(words: number) {
  return (words > 0 ? '+' : '') + words.toLocaleString()
}

function duration(ms: number) {
  const minutes = Math.floor(ms / 60_000)
  if (minutes === 0) return ms ? '<1 min' : '0 min'
  return minutes < 60 ? minutes + ' min' : Math.floor(minutes / 60) + ' h ' + minutes % 60 + ' min'
}

function SessionSheet({ tracker, session, includeAI, sceneId, markdown, outline, close }: Props & {
  session: WritingSession | null
  close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [confirming, setConfirming] = useState(false)
  const [now, setNow] = useState(Date.now)
  const paused = session && now - session.lastEdit >= pauseAfter
  const scene = useMemo(() => countWords(markdown), [markdown])
  // Opening the sheet is the only time we scan the rest of the manuscript.
  const book = useMemo(() => outline.reduce((total, item) =>
    item.type === 'scene' && item.id !== sceneId ? total + countWords(item.content ?? '') : total, scene),
  [outline, sceneId, scene])

  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  useEffect(() => {
    if (!session || paused) return
    const tick = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(tick)
  }, [session, paused])

  return createPortal(<dialog className="session-backdrop" ref={dialog} aria-labelledby={titleId}
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); confirming ? setConfirming(false) : close() }}
    onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) close() }}>
    <section className="session-sheet">
      <header>
        <h2 id={titleId}>Writing session</h2>
        <IconButton aria-label="Close writing session" onClick={close}><X /></IconButton>
      </header>
      <dl>
        <div><dt>Words this session</dt><dd>{signed(sessionWords(session, includeAI))}</dd></div>
        <div><dt>Writing time{paused ? ' · Paused' : ''}</dt><dd>{duration(session ? writingTime(session, now) : 0)}</dd></div>
        <div><dt>Current scene</dt><dd>{scene.toLocaleString()}</dd></div>
        <div><dt>Entire book</dt><dd>{book.toLocaleString()}</dd></div>
      </dl>
      <p>{includeAI ? 'Session count includes AI-generated words.' : 'Session count excludes AI-generated words.'} The timer pauses after 5 minutes of inactivity. A new session starts after 30 minutes.</p>
      {confirming && session ? <>
        <p role="status">Reset the count and timer? Your manuscript will stay unchanged.</p>
        <footer>
          <Button size="small" onClick={() => setConfirming(false)}>Cancel</Button>
          <Button size="small" variant="danger" onClick={() => { tracker.reset(); setConfirming(false) }}>Confirm reset</Button>
        </footer>
      </> : <footer><Button size="small" disabled={!session} onClick={() => setConfirming(true)}>Reset session</Button></footer>}
    </section>
  </dialog>, document.body)
}

export default function SessionWordCount(props: Props) {
  const { tracker, includeAI } = props
  const session = useSyncExternalStore(tracker.subscribe, tracker.snapshot)
  const [open, setOpen] = useState(false)
  const words = sessionWords(session, includeAI)
  const descriptionId = useId()

  useEffect(() => {
    if (!session) return
    const timer = window.setTimeout(tracker.expire, Math.max(0, session.lastEdit + expireAfter - Date.now()))
    document.addEventListener('visibilitychange', tracker.expire)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', tracker.expire)
    }
  }, [tracker, session])

  return <div className="session-counter">
    <button className="focus-word-count" type="button" aria-label="Session word count"
      aria-describedby={descriptionId} aria-haspopup="dialog" aria-expanded={open}
      title="Writing session" onClick={() => { tracker.expire(); setOpen(true) }}>{signed(words)}</button>
    <span id={descriptionId} hidden>{signed(words)} {Math.abs(words) === 1 ? 'word' : 'words'} this session</span>
    {open && <SessionSheet {...props} session={session} close={() => setOpen(false)} />}
  </div>
}
