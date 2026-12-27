import { InpaintPreview } from './NovelAiArea'
import { useRef, useState } from 'react'
import Button from '../../shared/ui/Button'
import IllustrationModal from './IllustrationModal'
import type { QueueRequest } from './image-request-numbers'
import type { ImageJob } from './image-generation-types'
import { BasePreview } from './NovelAiBase'
import { baseSignature } from './novelai-base'
import { evaluateNovelAiRequest, inpaintSignature } from './novelai-pricing'
import { ReferencePreview } from './NovelAiReference'
import { referenceSignature } from './novelai-reference'
import { ReferenceCost } from './NovelAiBilling'
import { retryImageJob } from './image-store'
import { novelAiImageModels } from './novelai-image'
import { maySpendAnlas } from './novelai-usage'

export function novelAiOutcome(job: ImageJob) {
  return job.novelAiSubmitted === false
    ? 'No generation was sent.'
    : 'NovelAI may have processed and charged for this request. Check your usage before generating again.'
}

// Keep the exact snapshot on screen while Activity receives cross-tab updates.
export default function NovelAiRetry({ job, close }: { job: ImageJob; close: () => void }) {
  const [allowed] = useState(() => maySpendAnlas(job.localConnectionFingerprint))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const model = novelAiImageModels.find(item => item.id === job.model)
  const { requestNumber: _display, ...request } = job as QueueRequest
  const estimate = evaluateNovelAiRequest(request)
  const paid = !!(job.novelaiInpaint || job.novelaiReference || job.novelaiBase)
  const sampling = estimate.kind === 'unsupported' ? undefined : estimate.settings.sampling
  const confirm = async () => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    try {
      await retryImageJob(job.id, { job, allowed, inpaint: job.novelaiInpaint && inpaintSignature(request), base: job.novelaiBase && baseSignature(job), reference: job.novelaiReference && referenceSignature(job) })
      close()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not queue this generation.')
      pending.current = false
      setBusy(false)
    }
  }
  return <IllustrationModal title="Review NovelAI generation" onClose={() => { if (!pending.current) close() }}
    footer={<><Button disabled={busy} onClick={close}>Cancel</Button>
      <Button variant="primary" loading={busy} disabled={!!error || !sampling || (paid && !allowed)} onClick={() => void confirm()}>
        {paid ? 'Approve charge' : 'Generate one image'}
      </Button></>}>
    <div className={paid ? 'media-sheet-body nai-paid-review' : 'media-sheet-body'}>
      <strong>{model?.name ?? 'NovelAI'} · {job.model}</strong>
      {sampling
        ? !job.novelaiInpaint && <small>{job.size.value} · {sampling.steps} steps · Prompt guidance {sampling.scale} · Seed {job.imageSeed ?? 'random'}</small>
        : <p role="alert">{estimate.reason}</p>}
      {job.novelaiInpaint && sampling && <>
        <InpaintPreview spec={job} />
        <strong>{allowed ? 'Approve this selection for one more edit?' : 'Spending protection blocks inpainting.'}</strong>
      </>}
      {job.novelaiBase && job.sources?.[0] && sampling && <>
        <BasePreview image={job.sources[0]} settings={job.novelaiBase} />
        <strong>{allowed ? 'Send this base image again for one variation?' : 'Spending protection blocks base images.'}</strong>
      </>}
      {job.novelaiReference && sampling && <>
        <ReferenceCost estimate={estimate} />
        <ReferencePreview item={job.novelaiReference} />
        <strong>{allowed ? 'Upload the reference again and generate one image?' : 'Paid reference blocked. Use Create for text only.'}</strong>
      </>}
      {job.novelaiVibe && <small>Cached Vibe · {job.novelaiVibe.source.name} · Strength {job.novelaiVibe.strength} · Information Extracted {job.novelaiVibe.extraction}</small>}
      <p>{novelAiOutcome(job)}</p>
      <p>{allowed ? 'Spending enabled for the original connection.' : 'Spending protection on. Only a verified free generation can proceed.'}
        {' '}A new generation may incur {job.novelAiSubmitted === false ? 'a charge' : 'another charge'}{estimate.paid != null && ' of about ' + estimate.paid + ' Anlas'}.</p>
      {error && <p role="alert">{error}</p>}
      <strong>Prompt</strong><blockquote>{job.prompt}</blockquote>
      {job.novelaiNegativePrompt && <><strong>Negative prompt</strong><blockquote>{job.novelaiNegativePrompt}</blockquote></>}
      {job.novelaiCharacters?.map(({ positive, negative, center }, index) => <div key={index}>
        <strong>Character {index + 1} · {center ? 'X ' + center.x + ' · Y ' + center.y : 'Auto placement'}</strong>
        <blockquote>{positive}</blockquote>
        {negative && <><small>Negative prompt</small><blockquote>{negative}</blockquote></>}
      </div>)}
    </div>
  </IllustrationModal>
}
