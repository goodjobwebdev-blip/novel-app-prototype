import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, Check, ChevronDown, ChevronRight, ImagePlus, Link2, ListFilter, Sparkles } from 'lucide-react'
import { listEntitiesByBook } from '../../data/persistence'
import Button from '../../shared/ui/Button'
import Select from '../../shared/ui/Select'
import GalleryPicker, { savedMediaChoices } from './GalleryPicker'
import GalleryViewer from './GalleryViewer'
import IllustrationModal from './IllustrationModal'
import type { ImageWorkspaceProps, ImageWorkspaceState } from './ImageWorkspace'
import { mediaCaption, MediaThumbnail } from './MediaThumbnail'
import { organization, versionGroups, versionKey, type Organization } from './gallery-organization'
import type { GalleryImage } from './image-generation-types'
import { useImageQuery } from './image-hooks'
import type { SceneTarget } from './media-catalog'
import { parkDraft, prepareSceneDraft } from './scene-composer'
import { changeSceneMedia } from './scene-media'
import { missingArtwork, storyboard, type BoardDraft, type BoardScene } from './storyboard'
import './storyboard.css'

type Board = NonNullable<ImageWorkspaceState['gallery']['storyboard']>
type Props = Required<Pick<ImageWorkspaceProps, 'bookId' | 'state' | 'onStateChange' | 'onOpenScene' | 'onCreateScene'>> & { board: Board }

export default function Storyboard(props: Props) {
  const { bookId, board } = props
  const [revision, retry] = useState(0)
  const [target, setTarget] = useState<SceneTarget>()
  const filter = useRef<HTMLButtonElement>(null)
  const [message, setMessage] = useState('')
  const root = useRef<HTMLElement>(null)
  const restored = useRef(false)
  const current = useRef(props)
  current.current = props
  const panel = () => root.current?.closest<HTMLElement>('.image-workspace-content')
  const { data: assets, error: assetError } = useImageQuery(
    () => savedMediaChoices({ bookId, generation: { bookId }, includeVideos: true }), [bookId, revision], undefined, true)
  const { data, error } = useImageQuery(async () => {
    const [entities, catalog] = await Promise.all([listEntitiesByBook(bookId), organization(bookId)])
    return { entities: entities.filter(item => ['act', 'chapter', 'scene'].includes(item.type)), catalog }
  }, [bookId, revision], undefined, true)
  const model = useMemo(() => assets && data && storyboard(bookId, data.entities, assets, data.catalog.sceneLinks), [assets, bookId, data])
  const active = target && model?.chapters.flatMap(row => row.scenes).find(row => row.id === target.sceneId)
  const draft = active?.drafts.find(row => row.id === target?.draftId)

  function update(patch: Partial<Board>) {
    const { state, onStateChange, board } = current.current
    onStateChange({ ...state, gallery: { ...state.gallery, storyboard: { ...board, ...patch } } })
  }
  useLayoutEffect(() => {
    if (!model || restored.current) return
    restored.current = true
    const scroll = panel()
    if (scroll) scroll.scrollTop = board.scroll ?? 0
    const row = Array.from(root.current?.querySelectorAll<HTMLButtonElement>('[data-scene]') ?? [])
      .find(item => item.dataset.scene === board.anchor)
    if (row && scroll) {
      const bounds = row.getBoundingClientRect()
      const visible = scroll.getBoundingClientRect()
      if (bounds.bottom <= visible.top || bounds.top >= visible.bottom) row.scrollIntoView?.({ block: 'nearest' })
    }
    row?.focus({ preventScroll: true })
  }, [model])
  useEffect(() => {
    const scroll = panel()
    if (!scroll || target || !model) return
    let timer: ReturnType<typeof setTimeout>
    const save = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (current.current.board.scroll !== scroll.scrollTop) update({ scroll: scroll.scrollTop, anchor: undefined })
      }, 120)
    }
    scroll.addEventListener('scroll', save)
    return () => { clearTimeout(timer); scroll.removeEventListener('scroll', save) }
  }, [target, !!model])
  useEffect(() => {
    if (target && model && !draft) {
      setTarget(undefined)
      setMessage('This scene or draft is no longer available. Saved artwork stays in Gallery.')
    }
  }, [target, model, draft])

  if (error || assetError) return <div className="media-empty">
    <p role="alert">{error || assetError}</p><Button onClick={() => retry(revision + 1)}>Try again</Button>
  </div>
  if (!model || !assets || !data) return <p role="status">Loading storyboard…</p>
  const { chapters, total, illustrated } = model
  const collapsed = new Set(board.collapsed)
  return <section ref={root} className="storyboard" aria-label="Storyboard">
    <div className="storyboard-tools">
      <small>{illustrated} of {total} main drafts illustrated</small>
      <Button ref={filter} leadingIcon={<ListFilter />} aria-pressed={!!board.gaps} onClick={() => {
        update({ gaps: !board.gaps, anchor: undefined, scroll: 0, collapsed: [] })
        const scroll = panel()
        if (scroll) scroll.scrollTop = 0
      }}>Missing art ({total - illustrated})</Button>
    </div>
    {message && <p role="status">{message}</p>}
    {!chapters.length ? <div className="media-empty"><BookOpen /><strong>No manuscript scenes yet</strong>
      <small>Add a manuscript scene in Outline to illustrate it here.</small></div>
      : board.gaps && total === illustrated && <div className="media-empty"><Check />
        <strong>No scenes missing art</strong><Button onClick={() => update({ gaps: false })}>Show all scenes</Button>
      </div>}
    {chapters.map(chapter => {
      const shown = board.gaps ? chapter.scenes.filter(missingArtwork) : chapter.scenes
      if (!shown.length) return null
      const expanded = !collapsed.has(chapter.id)
      return <section key={chapter.id} className="storyboard-chapter">
        <h2><Button variant="ghost" aria-expanded={expanded} leadingIcon={expanded ? <ChevronDown /> : <ChevronRight />}
          onClick={() => {
            if (expanded) collapsed.add(chapter.id)
            else collapsed.delete(chapter.id)
            update({ collapsed: [...collapsed], anchor: undefined })
          }}>{chapter.title}</Button></h2>
        {expanded && <div className="storyboard-rows">
          {shown.map(scene => <SceneRow scene={scene} key={scene.id} open={() => {
            setMessage('')
            setTarget({ sceneId: scene.id, draftId: scene.drafts[0].id })
            update({ anchor: scene.id, scroll: panel()?.scrollTop })
          }} />)}
        </div>}
      </section>
    })}
    {active && target && draft && <Artwork {...props} scene={active} draft={draft} target={target}
      catalog={data.catalog} assets={assets} select={setTarget} close={() => {
        setTarget(undefined)
        if (board.gaps && !missingArtwork(active)) window.setTimeout(() => filter.current?.focus({ preventScroll: true }), 0)
      }} />}
  </section>
}

function SceneRow({ scene, open }: { scene: BoardScene; open: () => void }) {
  const { primary, drafts, alternateCount } = scene
  const additional = drafts[0].art.length - 1
  return <Button className="storyboard-row" variant="ghost" aria-haspopup="dialog" data-scene={scene.id} onClick={open}>
    <span className="storyboard-art">{primary ? <MediaThumbnail asset={primary} previewOnly /> : <ImagePlus aria-hidden="true" />}</span>
    <span className="storyboard-title">
      <strong>{scene.title}</strong>
      <small>{primary ? <>{primary.kind === 'video' ? 'Video' : 'Image'}{additional > 0 && ' · ' + additional + ' more'}</>
        : drafts[0].main ? 'No artwork' : 'Alternate drafts only'}</small>
      {alternateCount > 0 && <small>{alternateCount} alternate {alternateCount === 1 ? 'item' : 'items'}</small>}
    </span>
    <ChevronRight size={16} aria-hidden="true" />
  </Button>
}

type ArtworkProps = Props & {
  scene: BoardScene; draft: BoardDraft; target: SceneTarget
  catalog: Organization; assets: GalleryImage[]
  select: (target: SceneTarget) => void; close: () => void
}

function Artwork({ bookId, state, onStateChange, onCreateScene, onOpenScene, scene, draft, target, catalog, assets, select, close }: ArtworkProps) {
  const [picker, setPicker] = useState(false)
  const [selected, setSelected] = useState<string>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { art } = draft
  const position = art.findIndex(asset => asset.id === selected)
  const active = art[position]
  const groups = useMemo(() => versionGroups(assets), [assets])
  const prepared = useMemo(() => {
    const source = state.draft.sceneTarget
    if (source?.sceneId === target.sceneId && source.draftId === target.draftId) return state
    return prepareSceneDraft(state, target)
  }, [state, target])
  useEffect(() => {
    if (selected && !active) {
      setSelected(undefined)
      setMessage('This item is no longer linked to the draft.')
    }
  }, [active, selected])

  async function change(asset: GalleryImage, action: 'link' | 'unlink' | 'primary') {
    if (busy) return
    setBusy(true)
    setMessage('')
    setError('')
    try {
      await changeSceneMedia(bookId, target, asset.id, action)
      setPicker(false)
      if (action === 'unlink') setMessage('Link removed. The original remains in Gallery.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save artwork links.')
    } finally { setBusy(false) }
  }

  return <IllustrationModal title="Scene artwork" onClose={() => { if (!busy) close() }} footer={<div className="storyboard-actions">
    <Button disabled={busy} leadingIcon={<Link2 />} onClick={() => { setError(''); setPicker(true) }}>Link from Gallery</Button>
    <Button disabled={busy} variant="primary" leadingIcon={<Sparkles />} onClick={() => onCreateScene(target)}>Create artwork</Button>
  </div>}>
    <div className="storyboard-sheet">
      <strong>{scene.title}</strong>
      {scene.drafts.length > 1 ? <Select aria-label="Scene draft" value={draft.id} disabled={busy}
        onChange={event => {
          setMessage(''); setError('')
          select({ sceneId: target.sceneId, draftId: event.target.value })
        }}>
        {scene.drafts.map(row => <option key={row.id} value={row.id}>{row.main ? 'Main' : 'Alternate'} · {row.name} ({row.art.length})</option>)}
      </Select> : <small>{draft.main ? 'Main' : 'Alternate'} · {draft.name}</small>}
      <Button variant="ghost" disabled={busy} leadingIcon={<BookOpen />} onClick={() => { close(); onOpenScene(target) }}>Open manuscript</Button>
      {!draft.main && <small>Artwork stays with this alternate draft.</small>}
      {!art.length && <p className="illustration-help">No artwork for this draft. Link a saved image or video, or start a new prompt.</p>}
      {art.map((asset, index) => {
        const name = catalog.labels.get(asset.id)?.name || mediaCaption(asset)
        return <article key={asset.id}>
          <Button className="storyboard-preview" aria-label={'View ' + (asset.kind ?? 'image') + ' · ' + name} onClick={() => { setMessage(''); setSelected(asset.id) }}>
            <MediaThumbnail asset={asset} previewOnly />
          </Button>
          <div>
            <strong>{name}</strong>
            <div className="storyboard-item-tools">
              {index === 0 ? <small><Check size={15} /> Primary</small> : <Button disabled={busy} variant="ghost" onClick={() => void change(asset, 'primary')}>Set primary</Button>}
              <Button disabled={busy} variant="ghost" onClick={() => void change(asset, 'unlink')}>Unlink</Button>
            </div>
          </div>
        </article>
      })}
      {art.length > 0 && !message && <small>Unlinking keeps the original in Gallery.</small>}
      {message && <small role="status">{message}</small>}
      {error && !picker && <p role="alert" className="illustration-error">{error}</p>}
    </div>
    {picker && <GalleryPicker bookId={bookId} generation={{ bookId }} includeVideos capacity={1}
      attachedIds={art.map(asset => asset.id)} busy={busy} error={error} confirmLabel="Link to draft"
      onClose={() => { if (!busy) { setPicker(false); setError('') } }} onConfirm={items => void change(items[0], 'link')} />}
    {active && <GalleryViewer assets={assets} asset={active} bookId={bookId} catalog={catalog} group={groups.get(versionKey(active)) ?? []}
      count={art.length} position={position} onMove={index => setSelected(art[index].id)} onClose={() => setSelected(undefined)}
      draft={prepared.draft} onUse={(draft, park) => onStateChange({ ...prepared, draft: { ...draft, sceneTarget: target }, fromGallery: true, tab: 'generate',
        parked: park && prepared === state ? parkDraft(state.draft, state.parked) : prepared.parked })}
      onDone={notice => { setMessage(notice); setSelected(undefined) }} />}
  </IllustrationModal>
}
