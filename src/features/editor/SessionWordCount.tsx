import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import type { StructuralEntity } from '../../data/persistence'
import Button, { IconButton } from '../../shared/ui/Button'
import Disclosure from '../../shared/ui/Disclosure'
import SegmentedControl from '../../shared/ui/SegmentedControl'
import { isPlayableMain } from '../scene-drafts/scene-format'
import { usePlayableCounts } from './usePlayableCounts'
import { dayKey, periodTotals, type DailyActivity } from './writing-history'
import { countWords, expireAfter, pauseAfter, sessionWords, writingTime, type SessionTracker, type WritingSession } from './writing-session'
import './writing-session.css'

type Props = {
  tracker: SessionTracker
  includeAI: boolean
  sceneId: string
  markdown: string
  mainMarkdown?: string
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

const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' })
const dateLabel = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' })
const weekdays = Array.from({ length: 7 }, (_, index) =>
  new Date(2024, 0, index + 1).toLocaleDateString(undefined, { weekday: 'short' })) // Monday first

function dayTint(day?: DailyActivity) {
  if (!day) return
  const activity = day.added + day.removed + day.elapsedMs / 60_000
  if (!activity && !day.sessions) return
  const strength = Math.min(42, 8 + Math.log2(1 + activity) * 3)
  return `color-mix(in srgb, var(--accent) ${strength}%, transparent)`
}

function WritingHistory({ tracker, includeAI, outline, now }: Pick<Props, 'tracker' | 'includeAI' | 'outline'> & { now: number }) {
  const [selection, select] = useState<Date | null>(null)
  const today = new Date(now)
  const selected = selection ?? today
  const year = selected.getFullYear()
  const month = selected.getMonth()
  const thisMonth = year === today.getFullYear() && month === today.getMonth()
  const days = tracker.history(now, includeAI)
  const totals = periodTotals(days, today)
  const day = days[dayKey(selected)]
  const scenes = Object.entries(day?.scenes ?? {})
  const titles = useMemo(() => new Map(outline.filter(item => item.type === 'scene')
    .map(item => [item.id, item.title.trim() || 'Untitled scene'])), [outline])
  const dates = Array.from({ length: new Date(year, month + 1, 0).getDate() },
    (_, index) => new Date(year, month, index + 1))

  function changeMonth(offset: number) {
    const next = new Date(year, month + offset, 1)
    select(next.getFullYear() === today.getFullYear() && next.getMonth() === today.getMonth() ? null : next)
  }

  return <section className="writing-history" aria-label="Daily writing history">
    <div className="writing-history-totals">
      {([['Today', totals.today], ['This week', totals.week], ['This month', totals.month]] as const).map(([label, total]) =>
        <div key={label}><span>{label}</span><strong>{signed(total.net)}</strong><small>{duration(total.elapsedMs)}</small></div>)}
    </div>
    <header>
      <IconButton aria-label="Previous month" onClick={() => changeMonth(-1)}><ChevronLeft /></IconButton>
      <h3 aria-live="polite">{monthLabel.format(selected)}</h3>
      <IconButton aria-label="Next month" disabled={thisMonth} onClick={() => changeMonth(1)}><ChevronRight /></IconButton>
    </header>
    <div className="writing-history-calendar">
      {weekdays.map((label, index) => <span key={index} aria-hidden="true">{label}</span>)}
      {dates.map((date, index) => {
        const key = dayKey(date)
        return <button key={key} type="button" data-date={key}
          aria-label={dateLabel.format(date)} aria-current={key === dayKey(today) ? 'date' : undefined}
          aria-pressed={key === dayKey(selected)} disabled={date > today} onClick={() => select(date)}
          style={{ gridColumnStart: index === 0 ? (date.getDay() + 6) % 7 + 1 : undefined, backgroundColor: dayTint(days[key]) }}>
          {date.getDate()}
        </button>
      })}
    </div>
    <section className="writing-history-day">
      <h3 aria-live="polite">{dateLabel.format(selected)}</h3>
      <dl>
        <div><dt>Net words</dt><dd>{signed(day ? day.added - day.removed : 0)}</dd></div>
        <div><dt>Words added</dt><dd>{(day?.added ?? 0).toLocaleString()}</dd></div>
        <div><dt>Words removed</dt><dd>{(day?.removed ?? 0).toLocaleString()}</dd></div>
        <div><dt>Writing time</dt><dd>{duration(day?.elapsedMs ?? 0)}</dd></div>
        <div><dt>Sessions</dt><dd>{day?.sessions ?? 0}</dd></div>
      </dl>
      <Disclosure key={dayKey(selected)} title={<><span>Scenes edited</span><span>{scenes.length}</span></>}>
        {scenes.length ? <ul>{scenes.map(([id, words]) =>
          <li key={id}><span>{titles.get(id) ?? 'Deleted scene'}</span>
            <strong>{signed(words.added - words.removed)}</strong>
            <small>{words.added.toLocaleString()} added · {words.removed.toLocaleString()} removed</small>
          </li>)}</ul> : <p>No scenes edited.</p>}
      </Disclosure>
    </section>
  </section>
}

function SessionSheet({ tracker, session, includeAI, sceneId, markdown, mainMarkdown, outline, close }: Props & {
  session: WritingSession | null
  close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [tab, setTab] = useState<'session' | 'history'>('session')
  const [confirming, setConfirming] = useState(false)
  const [now, setNow] = useState(Date.now)
  const paused = session && now - session.lastEdit >= pauseAfter
  // Keep the live manuscript and any alternate out of the playable total.
  const counts = usePlayableCounts(outline)
  const playable = useMemo(() => outline.filter(isPlayableMain), [outline])
  const playableMain = playable.some(item => item.id === sceneId)
  const readingPlayable = playableMain && mainMarkdown === undefined
  const sceneWords = useMemo(() => readingPlayable ? 0 : countWords(markdown), [readingPlayable, markdown])
  const scene = readingPlayable ? counts.get(sceneId) : sceneWords
  const book = useMemo(() => outline.reduce((total, item) =>
    item.type === 'scene' && item.id !== sceneId && !isPlayableMain(item)
      ? total + countWords(item.content ?? '') : total, playableMain ? 0 : mainMarkdown === undefined ? sceneWords : countWords(mainMarkdown)),
  [outline, sceneId, playableMain, mainMarkdown, sceneWords])
  const finished = Array.from(counts.values()).filter((value): value is number => typeof value === 'number')
  const gaps = counts.size - finished.length

  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  useEffect(() => {
    if (tab === 'session' && (!session || paused)) return
    const tick = window.setInterval(() => setNow(Date.now()), tab === 'history' ? 15_000 : 1000)
    return () => window.clearInterval(tick)
  }, [session, paused, tab])

  return createPortal(<dialog className="session-backdrop" ref={dialog} aria-labelledby={titleId}
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); confirming ? setConfirming(false) : close() }}
    onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) close() }}>
    <section className="session-sheet">
      <header>
        <h2 id={titleId}>Writing session</h2>
        <IconButton aria-label="Close writing session" onClick={close}><X /></IconButton>
      </header>
      <SegmentedControl<'session' | 'history'> label="Writing statistics" fullWidth value={tab}
        options={[{ value: 'session', label: 'Session' }, { value: 'history', label: 'History' }]}
        onChange={next => { setConfirming(false); setNow(Date.now()); setTab(next) }} />
      {tab === 'history' ? <WritingHistory tracker={tracker} includeAI={includeAI} outline={outline} now={now} /> : <>
        <dl>
          <div><dt>Words this session</dt><dd>{signed(sessionWords(session, includeAI))}</dd></div>
          <div><dt>Writing time{paused ? ' · Paused' : ''}</dt><dd>{duration(session ? writingTime(session, now) : 0)}</dd></div>
          <div><dt>{readingPlayable ? 'Current playable scene' : 'Current scene'}</dt><dd>{scene?.toLocaleString() ?? 'Loading…'}</dd></div>
          <div><dt>{playable.length ? 'Manuscript words' : 'Entire book'}</dt><dd>{book.toLocaleString()}</dd></div>
          {playable.length > 0 && <div><dt>Playable dialogue and narration</dt>
            <dd>{counts.size === playable.length ? finished.reduce((sum, words) => sum + words, 0).toLocaleString() : 'Loading…'}</dd>
          </div>}
        </dl>
        {gaps > 0 && <p role="status">{gaps} playable {gaps === 1 ? 'scene has' : 'scenes have'} no current word count. Check the Outline for details.</p>}
        <p>{includeAI ? 'Session count includes AI-generated words.' : 'Session count excludes AI-generated words.'} The timer pauses after 5 minutes of inactivity. A new session starts after 30 minutes.</p>
        {confirming && session ? <>
          <p role="status">Reset the count and timer? Your manuscript will stay unchanged.</p>
          <footer>
            <Button size="small" onClick={() => setConfirming(false)}>Cancel</Button>
            <Button size="small" variant="danger" onClick={() => { tracker.reset(); setConfirming(false) }}>Confirm reset</Button>
          </footer>
        </> : <footer><Button size="small" disabled={!session} onClick={() => setConfirming(true)}>Reset session</Button></footer>}
      </>}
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
