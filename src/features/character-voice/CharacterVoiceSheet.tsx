import { useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import SegmentedControl from '../../shared/ui/SegmentedControl'
import Select from '../../shared/ui/Select'
import type { MarkdownEditorHandle } from '../editor/MarkdownEditor'
import type { QuickToolCapture } from '../writing/quick-tools'
import { analyzeVoice, listVoiceSpeakers, type VoiceResult } from './analysis'
import type { VoiceSpeaker } from './dialogue'
import { replaceVoiceLine, sameRevision, startReview, voiceAlternative, type VoiceLine, type VoiceReview, type VoiceScope } from './review'
import './voice-sheet.css'

type Props = {
  capture: QuickToolCapture
  editor: RefObject<MarkdownEditorHandle | null>
  source: string
  isCurrent: () => boolean
  close: () => void
  loadSpeakers?: typeof listVoiceSpeakers
  analyze?: typeof analyzeVoice
}

const staleMessage = 'The scene changed. Select the dialogue again to start a new check.'
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Could not check the dialogue. Try again.'

export default function CharacterVoiceSheet({ capture, editor, source, isCurrent, close, loadSpeakers = listVoiceSpeakers, analyze = analyzeVoice }: Props) {
  const title = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const request = useRef<AbortController | null>(null)
  const [speakers, setSpeakers] = useState<VoiceSpeaker[]>()
  const [review, setReview] = useState<VoiceReview>({ snapshot: capture.snapshot, lines: [] })
  const [scope, setScope] = useState<VoiceScope>('selection')
  const [activeId, setActiveId] = useState('')
  const [flaggedOnly, setFlaggedOnly] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)

  const lines = review.lines.filter(line => line[scope])
  const flagged = lines.filter(line => line.result?.alternative)
  const pending = lines.filter(line => line.speakerId && !line.result)
  const unknown = lines.filter(line => !line.speakerId)
  const visible = flaggedOnly && flagged.length ? flagged : lines
  const active = visible.find(item => item.id === activeId) ?? visible[0]
  const index = visible.indexOf(active)
  const result = active?.result
  const alternative = result?.alternative && voiceAlternative(active.text, result.alternative)
  const busy = Boolean(progress)

  function cancel() {
    request.current?.abort()
    request.current = null
    setProgress('')
  }

  function valid() {
    if (isCurrent() && sameRevision(review.snapshot, editor.current?.captureSelection())) return true
    cancel()
    setStale(true)
    return false
  }

  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    const viewport = window.visualViewport
    function resize() {
      node.style.height = (viewport?.height ?? window.innerHeight) + 'px'
      node.style.top = (viewport?.offsetTop ?? 0) + 'px'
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
    let disposed = false
    if (valid()) void loadSpeakers(capture).then(({ speakers, sceneCharacterIds }) => {
      if (disposed || !valid()) return
      const next = startReview(capture.snapshot, speakers, sceneCharacterIds)
      setSpeakers(speakers)
      setReview(next)
    }).catch(reason => { if (!disposed) setError(errorText(reason)) })
    return () => { disposed = true }
  }, [capture, loadSpeakers])

  useLayoutEffect(() => {
    // CodeMirror normalizes imported CRLF text before taking snapshots.
    const normalized = source.includes('\r') ? source.replace(/\r\n?/g, '\n') : source
    if (normalized !== review.snapshot.document) { cancel(); setStale(true) }
  }, [source, review.snapshot])

  useLayoutEffect(() => {
    const view = editor.current
    if (!view || stale) return
    // Locate the line during attribution, even if several turns have the same
    // text. Only a provider suggestion gets a question underline.
    const marks = review.lines.filter(line => line[scope] && (line.result?.alternative || (line === active && !line.result)))
      .map(line => ({ from: line.from, to: line.to, active: line === active, locating: !line.result }))
    view.markVoiceDialogue(review.snapshot, marks)
    return () => view.markVoiceDialogue(review.snapshot, [])
  }, [editor, review, scope, active, stale])

  useLayoutEffect(() => {
    const sheet = dialog.current?.querySelector('section')
    if (sheet) sheet.scrollTop = 0
  }, [active?.id])

  async function check(items: VoiceLine[]) {
    if (request.current || !items.length || !valid()) return
    const controller = new AbortController()
    request.current = controller
    setProgress('Checking dialogue…')
    setError('')
    const targets = items.map(({ from, to, text, speakerId, attribution, result }) => ({
      from, to, text, speakerId: speakerId!, attribution, previousAlternative: result?.alternative,
    }))
    const owned = () => request.current === controller && !controller.signal.aborted && valid()
    function receive(offset: number, results: VoiceResult[]) {
      if (!owned()) return
      const byId = new Map(results.map((value, i) => [items[offset + i].id, value]))
      setReview(current => ({ ...current, lines: current.lines.map(line =>
        byId.has(line.id) ? { ...line, result: byId.get(line.id) } : line) }))
      setProgress('Checked ' + (offset + results.length) + ' of ' + items.length + ' lines…')
    }
    try {
      const results = await analyze({ ...capture, snapshot: review.snapshot }, targets, controller.signal, receive)
      if (!owned()) return
      const first = results.findIndex(item => item.alternative)
      if (items.length > 1 && first >= 0) setFlaggedOnly(true)
      setActiveId(items[Math.max(0, first)].id)
    } catch (reason) {
      if (owned()) setError(errorText(reason))
    } finally {
      if (request.current === controller) { request.current = null; setProgress('') }
    }
  }

  function chooseSpeaker(speakerId: string) {
    if (!active || busy || active.speakerId === speakerId) return
    const changed = { ...active, speakerId, attribution: undefined, result: undefined }
    setError('')
    setFlaggedOnly(false)
    setActiveId(active.id)
    setReview({ ...review, lines: review.lines.map(line => line === active ? changed : line) })
    if (active.result && speakerId) void check([changed])
  }

  function finishLine(replace: boolean) {
    if (busy || !active) return
    let next: VoiceReview
    try {
      if (replace) {
        if (!valid() || !editor.current) return
        next = replaceVoiceLine(editor.current, review, active)
      } else next = { ...review, lines: review.lines.filter(line => line !== active) }
    } catch (reason) { setError(errorText(reason)); return }
    if (!next.lines.some(line => line[scope])) { close(); return }
    setError('')
    setReview(next)
    setActiveId((visible[index + 1] ?? visible[index - 1])?.id ?? '')
    dialog.current?.querySelector('h2')?.focus({ preventScroll: true })
  }

  function navigate(id: string) {
    setActiveId(id)
    setError('')
  }

  return createPortal(<dialog ref={dialog} className="voice-backdrop" aria-labelledby={title}
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); close() }}
    onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) close() }}>
    <section className="voice-sheet">
      <header>
        <h2 id={title} tabIndex={-1}>Check character voice</h2>
        <IconButton aria-label="Close voice checker" onClick={close}><X /></IconButton>
      </header>
      {stale ? <p role="alert">{staleMessage}</p> : <>
        {error && <p role="alert">{error}</p>}
        {!speakers ? !error && <p role="status">Finding speakers…</p> :
          !speakers.length ? <p>Add an active character to the Codex to check dialogue. Voice &amp; speech details are optional.</p> : <>
            <SegmentedControl<VoiceScope> label="Dialogue to check" fullWidth disabled={busy}
              options={[{ value: 'selection', label: 'Selection' }, { value: 'scene', label: 'Entire scene' }]}
              value={scope} onChange={value => { setScope(value); setFlaggedOnly(false); navigate('') }} />
            {!active ? <p>No dialogue found here. Select speech outside private blocks, links and code{scope === 'selection' ? ' or choose Entire scene' : ''}.</p> : <>
              {lines.length > 1 && <nav aria-label="Review dialogue">
                {flagged.length > 0 && <Button size="small" aria-pressed={flaggedOnly} disabled={busy}
                  onClick={() => { setFlaggedOnly(!flaggedOnly); navigate(active.id) }}>Suggestions ({flagged.length})</Button>}
                <IconButton aria-label="Previous dialogue" disabled={busy || visible.length < 2}
                  onClick={() => navigate(visible[(index + visible.length - 1) % visible.length].id)}><ChevronLeft /></IconButton>
                <span aria-live="polite">{index + 1} of {visible.length}</span>
                <IconButton aria-label="Next dialogue" disabled={busy || visible.length < 2}
                  onClick={() => navigate(visible[(index + 1) % visible.length].id)}><ChevronRight /></IconButton>
              </nav>}
              <Select label={active.attribution ? 'Suggested speaker' : 'Speaker'} aria-label="Speaker"
                description={result ? 'Changing the speaker rechecks this line.' : undefined}
                value={active.speakerId ?? ''} disabled={busy} onChange={event => chooseSpeaker(event.target.value)}>
                <option value="">Choose a character</option>
                {speakers.map(speaker => <option key={speaker.id} value={speaker.id}>{speaker.title}</option>)}
              </Select>
              <div className="voice-passages" key={active.id} aria-live="polite">
                <h3>Original dialogue</h3>
                <blockquote>{active.text}</blockquote>
                {result && <>
                  <h3>{result.alternative ? 'Possible inconsistency' : 'No inconsistency detected'}</h3>
                  <p>{result.explanation}</p>
                  {alternative ? <><h3>Suggested alternative</h3><blockquote className="voice-alternative">{alternative}</blockquote></>
                    : result.alternative && <p role="alert">This suggestion cannot safely replace the original. Try again.</p>}
                </>}
              </div>
              {busy ? <footer><p role="status">{progress}</p><Button onClick={cancel}>Stop</Button></footer> : <>
                {lines.length > 1 && unknown.length > 0 && <Button variant="ghost" onClick={() => {
                  setFlaggedOnly(false); navigate(unknown.find(line => line.from > active.from)?.id ?? unknown[0].id)
                }}>{unknown.length} {unknown.length === 1 ? 'line needs' : 'lines need'} a speaker</Button>}
                {lines.length > 1 && !flagged.length && !pending.length && !unknown.length && <p role="status">No remaining suggestions.</p>}
                <footer>
                  <Button variant="ghost" onClick={() => finishLine(false)}>Dismiss</Button>
                  {result && <Button onClick={() => void check([active])}>Try again</Button>}
                  {alternative && <Button variant="primary" onClick={() => finishLine(true)}>Replace</Button>}
                  {pending.length > 0 && <Button variant={alternative ? 'secondary' : 'primary'} onClick={() => void check(pending)}>
                    {lines.length === 1 ? 'Check dialogue' : 'Check ' + pending.length + (pending.length === 1 ? ' line' : ' lines')}
                  </Button>}
                </footer>
              </>}
            </>}
          </>}
      </>}
    </section>
  </dialog>, document.body)
}
