import { useLayoutEffect, useRef, useState } from 'react'
import CharacterStudio from '../studio/CharacterStudio'
import { parkDraft } from './scene-composer'
import { UsersRound, ArrowLeft, Settings, Images, Sparkles, CheckCheck } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import Tabs from '../../shared/ui/Tabs'
import { DraftSwitcher } from './SceneContext'
import MediaComposer from './MediaComposer'
import type { SceneTarget } from './media-catalog'
import type { StandaloneDraft } from './media-composer'
import { MediaActivity, RecentMedia } from './MediaActivity'
import { useImageQuery } from './image-hooks'
import { emptyImageSettings } from './book-image-settings'
import { resolveProfileMediaSettings } from '../settings/settings-profiles'
import { generationTask, modelTasks, type ImageJob, type ImageSettings, type MediaKind } from './image-generation-types'
import { ImageGalleryView, MediaThumbnail } from './MediaGallery'
export { ImageGalleryView } from './MediaGallery'
import MediaReview from './MediaReview'
import { batchTitle, groupBatches } from './media-batch'
import { reviewBatch, type ReviewItem } from './media-review'
import { getGalleryImage, listImageJobs } from './image-store'
import './image-generation.css'
import './media-workspace.css'

export type ImageWorkspaceTab = 'generate' | 'gallery' | 'review'
export type ImageGalleryScope = 'all' | 'book'
export type ImageWorkspaceState = {
  tab: ImageWorkspaceTab
  fromGallery?: boolean
  draft: StandaloneDraft
  parked?: StandaloneDraft[]
  gallery: { storyboard?: { gaps?: boolean; scroll?: number; anchor?: string; collapsed?: string[] }; favorites?: boolean; collection?: string; grouped?: boolean; query: string; scope: ImageGalleryScope; limit: number; filter?: 'all' | 'images' | 'videos' | 'codex'; scroll?: number; anchor?: string }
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

export type ImageWorkspaceProps = {
  initialCharacter?: string
  onStudioOpened?: () => void
  onOpenScene?: (target: SceneTarget) => void
  onCreateScene?: (target: SceneTarget) => void
  storageError?: string
  onKeepBoth?: () => void
  bookId?: string
  bookTitle?: string
  state: ImageWorkspaceState
  onStateChange: (state: ImageWorkspaceState) => void
  onBack: () => void
  onSettings?: (mediaKind?: MediaKind) => void
}

type Queue = { data: ImageJob[]; error: string }

function ReviewCover({ assetId }: { assetId: string }) {
  const { data: asset } = useImageQuery(() => getGalleryImage(assetId), [assetId], undefined, true)
  return asset ? <div className="media-review-cover"><MediaThumbnail asset={asset} /></div> : <CheckCheck size={32} />
}

function StandaloneWorkspace(props: ImageWorkspaceProps) {
  const queue = useImageQuery(listImageJobs, [], [])
  return <MediaSurface {...props} queue={queue} />
}

export default function ImageWorkspace({ queue, ...props }: ImageWorkspaceProps & { queue?: Queue }) {
  return queue ? <MediaSurface {...props} queue={queue} /> : <StandaloneWorkspace {...props} />
}

function MediaSurface({ initialCharacter, onStudioOpened, onOpenScene, onCreateScene, bookId, bookTitle, state, onStateChange, onBack, onSettings, storageError, onKeepBoth, queue }: ImageWorkspaceProps & { queue: Queue }) {
  const [studio, setStudio] = useState(initialCharacter)
  const [fromEntry] = useState(!!initialCharacter)
  useLayoutEffect(() => { if (initialCharacter) onStudioOpened?.() }, [])
  const latest = useRef({ state, onStateChange })
  latest.current = { state, onStateChange }
  function consumeOverride(submitted: StandaloneDraft) {
    // The writer may have moved to Review while the queue transaction ran.
    const { state, onStateChange } = latest.current
    // Restored text already includes the original style. Keep Book defaults
    // off for subsequent edits, but still consume explicit one-off changes.
    if (submitted === state.draft && submitted.recipe) {
      if (submitted.direction !== 'skip' || submitted.heldDirection || !submitted.explicitFraming) {
        onStateChange({ ...state, draft: { ...submitted, count: undefined, direction: 'skip', heldDirection: undefined, explicitFraming: true } })
      }
    } else if (submitted === state.draft) {
      onStateChange({ ...state, draft: { ...submitted, count: undefined, direction: undefined, heldDirection: undefined, explicitFraming: undefined } })
    }
  }
  const shell = useRef<HTMLElement>(null)
  const { data: jobs, error } = queue
  const visibleJobs = jobs.filter(job => !job.hiddenInQueue && !job.vnShot)
  const ready = reviewBatch(visibleJobs).reverse()
  const [kept, setKept] = useState<string[]>()
  const [scoped, setScoped] = useState(false)
  const [batch, setBatch] = useState<ReviewItem[]>()
  function reviewGroup(items: ReviewItem[]) {
    setScoped(true)
    setBatch(items)
    setKept(undefined)
    selectTab('review')
  }
  const [composerSession, setComposerSession] = useState(0)
  function switchDraft(next: ImageWorkspaceState) {
    // Prompt undo, dictation and outstanding enhancement belong to the old draft.
    if (next.draft !== state.draft) setComposerSession(session => session + 1)
    onStateChange(next)
  }
  const selectTab = (tab: ImageWorkspaceTab) => onStateChange({ ...state, tab, fromGallery: false })
  useLayoutEffect(() => {
    const element = shell.current!
    const viewport = window.visualViewport
    const resize = () => {
      element.style.height = (viewport?.height ?? window.innerHeight) + 'px'
      element.style.top = (viewport?.offsetTop ?? 0) + 'px'
      const keyboard = Boolean(viewport && viewport.height < window.innerHeight - 100)
      element.toggleAttribute('data-keyboard', keyboard)
      const input = document.activeElement
      if (keyboard && element.contains(input) && input?.matches('textarea, input')) {
        input.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
      }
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
      {bookId && <IconButton className="studio-launch" aria-label="Character Studio" title="Character Studio" onClick={() => setStudio('')}><UsersRound /></IconButton>}
      <MediaActivity jobs={visibleJobs} ready={ready.length} error={error} onReview={items => items ? reviewGroup(items) : selectTab('review')} />
      <IconButton disabled={!onSettings} onClick={() => onSettings?.(generationTask(state.draft).endsWith('video') ? 'video' : 'image')} aria-label="Media settings"><Settings /></IconButton>
    </header>
    {bookId && studio !== undefined && <CharacterStudio bookId={bookId} initial={studio || undefined} draft={state.draft}
      close={() => { setStudio(undefined); if (fromEntry && studio) onBack() }}
      apply={(draft, park) => {
        if (latest.current.state.draft !== state.draft) throw new Error('Your draft changed. Review it before continuing.')
        setStudio(undefined)
        switchDraft({ ...state, draft, tab: 'generate', fromGallery: !fromEntry && state.tab === 'gallery',
          parked: park ? parkDraft(state.draft, state.parked) : state.parked })
      }} />}
    {storageError && <div role="alert">{storageError} {onKeepBoth && <Button size="large" onClick={onKeepBoth}>Keep both</Button>}</div>}
    <div className="image-tabs-wrap"><Tabs label="Media workspace" value={state.tab} onChange={selectTab} items={[
      { value: 'gallery', icon: <Images />, label: 'Gallery', id: 'image-tab-gallery', panelId: 'image-panel-gallery' },
      { value: 'generate', icon: <Sparkles />, label: 'Create', id: 'image-tab-generate', panelId: 'image-panel-generate' },
      { value: 'review', icon: <CheckCheck />, label: ready.length ? `Review (${ready.length})` : 'Review', id: 'image-tab-review', panelId: 'image-panel-review' },
    ]} /></div>
    <div key={state.tab} className="image-workspace-content" id={`image-panel-${state.tab}`} role="tabpanel" aria-labelledby={`image-tab-${state.tab}`}>
      {state.tab === 'generate' && <MediaComposer key={composerSession} onQueued={consumeOverride} bookId={bookId} bookTitle={bookTitle} draft={state.draft}
        draftSwitcher={<DraftSwitcher bookId={bookId} state={state} onStateChange={switchDraft} />}
        onChange={draft => onStateChange({ ...state, draft })} onSettings={onSettings}>
        <RecentMedia jobs={visibleJobs} />
      </MediaComposer>}
      {state.tab === 'gallery' && <ImageGalleryView onOpenScene={onOpenScene} onCreateScene={onCreateScene} bookId={bookId} state={state} onStateChange={onStateChange} />}
      {state.tab === 'review' && <section className="media-empty">
        {ready.length ? <ReviewCover key={ready[0].assetId} assetId={ready[0].assetId} /> : <CheckCheck size={32} />}
        {kept?.length ? <Button size="large" variant="primary" onClick={() => {
          onStateChange({ ...state, tab: 'gallery', gallery: { scope: 'all', query: '', limit: 40, anchor: kept[0] } })
        }}>Open kept media in Gallery</Button> : null}
        {error ? <p role="alert">{error}</p> : ready.length ? <>
          <strong>{ready.length} ready on this device</strong>
          <Button size="large" variant="primary" onClick={() => { setScoped(false); setKept(undefined); setBatch(ready) }}>Review across all books</Button>
          {[...groupBatches(visibleJobs.filter(job => job.status === 'completed' && !job.decision && job.assetId)).entries()].reverse().map(([id, group]) =>
            <Button className="review-batch-link" key={id} onClick={() => reviewGroup(reviewBatch(group))}>
              {batchTitle(group[0])} · {group.length} of {group[0].batch!.count} ready
            </Button>)}
        </> : <><strong>Nothing to review yet</strong><Button size="large" onClick={() => selectTab('generate')}>Create media</Button></>}
        {batch && <MediaReview scoped={scoped} batch={batch} onFinished={setKept} onClose={() => setBatch(undefined)} />}
      </section>}
    </div>
  </main>
}
