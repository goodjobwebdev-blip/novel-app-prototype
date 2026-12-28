import { liveQuery } from 'dexie'
import { useEffect, useRef, useState } from 'react'
import { Brush, CircleAlert, LoaderCircle } from 'lucide-react'
import Button from '../../../shared/ui/Button'
import Select from '../../../shared/ui/Select'
import IllustrationModal from '../../images/IllustrationModal'
import '../../images/illustrations.css'
import type { PlayState } from '../../interactive-story/types'
import type { ImageJob } from '../../images/image-generation-types'
import { cancelImageJob } from '../../images/image-store'
import { reviewMoment } from './moment'
import { confirmMoment, momentAttempt, openMoment, type MomentPreview } from './moment-generation'
import './moment.css'

type Props = { state: PlayState; turnId: string; elementIndex: number }

function restore(preview: MomentPreview, edits?: MomentPreview | ImageJob): MomentPreview {
  if (!edits) return preview
  const alias = 'modelAlias' in edits ? edits.modelAlias : edits.alias
  const size = 'modelAlias' in edits ? edits.size.value : edits.size
  const options = preview.models.find(item => item.alias === alias)
  return {
    ...preview, prompt: edits.prompt,
    character: 'character' in edits ? edits.character : edits.novelaiCharacters?.[0]?.positive ?? '',
    negative: 'negative' in edits ? edits.negative : edits.novelaiNegativePrompt ?? '',
    ...(options && { alias, size: options.sizes.some(item => item.value === size) ? size : options.defaultSize }),
  }
}

function MomentEditor({ state, turnId, elementIndex, attempt, close }: Props & { attempt?: ImageJob; close: () => void }) {
  const [draft, setDraft] = useState<MomentPreview>()
  const [failed, setFailed] = useState(false)
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const locked = useRef(false)
  const initial = useRef(attempt)
  const review = draft && reviewMoment(draft)
  useEffect(() => {
    let active = true
    openMoment(state, turnId, elementIndex).then(value => {
      if (active) setDraft(restore(value, initial.current))
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [state, turnId, elementIndex])

  async function submit() {
    if (!draft || locked.current) return
    locked.current = true
    setWorking(true)
    try {
      if (error) {
        setDraft(restore(await openMoment(state, turnId, elementIndex), draft))
        setError('')
      } else {
        await confirmMoment(draft, review)
        close()
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not start this illustration.')
    } finally {
      locked.current = false
      setWorking(false)
    }
  }

  if (failed) return <p role="alert">This line is unavailable. Reopen the scene to check the latest draft.</p>
  if (!draft) return <p role="status">Preparing local preview…</p>
  const model = draft.models.find(item => item.alias === draft.alias)
  const estimate = review?.estimate
  const pending = attempt?.status === 'queued' || attempt?.status === 'running'
  return <div className="media-sheet-body vn-moment">
    <div className="vn-moment-position">
      <strong>Turn {draft.turnIndex + 1} · Line {elementIndex + 1}</strong>
      <span>{draft.slot.own?.assetId ? 'Replace picture' : 'Private illustration'}</span>
    </div>
    {pending ? <span role="status">This line is already being illustrated.</span> : attempt && <div className="vn-moment-warning" role="alert">
      <div>{attempt.error === 'Failed to fetch' ? 'The connection was interrupted.' : attempt.error || 'Illustration stopped.'}</div>
      {attempt.novelAiSubmitted && <strong> NovelAI may have charged you. Check usage before trying again.</strong>}
    </div>}
    <label className="arc-field">
      <span className="arc-field__label">Scene tags</span>
      <textarea disabled={working} className="arc-input" rows={2} maxLength={32000} value={draft.prompt}
        onChange={event => setDraft({ ...draft, prompt: event.target.value })} />
    </label>
    <label className="arc-field">
      <span className="arc-field__label">Character prompt (optional)</span>
      <textarea disabled={working} className="arc-input" rows={3} maxLength={32000} value={draft.character}
        placeholder="Describe one character or leave blank" aria-label="Character prompt"
        onChange={event => setDraft({ ...draft, character: event.target.value })} />
      {draft.source && <small>{draft.source}</small>}
    </label>
    <label className="arc-field">
      <span className="arc-field__label">Negative prompt</span>
      <textarea disabled={working} className="arc-input" rows={1} maxLength={32000} value={draft.negative}
        onChange={event => setDraft({ ...draft, negative: event.target.value })} />
    </label>
    {model ? <>
      <div className="vn-moment-options">
        <Select disabled={working} label="NovelAI model" value={model.alias} onChange={event => {
          const next = draft.models.find(item => item.alias === event.target.value)!
          setDraft({ ...draft, alias: next.alias, size: next.defaultSize })
        }}>
          {draft.models.map(item => <option key={item.alias} value={item.alias}>
            {item.name}{draft.models.length > 1 && ' · ' + item.alias}
          </option>)}
        </Select>
        <Select disabled={working} label="Resolution" value={draft.size} onChange={event => setDraft({ ...draft, size: event.target.value })}>
          {model.sizes.map(size => <option key={size.value} value={size.value}>{size.width} × {size.height}</option>)}
        </Select>
      </div>
      <div role="status">{estimate
        ? estimate.kind === 'unknown' ? <>Est. <strong>{estimate.paid} Anlas</strong> before allowances</> : estimate.label
        : review?.error}</div>
    </> : <div role="status">Add a NovelAI favorite with an enabled size to this Book’s Images profile to estimate Anlas.</div>}
    {model && !draft.fingerprint && <small>Connect NovelAI in Settings to generate a picture.</small>}
    {model && draft.fingerprint && <small>
      {draft.allowed ? 'NovelAI will receive only these prompts and settings.' : 'Anlas protection is on. Generation requires a free allowance.'}
      {draft.slot.own?.assetId && ' The current picture stays until the new one is ready.'}
    </small>}
    {error && <span role="alert" className="vn-moment-warning">{error}</span>}
    {(error || (model && draft.fingerprint)) && <Button variant="primary" loading={working}
      disabled={pending || (!error && !estimate)} onClick={() => void submit()}>
      {error ? 'Review updated request' : 'Generate 1 image'}
    </Button>}
  </div>
}

export function IllustrateMoment({ busy, ...props }: Props & { busy: boolean }) {
  const [open, setOpen] = useState<'progress' | 'edit'>()
  const [attempt, setAttempt] = useState<ImageJob>()
  const { state, turnId, elementIndex } = props
  useEffect(() => {
    const sub = liveQuery(async () => momentAttempt(state, turnId, elementIndex)).subscribe({
      next: setAttempt, error: () => setAttempt(undefined),
    })
    return () => sub.unsubscribe()
  }, [state, turnId, elementIndex])
  const pending = attempt?.status === 'queued' || attempt?.status === 'running'
  const close = () => setOpen(undefined)
  useEffect(() => {
    if (open === 'progress' && !pending) setOpen(attempt ? 'edit' : undefined)
  }, [open, attempt, pending])
  return <>
    <Button className="vn-illustrate" variant="ghost" aria-haspopup="dialog"
      leadingIcon={pending ? <LoaderCircle /> : attempt ? <CircleAlert /> : <Brush />}
      aria-label="Illustrate this moment" disabled={busy} onClick={() => setOpen(pending ? 'progress' : 'edit')}>
      <span aria-live="polite">{pending ? 'Illustrating…' : attempt ? 'Review' : <>Illustrate<span className="vn-illustrate-detail"> this moment</span></>}</span>
    </Button>
    {open && <IllustrationModal title="Illustrate this moment" onClose={close}>
      {open === 'progress' && pending ? <div className="media-sheet-body vn-moment">
        <strong role="status">{attempt.status === 'queued' ? 'Waiting for NovelAI…' : 'Generating one image…'}</strong>
        <small>You can close this window and keep reading. Stopping after submission may still cost Anlas.</small>
        <Button onClick={() => void cancelImageJob(attempt.id)}>Stop generation</Button>
      </div> : <MomentEditor {...props} attempt={attempt} close={close} />}
    </IllustrationModal>}
  </>
}
