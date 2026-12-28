import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Check, Images, ImageOff, LoaderCircle, Maximize2, Plus, RotateCcw, X } from 'lucide-react'
import Button, { IconButton } from '../../../shared/ui/Button'
import ExpandableTextInput from '../../../shared/ui/ExpandableTextInput'
import { useImageUrl } from '../../images/image-hooks'
import type { Story } from '../../interactive-story/types'
import { readSceneGallery, saveToGallery, type ScenePicture } from './gallery'
import { useSceneViewer } from './SceneViewer'
import { useScenePictures } from './useScenePictures'
import { reviewIllustration, regenerateIllustration } from './queue'
import './gallery.css'

function caption(item: ScenePicture) {
  return `Turn ${item.turn} · Line ${item.line}`
}

function Thumbnail({ item, selected, select }: { item: ScenePicture; selected: boolean; select: () => void }) {
  const url = useImageUrl(item.asset?.thumbnail)
  return <button type="button" className="vn-gallery-thumb" aria-pressed={selected} onClick={select}>
    <span>
      {url ? <img alt="" src={url} loading="lazy" /> : <ImageOff aria-hidden="true" />}
      {item.pending && <LoaderCircle aria-label="Generating" />}
      {item.saved && <Check aria-label="Saved" />}
    </span>
    {caption(item)}
  </button>
}

function PictureActions({ item, busy }: { item: ScenePicture; busy: boolean }) {
  const directionId = useId()
  const [editing, setEditing] = useState(false)
  const [review, setReview] = useState<Awaited<ReturnType<typeof reviewIllustration>>>()
  const [direction, setDirection] = useState('')
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const locked = useRef(false)
  const disabled = working || busy

  useEffect(() => {
    if (!editing) return
    let current = true
    reviewIllustration(item.shot).then(result => {
      if (current) setReview(result)
    }).catch(reason => {
      if (current) setError(reason instanceof Error ? reason.message : 'Check your Images profile.')
    })
    return () => { current = false }
  }, [editing, item.shot.requestId])

  async function run(action: 'save' | 'regenerate') {
    if (locked.current || disabled) return
    locked.current = true
    setWorking(true)
    setError('')
    try {
      if (action === 'save') await saveToGallery(item.shot)
      else {
        if (!review) return
        await regenerateIllustration(item.shot, review.label, direction, review.version)
        setEditing(false)
        setDirection('')
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not update this illustration.')
    } finally {
      locked.current = false
      setWorking(false)
    }
  }

  return <div className="vn-gallery-actions">
    <div className="vn-gallery-meta">
      <strong>{caption(item)}</strong>
      {item.asset && <span>{item.asset.width} × {item.asset.height}</span>}
    </div>
    {item.pending && <span role="status">{item.asset ? 'Regenerating image…' : 'Generating image…'}</span>}
    {item.error && <span role="status">{item.asset && 'Your original is safe. '}{item.error}</span>}
    {error && <span role="alert">{error}</span>}
    {editing && !item.pending ? <>
      <div className="arc-field">
        <label className="arc-field__label" htmlFor={directionId}>One-time instructions (optional)</label>
        <ExpandableTextInput className="arc-input" id={directionId} aria-label="One-time instructions" dialogTitle="Image instructions"
          autoFocus rows={2} maxLength={2000} value={direction} disabled={working}
          placeholder="For example, move the train farther back." onChange={setDirection} />
      </div>
      {!review && !error && <small role="status">Checking model and reference images…</small>}
      {review && <>
        <small>{review.label}</small>
        <small>{review.references.length
          ? 'The image provider will receive these pictures in order — ' + review.references.join(' → ')
          : 'Text only. No reference images will be sent.'}</small>
      </>}
      <span>Generating one image may cost credits.{item.asset && ' This replaces the current image only if generation succeeds.'}</span>
      {item.asset && <small>The current picture will become Previous.{item.previous && ' The older picture will be removed.'}</small>}
      <div className="vn-gallery-buttons">
        <Button disabled={working} onClick={() => { setEditing(false); setError(''); setDirection('') }}>Cancel</Button>
        <Button variant="primary" disabled={disabled || !review} onClick={() => void run('regenerate')}>Generate image</Button>
      </div>
    </> : <div className="vn-gallery-buttons">
      {item.asset && <Button leadingIcon={item.saved ? <Check /> : <Plus />} disabled={disabled || item.saved}
        onClick={() => void run('save')}>{item.saved ? 'Saved to Gallery' : 'Save to Gallery'}</Button>}
      {item.shot.manual && !item.pending && <small>Use Illustrate on this line for NovelAI.</small>}
      {item.canRegenerate && !item.pending && <Button leadingIcon={<RotateCcw />} disabled={disabled}
        onClick={() => { setError(''); setReview(undefined); setEditing(true) }}>Regenerate image</Button>}
    </div>}
  </div>
}

type Props = { story: Story; busy: boolean }

function GalleryDialog({ story, busy, onClose }: Props & { onClose: () => void }) {
  const title = useId()
  const ref = useRef<HTMLDialogElement>(null)
  const read = useCallback(() => readSceneGallery(story), [story])
  const { rows, failed } = useScenePictures(read) ?? {}
  const { open, viewer } = useSceneViewer(rows, ref)
  const [selected, setSelected] = useState<string>()
  const item = rows?.find(row => row.shot.requestId === selected) ?? rows?.at(-1)
  const url = useImageUrl(item?.asset?.image)

  useLayoutEffect(() => {
    const node = ref.current!
    node.showModal()
    return () => node.close()
  }, [])

  return <dialog className="vn-gallery" ref={ref} aria-labelledby={title}
    onCancel={event => { event.preventDefault(); onClose() }}>
    <header>
      <h2 id={title}>Scene gallery</h2>
      <IconButton aria-label="Close scene gallery" onClick={onClose}><X /></IconButton>
    </header>
    {failed ? <p role="alert">Could not load this draft’s illustrations. Reopen the scene to try again.</p>
      : !rows ? <p role="status">Loading illustrations…</p>
      : !item ? <p>Illustrations will appear here as you reach them in this draft.</p>
      : <div className="vn-gallery-content">
        {item.asset ? <button type="button" className="vn-gallery-preview" aria-haspopup="dialog"
          aria-label={`View illustration for turn ${item.turn}, line ${item.line} full screen`}
          onClick={event => {
            setSelected(item.shot.requestId)
            open(item, event.currentTarget)
          }}>
          {url && <img src={url} alt="" />}
          <Maximize2 size={32} aria-hidden="true" />
        </button> : <div className="vn-gallery-preview">
          {item.pending ? <LoaderCircle aria-hidden="true" /> : <ImageOff aria-hidden="true" />}
        </div>}
        <PictureActions key={JSON.stringify([item.shot.requestId, item.shot.jobId, item.shot.previousAssetId, item.shot.replacementJobId])}
          item={item} busy={busy} />
        <div className="vn-gallery-grid" role="group" aria-label="Revealed illustrations">
          {rows.map(row => <Thumbnail key={row.shot.requestId} item={row} selected={row === item}
            select={() => {
              setSelected(row.shot.requestId)
              if (ref.current) ref.current.scrollTop = 0
            }} />)}
        </div>
      </div>}
    {viewer}
  </dialog>
}

export function SceneGallery({ story, busy }: Props) {
  const [open, setOpen] = useState(false)
  return <>
    <IconButton className="vn-gallery-toggle" aria-label="Scene gallery" aria-haspopup="dialog"
      onClick={() => setOpen(true)}><Images /></IconButton>
    {open && <GalleryDialog story={story} busy={busy} onClose={() => setOpen(false)} />}
  </>
}
