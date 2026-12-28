import { batchKey } from './media-batch'
import { useGestureInterruption } from './useGestureInterruption'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { ChevronLeft, ChevronRight, Ellipsis } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import SaveToLook from '../studio/SaveToLook'
import SaveToCodex from './SaveToCodex'
import { removeIllustration } from '../../data/persistence'
import AreaEditButton from './AreaEditor'
import AssignScene from './BatchActions'
import MediaVersions, { Compare } from './MediaVersions'
import { OrganizeItem } from './MediaOrganization'
import type { Organization } from './gallery-organization'
import GalleryRecipe from './GalleryRecipe'
import GallerySourceAction from './GallerySourceAction'
import GeneratedMedia from './GeneratedMedia'
import IllustrationModal from './IllustrationModal'
import { MediaDetails } from './ImageResults'
import { MediaDownload } from './MediaDownload'
import { centeredImageView } from './image-gestures'
import { oversizedStill } from './illustration-image'
import { useImageUrl } from './image-hooks'
import { deleteGalleryImage } from './image-store'
import type { GalleryImage, MediaGenerationDraft } from './image-generation-types'

type Props = {
  assets: GalleryImage[]
  showBatch?: (asset: GalleryImage) => void
  group: GalleryImage[]
  catalog: Organization
  asset: GalleryImage
  bookId?: string
  draft: MediaGenerationDraft
  position: number
  count: number
  onMove: (position: number) => void
  onClose: () => void
  onUse: (draft: MediaGenerationDraft, park: boolean) => void
  onDone: (message: string) => void
}

// Retain the opened bytes through live query refreshes, never an adjacent index.
export default function GalleryViewer(props: Props) {
  return <GroupViewer key={props.asset.id} {...props} />
}

function GroupViewer(props: Props) {
  const [id, select] = useState(props.asset.id)
  const asset = props.group.find(item => item.id === id) ?? props.asset
  return <ViewerItem key={asset.id} {...props} asset={asset} select={select} />
}

function ViewerItem({ group, assets, showBatch, select, catalog, asset: initial, bookId, draft, position, count, onMove, onClose, onUse, onDone }: Props & { select: (id: string) => void }) {
  const [asset] = useState(initial)
  const url = useImageUrl(asset.image)
  const video = asset.kind === 'video'
  const [view, setView] = useState(centeredImageView)
  const [recipe, setRecipe] = useState(false)
  const canInspect = !video && asset.kept && !asset.entryId && asset.provider === 'novelai'
  const [more, setMore] = useState(false)
  const swipe = useRef<{ id: number; x: number; y: number } | undefined>(undefined)
  const cancel = () => { swipe.current = undefined }
  const browse = (delta: number) => {
    const next = position + delta
    if (!more && !recipe && next >= 0 && next < count) onMove(next)
  }
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (document.querySelector('dialog[aria-label="Compare versions"][open]')) return
      if (more || recipe || view.zoom !== 1 || event.altKey || event.metaKey || event.ctrlKey || (event.target as HTMLElement)?.tagName === 'VIDEO') return
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        browse(event.key === 'ArrowLeft' ? -1 : 1)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  useGestureInterruption(cancel)
  function down(event: PointerEvent<HTMLDivElement>) {
    if (swipe.current || event.isPrimary === false || event.button || view.zoom !== 1 || more ||
      event.clientX < 24 || event.clientX > window.innerWidth - 24 ||
      !(event.target as Element).closest('.image-gesture-surface, .gallery-video-swipe')) return cancel()
    swipe.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
    if (video) event.currentTarget.setPointerCapture(event.pointerId)
  }
  function release(event: PointerEvent) {
    const start = swipe.current
    cancel()
    if (!start || start.id !== event.pointerId || view.zoom !== 1) return
    const dx = event.clientX - start.x
    if (Math.abs(dx) >= 56 && Math.abs(dx) > Math.abs(event.clientY - start.y) * 1.5) browse(dx > 0 ? -1 : 1)
  }

  return <IllustrationModal fullScreen title={video ? 'Video' : 'Image'} onClose={onClose}
    headerActions={<><span className="media-review-progress" role="status">{position + 1} / {count}</span>
      {canInspect && <Button onClick={() => setRecipe(true)}>Recipe</Button>}</>}
    footer={<div className="gallery-viewer-footer">
      <IconButton aria-label="Previous item" className="viewer-previous" disabled={!position} onClick={() => browse(-1)}><ChevronLeft /></IconButton>
      {!video && <GallerySourceAction displayName={catalog.labels.get(asset.id)?.name} asset={asset} bookId={bookId} draft={draft} onUse={onUse} />}
      <IconButton aria-label="More" className="viewer-more" onClick={() => setMore(true)}><Ellipsis /></IconButton>
      <IconButton aria-label="Next item" className="viewer-next" disabled={position + 1 >= count} onClick={() => browse(1)}><ChevronRight /></IconButton>
    </div>}>
    <div className="gallery-stage" onPointerDownCapture={down} onPointerUp={release} onPointerCancel={cancel} onLostPointerCapture={cancel}>
      {url && <GeneratedMedia asset={asset} url={url} view={view} onChange={next => { if (next.zoom !== 1) cancel(); setView(next) }} />}
      {video && <div className="gallery-video-swipe">Swipe to browse</div>}
    </div>
    {oversizedStill(asset) && <p role="alert">This image exceeds 20 MiB and blocks Book backup. Use More → Download image to save a copy.</p>}
    <MediaVersions group={group} active={initial} catalog={catalog} select={select} />
    {recipe && <GalleryRecipe asset={asset} bookId={bookId} draft={draft} onUse={onUse} close={() => setRecipe(false)} />}
    {more && <GalleryActions inspect={canInspect ? () => { setMore(false); setRecipe(true) } : undefined} assets={assets} showBatch={showBatch} group={group} catalog={catalog} draft={draft} onUse={onUse} asset={asset} url={url} bookId={bookId} onClose={() => setMore(false)} onDone={onDone} />}
  </IllustrationModal>
}

function GalleryActions({ inspect, group, assets, showBatch, catalog, asset, url, bookId, draft, onUse, onClose, onDone }: Pick<Props, 'assets' | 'showBatch' | 'group' | 'catalog' | 'asset' | 'bookId' | 'draft' | 'onUse' | 'onClose' | 'onDone'> & { url?: string; inspect?: () => void }) {
  const alternatives = asset.batch ? assets.filter(row => row.batch && batchKey(row) === batchKey(asset))
    .sort((a, b) => a.batch!.position - b.batch!.position) : []
  const [compare, setCompare] = useState(false)
  const [assign, setAssign] = useState(false)
  const [codex, setCodex] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const action = async (fn: () => Promise<void>) => {
    setMessage('')
    setBusy(true)
    try { await fn() } catch (reason) { setMessage(reason instanceof Error ? reason.message : 'Image action failed.') } finally { setBusy(false) }
  }
  const remove = async (asset: GalleryImage) => {
    if (asset.entryId) {
      await removeIllustration(asset.entryId, asset.illustrationId!)
      window.dispatchEvent(new CustomEvent('arc-illustrations-changed', { detail: { entryId: asset.entryId } }))
    } else await deleteGalleryImage(asset.id)
  }
  const kind = asset.kind ?? 'image'
  const warning = asset.entryId
    ? 'Remove this illustration from its Codex entry? You can undo it from the entry.'
    : `Delete this ${kind} from Gallery and its Chat results? This cannot be undone.`
  return <IllustrationModal title="Media actions" onClose={() => { if (!busy) onClose() }}>
    <div className="image-gallery-viewer-actions">
      {inspect && <Button onClick={inspect}>Generation details</Button>}
      <OrganizeItem data={catalog} asset={asset} />
      <GallerySourceAction secondary displayName={catalog.labels.get(asset.id)?.name} asset={asset} bookId={bookId} draft={draft} onUse={onUse} />
      {asset.batch && <>
        {showBatch && <Button onClick={() => showBatch(asset)}>Show saved batch ({alternatives.length})</Button>}
        {alternatives.length > 1 && <Button onClick={() => setCompare(true)}>Compare outputs</Button>}
        {compare && alternatives.length > 1 && <Compare alternatives group={alternatives} active={alternatives.find(row => row.id === asset.id) ?? asset} catalog={catalog} close={() => setCompare(false)} />}
      </>}
      {bookId && asset.bookId === bookId && asset.batch && <>
        <Button onClick={() => setAssign(true)}>Assign to scene</Button>
        {assign && <AssignScene asset={asset} bookId={bookId} close={() => setAssign(false)} />}
      </>}
      <MediaDetails asset={asset} />
      {url && <MediaDownload asset={asset} url={url} />}
      {kind === 'image' && <>
        <AreaEditButton bookId={bookId} disabled={busy || oversizedStill(asset)} source={{ id: asset.id, data: asset.image, width: asset.width, height: asset.height,
          name: catalog.labels.get(asset.id)?.name, gallery: asset.kept ? { owner: asset.bookId, createdAt: asset.createdAt } : undefined }} />
        {bookId && asset.bookId === bookId && !asset.entryId && asset.kept && <SaveToLook bookId={bookId} asset={asset} done={onDone} />}
        {bookId && <Button disabled={busy} onClick={() => setCodex(true)}>Use in Codex</Button>}
        {bookId && codex && <SaveToCodex bookId={bookId} asset={asset} name={catalog.labels.get(asset.id)?.name}
          onClose={() => setCodex(false)} onDone={onDone} />}
      </>}
      {message && <p role="alert">{message}</p>}
      <Button className="image-danger-action" variant="danger" disabled={busy} onClick={() => {
        if (window.confirm(warning + (group.length > 1 ? " Only this version will be removed. Other versions and clips will stay." : ""))) void action(async () => {
          await remove(asset)
          onDone(asset.entryId ? 'Illustration removed. Undo in Codex.' : 'Deleted from Gallery and Chat.')
        })
      }}>{asset.entryId ? 'Remove illustration' : `Delete ${kind}`}</Button>
    </div>
  </IllustrationModal>
}
