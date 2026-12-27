import { useRef, useState } from 'react'
import Button from '../../shared/ui/Button'
import IllustrationModal from './IllustrationModal'
import type { ImageJob } from './image-generation-types'
import { ReferencePreview } from './NovelAiReference'
import { referenceSignature } from './novelai-reference'
import { ReferenceCost } from './NovelAiBilling'
import { retryImageJob } from './image-store'
import { novelAiImageModels } from './novelai-image'
import { maySpendAnlas, novelAiEstimate } from './novelai-usage'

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
  const estimate = novelAiEstimate(job.model, job.size, undefined, job.novelaiSampling, job.novelaiReference)
  const sampling = estimate.kind === 'unsupported' ? undefined : estimate.settings.sampling
  const confirm = async () => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    try {
      await retryImageJob(job.id, { job, allowed, reference: job.novelaiReference && referenceSignature(job) })
      close()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not queue this generation.')
      pending.current = false
      setBusy(false)
    }
  }
  return <IllustrationModal title="Review NovelAI generation" onClose={() => { if (!pending.current) close() }}
    footer={<><Button disabled={busy} onClick={close}>Cancel</Button>
      <Button variant="primary" loading={busy} disabled={!!error || !sampling || (!!job.novelaiReference && !allowed)} onClick={() => void confirm()}>
        {job.novelaiReference ? 'Approve charge' : 'Generate one image'}
      </Button></>}>
    <div className={job.novelaiReference ? 'media-sheet-body nai-paid-review' : 'media-sheet-body'}>
      <strong>{model?.name ?? 'NovelAI'} · {job.model}</strong>
      {sampling
        ? <small>{job.size.value} · {sampling.steps} steps · Prompt guidance {sampling.scale} · Seed {job.imageSeed ?? 'random'}</small>
        : <p role="alert">{estimate.reason}</p>}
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
