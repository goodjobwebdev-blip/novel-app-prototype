import { selectedMediaPrompt } from './media-prompt'
import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, Settings, Images, Sparkles, CheckCheck } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import Tabs from '../../shared/ui/Tabs'
import ImageGenerationControls, { type ImageDraft } from './ImageGenerationControls'
import ImageJobs from './ImageResults'
import { useImageQuery, useImageSettings } from './image-hooks'
import { enqueueImageJob } from './image-store'
import { resolveImageSpec } from './image-settings'
import { emptyImageSettings } from './book-image-settings'
import { resolveProfileMediaSettings } from '../settings/settings-profiles'
import { generationTask, modelTasks, type ImageSettings, type MediaKind } from './image-generation-types'
import { ImageGalleryView } from './MediaGallery'
export { ImageGalleryView } from './MediaGallery'
import MediaReview from './MediaReview'
import { reviewBatch, type ReviewItem } from './media-review'
import { listImageJobs } from './image-store'
import './image-generation.css'
import './media-workspace.css'

export type ImageWorkspaceTab = 'generate' | 'gallery' | 'review'
export type ImageGalleryScope = 'all' | 'book'
export type ImageWorkspaceState = {
  tab: ImageWorkspaceTab
  fromGallery?: boolean
  draft: ImageDraft
  gallery: { query: string; scope: ImageGalleryScope; limit: number; filter?: 'all' | 'images' | 'videos' | 'codex'; scroll?: number; anchor?: string }
}

export function createImageWorkspaceState(settings?: ImageSettings): ImageWorkspaceState {
  // A book caller supplies its resolved settings; unscoped workspaces use global profile defaults.
  if (!settings) {
    try { settings = resolveProfileMediaSettings() } catch { settings = emptyImageSettings() }
  }
  const alias = settings.defaultAliases?.['text-to-image'] ?? settings.defaultAlias
  const favorite = settings.favorites.find((model) => model.alias === alias && modelTasks(model).includes('text-to-image'))
  return {
    tab: 'gallery',
    draft: { prompt: '', alias: favorite?.alias ?? '', size: favorite?.defaultSize ?? '1024x1024', task: 'text-to-image', sources: [] },
    gallery: { query: '', scope: 'all', limit: 40 },
  }
}

type ImageWorkspaceViewProps = {
  bookId?: string
  state: ImageWorkspaceState
  onStateChange: (state: ImageWorkspaceState) => void
  onSettings?: (mediaKind?: MediaKind) => void
}

export function ImageGenerateView({ bookId, state, onStateChange, onSettings }: ImageWorkspaceViewProps) {
  const settings = useImageSettings(bookId)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const favorite = settings.favorites.find((model) => model.alias === state.draft.alias)
  const validSize = Boolean(favorite?.enabledSizes.includes(state.draft.size) && favorite.sizes.some((size) => size.value === state.draft.size))
  const task = generationTask(state.draft)
  const needsSource = task === 'image-to-image' || task === 'image-to-video'
  const canGenerate = Boolean(!settings.loading && !settings.error && selectedMediaPrompt(state.draft).trim() && favorite && modelTasks(favorite).includes(task) && validSize && (!needsSource || state.draft.sources?.length))
  const setDraft = (draft: ImageDraft) => onStateChange({ ...state, draft })
  const generate = async () => {
    setBusy(true)
    setError('')
    setStatus('Queued')
    try {
      await enqueueImageJob(resolveImageSpec(selectedMediaPrompt(state.draft), state.draft.alias, state.draft.size, undefined, settings, task, state.draft.sources ?? [], { resolution: state.draft.resolution, duration: state.draft.duration, aspectRatio: state.draft.aspectRatio, fps: state.draft.fps, numFrames: state.draft.numFrames, seed: state.draft.seed, draft: state.draft.draftVideo }), { bookId })
    } catch (reason) {
      setStatus('')
      setError(reason instanceof Error ? reason.message : 'Could not queue image.')
    } finally { setBusy(false) }
  }
  return <section className="image-generate-view" aria-labelledby="image-generate-heading">
    <div className="image-composer">
      <h2 id="image-generate-heading">Create visual media</h2>
      <ImageGenerationControls bookId={bookId} value={state.draft} onChange={setDraft} disabled={busy} />

      {(!settings.favorites.length || settings.error) && <button type="button" disabled={!onSettings} onClick={() => onSettings?.(task.endsWith('video') ? 'video' : 'image')}>Set up {task.endsWith('video') ? 'video' : 'image'} models</button>}
      <div className="image-generate-actions">
        <button className="image-primary-action" type="button" disabled={busy || !canGenerate} onClick={() => { void generate() }}>Generate</button>
      </div>
      <p className="image-queue-status" role="status" aria-live="polite">{status}</p>
      {error && <p role="alert">{error}</p>}
      <p className="image-help">Each tap queues one output. Source images are frozen with the request. Your draft stays here and the queue continues while you switch chats or books. Keep the app open while generating; interrupted requests are never automatically resubmitted.</p>
    </div>
    <div className="image-queue-pane"><h2>Generation queue</h2><ImageJobs /></div>
  </section>
}

export type ImageWorkspaceProps = {
  storageError?: string
  bookId?: string
  bookTitle?: string
  state: ImageWorkspaceState
  onStateChange: (state: ImageWorkspaceState) => void
  onBack: () => void
  onSettings?: (mediaKind?: MediaKind) => void
}

export default function ImageWorkspace({ bookId, bookTitle, state, onStateChange, onBack, onSettings, storageError }: ImageWorkspaceProps) {
  const shell = useRef<HTMLElement>(null)
  const { data: jobs, error } = useImageQuery(listImageJobs, [], [])
  const ready = reviewBatch(jobs).reverse()
  const [batch, setBatch] = useState<ReviewItem[]>()
  const selectTab = (tab: ImageWorkspaceTab) => onStateChange({ ...state, tab, fromGallery: false })
  useLayoutEffect(() => {
    const element = shell.current!
    const viewport = window.visualViewport
    const resize = () => {
      element.style.height = (viewport?.height ?? window.innerHeight) + 'px'
      element.style.top = (viewport?.offsetTop ?? 0) + 'px'
      element.toggleAttribute('data-keyboard', Boolean(viewport && viewport.height < window.innerHeight - 100))
    }
    resize()
    element.querySelector<HTMLElement>('[aria-selected=true]')?.focus({ preventScroll: true })
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    window.addEventListener('resize', resize)
    return () => {
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      window.removeEventListener('resize', resize)
    }
  }, [])

  return <main className="image-ui image-workspace" ref={shell} aria-label="Media">
    <header className="image-workspace-header">
      <IconButton onClick={() => state.fromGallery ? selectTab('gallery') : onBack()} aria-label="Back"><ArrowLeft /></IconButton>
      <div><h1 id="page-title">Media</h1><p>{bookTitle || 'This device'}</p></div>
      <IconButton disabled={!onSettings} onClick={() => onSettings?.(generationTask(state.draft).endsWith('video') ? 'video' : 'image')} aria-label="Media settings"><Settings /></IconButton>
    </header>
    {storageError && <p role="alert">{storageError}</p>}
    <div className="image-tabs-wrap"><Tabs label="Media workspace" value={state.tab} onChange={selectTab} items={[
      { value: 'gallery', icon: <Images />, label: 'Gallery', id: 'image-tab-gallery', panelId: 'image-panel-gallery' },
      { value: 'generate', icon: <Sparkles />, label: 'Create', id: 'image-tab-generate', panelId: 'image-panel-generate' },
      { value: 'review', icon: <CheckCheck />, label: ready.length ? `Review (${ready.length})` : 'Review', id: 'image-tab-review', panelId: 'image-panel-review' },
    ]} /></div>
    <div key={state.tab} className="image-workspace-content" id={`image-panel-${state.tab}`} role="tabpanel" aria-labelledby={`image-tab-${state.tab}`}>
      {state.tab === 'generate' && <ImageGenerateView bookId={bookId} state={state} onStateChange={onStateChange} onSettings={onSettings} />}
      {state.tab === 'gallery' && <ImageGalleryView bookId={bookId} state={state} onStateChange={onStateChange} />}
      {state.tab === 'review' && <section className="media-empty">
        <CheckCheck size={32} />
        {error ? <p role="alert">{error}</p> : ready.length ? <>
          <strong>{ready.length} ready on this device</strong>
          <Button size="large" variant="primary" onClick={() => setBatch(ready)}>Review across all books</Button>
        </> : <><strong>Nothing to review yet</strong><Button size="large" onClick={() => selectTab('generate')}>Create media</Button></>}
        {batch && <MediaReview batch={batch} onClose={() => setBatch(undefined)} />}
      </section>}
    </div>
  </main>
}
