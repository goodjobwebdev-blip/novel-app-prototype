import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { ChevronLeft, ChevronRight, Ellipsis } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import Select from '../../shared/ui/Select'
import { getIllustration, removeIllustration, saveIllustration } from '../../data/persistence'
import AreaEditButton from './AreaEditor'
import MediaVersions from './MediaVersions'
import { OrganizeItem } from './MediaOrganization'
import type { Organization } from './gallery-organization'
import GallerySourceAction from './GallerySourceAction'
import GeneratedMedia from './GeneratedMedia'
import IllustrationModal from './IllustrationModal'
import { MediaDetails, MediaDownload } from './ImageResults'
import { centeredImageView } from './image-gestures'
import { useImageQuery, useImageUrl } from './image-hooks'
import { availableImageCodex, deleteGalleryImage, notifyImageStore } from './image-store'
import { checkStorageHeadroom, prepareIllustration } from './illustration-image'
import type { GalleryImage, MediaGenerationDraft } from './image-generation-types'

type Props = {
  group: GalleryImage[]
  catalog: Organization
  asset: GalleryImage
  bookId?: string
  draft: MediaGenerationDraft
  position: number
  count: number
  onMove: (position: number) => void
  onClose: () => void
  onUse: (draft: MediaGenerationDraft) => void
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

function ViewerItem({ group, select, catalog, asset: initial, bookId, draft, position, count, onMove, onClose, onUse, onDone }: Props & { select: (id: string) => void }) {
  const [asset] = useState(initial)
  const url = useImageUrl(asset.image)
  const video = asset.kind === 'video'
  const [view, setView] = useState(centeredImageView)
  const [more, setMore] = useState(false)
  const swipe = useRef<{ id: number; x: number; y: number } | undefined>(undefined)
  const cancel = () => { swipe.current = undefined }
  const browse = (delta: number) => {
    const next = position + delta
    if (!more && next >= 0 && next < count) onMove(next)
  }
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (document.querySelector('dialog[aria-label="Compare versions"][open]')) return
      if (more || view.zoom !== 1 || event.altKey || event.metaKey || event.ctrlKey || (event.target as HTMLElement)?.tagName === 'VIDEO') return
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        browse(event.key === 'ArrowLeft' ? -1 : 1)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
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
    headerActions={<span className="media-review-progress" role="status">{position + 1} / {count}</span>}
    footer={<div className="gallery-viewer-footer">
      <IconButton aria-label="Previous item" className="viewer-previous" disabled={!position} onClick={() => browse(-1)}><ChevronLeft /></IconButton>
      {!video && <GallerySourceAction asset={asset} bookId={bookId} draft={draft} onUse={onUse} />}
      <IconButton aria-label="More" className="viewer-more" onClick={() => setMore(true)}><Ellipsis /></IconButton>
      <IconButton aria-label="Next item" className="viewer-next" disabled={position + 1 >= count} onClick={() => browse(1)}><ChevronRight /></IconButton>
    </div>}>
    <div className="gallery-stage" onPointerDownCapture={down} onPointerUp={release} onPointerCancel={cancel} onLostPointerCapture={cancel}>
      {url && <GeneratedMedia asset={asset} url={url} view={view} onChange={next => { if (next.zoom !== 1) cancel(); setView(next) }} />}
      {video && <div className="gallery-video-swipe">Swipe to browse</div>}
    </div>
    <MediaVersions group={group} active={initial} catalog={catalog} select={select} />
    {more && <GalleryActions group={group} catalog={catalog} draft={draft} onUse={onUse} asset={asset} url={url} bookId={bookId} onClose={() => setMore(false)} onDone={onDone} />}
  </IllustrationModal>
}

function GalleryActions({ group, catalog, asset, url, bookId, draft, onUse, onClose, onDone }: Pick<Props, 'group' | 'catalog' | 'asset' | 'bookId' | 'draft' | 'onUse' | 'onClose' | 'onDone'> & { url?: string }) {
  const { data: entries } = useImageQuery(() => availableImageCodex(bookId), [bookId], [])
  const [entryId, setEntryId] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const action = async (fn: () => Promise<void>) => {
    setMessage('')
    setBusy(true)
    try { await fn() } catch (reason) { setMessage(reason instanceof Error ? reason.message : 'Image action failed.') } finally { setBusy(false) }
  }
  const attach = async (asset: GalleryImage) => {
    if (!entryId) return false
    const previous = await getIllustration(entryId)
    if (previous && !window.confirm('Replace this Codex entry’s illustration? You can undo it from the entry.')) return false
    if ((asset.kind ?? 'image') !== 'image') throw new Error('Only still images can be used as Codex illustrations.')
    const pixels = await prepareIllustration(asset.image)
    await checkStorageHeadroom(pixels.image.size + pixels.thumbnail.size)
    await saveIllustration(entryId, pixels, { caption: asset.prompt.slice(0, 2000), alt: '', cropX: 50, cropY: 50 }, previous?.id)
    window.dispatchEvent(new CustomEvent('arc-illustrations-changed', { detail: { entryId } }))
    notifyImageStore()
    onDone('Added to Codex entry')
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
      <OrganizeItem data={catalog} asset={asset} />
      <GallerySourceAction secondary asset={asset} bookId={bookId} draft={draft} onUse={onUse} />
      <MediaDetails asset={asset} />
      {url && <MediaDownload asset={asset} url={url} />}
      {kind === 'image' && <>
        <AreaEditButton bookId={bookId} disabled={busy} source={{ id: asset.id, data: asset.image, width: asset.width, height: asset.height }} />
        {bookId && <div className="image-codex-action">
          <Select label="Codex entry" value={entryId} onChange={event => setEntryId(event.target.value)}>
            <option value="">Choose an entry</option>
            {entries.map(entry => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
          </Select>
          {!entries.length && <p>Create a Codex entry in this book first.</p>}
          <Button disabled={!entryId || busy} onClick={() => void action(async () => { await attach(asset) })}>Use in Codex</Button>
        </div>}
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
