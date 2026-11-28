import { useEffect, useRef, useState } from 'react'
import Button from '../../shared/ui/Button'
import { modelTasks, type GalleryImage, type MediaGenerationDraft } from './image-generation-types'
import { useImageSettings } from './image-hooks'
import { sourceFromGallery } from './generation-source'

/** The button lives in the viewer. Closing the viewer cancels a pending handoff. */
export default function GallerySourceAction({ asset, bookId, draft, onUse }: {
  asset: GalleryImage; bookId?: string; draft: MediaGenerationDraft; onUse: (next: MediaGenerationDraft) => void
}) {
  const settings = useImageSettings(bookId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const mounted = useRef(false)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const latest = useRef({ settings, draft, onUse })
  latest.current = { settings, draft, onUse }
  const useSource = async () => {
    setBusy(true)
    setError('')
    try {
      const source = draft.sources?.find(item => item.id === asset.id) ?? await sourceFromGallery(asset)
      if (!mounted.current) return
      const { draft: current, settings, onUse } = latest.current
      if (settings.error) throw new Error(settings.error)
      const compatible = settings.favorites.filter(model => modelTasks(model).includes('image-to-image') && (model.maxSourceImages ?? 0) > 0)
      const model = compatible.find(model => model.alias === current.alias)
        ?? compatible.find(model => model.alias === settings.defaultAliases?.['image-to-image']) ?? compatible[0]
      if (!model) throw new Error('Add an Image to image favorite in global Settings to use a gallery image as a source.')
      const existing = current.sources ?? []
      const sources = existing.some(item => item.id === source.id) ? existing : [...existing, source]
      if (sources.length > (model.maxSourceImages ?? 0)) throw new Error(`${model.alias} accepts up to ${model.maxSourceImages} source images. Remove a source from your draft first.`)
      const size = model.enabledSizes.includes(current.size) ? current.size : model.defaultSize
      onUse({ ...current, task: 'image-to-image', alias: model.alias, size, sources })
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : 'Could not use this image.')
    } finally {
      if (mounted.current) setBusy(false)
    }
  }
  return <>
    <Button disabled={settings.loading} loading={busy} onClick={() => { void useSource() }}>Use as source</Button>
    {error && <p role="alert">{error}</p>}
  </>
}
