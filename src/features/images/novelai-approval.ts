import type Dexie from 'dexie'
import type { ImageJob } from './image-generation-types'

// A queued approval belongs to one live document. Never put its identity in
// sessionStorage (duplicated tabs and restored pages can inherit that storage).
let session: string | undefined
let ready: Promise<string> | undefined

function pageLocks() {
  return typeof window === 'undefined' ? undefined : window.navigator?.locks
}

export function novelAiApprovalOwner() {
  if (ready) return ready
  const name = 'arc-novelai-approval-' + crypto.randomUUID()
  const locks = pageLocks()
  if (!locks?.query) {
    session = name
    return ready = Promise.resolve(name)
  }
  // Other tabs can distinguish an open page waiting behind their provider lock
  // from an abandoned queue. The browser releases this lock even on a crash.
  ready = new Promise<string>((resolve, reject) => {
    void locks.request(name, async () => {
      session = name
      resolve(name)
      await new Promise<void>(release => window.addEventListener('pagehide', () => {
        moments.clear()
        ready = session = undefined
        release()
      }, { once: true }))
    }).catch(reject)
  })
  return ready
}

// A manual line reservation is inert on disk. Only the approving document
// holds this exact request and its final transactional eligibility check.
type MomentApproval = { signature: string; check: (db: Dexie) => Promise<void> }
const moments = new Map<string, MomentApproval>()

function signature(job: ImageJob) {
  const { status, owner, heartbeat, startedAt, error, ...request } = job
  return JSON.stringify(request)
}

export function registerMomentApproval(job: ImageJob, check: MomentApproval['check']) {
  moments.set(job.id, { signature: signature(job), check })
}

export function forgetMomentApproval(id: string) {
  moments.delete(id)
}

function approvalFor(job: ImageJob) {
  const approval = moments.get(job.id)
  if (!approval || !job.vnShot?.manual || approval.signature !== signature(job)) {
    throw new Error('The illustration changed. Review this line again.')
  }
  return approval
}

export async function verifyMomentSubmission(db: Dexie, current: ImageJob, claimed: ImageJob) {
  approvalFor(claimed)
  await approvalFor(current).check(db)
}

// Keep the general pricing and adapter allowlists closed to *all* VN jobs.
// Only the approved worker can project a manual job onto the text-only path.
export function momentProviderRequest(job: ImageJob) {
  approvalFor(job)
  const { vnShot, ...request } = job
  return request
}

export function ownsNovelAiApproval(job: ImageJob) {
  return !!session && job.owner === session && job.novelAiSubmitted === false &&
    !job.batch && !job.providerJobId && !job.novelAiRetryId &&
    (job.vnShot ? !!job.vnShot.manual && !!job.hiddenInQueue && moments.has(job.id) : !job.hiddenInQueue)
}

// The worker may be busy with a long generation. Keep the other approvals
// alive during claim polling too, without authorizing any other page to run them.
export async function renewNovelAiApprovals(db: Dexie, jobs: ImageJob[]) {
  if (pageLocks()?.query) return
  const now = Date.now()
  for (const job of jobs) {
    if (job.status === 'queued' && ownsNovelAiApproval(job) && (job.heartbeat ?? 0) < now - 30000) {
      await db.table('imageJobs').update(job.id, { heartbeat: now })
    }
  }
}

export async function recoverNovelAiApprovals(db: Dexie, staleBefore?: number) {
  const jobs = db.table<ImageJob>('imageJobs')
  // Snapshot IDs before querying locks. An approval made during the query
  // must not be classified using an older list of live documents.
  const pending = (await jobs.where('status').equals('queued').toArray()).filter(j => j.provider === 'novelai')
  if (!pending.length) return
  const locks = pageLocks()
  const held = typeof locks?.query === 'function' && pending.some(j => !ownsNovelAiApproval(j))
    ? (await locks.query()).held : undefined
  await db.transaction('rw', jobs, async () => {
    for (const job of await jobs.bulkGet(pending.map(j => j.id))) {
      if (job?.status !== 'queued' || job.provider !== 'novelai') continue
      if (ownsNovelAiApproval(job)) continue
      if (job.owner && job.novelAiSubmitted === false && (held
        ? held.some(lock => lock.name === job.owner)
        : staleBefore !== undefined && (job.heartbeat ?? job.createdAt) >= staleBefore)) continue
      await jobs.update(job.id, interruptedNovelAi(job))
    }
  })
}

export function interruptedNovelAi(job: ImageJob): Partial<ImageJob> {
  // Old running jobs had no submission marker. Treat their outcome as unknown.
  const possible = !!job.providerJobId || (job.novelAiSubmitted ?? (job.status !== 'queued' || job.startedAt !== undefined))
  return {
    status: possible ? 'interrupted' : 'awaiting-confirmation',
    novelAiSubmitted: possible, owner: undefined, heartbeat: undefined,
    localAnlasAuthorization: undefined, completedAt: Date.now(),
    error: possible ? 'The app closed before the result was saved. Check NovelAI usage before retrying.'
      : 'The previous session ended. Review and confirm this request to generate it.',
  }
}

// Check the original turn, including both sides of the durable claim, under
// the same entities lock as approval or dispatch.
export async function assertNovelAiOrigin(db: Dexie, job: Pick<ImageJob, 'bookId' | 'chatId' | 'messageId' | 'proposalId' | 'directUserMessageId'>, approving = false) {
  const entities = db.table('entities')
  if (job.bookId && (await entities.get(job.bookId))?.type !== 'book') throw new Error('This book no longer exists.')
  if (!job.chatId && !job.messageId && !job.proposalId && !job.directUserMessageId) return
  const chat = job.chatId && await entities.get(job.chatId)
  const message = job.messageId && await entities.get(job.messageId)
  if (!job.bookId || chat?.type !== 'chat' || chat.bookId !== job.bookId || message?.type !== 'chatMessage' ||
      message.parentId !== chat.id || message.bookId !== job.bookId || message.parkedUnder) throw new Error('The original chat is no longer available.')
  const request = message.directImageRequest
  if (job.proposalId) {
    const proposal = message.imageGenerations?.find((item: { id: string }) => item.id === job.proposalId)
    if (proposal?.status !== 'accepted' && !(approving && proposal?.status === 'proposed')) throw new Error('This proposal has already been handled or is unavailable.')
    if (!request) return
  }
  // Direct requests from older versions have a job claim instead of a proposal.
  const userId = request?.userMessageId ?? job.directUserMessageId
  const user = userId && await entities.get(userId)
  const claim = user?.directImageClaim
  if (user?.type !== 'chatMessage' || user.role !== 'user' || user.parentId !== chat.id || user.bookId !== job.bookId || user.parkedUnder ||
      !claim?.callId || claim.callId !== request?.callId || claim.messageId !== message.id || request.messageId !== message.id ||
      (job.proposalId ? claim.proposalId !== job.proposalId || request.proposalId !== job.proposalId || claim.userMessageId !== user.id
        : !claim.jobId || claim.jobId !== request.jobId)) throw new Error('The original image request is no longer available.')
}
