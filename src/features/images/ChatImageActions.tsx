import { useState } from 'react'
import { database } from '../../data/persistence'
import Button from '../../shared/ui/Button'
import type { ChatImageAttach, ChatImageMode } from './chat-image-types'
import type { GalleryImage } from './image-generation-types'
import { checkStorageHeadroom, makeThumbnail } from './illustration-image'
import { decideImageJob, getGalleryImage, notifyImageStore } from './image-store'
import './chat-image-actions.css'

// Sent uploads remain part of the message. Saving a copy must not overwrite
// a generated result or turn the attachment into a live Gallery reference.
async function saveAttachment(asset: GalleryImage) {
  const id = `chat-saved-${asset.bookId}-${asset.id}`
  const original = await getGalleryImage(asset.id)
  if (original?.kept && original.bookId === asset.bookId) return
  await checkStorageHeadroom(asset.image.size)
  const thumbnail = await makeThumbnail(asset.image)
  const db = await database()
  const images = db.table('galleryImages')
  await db.transaction('rw', images, db.table('entities'), async () => {
    const book = await db.table('entities').get(asset.bookId)
    if (book?.type !== 'book') throw new Error('This book is no longer available.')
    if (await images.get(id)) return
    const copy: GalleryImage = { ...asset, id, kept: true, thumbnail, bookTitle: book.title, createdAt: Date.now() }
    await images.add(copy)
  })
  notifyImageStore()
}

export default function ChatImageActions({ asset, jobId, onAttach, onClose }: {
  asset: GalleryImage; jobId?: string; onAttach: ChatImageAttach; onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(asset.kept)
  const [error, setError] = useState('')
  if (asset.kind === 'video') return null

  async function act(mode: ChatImageMode | 'save') {
    setBusy(true)
    setError('')
    try {
      if (mode === 'save') {
        if (jobId) {
          await decideImageJob(jobId, true)
          if (!(await getGalleryImage(asset.id))?.kept) throw new Error('This result is no longer available.')
        } else await saveAttachment(asset)
        setSaved(true)
      } else {
        await onAttach(asset, mode)
        onClose()
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not use this image.')
    } finally { setBusy(false) }
  }
  return <div className="chat-image-actions">
    <Button disabled={busy} onClick={() => void act('discuss')}>Discuss in Chat</Button>
    <Button disabled={busy} onClick={() => void act('reference')}>Use as reference</Button>
    <Button disabled={busy} onClick={() => void act('modify')}>Modify image</Button>
    <Button disabled={busy || saved} onClick={() => void act('save')}>{saved ? 'Saved to Gallery' : 'Save to Gallery'}</Button>
    {error && <p role="alert">{error}</p>}
  </div>
}
