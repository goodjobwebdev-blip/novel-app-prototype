import { Check, Upload, X } from 'lucide-react'
import { removeBeat } from '../writing/scene-beats'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import Button, { IconButton } from '../../shared/ui/Button'
import ExpandableTextInput from '../../shared/ui/ExpandableTextInput'
import Input from '../../shared/ui/Input'
import { mediaCaption, MediaThumbnail } from '../images/MediaThumbnail'
import { useImageUrl } from '../images/image-hooks'
import type { MarkdownEditorHandle, EditorSelectionSnapshot } from './MarkdownEditor'
import { encodeDocumentBlock, rangeTouchesProtected, type DocumentBlock, type LocatedBlock } from './document-projection.ts'
import { listGalleryImages, imageId, notifyImageStore } from '../images/image-store'
import { database } from '../../data/persistence'
import { prepareIllustration, checkStorageHeadroom } from '../images/illustration-image'
import type { GalleryImage } from '../images/image-generation-types'

function ImagePicker({ images, selected, busy, choose, upload }: {
  images?: GalleryImage[]; selected?: GalleryImage; busy: boolean
  choose: (id: string) => void; upload: (file: File) => void
}) {
  const file = useRef<HTMLInputElement>(null)
  const [limit, setLimit] = useState(40)
  const preview = useImageUrl(selected?.image)
  return <div className="editor-image-picker">
    <div className="editor-image-tools">
      <strong>Saved images</strong>
      <Button leadingIcon={<Upload />} disabled={busy || !images} onClick={() => file.current?.click()}>Upload image</Button>
      <input hidden ref={file} type="file" accept="image/png,image/jpeg,image/webp" onChange={event => {
        const item = event.target.files?.[0]
        event.target.value = ''
        if (item) upload(item)
      }} />
    </div>
    {!images ? <p role="status">Loading images…</p> : !images.length ? <p>No saved images in this book yet.</p> :
      <div className="editor-image-grid" role="radiogroup" aria-label="Saved images">
        {images.slice(0, limit).map((asset, index) => {
          const checked = selected?.id === asset.id
          return <label key={asset.id}>
            <input type="radio" name="editor-image" value={asset.id} checked={checked} disabled={busy}
              aria-label={`Image ${index + 1}: ${mediaCaption(asset)}, ${asset.width} × ${asset.height}`}
              onChange={() => choose(asset.id)} />
            <MediaThumbnail asset={asset} />
            {checked && <Check className="editor-image-check" aria-hidden="true" />}
          </label>
        })}
        {images.length > limit && <Button disabled={busy} onClick={() => setLimit(limit + 40)}>Show more images</Button>}
      </div>}
    {selected && preview && <img className="editor-image-preview" src={preview}
      alt={`Selected image: ${mediaCaption(selected)}`} />}
  </div>
}

export type BlockEditRequest = { documentId: string; item: LocatedBlock; snapshot: EditorSelectionSnapshot }
export default function EditorBlocks({ bookId, editor, disabled, editRequest, insertImage = false, onInsertHandled, onEditRequestHandled }: {
  onEditRequestHandled?: () => void; insertImage?: boolean; onInsertHandled?: () => void; bookId: string; editor: RefObject<MarkdownEditorHandle | null>; disabled: boolean; editRequest: BlockEditRequest | null
}) {
  const [draft, setDraft] = useState<{ block: DocumentBlock; snapshot: EditorSelectionSnapshot; existing: boolean } | null>(null)
  const [images, setImages] = useState<GalleryImage[]>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!draft) return
    const previous = document.activeElement as HTMLElement | null
    dialog.current?.querySelector<HTMLElement>('textarea, input, select, button')?.focus()
    return () => { if (previous?.isConnected) previous.focus() }
  }, [Boolean(draft)])
  useEffect(() => { if (editRequest) { setDraft({ block: { ...editRequest.item.block }, snapshot: editRequest.snapshot, existing: true }); setError(''); onEditRequestHandled?.() } }, [editRequest])
  useEffect(() => {
    if (draft?.block.type !== 'image') { setImages(undefined); return }
    let current = true
    const initialId = draft.block.assetId
    void listGalleryImages(bookId).then(items => {
      if (!current) return
      const stills = items.filter(item => item.kind !== 'video')
      // Show the current image on the first page without reordering tiles on every tap.
      const index = stills.findIndex(item => item.id === initialId)
      if (index > 0) stills.unshift(...stills.splice(index, 1))
      if (initialId && index < 0) setError('Image unavailable. Choose a replacement.')
      setImages(stills)
    }).catch(() => {
      if (current) { setImages([]); setError('Could not load saved images.') }
    })
    return () => { current = false }
  }, [draft?.block.type, bookId])
  const patch = (value: Partial<DocumentBlock>) => setDraft((current) => current ? { ...current, block: { ...current.block, ...value } } : current)
  const start = (type: DocumentBlock['type']) => {
    const snapshot = editor.current?.captureSelection()
    if (!snapshot || rangeTouchesProtected(snapshot.document, snapshot.from, snapshot.to)) { setError('Place the cursor in the manuscript outside an existing block.'); return }
    // Insert before the selection; adding a block never silently deletes selected prose.
    const at = { ...snapshot, to: snapshot.from, text: '' }
    setDraft({ block: { id: imageId('block'), type, text: '', alt: '', caption: '' }, snapshot: at, existing: false }); setError('')
  }
  useEffect(() => { if (insertImage && !disabled) { start('image'); onInsertHandled?.() } }, [insertImage, disabled])
  const selected = images?.find(image => image.id === draft?.block.assetId)
  const choose = (assetId: string) => { patch({ assetId }); setError('') }
  const upload = async (file: File) => {
    setBusy(true); setError('')
    try {
      const pixels = await prepareIllustration(file)
      await checkStorageHeadroom(pixels.image.size + pixels.thumbnail.size)
      const asset: GalleryImage = { ...pixels, id: imageId('editor-image'), bookId, prompt: file.name, kept: true, kind: 'image', createdAt: Date.now() }
      await (await database()).table('galleryImages').add(asset)
      setImages(items => [asset, ...(items ?? [])])
      choose(asset.id)
      notifyImageStore()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save image.') } finally { setBusy(false) }
  }
  const apply = async (remove = false) => {
    if (!draft || busy) return
    if (remove && draft.block.type === 'beat') {
      let content: string
      try { content = removeBeat(draft.snapshot.document, draft.block.id) }
      catch (error) { setError(error instanceof Error ? error.message : 'Could not remove this beat.'); return }
      if (!editor.current?.replaceRange({ ...draft.snapshot, from: 0, to: draft.snapshot.document.length, text: draft.snapshot.document }, content, true)) { setError('The document changed. Reopen the beat.'); return }
      setDraft(null); return
    }
    let block = draft.block
    // Browsing Codex thumbnails must not create a gallery copy for each selection.
    if (!remove && block.type === 'image' && selected?.id.startsWith('codex:')) {
      setBusy(true); setError('')
      try {
        const { entryId: _entryId, illustrationId: _illustrationId, ...pixels } = selected
        const copy = { ...pixels, id: imageId('editor-image'), bookId, prompt: 'Editor image', kept: true, createdAt: Date.now() }
        await (await database()).table('galleryImages').add(copy)
        block = { ...block, assetId: copy.id }
        notifyImageStore()
      } catch (e) { setError(e instanceof Error ? e.message : 'Could not save image.'); return } finally { setBusy(false) }
    }
    const value = remove ? '' : encodeDocumentBlock(block)
    const separator = block.type === 'image' ? '\n' : '\n\n'
    const insert = draft.existing || remove ? value : separator + value + separator
    if (!editor.current?.replaceRange(draft.snapshot, insert, true)) { setError('The document changed. Close this panel and reopen the block to try again.'); return }
    setDraft(null)
  }
  return <>
    {error && !draft && <p role="alert">{error}</p>}
    {draft && createPortal(<div className="editor-block-backdrop"><section ref={dialog} role="dialog" aria-modal="true" aria-labelledby="editor-block-title" className="editor-block-dialog" onKeyDown={(event) => { if (event.key === 'Escape' && !busy) setDraft(null); if (event.key === 'Tab') { const controls = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)') ?? []); const first = controls[0], last = controls.at(-1); if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() } } }}>
      <header><h2 id="editor-block-title">{draft.existing ? 'Edit' : 'Insert'} {draft.block.type === 'image' ? 'image' : draft.block.type === 'beat' ? 'scene beat' : 'private comment'}</h2><IconButton className="editor-block-close" variant="ghost" disabled={busy} onClick={() => setDraft(null)} aria-label="Close block editor"><X aria-hidden="true" /></IconButton></header>
      {draft.block.type !== 'image' ? <>
        <p>{draft.block.type === 'beat' ? 'Planning visible to Chat. Used as the instruction when generating this beat, and excluded from manuscript context and read aloud.' : 'This block stays in your book and backups. It is excluded from AI requests and read aloud.'}</p>
        <ExpandableTextInput autoFocus value={draft.block.text || ''} onChange={(text) => patch({ text })} aria-label={draft.block.type === 'beat' ? 'Scene beat' : 'Private comment'} dialogTitle={draft.block.type === 'beat' ? 'Edit scene beat' : 'Edit private comment'} />
      </> : <div className="editor-image-fields">
        <ImagePicker images={images} selected={selected} busy={busy} choose={choose} upload={upload} />
        <Input label="Alternative text" disabled={busy} value={draft.block.alt || ''} onChange={(event) => patch({ alt: event.target.value })} />
        <Input label="Caption" disabled={busy} value={draft.block.caption || ''} onChange={(event) => patch({ caption: event.target.value })} />
        <p className="editor-image-note">Images stay in this book and its backups. AI requests and read aloud skip them.</p>
      </div>}
      {error && <p role="alert">{error}</p>}
      <footer>
        {draft.existing && <Button variant="danger" disabled={busy || disabled} onClick={() => apply(true)}>Remove block</Button>}
        <Button variant="ghost" disabled={busy} onClick={() => setDraft(null)}>Cancel</Button>
        <Button variant="primary" loading={busy} onClick={() => apply()}
          disabled={disabled || (draft.block.type === 'image' && !selected) || (draft.block.type === 'beat' && !draft.block.text?.trim())}>
          {busy ? 'Saving image…' : 'Apply'}
        </Button>
      </footer>
    </section></div>, document.body)}
  </>
}
