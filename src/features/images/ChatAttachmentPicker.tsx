import { useEffect, useRef, useState } from 'react'
import { AtSign, Camera, Check, Image, MessageCircle, Pencil, Pin, Plus, Upload, X } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import type { ChatAttachment } from './chat-attachments'
import type { ChatImageMode } from './chat-image-types'
import AreaEditButton from './AreaEditor'
import GalleryPicker from './GalleryPicker'
import { sourceFromBlob, sourceFromGallery } from './generation-source'
import { checkStorageHeadroom } from './illustration-image'
import IllustrationModal from './IllustrationModal'
import type { GalleryImage, GenerationSource } from './image-generation-types'
import { useImageUrl } from './image-hooks'
import './chat-attachment-picker.css'

type PickerProps = {
  bookId: string
  items: ChatAttachment[]
  disabled?: boolean
  onAdd: (sources: GenerationSource[]) => Promise<void>
  onBookReferences: () => void
}

const imageTypes = 'image/png,image/jpeg,image/webp'

export function ChatAttachmentPicker({ bookId, items, disabled, onAdd, onBookReferences }: PickerProps) {
  const [sheet, setSheet] = useState<'picker' | 'gallery'>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const upload = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  async function add(images: (File | GalleryImage)[]) {
    if (!images.length || busy || disabled) return
    setBusy(true)
    setError('')
    try {
      await checkStorageHeadroom(images.reduce((sum, file) => sum + ('image' in file ? file.image.size : file.size), 0))
      const sources: GenerationSource[] = []
      // Decode in order to keep only one full-resolution bitmap in memory.
      for (const image of images) {
        if (!mounted.current) return
        sources.push(await ('image' in image ? sourceFromGallery(image) : sourceFromBlob(image, 'upload:' + crypto.randomUUID(), image.name)))
      }
      if (!mounted.current) return
      await onAdd(sources)
      setSheet(undefined)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not attach the selected images.')
    } finally { setBusy(false) }
  }
  function selectFiles(input: HTMLInputElement) {
    const files = Array.from(input.files ?? [])
    input.value = ''
    void add(files)
  }
  function close() { if (!busy) setSheet(undefined) }

  return <>
    <IconButton aria-label="Add attachments" aria-haspopup="dialog" disabled={disabled}
      onClick={() => { setError(''); setSheet('picker') }}><Plus /></IconButton>
    {sheet === 'picker' && <IllustrationModal title="Add attachments" onClose={close}>
      <input ref={upload} hidden type="file" accept={imageTypes} multiple onChange={event => selectFiles(event.currentTarget)} />
      <input ref={camera} hidden type="file" accept={imageTypes} capture="environment" onChange={event => selectFiles(event.currentTarget)} />
      <div className="chat-attachment-options">
        <Button leadingIcon={<Upload />} disabled={busy} onClick={() => upload.current?.click()}>Upload</Button>
        <Button leadingIcon={<Camera />} disabled={busy} onClick={() => camera.current?.click()}>Camera</Button>
        <Button leadingIcon={<Image />} disabled={busy} onClick={() => { setError(''); setSheet('gallery') }}>Gallery</Button>
        <Button leadingIcon={<AtSign />} disabled={busy} onClick={() => { close(); onBookReferences() }}>Book references</Button>
      </div>
      <p className="illustration-help">Tap a thumbnail to discuss, reference or modify the image.</p>
      {busy && <p role="status">Attaching images…</p>}
      {error && <p className="illustration-error" role="alert">{error}</p>}
    </IllustrationModal>}
    {sheet === 'gallery' && <GalleryPicker bookId={bookId} capacity={Infinity} attachedIds={items.map(item => item.source.id)}
      busy={busy} error={error} confirmLabel="Attach images" onClose={close} onConfirm={images => void add(images)} />}
  </>
}

const modes = {
  discuss: { title: 'Discuss', description: 'Ask a vision model about this image.', Icon: MessageCircle },
  reference: { title: 'Reference', description: 'Guide a new image with this reference.', Icon: Image },
  modify: { title: 'Modify', description: 'Edit a copy and keep the original.', Icon: Pencil },
}

function Thumbnail({ item, index, disabled, onOpen, onRemove }: {
  item: ChatAttachment; index: number; disabled: boolean; onOpen: () => void; onRemove: () => void
}) {
  const url = useImageUrl(item.source.data)
  const label = item.source.name || 'Image ' + (index + 1)
  const title = modes[item.mode].title
  return <li>
    <Button className="chat-attachment-thumb" aria-haspopup="dialog" disabled={disabled} onClick={onOpen}
      aria-label={`${label}, ${title}${item.pinned ? ', pinned' : ''}. Choose image action`}>
      {url && <img alt="" src={url} />}
      <span>{item.pinned && <Pin aria-hidden="true" size={12} />}{title}</span>
    </Button>
    <IconButton aria-label={`Remove ${label}`} className="chat-attachment-remove" disabled={disabled} onClick={onRemove}><X /></IconButton>
  </li>
}

export function ChatAttachmentStrip({ items, disabled, onChange, bookId }: {
  bookId?: string
  items: ChatAttachment[]; disabled?: boolean; onChange: (items: ChatAttachment[]) => Promise<void>
}) {
  const [activeId, setActiveId] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = items.find(item => item.source.id === activeId)
  if (!items.length) return null
  const blocked = Boolean(disabled || busy)
  async function change(next: ChatAttachment[]) {
    if (blocked) return
    setBusy(true)
    setError('')
    try { await onChange(next); setActiveId(undefined) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not update attachments.') }
    finally { setBusy(false) }
  }
  function select(mode: ChatImageMode, pinned: boolean) {
    void change(items.map(item => item === active ? { ...item, mode, pinned, standby: false } : item))
  }
  const alert = error && <p className="illustration-error" role="alert">{error}</p>
  return <>
    <ul className="chat-attachment-strip" aria-label="Attached images">
      {items.map((item, index) => <Thumbnail key={item.source.id} item={item} index={index} disabled={blocked}
        onOpen={() => { setError(''); setActiveId(item.source.id) }}
        onRemove={() => void change(items.filter(other => other !== item))} />)}
    </ul>
    {active ? <IllustrationModal title="Image action" onClose={() => { if (!busy) { setError(''); setActiveId(undefined) } }}>
      <div className="chat-attachment-options">
        {(Object.keys(modes) as ChatImageMode[]).map(mode => {
          const { title, description, Icon } = modes[mode]
          const selected = active.mode === mode
          return <Button key={mode} aria-label={title} aria-pressed={selected} disabled={blocked} leadingIcon={<Icon />}
            trailingIcon={selected ? <Check /> : undefined} onClick={() => select(mode, mode === 'reference' && active.pinned)}>
            {title}<small>{description}</small>
          </Button>
        })}
        {active.mode === 'modify' && <AreaEditButton bookId={bookId} source={active.source} disabled={blocked} />}
        <Button disabled={blocked} leadingIcon={<Pin />} aria-pressed={active.pinned}
          onClick={() => select('reference', !active.pinned)}>{active.pinned ? 'Unpin reference' : 'Pin as reference'}</Button>
      </div>
      <p className="illustration-help">Pinned references stay available for future image requests in this conversation. Other images apply to one message.</p>
      {alert}
    </IllustrationModal> : alert}
  </>
}
