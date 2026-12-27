import NovelAiBilling, { useNovelAiBilling } from './NovelAiBilling'
import Button, { IconButton } from '../../shared/ui/Button'
import MediaPromptEditor from './MediaPromptEditor'
import { resolveEnhancementPreset } from './enhancement-presets'
import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Image, Type, Video, X } from 'lucide-react'
import SearchableSelect from '../../shared/ui/SearchableSelect'
import Select from '../../shared/ui/Select'
import Tabs from '../../shared/ui/Tabs'
import { generationTaskNames, imageRatio, imageProviderNames } from './image-settings'
import { useImageSettings, useImageUrl } from './image-hooks'
import { sourceFromBlob, sourceFromGallery } from './generation-source'
import GalleryPicker from './GalleryPicker'
import { generationTask, modelTasks, type FavoriteImageModel, type GalleryImage, type GenerationSource, type GenerationTask } from './image-generation-types'
export type { MediaGenerationDraft as ImageDraft } from './image-generation-types'
import type { MediaGenerationDraft as ImageDraft } from './image-generation-types'
export function ImageModelPicker({ models, value, onChange, disabled = false }: { models: FavoriteImageModel[]; value: string; onChange: (model: FavoriteImageModel) => void; disabled?: boolean }) {
  return <SearchableSelect
    label="Model"
    value={value}
    disabled={disabled}
    placeholder="Choose model"
    searchPlaceholder="Search favorites"
    emptyText={models.length ? 'No favorite models match that search.' : 'Add a compatible favorite model in global Settings → AI → Media.'}
    options={models.map(model => ({ value: model.alias, title: model.alias, subtitle: `${imageProviderNames[model.provider]} · ${model.name}` }))}
    onChange={alias => { const model = models.find(candidate => candidate.alias === alias); if (model) onChange(model) }}
  />
}
function SourcePreview({ source, onRemove }: { source: GenerationSource; onRemove: () => void }) {
  const url = useImageUrl(source.data)
  return <li>{url && <img src={url} alt="" />}<span>{source.name || 'Source image'}</span><IconButton type="button" onClick={onRemove} aria-label={`Remove ${source.name || 'source image'}`}><X size={16} /></IconButton></li>
}
export default function ImageGenerationControls({ value, onChange, disabled = false, galleryBookId, bookId, novelAiOnly, review }: { novelAiOnly?: boolean; review?: ReturnType<typeof useNovelAiBilling>; bookId?: string; value: ImageDraft; onChange: (value: ImageDraft) => void; disabled?: boolean; galleryBookId?: string }) {
  const settings = useImageSettings(bookId)
  const [galleryRevision, setGalleryRevision] = useState<number | null>(null)
  const [readingGallery, setReadingGallery] = useState(false)
  const [sourceError, setSourceError] = useState('')
  const task = generationTask(value)
  const compatible = settings.favorites.filter((model) => (!novelAiOnly || model.provider === 'novelai') && (model.provider !== 'novelai' || task === 'text-to-image') && modelTasks(model).includes(task))
  const favorite = compatible.find((model) => model.alias === value.alias)
  const localBilling = useNovelAiBilling(review ? undefined : favorite, value.size, true, value.novelaiSampling)
  const billing = review ?? localBilling
  const needsSource = task === 'image-to-image' || task === 'image-to-video'
  const isVideo = task.endsWith('video')
  const sources = value.sources ?? []
  const latest = useRef({ value, onChange, favorite, disabled })
  latest.current = { value, onChange, favorite, disabled }
  const remaining = Math.max(0, (favorite?.maxSourceImages ?? 0) - sources.length)
  const scope = `${bookId ?? ''}:${task}:${value.alias}`
  const sourceEpoch = useRef({ scope, revision: 0 })
  if (sourceEpoch.current.scope !== scope) sourceEpoch.current = { scope, revision: sourceEpoch.current.revision + 1 }
  const galleryOpen = galleryRevision === sourceEpoch.current.revision
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; sourceEpoch.current.revision += 1 } }, [])
  const appendSources = (added: GenerationSource[], revision: number) => {
    const current = latest.current
    if (!mounted.current || current.disabled || sourceEpoch.current.revision !== revision) return
    const existing = current.value.sources ?? []
    const max = current.favorite?.maxSourceImages ?? 0
    const nextSources = [...existing, ...added.filter(source => !existing.some(item => item.id === source.id))].slice(0, max)
    if (nextSources.length === existing.length) return
    const next = { ...current.value, sources: nextSources }
    // Reserve immediately: two decodes can finish before React renders their update.
    latest.current = { ...current, value: next }
    current.onChange(next)
  }
  const selectTask = (nextTask: GenerationTask) => {
    const nextAlias = settings.defaultAliases?.[nextTask] ?? settings.defaultAlias
    const nextModel = settings.favorites.find((model) => model.alias === nextAlias && (model.provider !== 'novelai' || nextTask === 'text-to-image') && modelTasks(model).includes(nextTask))
    onChange({ ...value, task: nextTask, novelaiSampling: undefined, alias: nextModel?.alias ?? '', size: nextModel?.defaultSize ?? value.size, sources: nextTask.startsWith('image-to-') ? sources.slice(0, nextModel?.maxSourceImages ?? 1) : [], resolution: nextModel?.videoResolutions?.[0], duration: nextModel?.videoDurations?.[0] ?? 5, aspectRatio: nextModel?.aspectRatios?.[0] })
  }
  const chooseModel = (model: FavoriteImageModel) => onChange({ ...value, alias: model.alias, novelaiSampling: model.alias === value.alias ? value.novelaiSampling : undefined, size: model.enabledSizes.includes(value.size) ? value.size : model.defaultSize, sources: sources.slice(0, model.maxSourceImages ?? 0), resolution: model.videoResolutions?.includes(value.resolution ?? '') ? value.resolution : model.videoResolutions?.[0], duration: model.videoDurations?.includes(value.duration ?? -1) ? value.duration : model.videoDurations?.[0] ?? value.duration, aspectRatio: model.aspectRatios?.includes(value.aspectRatio ?? '') ? value.aspectRatio : model.aspectRatios?.[0] })
  const upload = async (files: FileList | null) => {
    if (!files) return
    const revision = sourceEpoch.current.revision
    setSourceError('')
    try {
      const added: GenerationSource[] = []
      for (const file of Array.from(files).slice(0, Math.max(0, (favorite?.maxSourceImages ?? 0) - sources.length))) {
        if (file.size > 20 * 1024 * 1024) throw new Error(`${file.name} exceeds the 20 MB source-image limit.`)
        added.push(await sourceFromBlob(file, `upload:${crypto.randomUUID()}`, file.name))
      }
      appendSources(added, revision)
    } catch (reason) { if (mounted.current && sourceEpoch.current.revision === revision) setSourceError(reason instanceof Error ? reason.message : 'Could not read that source image.') }
  }
  const addGalleryImages = async (assets: GalleryImage[]) => {
    const revision = sourceEpoch.current.revision
    setReadingGallery(true)
    setSourceError('')
    try {
      const added: GenerationSource[] = []
      for (const asset of assets) {
        if (!mounted.current || sourceEpoch.current.revision !== revision) return
        added.push(await sourceFromGallery(asset))
      }
      if (!mounted.current || sourceEpoch.current.revision !== revision) return
      const { value: current, favorite: model } = latest.current
      const combinedIds = new Set([...(current.sources ?? []), ...added].map(source => source.id))
      if (combinedIds.size > (model?.maxSourceImages ?? 0)) throw new Error('The draft has fewer source slots available now. Adjust your selection and try again.')
      appendSources(added, revision)
      setGalleryRevision(null)
    } catch (reason) {
      if (mounted.current && sourceEpoch.current.revision === revision) setSourceError(reason instanceof Error ? reason.message : 'Could not read the selected images.')
    } finally {
      if (mounted.current) setReadingGallery(false)
    }
  }
  return <fieldset className="image-generation-controls" disabled={disabled}>
    {!novelAiOnly && <Tabs label="Generation type" value={task} items={(Object.keys(generationTaskNames) as GenerationTask[]).map(option => ({
      value: option,
      label: generationTaskNames[option],
      icon: <span className="image-generation-task-icon" aria-hidden="true" title={generationTaskNames[option]}>
        {option.startsWith('text-to-') ? <Type size={18} /> : <Image size={18} />}
        <ArrowRight size={14} />
        {option.endsWith('video') ? <Video size={18} /> : <Image size={18} />}
      </span>,
    }))} onChange={selectTask} className="image-generation-task-control" />}
    <MediaPromptEditor preset={resolveEnhancementPreset(favorite, settings.enhancementPresets, task)} key={bookId ?? 'global'} value={value} onChange={onChange} bookId={bookId} capability={favorite ? `${favorite.name}: ${favorite.description ?? ''}. Tasks: ${modelTasks(favorite).join(', ')}.` : 'No media model selected'} />
    <div className="image-generation-pickers">
      <ImageModelPicker value={value.alias} models={compatible} onChange={chooseModel} disabled={disabled} />
      {!isVideo && <Select label="Size" value={value.size} disabled={disabled} onChange={event => onChange({ ...value, size: event.target.value })}>
        {!favorite?.enabledSizes.includes(value.size) && <option value={value.size} disabled>{value.size || 'Choose size'} — unavailable</option>}
        {favorite?.sizes.filter(size => favorite.enabledSizes.includes(size.value)).map(size => <option key={size.value} value={size.value}>{size.kind ? size.value : `${imageRatio(size, favorite)} · ${size.width} × ${size.height}`}</option>)}
      </Select>}
      {isVideo && <>
        <Select label="Resolution" value={value.resolution ?? favorite?.videoResolutions?.[0] ?? ''} disabled={disabled} onChange={event => onChange({ ...value, resolution: event.target.value })}>{(favorite?.videoResolutions ?? []).map(resolution => <option key={resolution} value={resolution}>{resolution}</option>)}</Select>
        <Select label="Duration" value={value.duration ?? favorite?.videoDurations?.[0] ?? 5} disabled={disabled} onChange={event => onChange({ ...value, duration: Number(event.target.value) })}>{(favorite?.videoDurations?.length ? favorite.videoDurations : [5]).map(duration => <option key={duration} value={duration}>{duration} seconds</option>)}</Select>
        <Select label="Aspect ratio" value={value.aspectRatio ?? favorite?.aspectRatios?.[0] ?? '16:9'} disabled={disabled} onChange={event => onChange({ ...value, aspectRatio: event.target.value })}>{(favorite?.aspectRatios ?? ['16:9']).map(ratio => <option key={ratio} value={ratio}>{ratio}</option>)}</Select>
      </>}
    </div>
    {needsSource && <section className="image-source-picker" aria-labelledby="image-source-heading">
      <h3 id="image-source-heading">Source {favorite?.maxSourceImages === 1 ? 'image' : 'images'}</h3>
      <p className="image-help">Source images are copied into the queued request and uploaded to {favorite ? imageProviderNames[favorite.provider] : 'the selected provider'} only after you press Generate.</p>
      <div className="image-actions">
        <Button disabled={!remaining || readingGallery} onClick={() => { setSourceError(''); setGalleryRevision(sourceEpoch.current.revision) }}>Choose from gallery</Button>
        <label className="image-source-upload">Upload image<input type="file" accept="image/png,image/jpeg,image/webp" disabled={!remaining} multiple={remaining > 1} onChange={event => { void upload(event.target.files); event.target.value = '' }} /></label>
      </div>
      {!favorite && compatible.length > 0 && <p className="image-help">Choose a model to add source images.</p>}
      {favorite && !favorite.maxSourceImages && <p className="image-help">Update this favorite’s capabilities in Settings to enable source images.</p>}
      {galleryOpen && !disabled && <GalleryPicker key={scope} bookId={galleryBookId} capacity={remaining} busy={readingGallery} error={sourceError}
        attachedIds={sources.map(source => source.id)} confirmLabel="Add to sources"
        onClose={() => { if (!readingGallery) setGalleryRevision(null) }} onConfirm={assets => { void addGalleryImages(assets) }} />}
      {sourceError && !galleryOpen && <p role="alert">{sourceError}</p>}
      <ol className="image-source-list">{sources.map(source => <SourcePreview key={source.id} source={source} onRemove={() => onChange({ ...value, sources: sources.filter(item => item.id !== source.id) })} />)}</ol>
      <small>{sources.length} / {favorite?.maxSourceImages ?? 0} selected</small>
    </section>}
    {billing ? <NovelAiBilling billing={billing} onSamplingChange={novelaiSampling => onChange({ ...value, novelaiSampling })} /> : favorite && <p className="image-model-summary"><strong>{favorite.name}</strong><span>{imageProviderNames[favorite.provider]}{favorite.cost != null ? ` · estimated $${favorite.cost.toFixed(4)} per output` : ' · Cost unavailable'}</span></p>}
    {settings.error && <p role="alert">{settings.error}</p>}
    {!settings.loading && value.alias && !favorite && <p role="alert">The selected model “{value.alias}” is unavailable for this task in the current media profiles. Choose a model explicitly or edit the profile in global Settings.</p>}
    {!settings.loading && !compatible.length && <p className="image-help">Add a favorite model supporting {generationTaskNames[task].toLowerCase()} in global Settings → AI → Media → {isVideo ? 'Video' : 'Images'}.</p>}
  </fieldset>
}
