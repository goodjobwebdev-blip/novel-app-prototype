import { editablePrompt } from './prompt-boundaries.ts'
import { useEffect, useRef, useState } from 'react'
import { Clapperboard, CopyPlus, Images, RotateCcw } from 'lucide-react'
import Button from '../../shared/ui/Button'
import type { GalleryImage, GenerationSource } from './image-generation-types'
import { outputKind } from './image-generation-types'
import { useImageSettings } from './image-hooks'
import { selectedGallerySource } from './generation-source'
import { savedRequest, savedStill } from './image-store'
import { changeInputs, compatibleModels, withModel, type StandaloneDraft } from './media-composer'
import { selectedMediaPrompt } from './media-prompt'

type Intent = 'variation' | 'animate' | 'add' | 'reuse'
type Props = {
  asset: GalleryImage
  displayName?: string
  bookId?: string
  draft: StandaloneDraft
  onUse: (next: StandaloneDraft, park: boolean) => void
  secondary?: boolean
}

export default function GallerySourceAction({ asset, displayName, bookId, draft, onUse, secondary }: Props) {
  const settings = useImageSettings(bookId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const mounted = useRef(false)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const latest = useRef({ settings, draft, onUse })
  latest.current = { settings, draft, onUse }

  async function prepare(intent: Intent) {
    const reuse = intent === 'reuse'
    const append = intent === 'add'
    const existing = draft.sources ?? []
    const replacing = !append && existing.length && (reuse || existing.length > 1 || existing[0].id !== asset.id)
    const incompatible = !!draft.preset && (intent === 'animate' || intent === 'variation') &&
      draft.preset.definition.kind !== (intent === 'animate' ? 'video' : 'image')
    const hasCharacters = !!draft.cast?.length || !!draft.novelaiCharacters?.cards.length || !!draft.novelaiVibe || !!draft.novelaiReference
    const nativeVariation = intent === 'variation' && settings.favorites.some(item => item.alias === draft.alias && item.provider === 'novelai')
    const switching = hasCharacters && (intent === 'animate' || intent === 'variation' && !nativeVariation)
    const park = switching || incompatible || reuse && Boolean(hasCharacters || draft.preset || existing.length || selectedMediaPrompt(draft) || draft.promptHistory?.length ||
      draft.enhancementGuidance || draft.direction || draft.sceneTarget || draft.explicitFraming)
    if (replacing || park) {
      if (!window.confirm(switching ? 'Move your current characters, preset and images to Other drafts? Only your prompt will follow this still.'
        : incompatible ? 'Move the current preset and references to Other drafts? Your prompt will stay with the new still.'
        : reuse ? 'Move your current work to Other drafts and start a draft from the saved prompt and settings?'
        : 'Replace your draft references with this still? Your prompt will stay.')) return
    }
    setBusy(true)
    setError('')
    try {
      const job = reuse ? await savedRequest(asset.id) : undefined
      const ids = reuse ? (asset.fromStudio ? [] : asset.sourceIds ?? []).slice(0, asset.baseSourceCount) : [asset.id]
      const sources: GenerationSource[] = append ? [...existing] : []
      for (const id of ids) {
        if (!mounted.current) return
        if (sources.some(item => item.id === id)) continue
        const original = await savedStill(id)
        if (!original) {
          if (reuse) continue
          throw new Error('This still is no longer available. Return to Gallery and choose another.')
        }
        sources.push(await selectedGallerySource(original, reuse ? undefined : displayName))
      }
      if (!mounted.current) return
      const current = latest.current
      if (current.draft !== draft) throw new Error('Your draft changed. Try this action again.')
      const kind = reuse ? asset.kind ?? 'image' : append ? outputKind(draft) : intent === 'animate' ? 'video' : 'image'
      // Reuse is a fresh draft. The grid has no scene destination. Only an
      // explicit Storyboard action may attach its own scene and draft.
      const base = reuse ? { preset: asset.fromStudio ? undefined : asset.preset, prompt: editablePrompt(asset), alias: '', size: '1024x1024' } : draft
      let next = changeInputs(incompatible || switching ? { ...base, novelaiCharacters: undefined, novelaiVibe: undefined, novelaiReference: undefined,
        cast: undefined, studioSubject: undefined, preset: undefined, count: undefined, sceneTarget: undefined, sceneContext: undefined } : base, current.settings, kind, sources)
      if (nativeVariation && !selectedMediaPrompt(next).trim() && !next.preset && asset.prompt) {
        next.prompt = editablePrompt(asset)
      }
      const models = compatibleModels(current.settings, next.task!)
      if (append && sources.length > 1 && models.some(item => item.alias === next.alias && item.provider === 'novelai')) {
        throw new Error('NovelAI accepts one base image. Use Replace in Create.')
      }
      if (append && models.length && !models.some(model => (model.maxSourceImages ?? 0) >= sources.length)) {
        throw new Error(`Available models accept up to ${Math.max(...models.map(model => model.maxSourceImages ?? 0))} references. Remove one first.`)
      }
      if (reuse) {
        const original = models.find(model => model.alias === asset.modelAlias && model.id === asset.model && model.provider === asset.provider)
        const notices = ['Review settings before generating. Current profile defaults apply.']
        const expected = asset.baseSourceCount ?? (asset.task?.startsWith('image-') ? 1 : 0)
        if (asset.fromStudio) notices.push('Choose characters and references again to use their current appearance.')
        else if (Math.max(expected, ids.length) > sources.length) notices.push('Some original references are unavailable.')
        if (!original) notices.push('The original model is unavailable.')
        const recorded = job?.video
        const size = asset.requestedSize ?? job?.size.value
        if (original) {
          next = withModel({ ...next, size: size ?? original.defaultSize, resolution: recorded?.resolution,
            aspectRatio: recorded?.aspectRatio, duration: recorded?.duration }, original)
          if (size !== next.size || (recorded && (recorded.duration !== next.duration || recorded.resolution !== next.resolution || recorded.aspectRatio !== next.aspectRatio))) {
            notices.push('Some saved options are unavailable.')
          }
        }
        if (kind === 'video' && !recorded) notices.push('Video options were not recorded.')
        next.reuseNotice = notices.join(' ')
      } else next.reuseNotice = undefined
      next.derive = (intent === 'variation' || intent === 'animate') && asset.bookId === bookId
        ? { action: intent, parent: asset.id } : undefined
      current.onUse(next, park)
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : 'Could not load this source. Try another still.')
    } finally { if (mounted.current) setBusy(false) }
  }
  const disabled = busy || settings.loading
  const still = asset.kind !== 'video'
  return <>
    {secondary ? <>
      {still && <Button disabled={disabled} leadingIcon={<Images />} onClick={() => void prepare('add')}>Add as reference</Button>}
      {asset.provider !== 'novelai' && !asset.entryId && asset.prompt && <Button disabled={disabled} leadingIcon={<RotateCcw />} onClick={() => void prepare('reuse')}>Reuse prompt and settings</Button>}
    </> : still && <>
      <Button disabled={disabled} leadingIcon={<CopyPlus />} onClick={() => void prepare('variation')}>Make variation</Button>
      <Button disabled={disabled} variant="primary" leadingIcon={<Clapperboard />} onClick={() => void prepare('animate')}>Animate</Button>
    </>}
    {error && <p role="alert">{error}</p>}
  </>
}
