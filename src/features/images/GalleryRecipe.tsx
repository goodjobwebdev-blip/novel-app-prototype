import { useState } from 'react'
import { Copy } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import IllustrationModal from './IllustrationModal'
import { ReviewSection } from './NovelAiReview'
import { useImageQuery, useImageSettings } from './image-hooks'
import { savedRequest } from './image-store'
import { restoreRecipe, savedRecipe } from './novelai-recipe'
import { editablePrompt } from './prompt-boundaries'
import type { GalleryImage } from './image-generation-types'
import type { StandaloneDraft } from './media-composer'
import { changeInputs } from './media-composer'
import { selectedMediaPrompt } from './media-prompt'

type Props = {
  asset: GalleryImage
  bookId?: string
  draft: StandaloneDraft
  onUse: (draft: StandaloneDraft, park: boolean) => void
  close: () => void
}

const unknown = 'Not recorded'
function CopyText({ label, text }: { label: string; text?: string }) {
  const [status, setStatus] = useState('')
  async function copy() {
    try { await navigator.clipboard.writeText(text!); setStatus('Copied') }
    catch { setStatus('Select the text to copy it.') }
  }
  return <div>
    <div className="recipe-label"><small>{label}</small>
      {!!text && <IconButton aria-label={'Copy ' + label} onClick={() => void copy()}><Copy /></IconButton>}
    </div>
    {status && <small role="status">{status}</small>}
    <p dir="auto">{text === undefined ? unknown : text || 'None'}</p>
  </div>
}

export default function GalleryRecipe({ asset, draft, bookId, onUse, close }: Props) {
  const settings = useImageSettings(bookId)
  const [error, setError] = useState('')
  const { data, error: readError } = useImageQuery(async () =>
    savedRecipe(asset, asset.novelaiRecipe ? undefined : await savedRequest(asset.id)), [asset.id], undefined, true)
  const reference = data?.reference
  const matches = settings.favorites.filter(row => row.provider === 'novelai' && row.id === data?.model)
  const disabled = !data || settings.loading
  function open(full: boolean) {
    if (!data) return
    const park = Boolean(selectedMediaPrompt(draft) || draft.sources?.length || draft.preset || draft.enhancementGuidance ||
      draft.promptHistory?.length || draft.direction || draft.sceneTarget || draft.explicitFraming || draft.cast?.length ||
      draft.novelaiVibe || draft.novelaiReference || draft.novelaiCharacters?.cards.length || draft.novelaiNegativePrompt || draft.novelaiSampling ||
      draft.seedOverride !== undefined || draft.count || draft.choices || draft.task && draft.task !== 'text-to-image' ||
      draft.alias && (draft.alias !== (settings.defaultAliases?.['text-to-image'] ?? settings.defaultAlias) ||
        settings.favorites.find(row => row.alias === draft.alias)?.defaultSize !== draft.size))
    if (park && !window.confirm('Move your current work to Other drafts and open a new editable draft?')) return
    try {
      const next = full ? restoreRecipe(data, settings, asset.bookId === bookId ? asset.id : undefined)
        : changeInputs({ prompt: editablePrompt({ prompt: asset.prompt, ...data.boundaries }), alias: '', size: '' }, settings, 'image', [])
      onUse(next, park)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not restore this recipe.') }
  }
  return <IllustrationModal title="Generation details" onClose={close}
    footer={<Button className="recipe-restore" size="large" variant="primary" disabled={disabled || !!data?.problem}
      onClick={() => open(true)}>Use saved recipe</Button>}>
    <div className="media-sheet-body gallery-recipe">
      {readError ? <p role="alert">{readError}</p> : !data ? <small>Loading recipe…</small> : <>
        <strong>NovelAI · {data.model ?? unknown}</strong>
        <dl>
          <dt>Requested</dt><dd>{data.size?.replace('x', ' × ') ?? unknown}</dd>
          <dt>Actual</dt><dd>{asset.width} × {asset.height}</dd>
          <dt>Seed</dt><dd>{data.seed ?? unknown}</dd>
          <dt>Steps</dt><dd>{data.sampling?.steps ?? unknown}</dd>
          <dt>Prompt guidance</dt><dd>{data.sampling?.scale ?? unknown}</dd>
        </dl>
        <div className="media-review-sections">
          {data.inpaint && <ReviewSection title="Inpainting" open summary={data.inpaint.source.name}>
            <strong>{data.inpaint.model}</strong>
            <dl>
              <dt>Strength</dt><dd>{data.inpaint.strength}</dd>
              <dt>Noise</dt><dd>{data.inpaint.noise}</dd>
              <dt>Noise seed</dt><dd>{data.inpaint.extraNoiseSeed}</dd>
            </dl>
            <small>Restoring starts with text only. Open the original and choose Edit area to paint a new selection.</small>
          </ReviewSection>}
          {data.base && <ReviewSection title="Base image" open
            summary={{ gallery: 'Gallery', codex: 'Codex', upload: 'Upload' }[data.base.source.kind]}>
            <strong>{data.base.source.name}</strong>
            <dl>
              <dt>Strength</dt><dd>{data.base.strength}</dd>
              <dt>Noise</dt><dd>{data.base.noise}</dd>
              <dt>Noise seed</dt><dd>{data.base.extraNoiseSeed}</dd>
            </dl>
            <small>Restoring leaves the image detached. Select a base in Create and approve the charge to make a variation.</small>
          </ReviewSection>}
          {data.vibe && <ReviewSection title="Vibe Transfer" open>
            <strong>{data.vibe.source.name}</strong>
            <p>Strength {data.vibe.strength} · Information Extracted {data.vibe.extraction}</p>
            <small>Restores without artwork. Choose the still again to reuse a local encoding.</small>
          </ReviewSection>}
          {reference && <ReviewSection title="Character Reference" open
            summary={reference.source.look ? 'Studio Look' : { gallery: 'Gallery', codex: 'Codex', upload: 'Upload' }[reference.source.kind]}>
            <p dir="auto">{reference.source.name}</p>
            <dl>
              <dt>Strength</dt><dd>{reference.strength}</dd>
              {reference.fidelity !== undefined && <><dt>Fidelity</dt><dd>{reference.fidelity}</dd></>}
              {reference.preferSameOutfit !== undefined && <><dt>Prefer same outfit</dt><dd>{reference.preferSameOutfit ? 'Yes' : 'No'}</dd></>}
            </dl>
            <small>Restoring starts with text only. To use the artwork again, select it in Create and approve the charge.</small>
          </ReviewSection>}
          <ReviewSection title="Effective prompt">
            <CopyText label="Positive prompt" text={data.prompt} />
            <CopyText label="Negative prompt" text={data.negative} />
          </ReviewSection>
          <ReviewSection title="Characters" summary={data.characters?.length.toString() ?? unknown}>
            {!data.characters?.length && <small>{data.characters ? 'No separate characters' : unknown}</small>}
            {data.characters?.map(({ positive, negative, center }, index) => <div key={index}>
              <strong>Character {index + 1} · {center ? 'X ' + center.x + ' · Y ' + center.y : 'Auto placement'}</strong>
              <CopyText label={'Character ' + (index + 1) + ' prompt'} text={positive} />
              <CopyText label={'Character ' + (index + 1) + ' negative'} text={negative} />
            </div>)}
          </ReviewSection>
          <ReviewSection title="Preset and art direction">
            <CopyText label={data.preset?.definition.name ?? 'Preset'} text={data.preset?.definition.instructions} />
            {data.preset && <p dir="auto">{[data.preset.subject, data.preset.lighting, data.preset.composition].filter(Boolean).join(' · ')}</p>}
            <CopyText label="Applied art direction" text={data.style} />
          </ReviewSection>
          <ReviewSection title="Seed and sampling">
            <CopyText label="Resolved seed" text={data.seed?.toString()} />
            <dl>
              <dt>Returned seed</dt><dd>{data.returned ?? unknown}</dd>
              <dt>Sampler</dt><dd>{data.sampler ?? unknown}</dd>
              <dt>Noise schedule</dt><dd>{data.noiseSchedule ?? unknown}</dd>
            </dl>
          </ReviewSection>
        </div>
        {data.problem ? <p role="alert">{data.problem}</p> : <>
          {!settings.loading && !matches.some(row => row.enabledSizes.includes(data.size!)) &&
            <small role="alert">Add this model and enable the saved size in Settings, or choose alternatives in Create.</small>}
          <small>Open the full prompt and recorded settings in Create. You can edit everything before generating. Results may vary.</small>
        </>}
        <Button disabled={disabled} onClick={() => open(false)}>Reuse prompt with current settings</Button>
        <small>Use just the original wording with today’s Book defaults.</small>
        {error && <p role="alert">{error}</p>}
      </>}
    </div>
  </IllustrationModal>
}
