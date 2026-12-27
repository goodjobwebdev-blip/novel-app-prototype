import { useState } from 'react'
import { database } from '../../data/persistence'
import Button from '../../shared/ui/Button'
import { checkSelectedSources } from './codex-media'
import IllustrationModal from './IllustrationModal'
import { useImageQuery, useImageUrl } from './image-hooks'
import type { GenerationSource } from './image-generation-types'
import { prepareBase, type PreparedBase, type Variation } from './novelai-base'
import { referenceDigest } from './novelai-fit'
import { Slider } from './NovelAiReference'

// Observe the selected row even while approval is open. A Codex source in
// the generic draft is a reduced copy, so fit from its pinned original.
export function usePreparedBase(bookId: string | undefined, model: string | undefined, size: string, source?: GenerationSource): { prepared?: PreparedBase; issue: string } {
  const { data, error } = useImageQuery(async () => {
    if (!model || !source) return
    try {
      let original = source.data
      if (source.gallery || source.codex) {
        const db = await database()
        await db.transaction('r', ['entities', 'galleryImages', 'illustrations', 'visualReferences'], async () => {
          await checkSelectedSources(db, bookId, [source], async image => { original = image })
        })
        if (source.gallery && await referenceDigest(source.data) !== await referenceDigest(original)) {
          throw new Error('Gallery image changed. Replace or remove it.')
        }
      }
      const prepared = await prepareBase(model, size, source, original)
      return { bookId, model, size, source, prepared, issue: '' }
    } catch (e) {
      return { bookId, model, size, source, issue: e instanceof Error ? e.message : 'Replace or remove the base image.' }
    }
  }, [bookId, model, size, source], undefined, true)
  if (!model || !source) return { issue: '' }
  if (data && data.bookId === bookId && data.model === model && data.size === size && data.source === source) return data
  return { issue: error || 'Preparing base image…' }
}

export function BasePreview({ image, settings }: { image: GenerationSource; settings: Variation }) {
  const url = useImageUrl(image.data)
  return <div className="nai-reference-preview">
    {url && <img src={url} alt="Prepared base image" />}
    <strong>{image.name}</strong>
    <small>{image.width} × {image.height} PNG · Strength {settings.strength} · Noise {settings.noise}</small>
  </div>
}

type Props = {
  prepared?: PreparedBase
  settings: Variation
  issue: string
  replace: () => void
  remove: () => void
  change: (settings: Variation) => void
}

export default function NovelAiBase({ prepared, settings, issue, replace, remove, change }: Props) {
  const [preview, open] = useState(false)
  const image = prepared?.image
  const url = useImageUrl(image?.data)
  return <section className="nai-reference" aria-label="Base image">
    <strong>Base image</strong>
    <div className="nai-ref-selection">
      {url && <button type="button" aria-label="Inspect prepared base image" onClick={() => open(true)}>
        <img src={url} alt="Prepared base image" />
      </button>}
      <div>
        {issue ? <small role="status">{issue}</small> : image && <>
          <strong>{image.name}</strong>
          <small>{image.width} × {image.height} PNG · Fitted with black padding as needed</small>
        </>}
        <div className="nai-ref-buttons">
          <Button variant="ghost" onClick={replace}>Replace</Button>
          <Button variant="ghost" onClick={remove}>Remove</Button>
        </div>
      </div>
    </div>
    <Slider label="Strength" min={0.01} max={0.99} step={0.01} value={settings.strength}
      change={strength => change({ ...settings, strength })} />
    <small>Higher Strength allows greater changes. Lower it to keep the original composition.</small>
    <details>
      <summary>Advanced settings · Noise {settings.noise.toFixed(2)}</summary>
      <Slider label="Noise" max={0.99} step={0.01} value={settings.noise}
        change={noise => change({ ...settings, noise })} />
      <small>Noise can add detail. High values can introduce artifacts.</small>
    </details>
    {preview && image && <IllustrationModal title="Prepared base image" onClose={() => open(false)}>
      <div className="media-sheet-body">
        <BasePreview image={image} settings={settings} />
        <small>Only this prepared PNG goes to NovelAI after approval.</small>
      </div>
    </IllustrationModal>}
  </section>
}
