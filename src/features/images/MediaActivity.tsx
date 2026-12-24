import type { ReviewItem } from './media-review'
import { useState } from 'react'
import { Activity, CircleAlert, Clock, LoaderCircle } from 'lucide-react'
import Button from '../../shared/ui/Button'
import type { ImageJob } from './image-generation-types'
import IllustrationModal from './IllustrationModal'
import { ImageAssetPreview } from './ImageResults'
import ImageJobs from './ImageResults'
import { useImageQuery } from './image-hooks'
import { getGalleryImage } from './image-store'
import './media-activity.css'

const active = (job: ImageJob) => job.status === 'running' || job.status === 'queued'
const attention = (job: ImageJob) => job.status === 'failed' || job.status === 'interrupted'

export function MediaActivity({ jobs, ready, onReview, error }: {
  jobs: ImageJob[]; ready: number; onReview: (items?: ReviewItem[]) => void; error: string
}) {
  const [open, setOpen] = useState(false)
  const running = jobs.filter(active).length
  const failed = jobs.filter(attention).length
  const label = [failed && `${failed} need${failed === 1 ? 's' : ''} attention`, running && `${running} active`, ready && `${ready} ready`].filter(Boolean).join(', ')
  return <>
    <Button className="media-activity" variant="ghost" aria-label="Activity" aria-description={label || undefined} title={label || 'Activity'}
      data-state={failed || error ? 'attention' : running ? 'active' : ready ? 'ready' : 'idle'}
      leadingIcon={failed || error ? <CircleAlert /> : running ? <LoaderCircle /> : <Activity />}
      onClick={() => setOpen(true)}>
      {failed ? failed === 1 ? '1 issue' : failed + ' issues' : error ? 'Error' : running ? running + ' active' : ready ? ready + ' ready' : 'Activity'}
    </Button>
    {open && <IllustrationModal title="Activity" onClose={() => setOpen(false)}>
      <div className="image-ui media-activity-body">
        <strong>All on device</strong>
        <p className="image-help" role="status">{label || 'No pending requests'}</p>
        <p className="image-help">Keep the app open while generating. Closing it or putting it to sleep may interrupt a request.</p>
        <ImageJobs onReview={items => { setOpen(false); onReview(items) }} />
      </div>
    </IllustrationModal>}
  </>
}

function RecentResult({ job }: { job: ImageJob }) {
  // A queue heartbeat must not recreate preview URLs or restart an open video.
  const { data: asset, error } = useImageQuery(() => getGalleryImage(job.assetId!), [job.assetId], undefined, true)
  return asset ? <ImageAssetPreview asset={asset} /> : <span>{error ? 'Unavailable' : 'Loading…'}</span>
}

export function RecentMedia({ jobs }: { jobs: ImageJob[] }) {
  const pending = jobs.filter(active).reverse()
  const results = jobs.filter(job => job.assetId && job.status === 'completed' && job.decision !== 'discarded')
    .sort((a, b) => (b.completedAt ?? b.createdAt) - (a.completedAt ?? a.createdAt))
  const recent = [...pending.slice(0, 3), ...results.slice(0, 6)]
  if (!recent.length) return null
  return <section className="recent-media" aria-label="Recent generations">
    <strong>Recent · All on device</strong>
    <div>{recent.map(job => <div key={job.id} title={job.prompt}>
      {active(job) ? <span><Clock size={18} />{job.status === 'running' ? 'Generating' : 'Queued'}</span> : <RecentResult job={job} />}
      <small>{job.bookTitle || 'Library'}</small>
    </div>)}</div>
  </section>
}
