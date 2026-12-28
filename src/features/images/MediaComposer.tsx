import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, BookOpen, ChevronRight, Image, Images, SlidersHorizontal, Upload, Video, X } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import SegmentedControl from '../../shared/ui/SegmentedControl'
import Select from '../../shared/ui/Select'
import { CastControls, useCast } from '../studio/CastControls'
import { castText } from '../studio/studio-service'
import CodexPicker from './CodexPicker'
import { codexSource, type CodexStill } from './codex-media'
import GalleryPicker from './GalleryPicker'
import IllustrationModal from './IllustrationModal'
import { ImageModelPicker } from './ImageGenerationControls'
import MediaPromptEditor from './MediaPromptEditor'
import { resolveEnhancementPreset } from './enhancement-presets'
import { sourceFromBlob, selectedGallerySource } from './generation-source'
import { outputKind, type FavoriteImageModel, type GalleryImage, type GenerationSource, type MediaKind } from './image-generation-types'
import { useImageQuery, useImageSettings, useImageUrl } from './image-hooks'
import { imageProviderNames, imageRatio } from './image-settings'
import { enqueueImageJob } from './image-store'
import { changeInputs, compatibleModels, videoChoices, withModel, type StandaloneDraft } from './media-composer'
import type { CodexEntryEntity } from '../../data/persistence'
import { loadBookCatalog } from './scene-media'
import { composeRequest, directionSources, pictureInputs, presentation, requestStyle, styleStills, withNovelAiPicture, type NovelAiPicture } from './art-direction'
import { sceneSuggestions, selectedContext } from './scene-composer'
import BookArtDirection, { StyleActions } from './BookArtDirection'
import { SceneContext } from './SceneContext'
import { seedFor, seedLimit, type Approval } from './media-batch'
import MediaPresets from './MediaPresets'
import NovelAiBase, { BasePreview, usePreparedBase } from './NovelAiBase'
import { baseSignature, defaultVariation } from './novelai-base'
import { inspectStill } from './novelai-fit'
import NovelAiVibe, { useVibe } from './NovelAiVibe'
import NovelAiReference, { ReferencePreview, useReferenceIssue } from './NovelAiReference'
import { referenceSignature } from './novelai-reference'
import NovelAiBilling, { ReferenceCost, NovelAiSamplingFields, useNovelAiBilling } from './NovelAiBilling'
import NovelAiCharacters from './NovelAiCharacters'
import RequestPreview, { type ReviewPicture } from './RequestPreview'
import { PromptLength } from './NovelAiReview'
import { editedBoundaries } from './prompt-boundaries'
import { selectedMediaPrompt } from './media-prompt'
import './media-context.css'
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
  draftSwitcher?: ReactNode
  children?: ReactNode
  onQueued?: (draft: StandaloneDraft) => void
}

function Reference({ source, index, count, move, remove, replace, hidden }: {
  hidden?: boolean
  source: GenerationSource; index: number; count: number; move: (by: number) => void; remove: () => void; replace?: () => void
}) {
  const url = useImageUrl(hidden ? undefined : source.data)
  const name = hidden ? 'Review reference ' + (index + 1) : source.name || 'Reference ' + (index + 1)
  return <li>
    {url && <img alt={name} src={url} />}
    <b>{index + 1}</b>
    <span title={name}>{name}</span>
    <IconButton aria-label={`Remove ${name}`} onClick={remove}><X /></IconButton>
    <small>{source.codex ? 'Codex' : source.id.startsWith('upload:') ? 'Upload' : 'Gallery'}</small>
    <div>
      {count > 1 && <IconButton aria-label={`Move reference ${index + 1} earlier`} disabled={!index} onClick={() => move(-1)}><ArrowLeft /></IconButton>}
      {replace && <Button variant="ghost" aria-label={'Replace ' + name} onClick={replace}>Replace</Button>}
      {count > 1 && <IconButton aria-label={`Move reference ${index + 1} later`} disabled={index + 1 === count} onClick={() => move(1)}><ArrowRight /></IconButton>}
    </div>
  </li>
}

function Outputs({ model, draft, change }: {
  model: FavoriteImageModel; draft: StandaloneDraft; change: (draft: StandaloneDraft) => void
}) {
  const { durations, formats, resolutions } = videoChoices(model, draft.size)
  const video = outputKind(draft) === 'video'
  const defaults = withModel(draft, model)
  const maxSeed = model.provider === 'nanogpt' && !model.supportsSeed ? undefined : seedLimit(model.provider, model.id, video)
  const seed = draft.seedOverride === undefined ? model.leonardoOptions?.seed ?? draft.seed : draft.seedOverride
  const invalid = !model.enabledSizes.includes(draft.size) || (video && (
    draft.duration != null && draft.duration !== defaults.duration ||
    draft.resolution && draft.resolution !== defaults.resolution ||
    draft.aspectRatio && draft.aspectRatio !== defaults.aspectRatio))
  return <>
    {invalid && <div role="alert">This profile no longer supports your saved options.
      {!draft.recipe && <Button onClick={() => change(defaults)}>Use compatible options</Button>}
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
    {model.provider === 'novelai' && <label className="preset-fields">Negative prompt (optional)
      <textarea rows={3} value={draft.novelaiNegativePrompt ?? ''} placeholder="text, watermark, blurry"
        onChange={event => change({ ...draft, novelaiNegativePrompt: event.target.value })} />
      <small>Describe what to leave out of the image.</small>
    </label>}
    {maxSeed !== undefined && <label className="preset-fields">Seed (optional)
      <input type="number" step={1} min={0} max={maxSeed} placeholder="Random" value={seed ?? ''}
        onChange={event => change({ ...draft, seedOverride: event.target.value === '' ? null : Number(event.target.value) })} />
      <small>Leave blank for random results. A fixed seed may help repeat a result. Each alternative uses the next seed.</small>
    </label>}
    {draft.recipe && <div className="nai-actions">
      {draft.recipe.seed !== undefined && <Button disabled={seed === draft.recipe.seed}
        onClick={() => change({ ...draft, seedOverride: draft.recipe?.seed })}>Original seed · {draft.recipe.seed}</Button>}
      <Button disabled={seed == null} onClick={() => change({ ...draft, seedOverride: null })}>Random seed</Button>
    </div>}
    <small>{[imageProviderNames[model.provider], model.name, model.quality, model.moderation && 'Moderation ' + model.moderation].filter(Boolean).join(' · ')}</small>
  </>
}

export default function MediaComposer({ bookId, bookTitle, draft, onChange, onSettings, onQueued, draftSwitcher, children }: Props) {
  const settings = useImageSettings(bookId)
  const characters = useCast(bookId, draft)
  const sources = draft.sources ?? []
  const kind = outputKind(draft)
  const video = kind === 'video'
  const catalog = useImageQuery(async () => bookId ? loadBookCatalog(bookId) : undefined, [bookId], undefined, true)
  const { direction, original, textOnly, skipped } = requestStyle(draft, catalog.data?.artDirection)
  const skipStyleImages = video && !!draft.cast?.length
  const styleIds = skipStyleImages ? [] : direction?.stills ?? []
  // Still show excluded, available thumbnails locally. Preview loading or
  // missing artwork must never block a text-only or skipped request.
  const reviewIds = original?.stills ?? []
  const styleKey = JSON.stringify([bookId, reviewIds])
  const stills = useImageQuery(async () => ({ key: styleKey,
    rows: bookId && reviewIds.length ? await styleStills(bookId, reviewIds) : [] }), [styleKey], undefined, true)
  const styleRows = stills.data?.key === styleKey ? stills.data.rows : []
  const extra = styleIds.length ? directionSources(styleRows, sources) : []
  const { model, models, resolved, problem } = presentation(draft, settings, extra, direction?.ratio)
  const variation = draft.novelaiVariation ?? defaultVariation
  const nativeModel = model?.provider === 'novelai' ? model.id : draft.recipe?.model
  const native = !!nativeModel
  const inputs = pictureInputs(draft)
  const conflict = inputs.length > 1
  const requiresBase = draft.preset?.definition.reference === 'required'
  const { novelaiReference, novelaiVibe } = draft
  const baseMode = native && resolved.task === 'image-to-image' && (!!sources.length || draft.task === 'image-to-image')
  const baseState = usePreparedBase(bookId, nativeModel, resolved.size, baseMode && sources.length === 1 ? sources[0] : undefined)
  const billing = useNovelAiBilling(model, resolved.size, false, resolved.novelaiSampling, resolved.novelaiReference,
    baseMode ? variation : undefined)
  const fallback = billing?.canSwitch && models.find(item =>
    item.provider === 'novelai' && item.id === model?.id.replace('-5-', '-4-5-'))
  const vibeStatus = useVibe(bookId, nativeModel, draft.novelaiVibe, billing?.fingerprint)
  const referenceIssue = useReferenceIssue(bookId, nativeModel, draft)
  const styleConflict = native && !!(styleIds.length || direction?.missing)
  const task = resolved.task!
  const enhancementTask = native ? 'text-to-image' : task
  const target = draft.sceneTarget
  const selection = draft.sceneContext?.selection
  const sceneKey = JSON.stringify([bookId, target, selection])
  const scene = useImageQuery(async () => bookId && target
    ? { key: sceneKey, info: await sceneSuggestions(bookId, target, selection) } : undefined,
    [sceneKey], undefined, true)
  const info = scene.data?.key === sceneKey ? scene.data.info : undefined
  const suggested = info?.items.map(item => item.id) ?? []
  const [entry, setEntry] = useState<CodexEntryEntity>()
  const [replacement, setReplacement] = useState<number>()
  const referenceModels = compatibleModels(settings, kind === 'image' ? 'image-to-image' : 'image-to-video')
  const limit = referenceModels.find(item => item.alias === resolved.alias)?.maxSourceImages
    ?? Math.max(0, ...referenceModels.map(item => item.maxSourceImages ?? 0))
  const capacity = replacement !== undefined ? 1 : native ? Math.max(0, 1 - sources.length) : Math.max(0, limit - resolved.sources.length)
  const [sheet, setSheet] = useState<'options' | 'gallery' | 'codex' | 'replace' | 'providers'>()
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  // Fast local commits can finish between two taps of the same gesture.
  // Leave editing available and hold only Generate after a successful save.
  const [justQueued, setJustQueued] = useState(false)
  useEffect(() => {
    if (!justQueued) return
    const timer = window.setTimeout(() => setJustQueued(false), 800)
    return () => window.clearTimeout(timer)
  }, [justQueued])
  const [reading, setReading] = useState(false)
  const lock = useRef(false)
  const mounted = useRef(false)
  const context = { draft, settings, onChange, bookId, nativeModel, size: resolved.size }
  const latest = useRef(context)
  latest.current = context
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
  const change = (next: StandaloneDraft) => {
    if (kind !== outputKind(next) && (next.sources?.length || styleIds.length)) {
      const provider = settings.favorites.find(item => item.alias === next.alias)?.provider
      if (provider && provider !== model?.provider && provider !== 'novelai' &&
          !window.confirm('Switch to ' + imageProviderNames[provider] + ' with these references? Check Final prompt before generating.')) return
    }
    setError('')
    setStatus('')
    onChange(next)
  }
  const selectPicture = (picture?: NovelAiPicture) => change(withNovelAiPicture(draft, settings, picture))
  function beforePick(next: typeof inputs[number]) {
    const current = inputs[0]
    return !current || current === next || window.confirm(
      'Switch from ' + current + ' to ' + next + '? Your current picture stays until the new one is ready. Your prompts will stay the same.')
  }
  function pickBase(row?: CodexEntryEntity) {
    if (native && (conflict || !beforePick('Base image'))) return
    setError('')
    setEntry(row)
    setReplacement(undefined)
    setSheet(row ? 'codex' : 'replace')
  }
  const replace = (next: GenerationSource[], output = kind) => change(changeInputs(draft, settings, output, next))
  const replaceAt = (index: number) => { setError(''); setReplacement(index); setSheet('replace') }
  const move = (index: number, by: number) => {
    const ordered = [...sources]
    ordered.splice(index + by, 0, ...ordered.splice(index, 1))
    change({ ...draft, sources: ordered, derive: ordered[0]?.id === draft.derive?.parent ? draft.derive : undefined })
  }
  const attached = [...sources.filter((_, i) => i !== replacement).map(source => source.id), ...styleIds]
  useEffect(() => {
    if (native && (sheet === 'replace' || sheet === 'codex' || sheet === 'gallery')) {
      setSheet(undefined)
      setReplacement(undefined)
    }
  }, [draft, bookId, nativeModel])
  const closePicker = () => { if (!reading) { setReplacement(undefined); setSheet(undefined); setError('') } }
  async function add(items: (File | (GalleryImage & { displayName?: string }) | CodexStill)[]) {
    if (lock.current || !items.length) return
    lock.current = true
    setReading(true)
    setError('')
    try {
      if (items.length > capacity) throw new Error(`Choose up to ${capacity} more references.`)
      const added: GenerationSource[] = []
      for (const item of items) {
        if (!mounted.current) return
        if ('owner' in item) added.push(await codexSource(item))
        else if ('image' in item) added.push(await selectedGallerySource(item, item.displayName))
        else {
          // Reject animated and oversized uploads before the generic bitmap decode.
          if (native) await inspectStill(item)
          added.push(await sourceFromBlob(item, 'upload:' + crypto.randomUUID(), item.name))
        }
      }
      if (!mounted.current) return
      const commitPreview = native ? await baseState.prepare(added[0]) : undefined
      const current = latest.current
      if (!mounted.current) return
      if (current.nativeModel !== nativeModel || current.bookId !== bookId ||
          (native ? current.draft !== draft || current.size !== resolved.size : current.draft.sources !== draft.sources)) {
        throw new Error('The draft changed. Choose your images again.')
      }
      if (commitPreview) {
        commitPreview()
        current.onChange(withNovelAiPicture(draft, current.settings, { base: added[0] }))
      } else {
        const ordered = [...sources]
        if (replacement !== undefined) ordered.splice(replacement, 1, ...added)
        else ordered.push(...added)
        if (new Set(ordered.map(source => source.id)).size !== ordered.length) throw new Error('That image is already selected.')
        current.onChange(changeInputs(current.draft, current.settings, outputKind(current.draft), ordered))
      }
      setReplacement(undefined)
      setStatus('')
      setSheet(undefined)
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : 'Could not load these references.')
    } finally { lock.current = false; if (mounted.current) setReading(false) }
  }

  // A NovelAI base changes the picture, never the editable Studio description.
  const characterSources = native ? [] : resolved.sources
  let requestPreview: ReturnType<typeof composeRequest> | undefined
  let reason = settings.error || (settings.loading ? 'Loading profiles…' : '')
  if (bookId && draft.direction === undefined) reason ||= catalog.error || (!catalog.data ? 'Loading art direction…' : '')
  if (target) reason ||= scene.error || (!info ? 'Loading scene…' : '')
  if (styleIds.length) reason ||= stills.error || (!styleRows.length ? 'Loading style stills…' : '')
  if ((!skipStyleImages && direction?.missing) || (styleIds.length && styleRows.some(row => !row))) reason ||= 'A style still is missing. Edit art direction or skip this time.'
  if (styleConflict) reason ||= 'Choose Book style text only or skip the Book style to use NovelAI.'
  const basePrompt = native && requiresBase && !sources.length && !conflict ? 'Choose one base image' : ''
  reason ||= characters.error || basePrompt || problem || baseState.issue || referenceIssue
  if (!vibeStatus.valid) reason ||= vibeStatus.issue
  if (!reason) {
    try {
      const chosen = draft.sceneContext && { ...draft.sceneContext,
        included: draft.sceneContext.included?.filter(item => !draft.cast?.some(member => member.entryId === item.id)) }
      requestPreview = composeRequest(resolved, settings, selectedContext(chosen, info), direction?.style, sources.length,
        castText(characters.cast, characterSources), baseState.prepared)
    }
    catch (e) { reason = e instanceof Error ? e.message : 'Check generation settings.' }
  }
  // An unencoded Vibe can be reviewed locally but cannot be submitted.
  reason ||= vibeStatus.issue
  const spec = reason ? undefined : requestPreview?.spec
  const excluded: ReviewPicture[] = spec ? [] : sources.map((source, i) => (characters.unavailable.has(source.id) || !!baseState.issue)
    ? { id: source.id, name: 'Unavailable reference ' + (i + 1) } : source)
  reviewIds.forEach((id, index) => {
    if (sources.some(source => source.id === id) || spec?.sources?.some(source => source.id === id)) return
    const row = styleRows[index]
    excluded.push({ id, data: row?.thumbnail ?? row?.image, name: 'Style still ' + (index + 1) +
      (row ? '' : styleRows.length || stills.error ? ' · unavailable' : ' · loading') })
  })
  for (let i = 0; i < (original?.missing ?? 0); i++) excluded.push({ id: 'missing:' + i, name: 'Missing style still' })
  const count = native ? 1 : draft.count ?? 1
  const [approval, setApproval] = useState<{ value: Approval; signature: string }>()
  const [acceptVideo, setAcceptVideo] = useState(false)
  const [review, setReview] = useState<string>()
  const reference = spec?.novelaiReference
  const base = spec?.novelaiBase
  const paidSignature = (base || reference) && spec && billing ? JSON.stringify([
    bookId, target, spec.modelAlias, base ? baseSignature(spec) : referenceSignature(spec), billing.fingerprint, billing.allowed, billing.estimate.cost,
  ]) : undefined
  const signature = count === 1 ? '' : JSON.stringify([bookId, target, spec, count, model?.cost])
  // Once invalidated, a review cannot become valid again by switching back.
  useEffect(() => {
    if (!busy && review && review !== paidSignature) setReview(undefined)
  }, [busy, review, paidSignature])
  function request() {
    if (base || reference) return setReview(paidSignature)
    if (count === 1) return void generate()
    if (!spec || lock.current || justQueued) return
    setAcceptVideo(false)
    setApproval({ value: { count, id: 'batch-' + crypto.randomUUID(), cost: model?.cost }, signature })
  }
  async function generate() {
    if (!mounted.current || !spec || billing?.blocked || justQueued || lock.current || latest.current.draft !== draft) return
    if (count !== (approval?.value.count ?? 1)) return
    if (base || reference ? !review || review !== paidSignature || !billing?.allowed : review) return
    if (approval && (signature !== approval.signature || (kind === 'video' && !acceptVideo))) return
    lock.current = true
    setBusy(true)
    setStatus('')
    setError('')
    try {
      await enqueueImageJob(spec, { bookId, sceneTarget: target,
        novelAiReview: billing && { fingerprint: billing.fingerprint, allowed: billing.allowed,
          base: base && baseSignature(spec), reference: reference && referenceSignature(spec) } }, draft.derive, approval?.value,
        draft.cast?.length ? { members: draft.cast, text: castText(characters.cast, characterSources) } : undefined)
      if (count > 1 || draft.direction !== undefined || draft.explicitFraming) onQueued?.(draft)
      if (mounted.current) {
        setJustQueued(true)
        setStatus(count > 1 ? count + ' ' + kind + 's queued' : 'Queued')
      }
    } catch (e) {
      if (mounted.current) setError(e instanceof Error && e.name === 'QuotaExceededError'
        ? 'Not queued. Browser storage is full. Free space and try again.'
        : e instanceof Error ? e.message : 'Could not queue this request.')
    } finally {
      // Keep the modal over the tabs until a fast second tap has passed.
      if (approval || review) await new Promise(resolve => window.setTimeout(resolve, 450))
      lock.current = false
      if (mounted.current) { setApproval(undefined); setReview(undefined); setBusy(false) }
    }
  }
  const changeSampling = (novelaiSampling?: StandaloneDraft['novelaiSampling']) => change({ ...draft, novelaiSampling })
  const destination = bookTitle || (bookId ? 'This book' : 'Library')
  const cost = billing ? billing.estimate.label : model?.cost != null && Number.isFinite(model.cost) && model.cost >= 0
    ? (count > 1 ? 'Est. total $' : 'Est. $') + (model.cost * count).toFixed(4) : 'Cost unavailable'
  const generateLabel = count === 1 ? 'Generate ' + kind : 'Generate ' + count + ' ' + kind + 's'
  const effective = model && withModel(resolved, model)
  const summary = video && effective ? [effective.duration + ' s', effective.aspectRatio, effective.resolution].filter(Boolean).join(' · ') : resolved.size.replace('x', ' × ')
  const pictureHint = requiresBase ? 'This preset needs a base image. Change or remove the preset to use other inputs.'
    : conflict ? 'Choose one picture to keep.'
    : inputs.length ? 'One input at a time.'
    : baseMode ? 'Choose a base or switch to text only.' : 'You can generate from text alone.'
  const setup = <Button size="large" disabled={!onSettings} onClick={() => { setSheet(undefined); onSettings?.(kind) }}>Set up {kind} models</Button>
  const chooseProvider = () => setSheet('providers')
  const chooseForStyle = styleConflict && resolved.sources.length ? chooseProvider : undefined
  const pictures = resolved.sources.length + (resolved.sources.length === 1 ? ' picture' : ' pictures')
  const providers = referenceModels.filter(item => item.provider !== 'novelai' && (item.maxSourceImages ?? 0) >= resolved.sources.length)
  function selectModel(item: FavoriteImageModel) {
    // A Book style alone never selects a base image when switching to NovelAI.
    const styleOnly = item.provider === 'novelai' && !sources.length && extra.length && !draft.recipe
    const next = withModel({ ...draft, task: styleOnly ? 'text-to-image' : task }, item)
    const switching = resolved.sources.length && item.provider !== 'novelai' && model?.provider !== item.provider
    const resize = next.size !== draft.size || next.duration !== draft.duration || next.resolution !== draft.resolution || next.aspectRatio !== draft.aspectRatio
    if (switching && !window.confirm('Use ' + imageProviderNames[item.provider] + ' for ' + pictures +
      '? Review Final prompt before generating. Only Generate sends pictures.')) return
    if (draft.recipe && !next.recipe && !window.confirm('Leave the saved recipe settings and use ' + item.alias + ' at ' + next.size + '? Review the new defaults before generating.')) return
    if (!draft.recipe && model && !switching && resize && !window.confirm('Some output options will change to match this model. Keep the references and use compatible settings?')) return
    change(next)
    if (sheet === 'providers') setSheet('options')
  }
  return <section className="media-create" aria-label="Create media">
    <div className="media-create-scroll">
      <fieldset disabled={busy || reading} className="media-fields">
        <SegmentedControl label="Output" fullWidth value={kind} onChange={next => replace(sources, next)}
          options={[{ value: 'image', label: 'Image', icon: <Image /> }, { value: 'video', label: 'Video', icon: <Video /> }]} />
        {draft.recipe && <small role="status">{draft.reuseNotice}</small>}
        {/* Include the effective task in enhancement, but keep style-derived choices out of the editable draft. */}
        <MediaPromptEditor nativePrompt={native} preset={resolveEnhancementPreset(model, settings.enhancementPresets, enhancementTask)} confirmDiscard key={bookId ?? 'library'} value={{ ...draft, task: enhancementTask, alias: resolved.alias }} bookId={bookId}
          onChange={next => {
            const recipe = draft.recipe
            const boundaries = editedBoundaries(draft.prompt, next.prompt, recipe?.boundaries)
            change({ ...next, task: draft.task, alias: draft.alias, recipe: recipe && { ...recipe, boundaries,
              preset: boundaries || draft.prompt === next.prompt ? recipe.preset : undefined } })
          }} placeholder={native ? 'Describe the scene, style and subject count…' : hints[task]}
          capability={model ? `${model.name}: ${model.description ?? ''}. Tasks: ${model.tasks?.join(', ') ?? task}.` : 'No media model selected'}>
        <div className="media-setup">
          <MediaPresets draft={draft} bookId={bookId} ratio={effective?.aspectRatio ?? (model && imageRatio(model.sizes.find(s => s.value === resolved.size) ?? model.sizes[0], model))}
            apply={preset => {
              const next = preset && preset.definition.kind !== kind ? changeInputs(draft, settings, preset.definition.kind, sources) : draft
              const recent = preset ? [preset.definition.id, ...(draft.recent ?? []).filter(id => id !== preset.definition.id)].slice(0, 6) : draft.recent
              change({ ...next, preset, recent })
            }} />
          <Select aria-label="Output count" disabled={native} value={count} onChange={event => change({ ...draft, count: Number(event.target.value) as StandaloneDraft['count'] })}>
            {[1, 2, 4, 8].map(n => <option value={n} key={n}>{n} {n === 1 ? 'output' : 'outputs'}</option>)}
          </Select>
        </div>
        </MediaPromptEditor>
        {nativeModel && <PromptLength model={nativeModel} prompt={spec?.prompt ?? selectedMediaPrompt(draft)}
          characters={spec?.novelaiCharacters} partial={!spec} lettering={requestPreview?.composition?.lettering} />}
        <Button className="media-model-button" size="large" leadingIcon={<SlidersHorizontal />} aria-label="Model and output settings"
          aria-description={model ? [imageProviderNames[model.provider], model.alias, summary].join(' · ') : 'Choose model'} onClick={() => setSheet('options')}>
          <strong>{model?.alias || 'Choose model'}</strong>
          {model && <small>{imageProviderNames[model.provider]} · {summary}</small>}
        </Button>
        {nativeModel && <div className="media-context-rows">
          <NovelAiCharacters bookId={model ? bookId : undefined} model={nativeModel} size={resolved.size}
            draft={draft.recipe && model ? { ...draft, alias: model.alias } : draft}
            change={change} cast={characters.cast} suggested={suggested} />
        </div>}
        {nativeModel && <section className="media-context-rows nai-pictures" aria-label="Picture input">
          <div className="nai-picture-heading">
            <strong>Picture{!requiresBase && !inputs.length && !baseMode && ' (optional)'}</strong>
            <small>{pictureHint}</small>
          </div>
          {conflict ? <div className="nai-reference">
            {sources.length === 1 && <Button onClick={() => selectPicture({ base: sources[0] })}>Keep only Base image</Button>}
            {!requiresBase && novelaiReference && <Button onClick={() => selectPicture({ reference: novelaiReference })}>Keep only Character Reference</Button>}
            {!requiresBase && novelaiVibe && <Button onClick={() => selectPicture({ vibe: novelaiVibe })}>Keep only Vibe Transfer</Button>}
            {requiresBase && sources.length !== 1 && <Button onClick={() => selectPicture()}>Remove conflicting pictures</Button>}
          </div> : <>
            {!sources.length && <Button className="media-context-row" leadingIcon={<Images />} trailingIcon={<ChevronRight />}
              onClick={() => pickBase()}>
              <strong>Base image</strong><small>Make a variation of a picture</small>
            </Button>}
            {baseMode && sources.length === 1 && <NovelAiBase prepared={baseState.prepared} issue={baseState.issue}
              settings={variation} change={novelaiVariation => change({ ...draft, novelaiVariation })}
              replace={() => replaceAt(0)} remove={() => selectPicture()} />}
            {baseMode && !sources.length && !requiresBase && <Button onClick={() => selectPicture()}>Switch to text only</Button>}
            {requiresBase && !sources.length && inputs.length > 0 && <div className="nai-reference">
              <small>{inputs[0]} stays local until you choose a base or change the preset.</small>
              <Button onClick={() => selectPicture()}>Remove {inputs[0]}</Button>
            </div>}
            {!requiresBase && <>
              <NovelAiReference bookId={bookId} draft={draft} model={nativeModel} issue={referenceIssue}
                beforePick={() => beforePick('Character Reference')} change={reference => selectPicture(reference && { reference })} />
              <NovelAiVibe bookId={bookId} draft={draft} model={nativeModel} styles={styleRows}
                beforePick={() => beforePick('Vibe Transfer')} change={vibe => selectPicture(vibe && { vibe })}
                status={vibeStatus} allowed={billing?.allowed} fingerprint={billing?.fingerprint} />
            </>}
          </>}
        </section>}
        {!native && draft.novelaiVibe && <small>Vibe Transfer is inactive and stays local.</small>}
        {!native && draft.novelaiReference && <small>Character Reference is inactive and stays on this device.</small>}
        {!native && !!draft.novelaiCharacters?.cards.length && <small role="status">
          NovelAI character edits and positions are saved but inactive. Only Studio descriptions apply to this model.
        </small>}
        {bookId && <div className="media-context-rows">
          {target && <SceneContext title={bookTitle ?? 'This Book'} info={info} error={scene.error} draft={draft} change={change}
            capacity={native && conflict ? 0 : capacity} pick={pickBase} />}
          {!native && <CastControls bookId={bookId} settings={settings} draft={draft} change={change} cast={characters.cast} suggested={suggested} />}
          <BookArtDirection title={bookTitle ?? 'This Book'} bookId={bookId} defaults={catalog.data?.artDirection} draft={draft} onChange={change}
            chooseProvider={chooseForStyle} />
        </div>}
        {styleConflict && direction ? <div className="media-style-conflict">
          <strong>Book pictures stay local with NovelAI</strong>
          <StyleActions original={direction} draft={draft} change={change} chooseProvider={chooseForStyle} />
        </div> : null}
        {skipStyleImages && !!direction?.stills.length && <small>Only a starting frame can be sent. Style images are excluded.</small>}
        <div className="media-reference-tools" hidden={native}>
          {!native && <>
          <strong>{video && sources.length === 1 ? 'First frame' : 'References'}
            {model && !!resolved.sources.length && <small> · {resolved.sources.length} / {model.maxSourceImages}</small>}
          </strong>
          {bookId && <Button size="large" variant="ghost" leadingIcon={<BookOpen />} disabled={!capacity} onClick={() => { setError(''); setEntry(undefined); setSheet('codex') }}>Codex</Button>}
          <Button size="large" variant="ghost" leadingIcon={<Images />} aria-label="Choose from gallery" disabled={!capacity} onClick={() => { setError(''); setSheet('gallery') }}>Gallery</Button>
          <Button size="large" variant="ghost" leadingIcon={<Upload />} disabled={!capacity} onClick={() => { setReplacement(undefined); upload.current?.click() }}>Upload</Button>
          </>}
          <input ref={upload} hidden aria-label="Upload references" type="file" accept="image/png,image/jpeg,image/webp" multiple={capacity > 1}
            onChange={event => { void add(Array.from(event.target.files ?? [])); event.target.value = '' }} />
        </div>
        {!!sources.length && (!native || sources.length > 1) && <ol className="media-references" aria-label="Ordered references">
          {sources.map((source, index) => <Reference hidden={characters.unavailable.has(source.id)} replace={native ? undefined : () => replaceAt(index)} key={source.id} source={source} index={index} count={sources.length}
            move={by => move(index, by)} remove={() => replace(sources.filter(item => item !== source))} />)}
        </ol>}
        {billing && <NovelAiBilling removeReference={draft.novelaiReference && !requiresBase && !conflict ? () => selectPicture() : undefined} billing={billing} onSamplingChange={changeSampling} switchModel={fallback ? () => selectModel(fallback) : undefined} />}
        {!native && !!resolved.sources.length && <small className="media-source-notice">
          {extra.length > 0 && <>{extra.length} style {extra.length === 1 ? 'still' : 'stills'}{sources.length ? ' last' : ''} · </>}{spec ? 'Sent in order only on Generate' : 'All pictures stay local until resolved'}
        </small>}
        {!native && !capacity && !resolved.sources.length && !settings.loading && <small>Choose {video ? 'a video' : 'an image'} model that accepts references.</small>}
        {draft.derive && <div className="media-derive"><small>{draft.derive.action === 'recipe' ? base || reference || spec?.novelaiVibe ? 'Save as a version' : 'Save as a version · No image input'
          : draft.derive.action === 'animate' ? 'Animation of reference 1' : 'Variation of reference 1'}</small>
          <Button variant="ghost" onClick={() => change({ ...draft, derive: undefined })}>Make independent</Button>
        </div>}
        {!draft.recipe && draft.reuseNotice && <small role="status">{draft.reuseNotice}</small>}
        {(!models.length || settings.error || (draft.recipe && !model) || (!native && !capacity && !resolved.sources.length)) && !settings.loading && setup}
        {draftSwitcher}
      </fieldset>
      {children}
    </div>
    <div className="media-submit">
      {error && !sheet && <p role="alert">{error}</p>}
      {basePrompt && reason === basePrompt && !reading
        ? <Button size="large" onClick={() => pickBase()}>{basePrompt}</Button>
        : <span className="image-queue-status" role="status">{reading ? 'Reading references…' : reason || status}</span>}
      <div className="media-destination">
        <span title={bookTitle}>{destination}</span>
        {spec?.novelaiVibe && <span>Encoded Vibe</span>}
        {(!!excluded.length || !!resolved.sources.length || !!reference) && <span>{reference ? 1 : spec?.sources?.length ?? 0} to send{!!excluded.length && ' · ' + excluded.length + ' local'}</span>}
        <span>{cost}</span>
      </div>
      <div className="media-review-options">
        <RequestPreview composition={requestPreview?.composition} excluded={excluded}
          styleMode={skipped ? 'Skipped' : textOnly ? 'Text only' : draft.direction ? 'Once' : direction ? 'Book' : 'None'}
          count={count} destination={destination} spec={requestPreview?.spec} vibePending={vibeStatus.valid && !vibeStatus.ready} cost={cost} problem={reason} disabled={reading || busy} />
        <Button variant="primary" size="large" className="image-primary-action" disabled={!spec || billing?.blocked || reading || justQueued} loading={busy} onClick={request}>{generateLabel}</Button>
      </div>
    </div>
    {review && <IllustrationModal title="Approve one image" onClose={() => { if (!busy) setReview(undefined) }}
      footer={<><Button disabled={busy} onClick={() => setReview(undefined)}>Cancel</Button>
        <Button variant="primary" loading={busy} disabled={!billing || billing.blocked || paidSignature !== review}
          onClick={() => void generate()}>{billing?.estimate.cost === undefined
            ? 'Approve charge' : 'Approve ≈ ' + billing.estimate.cost + ' Anlas'}</Button></>}>
      <div className="media-sheet-body nai-paid-review">
        {busy ? <p role="status">Saving request…</p>
          : !spec || !billing || paidSignature !== review ? <p role="alert">Request changed. Cancel and review the new settings.</p> : <>
            <strong>{billing.defaults?.name} · {summary}</strong>
            {base && spec.sources?.[0] && <>
              <BasePreview image={spec.sources[0]} settings={base} />
              <small>{billing.steps} steps · Guidance {billing.scale} · Seed {spec.imageSeed ?? 'random'}</small>
              <p>Send this base image to NovelAI for one variation? {billing.estimate.label}. NovelAI determines the final charge.</p>
            </>}
            {reference && <>
            <ReferenceCost estimate={billing.estimate} />
            <ReferencePreview item={reference} />
            {billing.estimate.kind === 'unknown' && <small>With a paid base, expect about {billing.estimate.paid} Anlas in total.</small>}
            <p>Upload this reference to NovelAI and pay the extra {billing.estimate.kind !== 'unsupported' && billing.estimate.charges.recurring} Anlas for one image?</p>
            <Button variant="ghost" onClick={() => { setReview(undefined); selectPicture() }}>
              Remove reference · Use text only
            </Button>
            </>}
          </>}
      </div>
    </IllustrationModal>}
    {approval && <IllustrationModal title="Confirm batch" onClose={() => { if (!busy) setApproval(undefined) }}
      footer={<><Button disabled={busy} onClick={() => setApproval(undefined)}>Cancel</Button>
        <Button variant="primary" loading={busy} disabled={!spec || signature !== approval.signature || (video && !acceptVideo)} onClick={() => void generate()}>{generateLabel}</Button></>}>
      <div className="media-sheet-body">
        {busy ? <p role="status">Saving batch…</p> : !spec || approval.signature !== signature ? <p role="alert">The request changed. Cancel and check the new settings.</p> : <>
          <strong>{count} {kind}s · {cost}</strong>
          <span>{destination} · {imageProviderNames[spec.provider]} · {spec.modelAlias} ({spec.model})</span>
          <span>{summary} · {resolved.sources.length} {resolved.sources.length === 1 ? 'reference' : 'references'} per {kind}</span>
          {seedFor(spec) !== undefined && <span>Seeds · {Array.from({ length: count }, (_, i) => seedFor(spec, i)).join(', ')}</span>}
          <blockquote>{spec.prompt}</blockquote>
          <small>Each output is a separate request. Stopping a request after it starts may still incur a charge.</small>
          {video && <label className="batch-consent"><input type="checkbox" checked={acceptVideo} onChange={e => setAcceptVideo(e.target.checked)} />
            I approve {count} separate video requests and their charges.</label>}
        </>}
      </div>
    </IllustrationModal>}
    {sheet === 'replace' && <IllustrationModal title={native ? replacement === undefined ? 'Choose base image' : 'Replace base image' : 'Replace reference ' + ((replacement ?? 0) + 1)} onClose={closePicker}>
      <div className="image-sheet-actions">
        {bookId && <Button disabled={reading} onClick={() => { setEntry(undefined); setSheet('codex') }}>Codex</Button>}
        <Button disabled={reading} onClick={() => setSheet('gallery')}>Gallery</Button>
        <Button disabled={reading} onClick={() => upload.current?.click()}>Upload</Button>
        {error && <p role="alert">{error}</p>}
      </div>
    </IllustrationModal>}
    {sheet === 'codex' && bookId && <CodexPicker studio={!native && replacement === undefined ? { draft, apply: next => { change(next); closePicker() } } : undefined} initialEntry={entry} bookId={bookId} capacity={capacity} attached={attached} busy={reading}
      error={error} confirm={items => void add(items)} close={closePicker} />}
    {sheet === 'gallery' && <GalleryPicker generation={{ bookId }} capacity={capacity} attachedIds={attached} busy={reading} error={error}
      confirmLabel={native ? 'Use as base image' : 'Add to sources'} onConfirm={items => void add(items)} onClose={closePicker} />}
    {sheet === 'providers' && <IllustrationModal title="Image-reference provider" onClose={closePicker}>
      <div className="media-sheet-body">
        <small>Choose a favorite for {pictures}. Your NovelAI edits stay in the draft. Only Generate sends pictures.</small>
        {providers.map(item => <Button key={item.alias} onClick={() => selectModel(item)}>
          {imageProviderNames[item.provider]} · {item.alias} · up to {item.maxSourceImages}
        </Button>)}
        {!providers.length && <><p>No favorite accepts this many pictures.</p>{setup}</>}
      </div>
    </IllustrationModal>}
    {sheet === 'options' && <IllustrationModal title="Model and output" onClose={() => setSheet(undefined)}
      footer={<>{setup}<Button variant="primary" onClick={() => setSheet(undefined)}>Done</Button></>}>
      <div className="media-options">
        <ImageModelPicker models={models} value={resolved.alias} onChange={selectModel} />
        {billing && <>
          <NovelAiSamplingFields billing={billing} onSamplingChange={changeSampling} />
          <small>{billing.estimate.label}{billing.estimate.reason && ' · ' + billing.estimate.reason}</small>
        </>}
        {model && <Outputs model={model} draft={resolved} change={next => change({ ...next, sources: draft.sources,
          explicitFraming: draft.explicitFraming || next.size !== resolved.size || next.aspectRatio !== resolved.aspectRatio })} />}
        {direction?.ratio && !draft.explicitFraming && <Button onClick={() => change({ ...draft, explicitFraming: true })}>Use model framing this time</Button>}
        {reason && <small>{reason}</small>}
      </div>
    </IllustrationModal>}
  </section>
}
