import { useEffect, useState } from 'react'
import { Brush } from 'lucide-react'
import Button from '../../../shared/ui/Button'
import Select from '../../../shared/ui/Select'
import IllustrationModal from '../../images/IllustrationModal'
import '../../images/illustrations.css'
import type { PlayState } from '../../interactive-story/types'
import { prepareMoment, reviewMoment, type MomentDraft } from './moment'
import './moment.css'

type Props = { state: PlayState; turnId: string; elementIndex: number }

function MomentEditor({ state, turnId, elementIndex }: Props) {
  const [draft, setDraft] = useState<MomentDraft>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    prepareMoment(state, turnId, elementIndex).then(value => {
      if (active) setDraft(value)
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [state, turnId, elementIndex])

  if (failed) return <p role="alert">This line is unavailable. Reopen the scene to check the latest draft.</p>
  if (!draft) return <p role="status">Preparing local preview…</p>
  const model = draft.models.find(item => item.alias === draft.alias)
  const review = reviewMoment(draft)
  const estimate = review?.estimate
  return <div className="media-sheet-body vn-moment">
    <div className="vn-moment-position">
      <strong>Turn {draft.turnIndex + 1} · Line {elementIndex + 1}</strong>
      <span>Local preview</span>
    </div>
    <label className="arc-field">
      <span className="arc-field__label">Scene tags</span>
      <textarea className="arc-input" rows={2} maxLength={32000} value={draft.prompt}
        onChange={event => setDraft({ ...draft, prompt: event.target.value })} />
    </label>
    <label className="arc-field">
      <span className="arc-field__label">Character prompt (optional)</span>
      <textarea className="arc-input" rows={3} maxLength={32000} value={draft.character}
        placeholder="Describe one character or leave blank" aria-label="Character prompt"
        onChange={event => setDraft({ ...draft, character: event.target.value })} />
      {draft.source && <small>{draft.source}</small>}
    </label>
    <label className="arc-field">
      <span className="arc-field__label">Negative prompt</span>
      <textarea className="arc-input" rows={1} maxLength={32000} value={draft.negative}
        onChange={event => setDraft({ ...draft, negative: event.target.value })} />
    </label>
    {model ? <>
      <div className="vn-moment-options">
        <Select label="NovelAI model" value={model.alias} onChange={event => {
          const next = draft.models.find(item => item.alias === event.target.value)!
          setDraft({ ...draft, alias: next.alias, size: next.defaultSize })
        }}>
          {draft.models.map(item => <option key={item.alias} value={item.alias}>
            {item.name}{draft.models.length > 1 && ' · ' + item.alias}
          </option>)}
        </Select>
        <Select label="Resolution" value={draft.size} onChange={event => setDraft({ ...draft, size: event.target.value })}>
          {model.sizes.map(size => <option key={size.value} value={size.value}>{size.width} × {size.height}</option>)}
        </Select>
      </div>
      <div role="status">{estimate
        ? estimate.kind === 'unknown' ? <>Est. <strong>{estimate.paid} Anlas</strong> before allowances</> : estimate.label
        : review?.error}</div>
    </> : <div role="status">Add a NovelAI favorite with an enabled size to this Book’s Images profile to estimate Anlas.</div>}
    <small>Nothing is sent. Closing discards these edits.</small>
  </div>
}

export function IllustrateMoment({ busy, ...props }: Props & { busy: boolean }) {
  const [open, setOpen] = useState(false)
  return <>
    <Button className="vn-illustrate" variant="ghost" leadingIcon={<Brush />} aria-haspopup="dialog"
      aria-label="Illustrate this moment" disabled={busy} onClick={() => setOpen(true)}>
      Illustrate<span className="vn-illustrate-detail"> this moment</span>
    </Button>
    {open && <IllustrationModal title="Illustrate this moment" onClose={() => setOpen(false)}>
      <MomentEditor {...props} />
    </IllustrationModal>}
  </>
}
