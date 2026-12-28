import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, Download, Expand, Trash2 } from 'lucide-react'
import NovelAiRetry, { novelAiOutcome } from './NovelAiRetry'
import Button from '../../shared/ui/Button'
import IllustrationModal from './IllustrationModal'
import AreaEditButton from './AreaEditor'
import OversizedEdit from './OversizedEdit'
import { oversizedStill } from './illustration-image'
import GeneratedMedia from './GeneratedMedia'
import ChatImageActions from './ChatImageActions'
import type { ChatImageAttach } from './chat-image-types'
import MediaReview from './MediaReview'
import { reviewBatch, type ReviewItem } from './media-review'
import { centeredImageView } from './image-gestures'
import { useImageQuery, useImageUrl } from './image-hooks'
import { batchTitle, groupBatches, batchKey } from './media-batch'
import { stopBatchJobs, cancelImageJob, clearImageQueue, clearSavedImageJobs, decideImageJob, getGalleryImage, hideImageFromChat, retryImageJob } from './image-store'
import { assignImageRequestNumbers, listQueueRequests, type QueueRequest } from './image-request-numbers'
import { imageProviderNames } from './image-settings'
import type { GalleryImage, ImageJob } from './image-generation-types'
export function MediaDownload({ asset, url }: { asset: GalleryImage; url: string }) {
  const kind = asset.kind ?? 'image'
  const extension = asset.image.type === 'image/jpeg' ? 'jpg' : asset.image.type === 'image/webp' ? 'webp' : asset.image.type === 'video/webm' ? 'webm' : kind === 'video' ? 'mp4' : 'png'
  return <a className="image-download" href={url} download={`arc-${kind}-${asset.id}.${extension}`}><Download size={18} /> Download {kind}</a>
}
export function MediaDetails({ asset }: { asset: GalleryImage }) {
  const kind = asset.kind ?? 'image'
  return <details className="image-result-metadata"><summary>Prompt and {kind} details</summary><p>{asset.prompt || 'Uploaded illustration'}</p>{asset.revisedPrompt && <p>Provider prompt: {asset.revisedPrompt}</p>}<dl><dt>Model</dt><dd>{asset.modelAlias || asset.model || `Uploaded ${kind}`}{asset.provider ? ` · ${imageProviderNames[asset.provider]}` : ''}</dd><dt>Dimensions</dt><dd>{asset.width} × {asset.height}{asset.requestedSize && ` (requested ${asset.requestedSize})`}</dd>{asset.mediaDurationMs !== undefined && <><dt>Video duration</dt><dd>{(asset.mediaDurationMs / 1000).toFixed(1)} s</dd></>}<dt>Created</dt><dd>{new Date(asset.createdAt).toLocaleString()}</dd>{asset.durationMs !== undefined && <><dt>Generation time</dt><dd>{Math.round(asset.durationMs / 1000)} s</dd></>}{asset.seed !== undefined && <><dt>Seed</dt><dd>{asset.seed}</dd></>}{asset.cost !== undefined && <><dt>Provider cost</dt><dd>${asset.cost.toFixed(4)}</dd></>}{asset.bookTitle && <><dt>Book</dt><dd>{asset.bookTitle}</dd></>}</dl></details>
}
export function GeneratedImageViewer({ asset, onClose, actions }: { asset: GalleryImage; onClose: () => void; actions?: ReactNode }) {
  const url = useImageUrl(asset.image)
  const [view, setView] = useState({ ...centeredImageView })
  const kind = asset.kind ?? 'image'
  return <IllustrationModal title={kind === 'video' ? 'Video' : 'Image'} fullScreen onClose={onClose}>
    {url && <GeneratedMedia asset={asset} url={url} view={view} onChange={setView} />}
    <div className="image-viewer-actions">
      {url && <MediaDownload asset={asset} url={url} />}
      {kind === 'image' && !oversizedStill(asset) && <AreaEditButton bookId={asset.bookId}
        source={{ id: asset.id, data: asset.image, width: asset.width, height: asset.height,
          gallery: asset.kept ? { owner: asset.bookId, createdAt: asset.createdAt } : undefined }} />}
      {actions}
    </div>
    <MediaDetails asset={asset} />
  </IllustrationModal>
}
export function ImageAssetPreview({ asset, renderViewerActions, onOpen }: { asset: GalleryImage; renderViewerActions?: (close: () => void) => ReactNode; onOpen?: () => void }) {
  const kind = asset.kind ?? 'image'
  const preview = useImageUrl(asset.thumbnail?.size ? asset.thumbnail : kind === 'image' ? asset.image : undefined)
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  return <><button type="button" className="image-result-preview" onClick={() => { onOpen?.(); setOpen(true) }} aria-label={`View ${kind} and prompt`}>{preview && <img loading="lazy" src={preview} alt={asset.prompt || (kind === 'video' ? 'Generated video' : 'Book illustration')} />}{kind === 'video' && <span className="image-video-badge">Video</span>}<Expand aria-hidden="true" size={20} /></button>{open && <GeneratedImageViewer asset={asset} onClose={close} actions={renderViewerActions?.(close)} />}</>
}
function JobResult({ job, chat, onAttach }: { job: ImageJob; chat: boolean; onAttach?: ChatImageAttach }) {
  const { data: asset, error: loadError } = useImageQuery(() => job.assetId ? getGalleryImage(job.assetId) : Promise.resolve(undefined), [job.assetId], undefined, true)
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const action = async (fn: () => Promise<void>) => { setBusy(true); setError(''); try { await fn() } catch (e) { setError(e instanceof Error ? e.message : 'Image action failed.') } finally { setBusy(false) } }
  const kind = job.task?.endsWith('video') ? 'video' : 'image'
  const oversized = asset && oversizedStill(asset)
  const download = useImageUrl(oversized && !job.decision ? asset.image : undefined)
  if (job.decision === 'discarded') return <p className="image-help">{kind === 'video' ? 'Video' : 'Image'} discarded</p>
  const preview = asset && <ImageAssetPreview asset={asset} renderViewerActions={close =>
    chat && onAttach && <ChatImageActions asset={asset} jobId={job.id} onAttach={onAttach} onClose={close} />} />
  return <div className="image-job-result">
    {preview ?? <p className="image-job-placeholder">{loadError || `Loading ${kind}…`}</p>}
    {download && <OversizedEdit url={download} />}
    <div className="image-actions">
      {!job.decision && asset && <>
        {!oversized && <button disabled={busy} type="button" onClick={() => { void action(() => decideImageJob(job.id, true)) }}>Keep {kind}</button>}
        <button disabled={busy} type="button" onClick={() => { void action(async () => {
          await decideImageJob(job.id, false)
          if (!chat) await clearImageQueue([job.id])
        }) }}>Discard</button>
      </>}
      {job.decision === 'kept' && <span>Saved to gallery</span>}
      {chat && <button disabled={busy} type="button" onClick={() => { void action(() => hideImageFromChat(job.id)) }}><Trash2 size={16} /> Remove from chat</button>}
    </div>
    {error && <p role="alert">{error}</p>}
  </div>
}
export default function ImageJobs({ proposalId, messageId, direct = false, showPrompt = false, onAttach, onReview }: { onReview?: (items?: ReviewItem[]) => void; proposalId?: string; messageId?: string; direct?: boolean; showPrompt?: boolean; onAttach?: ChatImageAttach }) {
  const { data: jobs, error } = useImageQuery(listQueueRequests, [], [])
  const [limit, setLimit] = useState(30), [clearing, setClearing] = useState(false)
  const [expandedJobs, setExpandedJobs] = useState<Set<string>>(() => new Set())
  const idPrefix = useId()
  const toggleJob = (id: string) => setExpandedJobs(previous => {
    const next = new Set(previous)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const [now, setNow] = useState(Date.now()), [actionError, setActionError] = useState('')
  const [review, setReview] = useState<ImageJob>()
  const [viewer, setViewer] = useState<{ asset: GalleryImage; jobId: string }>()
  const closeViewer = () => setViewer(undefined)
  // Imported and forked chat history may have arrived without a local number.
  useEffect(() => {
    const missing = jobs.filter(job => job.requestNumber === undefined)
    if (missing.length) void assignImageRequestNumbers(missing.map(job => job.id)).catch(() => setActionError('Could not number generation history.'))
  }, [jobs])
  const chat = Boolean(proposalId || direct)
  const matching = useMemo(() => jobs.filter(job => {
    if (direct) return job.messageId === messageId && Boolean(job.directUserMessageId) && !job.hiddenInChat
    if (proposalId) return job.proposalId === proposalId && job.messageId === messageId && !job.hiddenInChat
    return !job.hiddenInQueue && !job.vnShot
  }).sort((a, b) => b.createdAt - a.createdAt || (b.requestNumber ?? -1) - (a.requestNumber ?? -1) || b.id.localeCompare(a.id)), [jobs, direct, messageId, proposalId])
  const pendingReview = useMemo(() => chat ? [] : reviewBatch(matching), [chat, matching])
  const [batch, setBatch] = useState<ReviewItem[]>()
  const running = matching.some(job => job.status === 'running')
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running])
  // Older active requests stay visible even when they finish outside the current page.
  const [retained, setRetained] = useState<Set<string>>(() => new Set())
  useEffect(() => {
    const olderActive = matching.slice(limit).filter(job => job.status === 'queued' || job.status === 'running')
    if (olderActive.some(job => !retained.has(job.id))) setRetained(new Set([...retained, ...olderActive.map(job => job.id)]))
  }, [matching, limit, retained])
  const visible = matching.filter((job, i) => i < limit || retained.has(job.id) || job.status === 'queued' || job.status === 'running')
  const saved = matching.filter(job => job.status === 'completed' && job.decision === 'kept')
  const latest = matching.reduce<QueueRequest | undefined>((last, job) => {
    if (job.status !== 'completed' || !job.assetId || job.decision === 'discarded') return last
    return !last || (job.completedAt ?? job.createdAt) > (last.completedAt ?? last.createdAt) ? job : last
  }, undefined)
  const openLatest = async () => {
    if (!latest?.assetId) return
    const asset = await getGalleryImage(latest.assetId)
    if (!asset) throw new Error('This result is no longer available.')
    setViewer({ asset, jobId: latest.id })
  }
  const action = (fn: () => Promise<unknown>) => { setActionError(''); void fn().catch((e) => setActionError(e instanceof Error ? e.message : 'Could not update this job.')) }
  const clear = async () => {
    const activeJobs = matching.some((j) => ['queued', 'running'].includes(j.status))
    const unkept = matching.some((j) => j.status === 'completed' && j.assetId && !j.decision)
    const warning = [
      'Clear the queue?',
      activeJobs ? 'Queued work will be cancelled and active requests stopped locally.' : '',
      unkept ? 'Unkept images and videos will be discarded, including their chat results.' : '',
      'Kept gallery images and their chat attachments stay saved.',
      matching.some((j) => j.status === 'running') ? 'The provider may still finish or charge for requests already sent.' : '',
    ].filter(Boolean).join(' ')
    if ((activeJobs || unkept) && !window.confirm(warning)) return
    setClearing(true); setActionError('')
    try { await clearImageQueue(matching.map((j) => j.id)) }
    catch (e) { setActionError(e instanceof Error ? e.message : 'Could not clear the queue.') }
    finally { setClearing(false) }
  }
  const jobCard = (job: QueueRequest) => {
    const pending = job.status === 'queued' || job.status === 'running'
    const novelAi = job.provider === 'novelai'
    const retryable = ['failed', 'interrupted', 'cancelled', 'awaiting-confirmation'].includes(job.status) && !job.novelAiRetryId
    const status = job.novelAiRetryId ? 'Retried' : job.status === 'awaiting-confirmation' ? 'Needs confirmation'
      : novelAi && retryable && job.novelAiSubmitted !== false ? job.status + ' · Possible charge'
      : novelAi && job.status === 'running' && job.novelAiSubmitted === false ? 'Checking request' : undefined
    const prompt = job.prompt.trim()
    const excerpt = prompt.length > 90 ? prompt.slice(0, 89) + '…' : prompt
    const expanded = expandedJobs.has(job.id)
    const bodyId = `${idPrefix}-${job.id}`
    const size = job.size.kind ? job.size.value : `${job.size.width} × ${job.size.height}`
    return <article className="image-job" data-attention={retryable && job.status !== 'cancelled'} key={job.id}>
      <header><button type="button" className="image-job-toggle" aria-expanded={expanded} aria-controls={bodyId} onClick={() => toggleJob(job.id)}>
        {expanded ? <ChevronDown aria-hidden="true" size={18} /> : <ChevronRight aria-hidden="true" size={18} />}
        <span className="image-job-heading"><strong>{job.batch && 'Output ' + job.batch.position + ' · '}#{job.requestNumber ?? '…'} {excerpt}</strong><small>{job.modelAlias} · {job.task?.endsWith('video') ? `${job.video?.resolution ?? size}${job.video?.duration ? ` · ${job.video.duration} s` : ''}` : size}{!chat ? ` · ${job.bookTitle || 'Library'}` : ''}</small></span>
        <span className="image-job-status">{status ?? (job.status === 'running' ? `Generating · ${Math.max(0, Math.floor((now - (job.startedAt ?? now)) / 1000))} s` : job.status === 'queued' ? `Queued · position ${jobs.filter((item) => item.provider === job.provider && item.status === 'queued').findIndex((item) => item.id === job.id) + 1}` : job.decision === 'kept' ? 'Saved' : job.status)}</span>
      </button></header>
      {expanded && <div id={bodyId} className="image-job-body">
        {(showPrompt || !chat) && <p className="image-prompt-preview">{job.prompt}</p>}
        {!chat && <strong>{job.bookTitle || 'Library'}</strong>}
        {job.error && <p role="alert">{job.error}</p>}
        {pending && <div className="image-job-result"><div className="image-job-placeholder">
          <span>Waiting for preview</span>
          {job.status === 'running' && <small>Stopping does not guarantee the provider cancels its charge.</small>}
        </div></div>}
        {job.status === 'completed' && <JobResult job={job} chat={chat} onAttach={onAttach} />}
        {retryable && <p className="image-help">{novelAi ? novelAiOutcome(job) : job.providerJobId
          ? 'Check the existing provider request without submitting another.'
          : 'Retrying creates a new generation and may charge you again. Check the provider first.'}</p>}
        <div className="image-actions">
          {pending && <button type="button" onClick={() => action(() => cancelImageJob(job.id))}>{job.status === 'running' ? 'Stop waiting' : 'Cancel queued image'}</button>}
          {retryable && (novelAi ? !job.hiddenInQueue && <button type="button" onClick={() => setReview(job)}>
            {job.status === 'awaiting-confirmation' ? 'Review and confirm' : 'Review retry'}
          </button> : <button type="button" onClick={() => {
            if (job.providerJobId || window.confirm('Start a new generation? You may be charged again.')) action(() => retryImageJob(job.id))
          }}>{job.providerJobId ? 'Check existing result' : 'Retry as new generation'}</button>)}
          {!chat && !pending && (job.status !== 'completed' || job.decision || !job.assetId) && <button type="button" disabled={clearing} onClick={() => action(() => clearImageQueue([job.id]))}>Remove from queue</button>}
        </div>
      </div>}
    </article>
  }
  const batches = useMemo(() => groupBatches(jobs), [jobs])
  const rendered = new Set<string>()
  function activityRow(job: QueueRequest) {
    if (!job.batch || !onReview || chat || job.chatId || job.vnShot) return jobCard(job)
    const key = batchKey(job)
    if (rendered.has(key)) return null
    rendered.add(key)
    const group = batches.get(key)!
    const items = reviewBatch(group)
    const counts = new Map<string, number>()
    for (const member of group) {
      const status = member.status === 'running' ? 'generating' : member.status
      counts.set(status, 1 + (counts.get(status) ?? 0))
    }
    const total = job.batch.count
    const missing = total - group.length
    const kind = job.task?.endsWith('video') ? 'videos' : 'images'
    return <details className="activity-batch" key={key}>
      <summary>
        <strong>{batchTitle(job)}</strong>
        <small>{total} {kind} · {[...counts].map(([status, count]) => count + ' ' + status).join(' · ')}{missing > 0 && ' · ' + missing + ' outside history'}</small>
      </summary>
      <div className="preset-actions">
        {!!items.length && <Button variant="primary" onClick={() => onReview?.(items)}>Review batch ({items.length})</Button>}
        {counts.has('queued') && <Button onClick={() => action(() => stopBatchJobs(group, 'queued'))}>Cancel queued</Button>}
        {counts.has('generating') && <Button onClick={() => {
          if (window.confirm('Stop waiting for active results? The provider may still finish and charge for them.')) action(() => stopBatchJobs(group, 'running'))
        }}>Stop waiting</Button>}
      </div>
      {group.filter(row => !row.hiddenInQueue).map(jobCard)}
    </details>
  }
  const cleanup = <>
    <Button disabled={clearing || !saved.length} onClick={() => action(() => clearSavedImageJobs(saved.map(job => job.id)))}>Clear saved from queue</Button>
    <Button variant="ghost" disabled={clearing} onClick={() => { void clear() }}>Clear queue</Button>
  </>
  return <div className="image-jobs">
    {matching.length > 0 && <div className="image-queue-actions">
      <span>{matching.length} {matching.length === 1 ? 'generation' : 'generations'}</span>
      <Button variant="primary" disabled={!latest} onClick={() => action(openLatest)}>Open latest result</Button>
      {!chat && <>
        <Button disabled={clearing || !pendingReview.length} onClick={() => onReview ? onReview() : setBatch(pendingReview)}>Review ({pendingReview.length})</Button>
        {onReview ? <details className="media-cleanup">
          <summary>Manage queue</summary>
          <p>Clear saved hides kept requests only. Clear queue also cancels pending work and deletes unkept results.</p>
          <div>{cleanup}</div>
        </details> : cleanup}
      </>}
    </div>}
    {review && <NovelAiRetry job={review} close={() => setReview(undefined)} />}
    {batch && <MediaReview batch={batch} onClose={() => setBatch(undefined)} />}
    {viewer && <GeneratedImageViewer asset={viewer.asset} onClose={closeViewer} actions={chat && onAttach &&
      <ChatImageActions asset={viewer.asset} jobId={viewer.jobId} onAttach={onAttach} onClose={closeViewer} />} />}
    {(error || actionError) && <p role="alert">{error || actionError}</p>}
    {!visible.length && !chat && <p className="image-help">Your generation queue is empty.</p>}
    <div className="image-job-list">{visible.map(activityRow)}</div>
    {visible.length < matching.length && <button type="button" onClick={() => setLimit(limit + 30)}>Show earlier generations</button>}
  </div>
}
