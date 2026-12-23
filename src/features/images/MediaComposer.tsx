import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, Image, Images, SlidersHorizontal, Upload, Video, X } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import SegmentedControl from '../../shared/ui/SegmentedControl'
import Select from '../../shared/ui/Select'
import GalleryPicker from './GalleryPicker'
import IllustrationModal from './IllustrationModal'
import { ImageModelPicker } from './ImageGenerationControls'
import MediaPromptEditor from './MediaPromptEditor'
import { sourceFromBlob, sourceFromGallery } from './generation-source'
import { outputKind, type FavoriteImageModel, type GalleryImage, type GenerationSource, type MediaKind } from './image-generation-types'
import { useImageSettings, useImageUrl } from './image-hooks'
import { imageProviderNames, imageRatio } from './image-settings'
import { enqueueImageJob } from './image-store'
import { changeInputs, compatibleModels, resolveDraft, taskFor, videoChoices, withModel, type StandaloneDraft } from './media-composer'
import './media-composer.css'

const hints = {
  'text-to-image': 'Describe the image…', 'text-to-video': 'Describe the scene and movement…',
  'image-to-image': 'What should change?', 'image-to-video': 'What should move?',
}
type Props = {
  bookId?: string
  bookTitle?: string
  draft: StandaloneDraft
  onChange: (draft: StandaloneDraft) => void
  onSettings?: (kind: MediaKind) => void
  children?: ReactNode
}

function Reference({ source, index, count, move, remove }: {
  source: GenerationSource; index: number; count: number; move: (by: number) => void; remove: () => void
}) {
  const url = useImageUrl(source.data)
  const name = source.name || 'Reference ' + (index + 1)
  return <li>
    {url && <img alt={name} src={url} />}
    <b>{index + 1}</b>
    <span title={name}>{name}</span>
    <IconButton aria-label={`Remove ${name}`} onClick={remove}><X /></IconButton>
    {count > 1 && <div>
      <IconButton aria-label={`Move reference ${index + 1} earlier`} disabled={!index} onClick={() => move(-1)}><ArrowLeft /></IconButton>
      <IconButton aria-label={`Move reference ${index + 1} later`} disabled={index + 1 === count} onClick={() => move(1)}><ArrowRight /></IconButton>
    </div>}
  </li>
}

function Outputs({ model, draft, change }: {
  model: FavoriteImageModel; draft: StandaloneDraft; change: (draft: StandaloneDraft) => void
}) {
  const { durations, formats, resolutions } = videoChoices(model, draft.size)
  const video = outputKind(draft) === 'video'
  const defaults = withModel(draft, model)
  const invalid = defaults.size !== draft.size || (video && (
    draft.duration != null && draft.duration !== defaults.duration ||
    draft.resolution && draft.resolution !== defaults.resolution ||
    draft.aspectRatio && draft.aspectRatio !== defaults.aspectRatio))
  return <>
    {invalid && <div role="alert">This profile no longer supports your saved options.
      <Button onClick={() => change(defaults)}>Use compatible options</Button>
    </div>}
    {!video && <Select label="Size" value={draft.size} onChange={event => change({ ...draft, size: event.target.value })}>
      {!model.enabledSizes.includes(draft.size) && <option disabled value={draft.size}>{draft.size} unavailable</option>}
      {model.sizes.filter(size => model.enabledSizes.includes(size.value)).map(size =>
        <option key={size.value} value={size.value}>{size.kind ? size.value : `${imageRatio(size, model)} · ${size.width} × ${size.height}`}</option>)}
    </Select>}
    {video && <>
      <Select label="Duration" value={defaults.duration} onChange={event => change({ ...draft, duration: Number(event.target.value) })}>
        {durations.map(n => <option key={n} value={n}>{n} seconds</option>)}
      </Select>
      {formats.length > 0 && <Select label="Aspect ratio" value={defaults.aspectRatio} onChange={event => change({ ...draft, aspectRatio: event.target.value })}>
        {formats.map(ratio => <option key={ratio}>{ratio}</option>)}
      </Select>}
      {resolutions.length > 0 && <Select label="Resolution" value={defaults.resolution} onChange={event => change({ ...draft, resolution: event.target.value })}>
        {resolutions.map(value => <option key={value}>{value}</option>)}
      </Select>}
    </>}
    <small>{[imageProviderNames[model.provider], model.name, model.quality, model.moderation && 'Moderation ' + model.moderation].filter(Boolean).join(' · ')}</small>
  </>
}

export default function MediaComposer({ bookId, bookTitle, draft, onChange, onSettings, children }: Props) {
  const settings = useImageSettings(bookId)
  const sources = draft.sources ?? []
  const kind = outputKind(draft)
  const task = taskFor(kind, sources)
  const models = compatibleModels(settings, task)
  const model = models.find(item => item.alias === draft.alias)
  const capacity = Math.max(0, Math.max(0, ...compatibleModels(settings, kind === 'image' ? 'image-to-image' : 'image-to-video')
    .map(item => item.maxSourceImages ?? 0)) - sources.length)
  const [sheet, setSheet] = useState<'options' | 'gallery'>()
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState(false)
  const lock = useRef(false)
  const mounted = useRef(false)
  const latest = useRef({ draft, settings, onChange })
  latest.current = { draft, settings, onChange }
  const upload = useRef<HTMLInputElement>(null)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => {
    if (!settings.loading && !settings.error && !draft.alias && models.length) onChange(changeInputs(draft, settings, kind, sources))
  }, [settings.loading, settings.favorites, draft.alias, task])
  useEffect(() => {
    if (!status) return
    const timer = window.setTimeout(() => setStatus(''), 3500)
    return () => window.clearTimeout(timer)
  }, [status])
  const change = (next: StandaloneDraft) => { setError(''); setStatus(''); onChange(next) }
  const replace = (next: GenerationSource[], output = kind) => change(changeInputs(draft, settings, output, next))
  const move = (index: number, by: number) => {
    const ordered = [...sources]
    ordered.splice(index + by, 0, ...ordered.splice(index, 1))
    change({ ...draft, sources: ordered, derive: ordered[0]?.id === draft.derive?.parent ? draft.derive : undefined })
  }
  async function add(items: (File | GalleryImage)[]) {
    if (lock.current || !items.length) return
    lock.current = true
    setReading(true)
    setError('')
    try {
      if (items.length > capacity) throw new Error(`Choose up to ${capacity} more references.`)
      const added: GenerationSource[] = []
      for (const item of items) {
        if (!mounted.current) return
        added.push('image' in item ? await sourceFromGallery(item) : await sourceFromBlob(item, 'upload:' + crypto.randomUUID(), item.name))
      }
      if (!mounted.current) return
      const { draft, settings, onChange } = latest.current
      const ordered = new Map((draft.sources ?? []).map(item => [item.id, item]))
      for (const source of added) if (!ordered.has(source.id)) ordered.set(source.id, source)
      onChange(changeInputs(draft, settings, outputKind(draft), [...ordered.values()]))
      setStatus('')
      setSheet(undefined)
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : 'Could not load these references.')
    } finally { lock.current = false; if (mounted.current) setReading(false) }
  }

  let spec: ReturnType<typeof resolveDraft> | undefined
  let reason = settings.error || (settings.loading ? 'Loading profiles…' : '')
  if (!reason) {
    try { spec = resolveDraft(draft, settings) }
    catch (e) { reason = e instanceof Error ? e.message : 'Check generation settings.' }
  }
  async function generate() {
    if (!spec || lock.current) return
    lock.current = true
    setBusy(true)
    setStatus('')
    setError('')
    try {
      await enqueueImageJob(spec, { bookId }, draft.derive)
      if (mounted.current) setStatus('Queued')
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : 'Could not queue this request.')
    } finally { lock.current = false; if (mounted.current) setBusy(false) }
  }
  const video = kind === 'video'
  const effective = model && withModel(draft, model)
  const summary = video && effective ? [effective.duration + ' s', effective.aspectRatio, effective.resolution].filter(Boolean).join(' · ') : draft.size.replace('x', ' × ')
  const setup = <Button size="large" disabled={!onSettings} onClick={() => { setSheet(undefined); onSettings?.(kind) }}>Set up {kind} models</Button>
  return <section className="media-create" aria-label="Create media">
    <div className="media-create-scroll">
      <fieldset disabled={busy || reading} className="media-fields">
        <SegmentedControl label="Output" fullWidth value={kind} onChange={next => replace(sources, next)}
          options={[{ value: 'image', label: 'Image', icon: <Image /> }, { value: 'video', label: 'Video', icon: <Video /> }]} />
        <div className="media-reference-tools">
          <strong>{video && sources.length === 1 ? 'First frame' : 'References'}</strong>
          <Button size="large" variant="ghost" leadingIcon={<Images />} aria-label="Choose from gallery" disabled={!capacity} onClick={() => { setError(''); setSheet('gallery') }}>Gallery</Button>
          <Button size="large" variant="ghost" leadingIcon={<Upload />} disabled={!capacity} onClick={() => upload.current?.click()}>Upload</Button>
          <input ref={upload} hidden aria-label="Upload references" type="file" accept="image/png,image/jpeg,image/webp" multiple={capacity > 1}
            onChange={event => { void add(Array.from(event.target.files ?? [])); event.target.value = '' }} />
        </div>
        {!!sources.length && <ol className="media-references" aria-label="Ordered references">
          {sources.map((source, index) => <Reference key={source.id} source={source} index={index} count={sources.length}
            move={by => move(index, by)} remove={() => replace(sources.filter(item => item !== source))} />)}
        </ol>}
        {!capacity && !sources.length && !settings.loading && <small>Add a {kind} model that accepts references to use Gallery or Upload.</small>}
        {draft.derive && <div className="media-derive"><small>{draft.derive.action === 'animate' ? 'Animation of' : 'Variation of'} reference 1</small>
          <Button variant="ghost" onClick={() => change({ ...draft, derive: undefined })}>Make independent</Button>
        </div>}
        {draft.reuseNotice && <small role="status">{draft.reuseNotice}</small>}
        <MediaPromptEditor value={draft} bookId={bookId} onChange={change} placeholder={hints[task]}
          capability={model ? `${model.name}: ${model.description ?? ''}. Tasks: ${model.tasks?.join(', ') ?? task}.` : 'No media model selected'} />
        <Button className="media-model-button" size="large" leadingIcon={<SlidersHorizontal />} aria-label="Model and output settings" onClick={() => setSheet('options')}>
          <strong>{model?.alias || 'Choose model'}</strong>{model && <small>{summary}</small>}
        </Button>
        {(!models.length || settings.error || (!capacity && !sources.length)) && !settings.loading && setup}
      </fieldset>
      {children}
    </div>
    <div className="media-submit">
      {error && !sheet && <p role="alert">{error}</p>}
      <span className="image-queue-status" role="status">{reading ? 'Reading references…' : reason || status}</span>
      <div><span>{bookTitle || 'Library'}</span><span>{model?.cost != null ? 'Est. $' + model.cost.toFixed(4) : 'Cost unavailable'}</span></div>
      <Button variant="primary" size="large" className="image-primary-action" disabled={!spec || reading} loading={busy} onClick={() => void generate()}>Generate {kind}</Button>
    </div>
    {sheet === 'gallery' && <GalleryPicker capacity={capacity} attachedIds={sources.map(source => source.id)} busy={reading} error={error}
      confirmLabel="Add to sources" onConfirm={items => void add(items)} onClose={() => { if (!reading) setSheet(undefined) }} />}
    {sheet === 'options' && <IllustrationModal title="Model and output" onClose={() => setSheet(undefined)}
      footer={<>{setup}<Button variant="primary" onClick={() => setSheet(undefined)}>Done</Button></>}>
      <div className="media-options">
        <ImageModelPicker models={models} value={draft.alias} onChange={item => {
          const next = withModel(draft, item)
          if (model && (next.size !== draft.size || next.duration !== draft.duration || next.resolution !== draft.resolution || next.aspectRatio !== draft.aspectRatio)
            && !window.confirm('Some output options will change to match this model. Keep the references and use compatible settings?')) return
          change(next)
        }} />
        {model && <Outputs model={model} draft={draft} change={change} />}
        {reason && <small>{reason}</small>}
      </div>
    </IllustrationModal>}
  </section>
}
