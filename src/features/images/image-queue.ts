import { compositeInpaint } from './novelai-inpaint'
import { NOVELAI_IMAGE } from '../../shared/ai/novelai'
import { forgetMomentApproval, momentProviderRequest } from './novelai-approval'
import { maySpendAnlas } from './novelai-usage'
import { compositeArea } from './area-pixels'
import { areaPngBudget, checkStorageHeadroom, MAX_UPLOAD_BYTES, MAX_VIDEO_BYTES } from './illustration-image'
import { IMAGE_PROVIDERS } from './image-settings'
import { assertImageJobConnection, captureImageCredentials, imageConnectionFingerprint } from './image-connection'
import { claimImageJob, completeImageJob, getEntity, IMAGE_STORE_CHANGED, listActiveImageJobs, markNovelAiSubmission, notifyImageStore, patchOwnedImageJob, recoverImageJobs } from './image-store'
import { generateProviderImage, prepareGeneratedImage, safeImageError } from './image-providers'
import { IMAGE_QUEUE_CONCURRENCY, generationTask, type ImageJob, type ImageProvider } from './image-generation-types'

const active = new Map<string, AbortController>()
let stopQueue: (() => void) | undefined
export type ImageQueueDependencies = { fetcher?: typeof fetch; generate: typeof generateProviderImage; prepare: typeof prepareGeneratedImage; key: (job: ImageJob) => Promise<string | { key: string; gatewayUrl: string }> }
const dependencies: ImageQueueDependencies = {
  generate: generateProviderImage, prepare: prepareGeneratedImage,
  key: async (job) => captureImageCredentials(job.provider),
}
// Use the adapter's transport seam so subscription GETs stay on the safe
// side of the submission marker. Only the generation POST consumes approval.
function novelAiTransport(job: ImageJob, owner: string, key: string, deps: ImageQueueDependencies): typeof fetch {
  function checkApproval() {
    if (captureImageCredentials('novelai') !== key) throw new Error('The NovelAI connection changed. Restore the original connection before retrying.')
    if ((job.vnShot || job.localAnlasAuthorization) && !!job.localAnlasAuthorization !== maySpendAnlas(job.localConnectionFingerprint)) throw new Error('Anlas spending permission changed. Check your settings before retrying.')
  }
  return async (input, init) => {
    if (init?.method === 'POST') {
      if (input !== NOVELAI_IMAGE) throw new Error('Unexpected NovelAI endpoint.')
      init.signal?.throwIfAborted()
      checkApproval()
      await markNovelAiSubmission(job, owner)
      // A different tab may change local settings during the IndexedDB commit.
      init.signal?.throwIfAborted()
      checkApproval()
    }
    return (deps.fetcher ?? fetch)(input, init)
  }
}

async function runClaimedImageJob(job: ImageJob, owner: string, deps: ImageQueueDependencies) {
  const controller = new AbortController()
  active.set(job.id, controller)
  notifyImageStore()
  const heartbeat = setInterval(() => { void patchOwnedImageJob(job.id, owner, { heartbeat: Date.now() }).then((exists) => { if (!exists) controller.abort() }).catch(() => controller.abort()) }, 5000)
  let key = ''
  try {
    if (job.messageId && !await getEntity(job.messageId)) throw new Error('The source chat message was deleted.')
    const video = generationTask(job).endsWith('video')
    const area = job.editMask || job.novelaiInpaint ? job.sources?.[0] : undefined
    // Allow space for a local recovery PNG, including straight 16-bit samples.
    const localBytes = area ? areaPngBudget(area, !!job.novelaiInpaint && area.mime === 'image/png') : 0
    await checkStorageHeadroom(video ? MAX_VIDEO_BYTES : Math.max(MAX_UPLOAD_BYTES, localBytes))
    const resolved = await deps.key(job)
    // Copy once so edits to connections cannot change submission, polling or delivery mid-operation.
    const credentials = typeof resolved === 'string' ? resolved : { ...resolved }
    key = typeof credentials === 'string' ? credentials : credentials.key
    const fingerprint = await imageConnectionFingerprint(job.provider, credentials)
    assertImageJobConnection(job, fingerprint)
    if (!await patchOwnedImageJob(job.id, owner, { localConnectionFingerprint: fingerprint })) throw new Error('The job was cancelled before generation started.')
    const request = job.provider === 'novelai' && job.vnShot ? momentProviderRequest(job) : job
    const output = await deps.generate(request, credentials, AbortSignal.any([controller.signal, AbortSignal.timeout((video ? 20 : 10) * 60_000)]), async (id) => {
      if (!await patchOwnedImageJob(job.id, owner, { providerJobId: id, localConnectionFingerprint: fingerprint })) throw new Error('The job was cancelled before its provider ID could be saved.')
    }, job.provider === 'novelai' ? novelAiTransport(job, owner, key, deps) : deps.fetcher)
    controller.signal.throwIfAborted()
    // Models may redraw unselected pixels. Restore them before saving either
    // the full-resolution result or its thumbnail.
    if (job.novelaiInpaint) {
      output.image = await compositeInpaint(job, output.image)
      controller.signal.throwIfAborted()
    } else if (job.editMask) {
      output.image = await compositeArea(job.sources![0], job.editMask, output.image)
      controller.signal.throwIfAborted()
    }
    await completeImageJob(job, await deps.prepare(output, area))
  } catch (error) {
    await patchOwnedImageJob(job.id, owner, { status: controller.signal.aborted ? 'interrupted' : 'failed', completedAt: Date.now(), error: safeImageError(error, key) }).catch(() => undefined)
  } finally {
    forgetMomentApproval(job.id)
    clearInterval(heartbeat)
    active.delete(job.id)
  }
}

export async function runImageQueue(provider: ImageProvider, deps = dependencies, canContinue = () => true) {
  const owner = crypto.randomUUID()
  const running = new Set<Promise<void>>()
  let revision = 0
  let wake: (() => void) | undefined
  const changed = () => { revision++; wake?.() }
  if (typeof window !== 'undefined') window.addEventListener(IMAGE_STORE_CHANGED, changed)
  try {
    while (canContinue()) {
      const observed = revision
      // Claims enforce the same cap transactionally across all workers and tabs.
      while (canContinue() && running.size < IMAGE_QUEUE_CONCURRENCY) {
        const job = await claimImageJob(provider, owner)
        if (!job) break
        const task = runClaimedImageJob(job, owner, deps).finally(() => { running.delete(task); changed() })
        running.add(task)
      }
      if (!running.size) return
      if (revision !== observed) continue
      // New clicks can fill a free slot while an earlier request is still running.
      // Polling also notices work queued by another tab, whose DOM events are local.
      let timer: ReturnType<typeof setTimeout> | undefined
      await new Promise<void>((resolve) => { wake = resolve; timer = setTimeout(resolve, 2500) })
      clearTimeout(timer); wake = undefined
    }
  } finally {
    if (typeof window !== 'undefined') window.removeEventListener(IMAGE_STORE_CHANGED, changed)
    // Keep the provider lock until every claimed request has settled.
    await Promise.all(running)
  }
}

export function startImageQueue() {
  if (stopQueue) return () => {}
  let stopped = false
  const busy = new Set<ImageProvider>()
  const kick = () => {
    if (stopped) return
    const observed = [...active]
    void listActiveImageJobs().then((jobs) => {
      for (const [id, controller] of observed) if (!jobs.some((j) => j.id === id && j.status === 'running')) controller.abort()
      for (const provider of IMAGE_PROVIDERS) {
        if (busy.has(provider) || !jobs.some((j) => j.provider === provider)) continue
        busy.add(provider)
        const work = async () => {
          if (stopped) return
          await recoverImageJobs(provider)
          await runImageQueue(provider, dependencies, () => !stopped)
        }
        // A browser lock spans network requests: another tab cannot submit the same
        // jobs or misclassify this tab's active request as interrupted.
        const task = navigator.locks
          ? navigator.locks.request(`arc-image-queue-${provider}`, { ifAvailable: true }, async (lock) => { if (lock) await work() })
          : recoverImageJobs(provider, Date.now() - 120000).then(() => runImageQueue(provider, dependencies, () => !stopped))
        void task.catch(() => undefined).finally(() => busy.delete(provider))
      }
    }).catch(() => undefined)
  }
  const timer = setInterval(kick, 2500)
  window.addEventListener(IMAGE_STORE_CHANGED, kick)
  window.addEventListener('online', kick)
  kick()
  stopQueue = () => { stopped = true; clearInterval(timer); window.removeEventListener(IMAGE_STORE_CHANGED, kick); window.removeEventListener('online', kick); active.forEach((controller) => controller.abort()); stopQueue = undefined }
  return stopQueue
}
