import { useEffect, useRef, useState } from 'react'
import { ImagePlus, ChevronRight } from 'lucide-react'
import { database } from '../../data/persistence'
import Button from '../../shared/ui/Button'
import { useImageQuery, useImageUrl } from './image-hooks'
import IllustrationModal from './IllustrationModal'
import type { StandaloneDraft } from './media-composer'
import { checkReferenceSource } from './novelai-artwork'
import { novelAiCapabilities } from './novelai-capabilities'
import { prepareReferenceImage, verifyReferenceImage } from './novelai-fit'
import { characterReferenceCost } from './novelai-pricing'
import { checkedReference, type PreparedReference, type ReferenceRecord } from './novelai-reference'
import NovelAiReferencePicker from './NovelAiReferencePicker'
import './novelai-reference.css'

export function useReferenceIssue(bookId: string | undefined, model: string | undefined, draft: StandaloneDraft) {
  const ref = draft.novelaiReference
  const target = draft.sceneTarget
  const { data, error } = useImageQuery(async () => {
    if (!model || !ref) return
    try {
      checkedReference(model, ref)
      // Subscribe to source changes before leaving Dexie's context for PNG verification.
      if (ref.source.codex || ref.source.gallery) {
        const db = await database()
        await db.transaction('r', ['entities', 'meta', 'galleryImages', 'illustrations', 'visualReferences'],
          async () => await checkReferenceSource(db, bookId, ref.source, target))
      }
      await verifyReferenceImage(model, ref)
      return { ref, model, issue: '' }
    } catch (e) {
      return { ref, model, issue: e instanceof Error ? e.message : 'Replace or remove the Character Reference.' }
    }
  }, [model, ref?.data, ref?.source, bookId, target?.sceneId, target?.draftId], undefined, true)
  if (!model || !ref) return ''
  return error || (data?.ref?.data === ref.data && data?.ref?.source === ref.source && data?.model === model
    ? data.issue : 'Checking Character Reference…')
}

type Values = Pick<ReferenceRecord, 'strength' | 'fidelity' | 'preferSameOutfit'>
function description(values: Values) {
  return 'Strength ' + values.strength + ' · ' + (values.fidelity !== undefined
    ? 'Fidelity ' + values.fidelity : 'Prefer same outfit ' + (values.preferSameOutfit ? 'on' : 'off'))
}

export function ReferencePreview({ item }: { item: PreparedReference }) {
  const url = useImageUrl(item.data)
  return <div className="nai-reference-preview">
    {url && <img src={url} alt="Prepared Character Reference" />}
    <strong>{item.source.name}</strong>
    <small>{item.width} × {item.height} PNG · {description(item)}</small>
  </div>
}

export function Slider({ label, value, max, min = 0, step = 0.05, change }: { label: string; value: number; max: number; min?: number; step?: number; change: (n: number) => void }) {
  return <label className="nai-ref-slider">
    <span>{label}</span><output>{value.toFixed(2)}</output>
    <input type="range" min={min} max={max} step={step} value={value} aria-label={label}
      onChange={e => change(e.currentTarget.valueAsNumber)} />
  </label>
}

type Props = {
  bookId?: string; model: string; draft: StandaloneDraft; issue: string
  beforePick: () => boolean
  change: (reference?: PreparedReference) => void
}
export default function NovelAiReference({ bookId, model, draft, issue, beforePick, change }: Props) {
  const [sheet, open] = useState<'choose' | 'preview'>()
  const ref = draft.novelaiReference
  const history = draft.recipe?.reference
  const profile = novelAiCapabilities(model)?.reference
  const url = useImageUrl(!issue ? ref?.data : undefined)
  const latest = useRef({ bookId, draft, model, active: true })
  latest.current = { bookId, draft, model, active: true }
  useEffect(() => {
    latest.current.active = true
    return () => { latest.current.active = false }
  }, [])
  useEffect(() => open(undefined), [bookId, draft, model])
  if (!profile) return <small>Character Reference is unavailable. This model’s request format is unverified.</small>
  const choose = () => { if (beforePick()) open('choose') }
  return <>
    {!ref && <Button className="media-context-row" leadingIcon={<ImagePlus />} trailingIcon={<ChevronRight />} onClick={choose}>
      <strong>Character Reference</strong><small>Guide character appearance · <span>+{characterReferenceCost} Anlas</span></small>
    </Button>}
    {!ref && history && <div className="nai-reference">
      <strong>Previously used · {history.source.name}</strong>
      <small>{description(history)}</small>
      <span>Choose artwork again to use this reference.</span>
    </div>}
    {ref && <div className="nai-reference">
      <div className="novelai-billing-row"><strong>Character Reference</strong><span>+{characterReferenceCost} Anlas</span></div>
      <div className="nai-ref-selection">
        {url && <button type="button" onClick={() => open('preview')} aria-label="Preview prepared reference">
          <img alt="" src={url} />
        </button>}
        <div>
          {issue ? <span role="status">{issue}</span> : <>
            <strong>{ref.source.name}</strong>
            <small>{ref.width} × {ref.height} · {profile.fit === 'pad' ? 'Fit with padding' : 'Center crop'}</small>
          </>}
          <div className="nai-ref-buttons">
            <Button size="small" onClick={choose}>Replace</Button>
            <Button size="small" variant="ghost" onClick={() => change()}>Remove</Button>
          </div>
        </div>
      </div>
      {!issue && <>
        <Slider label="Strength" max={profile.maxStrength} value={ref.strength} change={strength => change({ ...ref, strength })} />
        <details>
          <summary>Reference settings</summary>
          {ref.fidelity !== undefined ? <>
            <Slider label="Fidelity" max={1} value={ref.fidelity} change={fidelity => change({ ...ref, fidelity })} />
            <small>Higher fidelity makes the reference harder to override with words.</small>
          </> : <label className="arc-choice">
            <input type="checkbox" checked={ref.preferSameOutfit}
              onChange={event => change({ ...ref, preferSameOutfit: event.target.checked })} />
            Prefer same outfit
          </label>}
        </details>
        <small>Guides the whole scene. You can’t assign it to a specific character prompt.</small>
      </>}
    </div>}
    {sheet === 'preview' && ref && !issue && <IllustrationModal title="Prepared reference" onClose={() => open(undefined)}>
      <ReferencePreview item={ref} />
    </IllustrationModal>}
    {sheet === 'choose' && <NovelAiReferencePicker bookId={bookId} target={draft.sceneTarget} close={() => open(undefined)}
      select={async (source, original) => {
        const image = await prepareReferenceImage(model, original)
        const previous = issue ? undefined : ref ?? history
        const prepared = checkedReference(model, { ...image, source, role: 'character', strength: previous?.strength ?? 1,
          ...(profile.fit === 'pad' ? { fidelity: previous?.fidelity ?? 1 } : { preferSameOutfit: previous?.preferSameOutfit ?? false }) })
        await verifyReferenceImage(model, prepared)
        const current = latest.current
        if (!current.active || current.draft !== draft || current.model !== model || current.bookId !== bookId) {
          throw new Error('The draft changed. Choose the illustration again.')
        }
        change(prepared)
      }} />}
  </>
}
