import Button from '../../shared/ui/Button'
import type { ImageGenerationSpec, NovelAiSampling } from './image-generation-types'
import { useImageQuery, useImageUrl } from './image-hooks'
import { savedStill } from './image-store'
import IllustrationModal from './IllustrationModal'
import { NovelAiSamplingFields, type useNovelAiBilling } from './NovelAiBilling'
import { inpaintModel, novelAiMaxSeed } from './novelai-capabilities'
import { referenceDigest } from './novelai-fit'
import { evaluateNovelAiRequest } from './novelai-pricing'

type Billing = NonNullable<ReturnType<typeof useNovelAiBilling>>
export type EditSettings = { strength: number; negative: string; seed: string; sampling?: NovelAiSampling }

export function validEditSeed(seed: string) {
  return !seed || (/^\d+$/.test(seed) && Number(seed) <= novelAiMaxSeed)
}

export function InpaintControls({ billing, value, change, disabled }: {
  billing: Billing; value: EditSettings; change: (next: EditSettings) => void; disabled: boolean
}) {
  const { estimate, allowed, permit, canToggle, error, permissionError } = billing
  return <fieldset className="area-novelai" disabled={disabled}>
    <label className="area-strength">
      Inpainting Strength · {value.strength.toFixed(2)}
      <input type="range" aria-label="Inpainting Strength" min="0.01" max="1" step="0.01" value={value.strength}
        onChange={event => change({ ...value, strength: event.currentTarget.valueAsNumber })} />
    </label>
    <small>Lower keeps more detail. At 1, the prompt drives the redraw.</small>
    <details>
      <summary>Advanced settings</summary>
      <NovelAiSamplingFields billing={billing} onSamplingChange={sampling => change({ ...value, sampling })} />
      <label>Seed (optional)
        <input inputMode="numeric" placeholder="Random" value={value.seed} aria-invalid={!validEditSeed(value.seed)}
          onChange={event => change({ ...value, seed: event.currentTarget.value })} />
      </label>
      {!validEditSeed(value.seed) && <p role="alert">Enter a whole number from 0 to {novelAiMaxSeed}.</p>}
    </details>
    <textarea aria-label="Negative prompt" placeholder="Negative prompt (optional)" rows={1} maxLength={32000}
      value={value.negative} onChange={event => change({ ...value, negative: event.currentTarget.value })} />
    <div className="novelai-billing-row">
      <strong aria-live="polite">{estimate.label}</strong>
      <label className="arc-choice"><input type="checkbox" checked={!allowed} disabled={!canToggle}
        onChange={event => permit(!event.currentTarget.checked)} />Prevent spending Anlas</label>
    </div>
    {(permissionError || error || estimate.kind === 'unsupported') && <p role="alert">{permissionError || error || estimate.reason}</p>}
    {!allowed && canToggle && <small>Blocked · Inpainting may cost Anlas even on Opus.</small>}
  </fieldset>
}

export function InpaintPreview({ spec }: { spec: ImageGenerationSpec }) {
  const edit = spec.novelaiInpaint!
  const source = spec.sources![0]
  const original = useImageUrl(source.data)
  const selection = useImageUrl(edit.mask)
  return <>
    <div className="area-selection-preview" role="img" aria-label="Original with painted area in blue">
      <img src={original} alt="" />
      {selection && <span style={{ maskImage: 'url(' + selection + ')' }} />}
    </div>
    <small>{source.name} · {source.width} × {source.height} · Strength {edit.strength.toFixed(2)}</small>
    <small>{inpaintModel(spec.model)} · {spec.size.value} · {spec.novelaiSampling?.steps} steps · Guidance {spec.novelaiSampling?.scale} · Seed {spec.imageSeed ?? 'random'}</small>
  </>
}

export function InpaintReview({ spec, busy, error, valid, approve, cancel }: {
  spec: ImageGenerationSpec; busy: boolean; error: string; valid: boolean; approve: () => void; cancel: () => void
}) {
  const estimate = evaluateNovelAiRequest(spec)
  const current = useImageQuery(async () => {
    const source = spec.sources![0]
    const row = await savedStill(source.id)
    return !!row && row.width === source.width && row.height === source.height &&
      row.bookId === source.gallery?.owner && row.createdAt === source.gallery?.createdAt &&
      await referenceDigest(row.image) === spec.novelaiInpaint!.originalDigest
  }, [spec], undefined, true)
  const problem = error || current.error || (current.data === false ? 'The original changed. Reopen it before painting again.'
    : !valid || estimate.kind !== 'estimated-paid' ? 'Settings or permission changed. Review the edit again.' : '')
  return <IllustrationModal title="Approve inpainting" onClose={cancel}
    footer={<><Button disabled={busy} onClick={cancel}>Cancel</Button>
      <Button variant="primary" loading={busy} disabled={busy || !!problem || !current.data} onClick={approve}>Approve charge</Button></>}>
    <div className="media-sheet-body nai-paid-review">
      <strong>One edit · {estimate.label}</strong>
      <InpaintPreview spec={spec} />
      <strong>Prompt</strong><blockquote>{spec.prompt}</blockquote>
      {spec.novelaiNegativePrompt && <><strong>Negative prompt</strong><blockquote>{spec.novelaiNegativePrompt}</blockquote></>}
      <small>NovelAI receives the full image and selection. Only the blue area will change. The final charge may differ.</small>
      {problem && <p role="alert">{problem}</p>}
    </div>
  </IllustrationModal>
}
