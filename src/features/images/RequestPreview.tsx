import { vibeEncodingCost } from './novelai-pricing'
import { BasePreview } from './NovelAiBase'
import { ReferencePreview } from './NovelAiReference'
import NovelAiReview, { ReviewSection } from './NovelAiReview'
import type { NovelAiComposition } from './novelai-composition'
import { novelAiSampling } from './novelai-usage'
import { role } from '../studio/character'
import { seedFor } from './media-batch'
import { useState } from 'react'
import { Eye } from 'lucide-react'
import Button from '../../shared/ui/Button'
import IllustrationModal from './IllustrationModal'
import { useImageUrl } from './image-hooks'
import { imageProviderNames } from './image-settings'
import type { GenerationSource, ImageGenerationSpec } from './image-generation-types'

export type ReviewPicture = Pick<GenerationSource, 'id' | 'name' | 'codex'> & { data?: Blob }

function InputPreview({ item, number }: { item: ReviewPicture; number: number }) {
  const url = useImageUrl(item.data)
  return <li>{url && <img alt="" src={url} />}<span>{number} · {item.codex && role(item.codex.slot) + ' · '}{item.name?.slice(0, 80) || 'Reference'}</span></li>
}

function Pictures({ included, excluded, blocked }: {
  included: ReviewPicture[]; excluded: ReviewPicture[]; blocked: boolean
}) {
  const list = (pictures: ReviewPicture[]) => <ol className="media-final-sources">{pictures.map((item, index) =>
    <InputPreview key={item.id} item={item} number={index + 1} />)}</ol>
  return <ReviewSection title="Included and excluded images" open={blocked || !!included.length}
    summary={included.length + ' to send · ' + excluded.length + ' local'}>
    <small>{included.length ? 'Sent in order on Generate' : 'No images will be sent.'}</small>
    {!!included.length && list(included)}
    {!!excluded.length && <><small>{blocked ? 'Submission blocked · all pictures stay local' : 'Excluded · stays on this device'}</small>{list(excluded)}</>}
  </ReviewSection>
}

type Props = {
  vibePending?: boolean; count?: number; destination: string; disabled: boolean; spec?: ImageGenerationSpec; cost: string; problem: string
  composition?: NovelAiComposition; excluded?: ReviewPicture[]; styleMode?: string
}

export default function RequestPreview({ vibePending, count = 1, spec, cost, problem, disabled, destination, composition, excluded = [], styleMode }: Props) {
  const [open, setOpen] = useState(false)
  const video = spec?.video
  const sampling = spec?.provider === 'novelai' ? novelAiSampling(spec.model, spec.novelaiSampling) : undefined
  const vibe = spec?.novelaiVibe
  const pictures = spec?.novelaiReference || spec?.novelaiBase || vibe ? <ReviewSection title="Included and excluded images" open
    summary={vibe ? vibePending ? 'Needs encoding' : 'Encoded Vibe' : '1 to send · ' + excluded.length + ' local'}>
    {vibe && <>
      <strong>Vibe Transfer · {vibe.source.name}</strong>
      <small>Strength {vibe.strength} · Information Extracted {vibe.extraction}</small>
      <small>{vibePending ? 'Encode separately for ' + vibeEncodingCost + ' Anlas before generating.'
        : 'Only the cached encoding is sent. The original picture stays on this device.'}</small>
    </>}
    {spec.novelaiBase && spec.sources?.[0] && <>
      <strong>Base image · Sent after approval</strong>
      <BasePreview image={spec.sources[0]} settings={spec.novelaiBase} />
    </>}
    {spec.novelaiReference && <>
      <strong>Character Reference</strong>
      <ReferencePreview item={spec.novelaiReference} />
    </>}
    {!!excluded.length && <ol className="media-final-sources">{excluded.map((item, index) =>
      <InputPreview key={item.id} item={item} number={index + 1} />)}</ol>}
  </ReviewSection> : <Pictures included={spec?.sources ?? []} excluded={excluded} blocked={!spec} />
  return <>
    <Button disabled={disabled} className="media-preview-button" size="large" leadingIcon={<Eye />} onClick={() => setOpen(true)}>Final prompt</Button>
    {open && <IllustrationModal title="Final prompt" onClose={() => setOpen(false)}
      footer={<><span>{cost}</span><Button variant="primary" onClick={() => setOpen(false)}>Back to Create</Button></>}>
      <div className="media-sheet-body">
        <span>Destination · {destination}{count > 1 && ' · ' + count + ' outputs'}</span>
        {problem && <p role="alert">{problem}</p>}
        {!spec && !!excluded.length && pictures}
        {spec && <>
          <strong>{imageProviderNames[spec.provider]} · {spec.modelAlias}</strong>
          <small>{[spec.model, spec.task, spec.size.value,
            sampling && `${sampling.steps} steps · Prompt guidance ${sampling.scale}`, spec.quality, spec.moderation && 'Moderation ' + spec.moderation,
            video?.duration && video.duration + ' s', video?.aspectRatio, video?.resolution,
            video?.fps && video.fps + ' fps', video?.numFrames && video.numFrames + ' frames',
            seedFor(spec) != null && 'Seeds ' + Array.from({ length: count }, (_, i) => seedFor(spec, i)).join(', '), video?.draft && 'Draft'].filter(Boolean).join(' · ')}</small>
          {spec.leonardoOptions && <small>{Object.entries(spec.leonardoOptions).map(([key, value]) => key + ' ' + value).join(' · ')}</small>}
          {spec.provider === 'novelai'
            ? <NovelAiReview parts={composition} spec={spec} styleMode={styleMode}>{pictures}</NovelAiReview>
            : <>
              {video && !!spec.sources?.length && <strong>Starting frame</strong>}
              {excluded.length || spec.sources?.length ? pictures : <small>No pictures selected</small>}
              <blockquote>{spec.prompt}</blockquote>
            </>}
          <small>Only Generate submits this request.</small>
        </>}
      </div>
    </IllustrationModal>}
  </>
}
