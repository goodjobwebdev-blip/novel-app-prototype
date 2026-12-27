import { novelAiCaptions } from './novelai-characters'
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

function InputPreview({ item, number }: { item: GenerationSource; number: number }) {
  const url = useImageUrl(item.data)
  return <li>{url && <img alt="" src={url} />}<span>{number} · {item.codex && role(item.codex.slot) + ' · '}{item.name?.slice(0, 80) || 'Reference'}</span></li>
}

export default function RequestPreview({ count = 1, spec, cost, problem, disabled, destination }: { count?: number; destination: string; disabled: boolean; spec?: ImageGenerationSpec; cost: string; problem: string }) {
  const [open, setOpen] = useState(false)
  const video = spec?.video
  const sampling = spec?.provider === 'novelai' ? novelAiSampling(spec.model, spec.novelaiSampling) : undefined
  return <>
    <Button disabled={disabled} className="media-preview-button" size="large" leadingIcon={<Eye />} onClick={() => setOpen(true)}>Final prompt</Button>
    {open && <IllustrationModal title="Final prompt" onClose={() => setOpen(false)}
      footer={<><span>{cost}</span><Button variant="primary" onClick={() => setOpen(false)}>Back to Create</Button></>}>
      <div className="media-sheet-body">
        <span>Destination · {destination}{count > 1 && ' · ' + count + ' outputs'}</span>
        {problem && <p role="alert">{problem}</p>}
        {spec && <>
          <strong>{imageProviderNames[spec.provider]} · {spec.modelAlias}</strong>
          <small>{[spec.model, spec.task, spec.size.value,
            sampling && `${sampling.steps} steps · Prompt guidance ${sampling.scale}`, spec.quality, spec.moderation && 'Moderation ' + spec.moderation,
            video?.duration && video.duration + ' s', video?.aspectRatio, video?.resolution,
            video?.fps && video.fps + ' fps', video?.numFrames && video.numFrames + ' frames',
            seedFor(spec) != null && 'Seeds ' + Array.from({ length: count }, (_, i) => seedFor(spec, i)).join(', '), video?.draft && 'Draft'].filter(Boolean).join(' · ')}</small>
          {spec.leonardoOptions && <small>{Object.entries(spec.leonardoOptions).map(([key, value]) => key + ' ' + value).join(' · ')}</small>}
          {video && !!spec.sources?.length && <strong>Starting frame</strong>}
          {spec.sources?.length ? <ol className="media-final-sources">{spec.sources.map((item, index) =>
            <InputPreview key={item.id} item={item} number={index + 1} />)}</ol> : <small>No pictures selected</small>}
          {spec.novelaiCharacters && <strong>Base prompt</strong>}
          <blockquote>{spec.prompt}</blockquote>
          {spec.novelaiNegativePrompt && <><strong>Negative prompt</strong><blockquote>{spec.novelaiNegativePrompt}</blockquote></>}
          {spec.novelaiCharacters && <>
            <strong>Characters · {spec.novelaiCharacters[0].center ? 'Custom positions' : 'Auto placement'}</strong>
            {spec.novelaiCharacters.map(({ positive, negative, center }, index) =>
              <div key={index} className="media-sheet-body">
                <strong>Character {index + 1}{center && ' · X ' + center.x + ' · Y ' + center.y}</strong>
                <blockquote>{positive}</blockquote>
                <small>{negative ? 'Negative prompt' : 'Negative prompt empty'}</small>
                {negative && <blockquote>{negative}</blockquote>}
              </div>)}
            <details><summary>Exact NovelAI prompt JSON</summary>
              <blockquote>{JSON.stringify(novelAiCaptions(spec), null, 2)}</blockquote>
            </details>
          </>}
          <small>Only Generate submits this request.</small>
        </>}
      </div>
    </IllustrationModal>}
  </>
}
