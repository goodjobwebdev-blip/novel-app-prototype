import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { ArrowLeft, ArrowRight, ArrowUp, Info, Undo2 } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import GeneratedMedia from './GeneratedMedia'
import IllustrationModal from './IllustrationModal'
import type { GalleryImage } from './image-generation-types'
import { centeredImageView } from './image-gestures'
import { useImageUrl } from './image-hooks'
import { getGalleryImage } from './image-store'
import { finishMediaReview, type ReviewAction, type ReviewDecision, type ReviewItem } from './media-review'
import './media-review.css'

function direction(dx: number, dy: number, threshold: number): ReviewAction | undefined {
  if (Math.abs(dx) >= threshold && Math.abs(dx) > Math.abs(dy) * 1.25) return dx > 0 ? 'keep' : 'discard'
  if (-dy >= threshold && -dy > Math.abs(dx) * 1.25) return 'later'
}

function ReviewStage({ asset, url, decide }: {
  asset: GalleryImage; url: string; decide: (action: ReviewAction) => void
}) {
  const [view, setView] = useState(centeredImageView)
  const [feedback, setFeedback] = useState<ReviewAction>()
  const start = useRef<{ id: number; x: number; y: number } | null>(null)
  function cancel() {
    start.current = null
    setFeedback(undefined)
  }
  function down(event: PointerEvent<HTMLDivElement>) {
    // Don't resume a swipe when a second finger lifts, even if a pinch ended at 1×.
    if (start.current || event.isPrimary === false || event.button !== 0 || view.zoom !== 1) return cancel()
    const target = event.target as Element
    const strip = target.closest('.media-review-video-swipe')
    // Native controls retarget pointer events to <video>. Never infer control
    // positions from the player size. Only the separate strip accepts swipes.
    if (!strip && !target.closest('.image-gesture-surface')) return
    strip?.setPointerCapture(event.pointerId)
    start.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
  }
  function track(event: PointerEvent<HTMLDivElement>, release: boolean) {
    const origin = start.current
    if (!origin || origin.id !== event.pointerId) return
    if (view.zoom !== 1) return cancel()
    const action = direction(event.clientX - origin.x, event.clientY - origin.y, release ? 56 : 12)
    if (!release) return setFeedback(action)
    cancel()
    if (action) decide(action)
  }
  return <div className="media-review-stage" data-decision={feedback}
    onPointerDownCapture={down} onPointerMove={event => track(event, false)}
    onPointerUp={event => track(event, true)} onPointerCancel={cancel} onLostPointerCapture={cancel}>
    <GeneratedMedia asset={asset} url={url} view={view} onChange={next => {
      if (next.zoom !== 1) cancel()
      setView(next)
    }} />
    {asset.kind === 'video' && <div className="media-review-video-swipe">Swipe here to decide</div>}
    {feedback && <span className="media-review-feedback" aria-hidden="true">
      {feedback === 'keep' ? 'Keep' : feedback === 'discard' ? 'Discard' : 'Decide later'}
    </span>}
  </div>
}

export default function MediaReview({ batch, onClose }: { batch: ReviewItem[]; onClose: () => void }) {
  const [history, setHistory] = useState<ReviewDecision[]>([])
  const [details, setDetails] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const current = batch[history.length]
  const [loaded, setLoaded] = useState<GalleryImage>()
  const asset = current && loaded?.id === current.assetId ? loaded : undefined
  const url = useImageUrl(asset?.image)

  // A queue refresh (for example a generation heartbeat) must not restart playback.
  useEffect(() => {
    if (!current) return
    let disposed = false
    void getGalleryImage(current.assetId).then(result => {
      if (disposed) return
      if (result) setLoaded(result)
      else setError('This result is no longer available. Choose Decide later to continue.')
    }).catch(() => {
      if (!disposed) setError('Could not load this result. Choose Decide later to continue.')
    })
    return () => { disposed = true }
  }, [current])

  function navigate(next: ReviewDecision[]) {
    setDetails(false)
    setError('')
    setLoaded(undefined)
    setHistory(next)
  }
  function decide(action: ReviewAction) {
    navigate([...history, { ...current, action }])
  }
  async function finish() {
    setSaving(true)
    setError('')
    try {
      await finishMediaReview(history)
      onClose()
    } catch {
      setError('Could not save your review. No decisions were applied. Try again.')
      setSaving(false)
    }
  }

  const kept = history.filter(item => item.action === 'keep').length
  const discarded = history.filter(item => item.action === 'discard').length
  const postponed = history.length - kept - discarded
  const header = current && <>
    <span className="media-review-progress" role="status">{history.length + 1} / {batch.length}</span>
    <IconButton aria-label="Generation details" aria-expanded={details} disabled={!asset} onClick={() => setDetails(!details)}><Info /></IconButton>
  </>
  const controls = <div className="media-review-controls">
    <IconButton aria-label="Undo" disabled={!history.length || saving} onClick={() => navigate(history.slice(0, -1))}><Undo2 /></IconButton>
    {current ? <>
      <Button disabled={!url} leadingIcon={<ArrowLeft />} onClick={() => decide('discard')}>Discard</Button>
      <Button leadingIcon={<ArrowUp />} onClick={() => decide('later')}>Decide later</Button>
      <Button disabled={!url} trailingIcon={<ArrowRight />} onClick={() => decide('keep')}>Keep</Button>
    </> : <Button variant="primary" loading={saving} onClick={() => void finish()}>Finish review</Button>}
  </div>
  return <IllustrationModal title="Review" fullScreen headerActions={header} footer={controls} onClose={() => { if (!saving) onClose() }}>
    {details && asset && <div className="media-review-details">
      <strong>{asset.modelAlias || asset.model}</strong>
      {asset.modelAlias && asset.model && asset.modelAlias !== asset.model && <span> · {asset.model}</span>}
      <p>{asset.prompt}</p>
    </div>}
    {current ? asset && url
      ? <ReviewStage key={current.jobId} asset={asset} url={url} decide={decide} />
      : !error && <p role="status">Loading result…</p>
      : <div className="media-review-summary">
        <strong role="status">{kept} kept · {discarded} discarded · {postponed} postponed</strong>
        {discarded > 0 && <p>Finishing will permanently delete discarded media.</p>}
      </div>}
    {error && <p role="alert">{error}</p>}
  </IllustrationModal>
}
