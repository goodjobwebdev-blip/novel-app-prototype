import { checkedInpaint, prepareInpaint, verifyInpaintBytes } from './novelai-inpaint'
import { inpaintApproval, inpaintSignature } from './novelai-pricing'
import Dexie from 'dexie'
import { baseApproval, baseSignature, checkedBase, verifyBaseImage } from './novelai-base'
import { cachedVibe, checkedVibe, vibeKey } from './novelai-vibe.ts'
import type { ShotBinding } from '../interactive-story/types'
import { playTables, shotAssetIds } from '../../data/visual-novel-tables'
import { forgetMomentApproval, verifyMomentSubmission, assertNovelAiOrigin, interruptedNovelAi, novelAiApprovalOwner, ownsNovelAiApproval, recoverNovelAiApprovals, renewNovelAiApprovals } from './novelai-approval'
import { checkReferenceSource } from './novelai-artwork'
import { checkedReference, referenceApproval, referenceSignature } from './novelai-reference'
import { verifyReferenceImage } from './novelai-fit'
import { validPromptBoundaries } from './prompt-boundaries'
import { maySpendAnlas, novelAiFreeSteps, novelAiSampling } from './novelai-usage.ts'
import { validateNovelAiImage } from './novelai-image.ts'
import { verifyCast, type CastCheck } from '../studio/studio-service'
import { hydrateBatch, insertBatch, releaseBatch, seedFor, seedLimit, setSeed, type Approval } from './media-batch'
import { assertKeepableMedia, checkStorageHeadroom } from './illustration-image'
import { hasManuscriptTarget, linkKeptMedia } from './scene-media'
import { readCatalog, writeCatalog } from './media-catalog'
import { checkSelectedSources } from './codex-media'
import { activeShot, deliverShot, ownsShot, reserveReplacement, shotKey, shotTables } from '../visual-novel/media/bindings'
import { assertAreaEdit } from './area-pixels'
import { assignImageRequestNumbers } from './image-request-numbers'
import { selectedMediaPrompt } from './media-prompt'
import { referencedBookAssets } from '../../data/book-archive'
import { documentBlocks } from '../editor/document-projection'
import { KeyedAsyncQueue } from '../../shared/utils/keyed-async-queue'
import type { MediaGenerationDraft } from './image-generation-types'
import { database, getEntity, type ArcEntity, type Illustration } from '../../data/persistence'
import { assertPrunaEditSources, resolveImageSpec } from './image-settings'
import { loadBookImageSettings } from './book-image-settings'
import { assertImageJobConnection, captureImageCredentials, imageConnectionFingerprint } from './image-connection'
import { IMAGE_QUEUE_CONCURRENCY, generationTask, outputKind, type ChatImageProposal, type GalleryImage, type ImageGenerationSpec, type ImageSettings, type ImageJob, type ImageProvider } from './image-generation-types'
import type { ImageOutput } from './image-providers'
export const IMAGE_STORE_CHANGED = 'arc-image-store-changed'
export function notifyImageStore() { if (typeof window !== 'undefined') window.dispatchEvent(new Event(IMAGE_STORE_CHANGED)) }
export function imageId(prefix: string) { return `${prefix}-${crypto.randomUUID()}` }
export async function listImageJobs(): Promise<ImageJob[]> {
  return (await (await database()).table('imageJobs').toArray()).sort((a: ImageJob, b: ImageJob) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
}
export async function getImageJob(id: string): Promise<ImageJob | undefined> {
  const db = await database()
  const job: ImageJob | undefined = await db.table('imageJobs').get(id)
  return job?.batch ? hydrateBatch(db, job) : job
}
export async function getGalleryImage(id: string): Promise<GalleryImage | undefined> { return (await database()).table('galleryImages').get(id) }
export async function listGalleryImages(bookId?: string): Promise<GalleryImage[]> {
  const db = await database()
  const gallery = db.table('galleryImages')
  const illustrations = db.table('illustrations')
  // Keep the Book index and use IndexedDB's bulk read path. A Dexie filter
  // before toArray walks a cursor for every record, even on a simple range.
  const [rows, uploads]: [GalleryImage[], Illustration[]] = await Promise.all([
    (bookId ? gallery.where('bookId').equals(bookId) : gallery).toArray(),
    (bookId ? illustrations.where('bookId').equals(bookId) : illustrations).toArray(),
  ])
  const generated = rows.filter(asset => asset.kept === true)
  const ids = [...new Set([...generated, ...uploads].flatMap(item => item.bookId ? [item.bookId] : []))]
  const books: { id: string; title: string }[] = await db.table('entities').bulkGet(ids)
  const titles = new Map(books.filter(Boolean).map(book => [book.id, book.title]))
  // Gallery records are independent assets, including older editor copies that
  // accidentally retained the live Codex illustration's identity fields.
  return [...generated.map(({ entryId: _entryId, illustrationId: _illustrationId, ...asset }) => asset), ...uploads.map((a): GalleryImage => ({ id: `codex:${a.id}`, entryId: a.entryId, illustrationId: a.id, bookId: a.bookId, prompt: a.caption, image: a.image, thumbnail: a.thumbnail, width: a.width, height: a.height, createdAt: a.createdAt, kept: true }))]
    .map(asset => ({ ...asset, bookTitle: titles.get(asset.bookId ?? '') ?? asset.bookTitle }))
    .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
}
export type NovelAiReview = { fingerprint?: string; allowed: boolean; reference?: string; base?: string; inpaint?: string }
export type ImageJobOrigin = { novelAiReview?: NovelAiReview; sceneTarget?: ImageJob['sceneTarget']; vnShot?: ImageJob['vnShot']; replaceShot?: boolean; bookId?: string; chatId?: string; messageId?: string; proposalId?: string; submissionId?: string }
function assertUnchangedMediaModel(displayed: ImageGenerationSpec, current: ImageGenerationSpec) {
  if (displayed.provider !== current.provider || displayed.model !== current.model) throw new Error('The selected media model changed. Review the model in global Settings before generating.')
  if (displayed.quality !== current.quality || displayed.moderation !== current.moderation || JSON.stringify(displayed.video) !== JSON.stringify(current.video) || JSON.stringify(displayed.leonardoOptions) !== JSON.stringify(current.leonardoOptions) || displayed.leonardoContractVersion !== current.leonardoContractVersion) throw new Error('The selected media model options changed. Review the options before generating.')
}
// Record only boundaries into the immutable request. Reuse can strip Book
// styling without retaining another copy of the passage or selected images.
function compositionBoundaries(spec: ImageGenerationSpec) {
  const { basePromptLength, basePromptTail, baseSourceCount, novelaiStyle } = spec
  if (!validPromptBoundaries(spec)
      || baseSourceCount !== undefined && (!Number.isSafeInteger(baseSourceCount) || baseSourceCount < 0 || baseSourceCount > (spec.sources?.length ?? 0))) {
    throw new Error('Review the final prompt and references again.')
  }
  return { ...(spec.fromStudio && { fromStudio: true }), ...(spec.preset && { preset: structuredClone(spec.preset) }),
    ...(spec.provider === 'novelai' && novelaiStyle && { novelaiStyle: { offset: novelaiStyle.offset, length: novelaiStyle.length } }),
    ...(basePromptLength !== undefined && { basePromptLength }),
    ...(basePromptTail && { basePromptTail: { offset: basePromptTail.offset, length: basePromptTail.length } }),
    ...(baseSourceCount !== undefined && { baseSourceCount }) }
}
export async function enqueueImageJob(spec: ImageGenerationSpec, origin: ImageJobOrigin = {}, derive?: MediaGenerationDraft['derive'], approval?: Approval, cast?: CastCheck): Promise<ImageJob> {
  cast = cast && structuredClone(cast)
  spec = structuredClone(spec)
  origin = structuredClone(origin)
  if (spec.novelaiInpaint !== undefined && spec.provider !== 'novelai') throw new Error('This edit requires NovelAI.')
  if (spec.novelaiBase !== undefined && spec.provider !== 'novelai') throw new Error('This base image requires NovelAI.')
  if (spec.provider === 'novelai') validateNovelAiImage(spec)
  approval = approval && { ...approval }
  if (approval && (origin.chatId || origin.messageId || origin.proposalId || origin.vnShot || origin.submissionId || spec.editMask ||
    ![2, 4, 8].includes(approval.count) || !/^batch-[a-zA-Z0-9-]{1,100}$/.test(approval.id))) throw new Error('Invalid standalone batch approval.')
  const settings = await loadBookImageSettings(origin.bookId)
  const clean = resolveImageSpec(spec.prompt, spec.modelAlias, spec.size.value, undefined, settings, generationTask(spec), spec.sources ?? [], spec.video ?? {}, spec.novelaiSampling, spec.novelaiBase, spec.novelaiInpaint)
  if (!origin.vnShot && !origin.chatId && spec.seedOverride !== undefined) {
    if ((clean.provider === 'nanogpt' && !settings.favorites.find(model => model.alias === clean.modelAlias)?.supportsSeed) ||
        seedLimit(clean.provider, clean.model, !!clean.video) === undefined) throw new Error('This model no longer supports a seed.')
    setSeed(clean, spec.seedOverride ?? undefined)
    seedFor(clean)
  }
  if ((spec.novelaiInpaint || spec.novelaiBase) && spec.seedOverride === undefined && spec.imageSeed !== undefined) {
    clean.imageSeed = spec.imageSeed
  }
  if (spec.novelaiVibe !== undefined) {
    if (clean.provider !== 'novelai' || spec.provider !== 'novelai' || origin.chatId || origin.messageId || origin.vnShot || approval) {
      throw new Error('Use Vibe Transfer for one NovelAI image in Media.')
    }
    clean.novelaiVibe = checkedVibe(clean.model, spec.novelaiVibe)
  }
  if (spec.novelaiReference !== undefined) {
    if (clean.provider !== 'novelai' || spec.provider !== 'novelai' || origin.chatId || origin.messageId || origin.vnShot || approval) {
      throw new Error('Use Character Reference for one NovelAI image in Media.')
    }
    clean.novelaiReference = checkedReference(clean.model, spec.novelaiReference)
  }
  if (spec.novelaiCharacters !== undefined) {
    if (clean.provider !== 'novelai') throw new Error('Character prompts require NovelAI.')
    clean.novelaiCharacters = spec.novelaiCharacters
  }
  if (clean.provider === 'novelai' && spec.novelaiNegativePrompt !== undefined) clean.novelaiNegativePrompt = spec.novelaiNegativePrompt
  assertUnchangedMediaModel(spec, clean)
  if (approval) {
    if (settings.favorites.find(model => model.alias === spec.modelAlias)?.cost !== approval.cost) throw new Error('The estimated price changed. Review the total again.')
    await checkStorageHeadroom((spec.sources ?? []).reduce((bytes, source) => bytes + source.data.size, 0) + approval.count * spec.prompt.length * 2)
  }
  if (!origin.vnShot && !origin.chatId) Object.assign(clean, compositionBoundaries(spec))
  if (spec.editMask !== undefined) clean.editMask = spec.editMask
  const first = clean.sources?.[0]
  const action = clean.editMask || clean.novelaiInpaint ? 'area' : derive?.parent === first?.id && derive?.action !== 'recipe' ? derive?.action : undefined
  if (action && first && !origin.vnShot && (action === 'animate') === (outputKind(clean) === 'video')) {
    const parent = await savedStill(first.id)
    if (parent && parent.bookId === origin.bookId) {
      clean.lineage = { action, parent: parent.id, root: parent.lineage?.root ?? parent.id }
    }
  }
  if (derive?.action === 'recipe' && (!first || clean.novelaiBase) && clean.provider === 'novelai' && !origin.vnShot && !origin.chatId) {
    const parent = await savedStill(derive.parent)
    if (parent?.provider === 'novelai' && parent.bookId === origin.bookId) {
      clean.lineage = { action: 'variation', parent: parent.id, root: parent.lineage?.root ?? parent.id }
    }
  }
  return queueImageJob(clean, origin, undefined, undefined, !origin.vnShot, approval, cast)
}
/** Called by the writer's Generate action: approve the shown draft and queue it atomically. */
export async function enqueueImageProposal(draft: MediaGenerationDraft, origin: Required<Pick<ImageJobOrigin, 'bookId' | 'chatId' | 'messageId' | 'proposalId'>> & Pick<ImageJobOrigin, 'submissionId' | 'novelAiReview'>, displayedSettings?: ImageSettings): Promise<ImageJob> {
  const snapshot = structuredClone(draft)
  origin = structuredClone(origin)
  const settings = await loadBookImageSettings(origin.bookId)
  const options = { resolution: snapshot.resolution, duration: snapshot.duration, aspectRatio: snapshot.aspectRatio, fps: snapshot.fps, numFrames: snapshot.numFrames, seed: snapshot.seed, draft: snapshot.draftVideo }
  const spec = resolveImageSpec(selectedMediaPrompt(snapshot), snapshot.alias, snapshot.size, undefined, settings, snapshot.task ?? 'text-to-image', snapshot.sources ?? [], options, snapshot.novelaiSampling)
  if (displayedSettings) {
    const displayed = resolveImageSpec(selectedMediaPrompt(snapshot), snapshot.alias, snapshot.size, undefined, displayedSettings, snapshot.task ?? 'text-to-image', snapshot.sources ?? [], options, snapshot.novelaiSampling)
    assertUnchangedMediaModel(displayed, spec)
  }
  return queueImageJob(spec, origin, snapshot)
}
function assertGenerationSources(spec: ImageGenerationSpec) {
  const sources = spec.sources ?? []
  const needsSource = ['image-to-image', 'image-to-video'].includes(generationTask(spec))
  if (needsSource && !sources.length) throw new Error('Source images are unavailable. Select the reference images again before generating a new request.')
  if (!needsSource && sources.length) throw new Error('This generation task does not accept reference images.')
  if (sources.some(source => !source || !['image/png', 'image/jpeg', 'image/webp'].includes(source.mime) || !(source.data instanceof Blob) || !source.data.size || source.data.type !== source.mime)) {
    throw new Error('A source image is unavailable or invalid. Select the reference images again before generating a new request.')
  }
}
function immutableRequestSignature(spec: ImageGenerationSpec) {
  return JSON.stringify({
    inpaint: spec.novelaiInpaint && inpaintSignature(spec),
    base: spec.novelaiBase && baseSignature(spec),
    vibe: spec.novelaiVibe,
    reference: spec.novelaiReference && referenceSignature(spec),
    imageSeed: spec.imageSeed, novelaiCharacters: spec.novelaiCharacters, novelaiNegativePrompt: spec.novelaiNegativePrompt,
    novelaiSampling: spec.provider === 'novelai' ? novelAiSampling(spec.model, spec.novelaiSampling) : undefined,
    prompt: spec.prompt, modelAlias: spec.modelAlias, provider: spec.provider, model: spec.model, size: spec.size, task: generationTask(spec), quality: spec.quality, moderation: spec.moderation, video: spec.video, leonardoOptions: spec.leonardoOptions, leonardoContractVersion: spec.leonardoContractVersion })
}
function sameNovelAiAttempt(a: ImageJob, b: ImageJob) {
  return a.localReferenceApproval === b.localReferenceApproval && a.id === b.id && a.provider === 'novelai' && a.createdAt === b.createdAt && a.status === b.status &&
    a.completedAt === b.completedAt && a.novelAiSubmitted === b.novelAiSubmitted && !a.vnShot && !a.batch && !a.providerJobId &&
    !a.novelAiRetryId && !a.hiddenInQueue && a.localConnectionFingerprint === b.localConnectionFingerprint &&
    a.bookId === b.bookId && a.chatId === b.chatId && a.messageId === b.messageId && a.proposalId === b.proposalId &&
    a.directUserMessageId === b.directUserMessageId && immutableRequestSignature(a) === immutableRequestSignature(b)
}

async function queueImageJob(spec: ImageGenerationSpec, { replaceShot, novelAiReview, ...origin }: ImageJobOrigin, approvedDraft?: MediaGenerationDraft, retry?: ImageJob, verifySources = false, batch?: Approval, cast?: CastCheck): Promise<ImageJob> {
  if (spec.novelaiInpaint !== undefined && (spec.provider !== 'novelai' || origin.chatId || origin.messageId || origin.proposalId || origin.sceneTarget)) {
    throw new Error('Use Edit area in Media for NovelAI inpainting.')
  }
  if (spec.novelaiBase !== undefined && (spec.provider !== 'novelai' || origin.chatId || origin.messageId || origin.proposalId)) {
    throw new Error('Use a NovelAI base image in Media.')
  }
  if (spec.novelaiVibe !== undefined && (spec.provider !== 'novelai' || origin.chatId || origin.messageId)) throw new Error('Use Vibe Transfer in Media.')
  if (spec.novelaiReference !== undefined && (spec.provider !== 'novelai' || origin.chatId || origin.messageId)) {
    throw new Error('Character Reference requires NovelAI in Media.')
  }
  if (spec.provider !== 'novelai' && spec.novelaiCharacters !== undefined) throw new Error('Character prompts require NovelAI.')
  if (origin.vnShot?.manual && !replaceShot) throw new Error('Review this line in Illustrate first.')
  if (spec.provider === 'novelai' && (batch || origin.vnShot)) throw new Error('Generate NovelAI illustrations individually in Images.')
  const directRetry = retry?.directUserMessageId ? retry : undefined
  const novelaiSampling = spec.provider === 'novelai' ? validateNovelAiImage(spec) : undefined
  // Validate frozen bytes without resolving the old alias against mutable favorites.
  assertGenerationSources(spec)
  if (spec.editMask !== undefined) await assertAreaEdit(spec)
  // Copy only request fields: retries must not inherit old job lifecycle metadata or rebind aliases.
  const clean: ImageGenerationSpec = structuredClone({
    ...(novelaiSampling && { novelaiSampling }),
    ...(spec.novelaiInpaint && { novelaiInpaint: spec.novelaiInpaint }),
    ...(spec.novelaiBase && { novelaiBase: spec.novelaiBase }),
    ...(spec.novelaiVibe && { novelaiVibe: checkedVibe(spec.model, spec.novelaiVibe) }),
    ...(spec.novelaiReference && { novelaiReference: checkedReference(spec.model, spec.novelaiReference) }),
    ...(spec.novelaiCharacters && { novelaiCharacters: spec.novelaiCharacters.map(({ positive, negative, center }) =>
      ({ positive, negative, ...(center && { center: { x: center.x, y: center.y } }) })) }),
    ...(spec.novelaiNegativePrompt && { novelaiNegativePrompt: spec.novelaiNegativePrompt }),
    ...compositionBoundaries(spec), ...(spec.imageSeed !== undefined && { imageSeed: spec.imageSeed }), ...(spec.lineage && { lineage: spec.lineage }),
    prompt: spec.prompt, modelAlias: spec.modelAlias, provider: spec.provider, model: spec.model,
    size: spec.size, task: generationTask(spec), sources: spec.sources ?? [],
    ...(spec.editMask && { editMask: spec.editMask }), ...(spec.video && { video: spec.video }),
    ...(spec.leonardoOptions && { leonardoOptions: spec.leonardoOptions, leonardoContractVersion: spec.leonardoContractVersion }),
    ...(spec.quality && { quality: spec.quality }), ...(spec.moderation && { moderation: spec.moderation }),
  })
  // Digest before opening IndexedDB: Web Crypto must not suspend its transaction.
  const localConnectionFingerprint = await imageConnectionFingerprint(clean.provider, captureImageCredentials(clean.provider))
  const novelAi = clean.provider === 'novelai'
  const allowAnlas = novelAi && maySpendAnlas(localConnectionFingerprint)
  if (novelAi && retry && retry.localConnectionFingerprint !== localConnectionFingerprint) {
    throw new Error('Restore the original NovelAI connection or create a new request in Media.')
  }
  if (novelAiReview && (!novelAi || novelAiReview.fingerprint !== localConnectionFingerprint || novelAiReview.allowed !== allowAnlas)) {
    throw new Error('The NovelAI connection or spending permission changed. Review the request again.')
  }
  if (!allowAnlas && clean.novelaiSampling && clean.novelaiSampling.steps > novelAiFreeSteps) {
    throw new Error(`Anlas protection requires ${novelAiFreeSteps} steps or fewer.`)
  }
  const reference = clean.novelaiReference
  const edit = clean.novelaiInpaint && checkedInpaint(clean)
  const base = clean.novelaiBase && checkedBase(clean)
  let localReferenceApproval: string | undefined
  if (novelAiReview?.base && !base) throw new Error('The approved base image is missing.')
  if (novelAiReview?.inpaint && !edit) throw new Error('The approved edit is missing.')
  if (edit) {
    if (!allowAnlas) throw new Error('Anlas protection blocks inpainting.')
    if (novelAiReview?.inpaint !== inpaintSignature(clean) || novelAiReview.reference) {
      throw new Error('Approve the inpainting charge for this selection.')
    }
    await checkStorageHeadroom(edit.image.data.size + edit.mask.size)
    await prepareInpaint(clean)
    if (clean.imageSeed === undefined) {
      clean.imageSeed = crypto.getRandomValues(new Uint32Array(1))[0]
      clean.seedOverride = null
    }
    localReferenceApproval = await inpaintApproval(clean)
    if (retry && retry.localReferenceApproval !== localReferenceApproval) throw new Error('The original edit changed.')
  } else if (base) {
    if (!allowAnlas) throw new Error('Anlas protection blocks base images.')
    if (novelAiReview?.base !== baseSignature(clean) || novelAiReview.reference) {
      throw new Error('Approve the base image charge for this request.')
    }
    await checkStorageHeadroom(base.image.data.size)
    await verifyBaseImage(clean)
    // Resolve randomness once so even an interrupted POST can be retried
    // with identical seed and noise seed. Retain random intent for deduplication.
    if (clean.imageSeed === undefined) {
      clean.imageSeed = crypto.getRandomValues(new Uint32Array(1))[0]
      clean.seedOverride = null
    }
    localReferenceApproval = await baseApproval(clean)
    if (retry && retry.localReferenceApproval !== localReferenceApproval) throw new Error('The original variation changed.')
  } else if (reference) {
    if (!allowAnlas) throw new Error('Anlas protection blocks Character Reference. Remove it to use text only.')
    if (novelAiReview?.reference !== referenceSignature(clean)) throw new Error('Approve the Character Reference charge for this request.')
    await checkStorageHeadroom(reference.data.size)
    await verifyReferenceImage(clean.model, reference)
    localReferenceApproval = await referenceApproval(clean)
    if (retry && retry.localReferenceApproval !== localReferenceApproval) throw new Error('The original reference request changed.')
  } else if (novelAiReview?.reference || retry?.localReferenceApproval) throw new Error('The approved Character Reference is missing.')
  const approvalOwner = novelAi ? await novelAiApprovalOwner() : undefined
  const db = await database()
  const shot = origin.vnShot
  const verify = !!edit || !!base || !!clean.novelaiVibe || !!reference || verifySources && clean.sources?.some(item => item.codex || item.gallery)
  const job = await db.transaction('rw', db.table('entities'), db.table('imageJobs'), db.table('meta'), ...(shot ? shotTables(db) : []), ...(replaceShot || verify ? [db.table('galleryImages')] : []),
    ...(verify ? [db.table('illustrations'), db.table('visualReferences')] : []), async () => {
    if (batch) {
      const first: ImageJob | undefined = await db.table('imageJobs').get(batch.id + '-1')
      if (first) {
        if (first.batch?.id !== batch.id || first.batch.count !== batch.count || first.bookId !== origin.bookId) throw new Error('This approval was already used.')
        return first
      }
    }
    if (clean.novelaiVibe) {
      await checkReferenceSource(db, origin.bookId, clean.novelaiVibe.source, undefined, 'vibe')
      if (!await cachedVibe(db, vibeKey(clean.model, clean.novelaiVibe, localConnectionFingerprint))) throw new Error('Missing Vibe encoding.')
    }
    if (edit) await checkReferenceSource(db, origin.bookId, edit.source, undefined, 'base')
    if (base) await checkReferenceSource(db, origin.bookId, base.source, undefined, 'base')
    if (reference) await checkReferenceSource(db, origin.bookId, reference.source, origin.sceneTarget)
    if (cast) await verifyCast(db, origin.bookId!, cast, origin.sceneTarget, novelAi ? [] : clean.sources!)
    if (verify && !base && !edit) await checkSelectedSources(db, origin.bookId, clean.sources!)
    const book = origin.bookId ? await db.table('entities').get(origin.bookId) : undefined
    if (origin.bookId && book?.type !== 'book') throw new Error('This book no longer exists.')
    if (origin.sceneTarget) {
      const { sceneId, draftId } = origin.sceneTarget
      if (!origin.bookId || shot || origin.chatId || !await hasManuscriptTarget(db, origin.bookId, { sceneId, draftId })) {
        throw new Error('This manuscript scene or draft is no longer available. Review the scene link before generating.')
      }
      origin.sceneTarget = { sceneId, draftId }
    }
    if (novelAi) {
      if (origin.messageId && !approvedDraft && !retry) throw new Error('Open the proposal and press Generate.')
      if (retry) {
        const current = await db.table('imageJobs').get(retry.id)
        if (!current || !sameNovelAiAttempt(current, retry)) throw new Error('This request changed or has already been retried. Check Activity.')
      }
      await assertNovelAiOrigin(db, retry ?? origin, !!approvedDraft)
    }
    let approval: { id: string; imageGenerations: ChatImageProposal[] } | undefined
    if (directRetry) {
      // An explicit retry is authorized by the durable user-turn claim, not by a proposal
      // or by the presence of any directImageRequest on an unrelated message.
      const message = origin.messageId ? await db.table('entities').get(origin.messageId) : undefined
      const chat = origin.chatId ? await db.table('entities').get(origin.chatId) : undefined
      const user = directRetry.directUserMessageId ? await db.table('entities').get(directRetry.directUserMessageId) : undefined
      const claim = user?.directImageClaim, request = message?.directImageRequest
      const root: ImageJob | undefined = claim?.jobId ? await db.table('imageJobs').get(claim.jobId) : undefined
      const current: ImageJob | undefined = await db.table('imageJobs').get(directRetry.id)
      if (chat?.type !== 'chat' || chat.bookId !== origin.bookId
        || message?.type !== 'chatMessage' || message.role !== 'assistant' || message.bookId !== origin.bookId || message.parentId !== chat.id
        || user?.type !== 'chatMessage' || user.role !== 'user' || user.bookId !== origin.bookId || user.parentId !== chat.id
        || !claim?.callId || claim.messageId !== message.id || request?.messageId !== message.id || request.jobId !== claim.jobId || request.callId !== claim.callId
        || !root || root.directUserMessageId !== user.id || root.messageId !== message.id || root.chatId !== chat.id || root.bookId !== origin.bookId || root.proposalId
        || !current || !['failed', 'interrupted', 'cancelled', 'awaiting-confirmation'].includes(current.status) || current.providerJobId
        || current.directUserMessageId !== user.id || current.messageId !== message.id || current.chatId !== chat.id || current.bookId !== origin.bookId || current.proposalId
        || immutableRequestSignature(root) !== immutableRequestSignature(clean) || immutableRequestSignature(current) !== immutableRequestSignature(clean)) {
        throw new Error('The originating direct image request changed or is unavailable. Send a new request.')
      }
    } else if (origin.messageId) {
      const message = await db.table('entities').get(origin.messageId)
      const chat = await db.table('entities').get(origin.chatId)
      const proposal: ChatImageProposal | undefined = message?.imageGenerations?.find((p: ChatImageProposal) => p.id === origin.proposalId)
      if (chat?.type !== 'chat' || message?.type !== 'chatMessage' || message.parentId !== origin.chatId || message.bookId !== origin.bookId || chat.bookId !== origin.bookId || !(proposal?.status === 'accepted' || (approvedDraft && proposal?.status === 'proposed'))) throw new Error('Accept an available image proposal before generating.')
      if (proposal?.novelAiApproved && !retry) throw new Error('This NovelAI proposal has already been approved.')
      if (message.directImageRequest?.proposalId && !novelAi) throw new Error('This proposal requires NovelAI.')
      if (approvedDraft) {
        const next = { ...proposal!, ...(novelAi && { novelAiApproved: true }), status: 'accepted' as const, draft: approvedDraft, prompt: clean.prompt, modelAlias: clean.modelAlias, size: clean.size.value, task: generationTask(clean) }
        approval = { id: message.id, imageGenerations: message.imageGenerations.map((item: ChatImageProposal) => item.id === proposal!.id ? next : item) }
      }
    } else if (origin.chatId || origin.proposalId) throw new Error('This image proposal is no longer available.')
    if (shot) {
      // The binding and queue entry share a transaction. A second tab cannot
      // enqueue this shot twice, even if the first request already failed.
      if (shot.bookId !== origin.bookId || shot.requestId !== origin.submissionId || (!replaceShot && !await activeShot(db, shot, 'enqueue'))) {
        throw new Error('The Visual Novel turn changed before illustration could start.')
      }
      const saved = await db.table('vnShots').get(shotKey(shot))
      if (saved && !replaceShot) {
        const previous = saved.jobId && await db.table('imageJobs').get(saved.jobId)
        if (!previous || previous.submissionId !== shot.requestId) throw new Error('The previous illustration job is unavailable.')
        return previous as ImageJob
      }
    } else if (origin.submissionId) {
      const existing = (await db.table('imageJobs').toArray()).find((job: ImageJob) => job.submissionId === origin.submissionId && job.messageId === origin.messageId && job.bookId === origin.bookId)
      if (existing) return existing as ImageJob
    }
    // Extend the composer's double-tap protection across tabs. Separate
    // prompts or deliberate later clicks still queue independent requests.
    if (novelAi && novelAiReview && !retry && !origin.messageId) {
      const recent: ImageJob[] = await db.table('imageJobs').where('createdAt').above(Date.now() - 800).toArray()
      if (recent.some(row => row.provider === 'novelai' && !row.messageId && row.bookId === origin.bookId &&
          (edit && clean.seedOverride === null && row.novelaiInpaint && row.seedOverride === null
            ? inpaintSignature({ ...row, imageSeed: undefined }) === novelAiReview.inpaint
            : base && clean.seedOverride === null && row.novelaiBase && row.seedOverride === null && row.sources?.length
            ? baseSignature({ ...row, imageSeed: undefined }) === novelAiReview.base
            : localReferenceApproval ? row.localReferenceApproval === localReferenceApproval :
            !row.localReferenceApproval && immutableRequestSignature(row) === immutableRequestSignature(clean)))) throw new Error('This NovelAI request was just queued. Check Activity.')
    }
    if (approval) await db.table('entities').update(approval.id, { imageGenerations: approval.imageGenerations, updatedAt: Date.now() })
    const record: ImageJob = {
      ...clean, ...origin, ...(directRetry ? { directUserMessageId: directRetry.directUserMessageId } : {}),
      ...(novelAi && { owner: approvalOwner, heartbeat: Date.now(), novelAiSubmitted: false }),
      localConnectionFingerprint, ...(localReferenceApproval && { localReferenceApproval }), ...(allowAnlas && { localAnlasAuthorization: true as const }),
      id: imageId('image-job'), bookTitle: book?.title, status: 'queued', createdAt: Date.now(),
    }
    if (shot) {
      // Unrevealed images and directions must not appear in the general queue.
      record.hiddenInQueue = true
      record.hiddenInChat = true
      if (replaceShot) {
        // The reviewed automatic direction may currently show a manual still.
        // Never turn a manual-only line into an automatic request.
        if (shot.manual) {
          record.vnShot = { ...shot, manual: undefined }
          if (!await activeShot(db, record.vnShot, 'display')) throw new Error('Use Illustrate on this line.')
        }
        await reserveReplacement(db, shot, record.id)
      } else await db.table('vnShots').add({ ...shot, jobId: record.id })
    }
    if (batch) {
      const members = await insertBatch(db, record, batch)
      await assignImageRequestNumbers(members.map(item => item.id))
      return members[0]
    }
    if (novelAi && retry) await db.table('imageJobs').update(retry.id, { novelAiRetryId: record.id, localAnlasAuthorization: undefined })
    await db.table('imageJobs').add(record)
    await assignImageRequestNumbers([record.id])
    return record
  })
  notifyImageStore()
  return job
}
// Include running jobs even when nothing is queued. Another tab may have
// closed mid-request. Only the claim needs to order the queued candidates.
function activeImageJobs(db: Dexie) {
  return db.table<ImageJob>('imageJobs').where('status').anyOf('running', 'queued').toArray()
}
export async function listActiveImageJobs() {
  return activeImageJobs(await database())
}
export async function claimImageJob(provider: ImageProvider, owner: string): Promise<ImageJob | undefined> {
  const db = await database()
  return db.transaction('rw', db.table('imageJobs'), db.table('meta'), async () => {
    const active = await activeImageJobs(db)
    const jobs = active.filter(job => job.provider === provider)
    if (jobs.filter((j) => j.status === 'running').length >= (provider === 'novelai' ? 1 : IMAGE_QUEUE_CONCURRENCY)) {
      if (provider === 'novelai') await renewNovelAiApprovals(db, jobs)
      return
    }
    const next = jobs.filter((j) => j.status === 'queued' && (provider !== 'novelai' || ownsNovelAiApproval(j))).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0]
    if (!next) return
    const job = { ...next, status: 'running' as const, owner, startedAt: next.providerJobId ? next.startedAt ?? Date.now() : Date.now(), heartbeat: Date.now(), error: undefined }
    const hydrated = await hydrateBatch(db, job)
    if (job.batch && job.task?.startsWith('image-') && !hydrated.sources?.length) {
      await db.table('imageJobs').update(job.id, { status: 'failed', error: 'Batch references missing. No request sent.' })
      return
    }
    await db.table('imageJobs').put(job)
    return hydrated
  })
}
// Commit before calling fetch, after any allowance check. On a crash the
// browser cannot know whether the server processed this POST. Never replay it.
export async function markNovelAiSubmission(job: ImageJob, owner: string) {
  const db = await database()
  const artwork = job.novelaiInpaint || job.novelaiBase || job.novelaiReference || job.novelaiVibe ? ['meta', 'galleryImages', 'illustrations', 'visualReferences'].map(name => db.table(name)) : []
  await db.transaction('rw', db.table('imageJobs'), db.table('entities'), ...artwork,
    ...(job.vnShot ? [...playTables(db), db.table('galleryImages')] : []), async () => {
    const current: ImageJob | undefined = await db.table('imageJobs').get(job.id)
    if (!current || current.status !== 'running' || current.owner !== owner || current.novelAiSubmitted !== false ||
        !current.localConnectionFingerprint || current.localAnlasAuthorization !== job.localAnlasAuthorization ||
        (!job.vnShot && !sameNovelAiAttempt(current, job))) throw new Error('This generation was stopped, changed or already submitted.')
    if (job.vnShot) await verifyMomentSubmission(db, current, job)
    if (current.novelaiInpaint) {
      if (!current.localAnlasAuthorization || !maySpendAnlas(current.localConnectionFingerprint) ||
          current.localReferenceApproval !== await Dexie.waitFor(inpaintApproval(current))) {
        throw new Error('Inpainting approval or spending permission changed.')
      }
      await Dexie.waitFor(verifyInpaintBytes(current))
      await checkReferenceSource(db, current.bookId, checkedInpaint(current).source, undefined, 'base')
    }
    if (current.novelaiBase) {
      if (!current.localAnlasAuthorization || !maySpendAnlas(current.localConnectionFingerprint) ||
          current.localReferenceApproval !== await Dexie.waitFor(baseApproval(current))) {
        throw new Error('Base image approval or spending permission changed.')
      }
      await Dexie.waitFor(verifyBaseImage(current))
      await checkReferenceSource(db, current.bookId, checkedBase(current).source, undefined, 'base')
    }
    if (current.novelaiVibe) {
      await checkReferenceSource(db, current.bookId, current.novelaiVibe.source, undefined, 'vibe')
      if (!await cachedVibe(db, vibeKey(current.model, current.novelaiVibe, current.localConnectionFingerprint))) throw new Error('Missing Vibe encoding.')
    }
    if (current.novelaiReference) {
      if (!current.localAnlasAuthorization || !current.localReferenceApproval) throw new Error('Character Reference approval is missing.')
      await checkReferenceSource(db, current.bookId, current.novelaiReference.source, current.sceneTarget)
    }
    await assertNovelAiOrigin(db, current)
    await db.table('imageJobs').update(job.id, { novelAiSubmitted: true, localAnlasAuthorization: undefined })
  })
}
export async function patchOwnedImageJob(id: string, owner: string, patch: Partial<ImageJob>) {
  const db = await database()
  const changed = await db.transaction('rw', db.table('imageJobs'), ...shotTables(db), async () => {
    const current = await db.table('imageJobs').get(id)
    if (current?.status !== 'running' || current.owner !== owner) return false
    // Checked before the first paid submission and again on each heartbeat.
    if (current.vnShot && !await ownsShot(db, current)) {
      await db.table('imageJobs').update(id, { status: 'cancelled', completedAt: Date.now(), sources: undefined })
      return false
    }
    if (current.provider === 'novelai' && patch.status) patch.localAnlasAuthorization = undefined
    await db.table('imageJobs').update(id, patch)
    return true
  })
  notifyImageStore()
  return changed
}
export async function completeImageJob(job: ImageJob, output: ImageOutput) {
  const db = await database()
  await db.transaction('rw', db.table('imageJobs'), db.table('galleryImages'), ...(job.vnShot ? shotTables(db) : []), async () => {
    const current: ImageJob | undefined = await db.table('imageJobs').get(job.id)
    if (current?.status !== 'running' || current.owner !== job.owner) return
    if (current.vnShot && !await ownsShot(db, current)) {
      await db.table('imageJobs').update(job.id, { status: 'cancelled', completedAt: Date.now(), sources: undefined })
      return
    }
    const asset: GalleryImage = {
      ...output, ...(job.batch && { batch: job.batch }), ...(!job.vnShot && compositionBoundaries(job)), ...(job.lineage && !job.vnShot && { lineage: job.lineage }),
      kind: output.kind ?? outputKind(job), task: generationTask(job), sourceIds: job.sources?.map(source => source.id),
      id: imageId('generated'), kept: false, bookId: job.bookId, bookTitle: job.bookTitle, prompt: job.prompt,
      provider: job.provider, model: job.model, modelAlias: job.modelAlias, requestedSize: job.size.value,
      createdAt: Date.now(), durationMs: Date.now() - (job.startedAt ?? job.createdAt),
    }
    // Only undecided area results can exceed the Book limit. They stay
    // local for download and cannot be promoted by either Keep path.
    if (current.vnShot || !(current.editMask || current.novelaiInpaint)) assertKeepableMedia(asset)
    if (job.vnShot?.manual && (!current.novelAiSubmitted || current.vnShot?.requestId !== job.vnShot.requestId)) {
      throw new Error('Missing submission for this line.')
    }
    if (current.vnShot) await deliverShot(db, current, asset)
    else await db.table('galleryImages').add(asset)
    await db.table('imageJobs').update(job.id, { status: 'completed', completedAt: Date.now(), assetId: asset.id,
      novelaiReference: undefined,
      // A masked edit compares against its saved original. Release the edit
      // payload as before. Other requests may have a local-only first frame.
      novelaiInpaint: undefined,
      sources: !job.batch && !job.vnShot && !job.editMask && !job.novelaiInpaint && job.sources?.length ? job.sources.slice(0, 1) : undefined, editMask: undefined })
  })
  notifyImageStore()
}
export async function decideImageJob(id: string, keep: boolean) {
  const db = await database()
  await db.transaction('rw', db.table('imageJobs'), db.table('galleryImages'), db.table('entities'), db.table('meta'), async () => {
    const job: ImageJob | undefined = await db.table('imageJobs').get(id)
    if (job?.vnShot || !job?.assetId || job.status !== 'completed' || job.decision) return
    const asset = await db.table('galleryImages').get(job.assetId)
    if (!asset) throw new Error('This image is no longer available.')
    if (keep) {
      assertKeepableMedia(asset)
      await db.table('galleryImages').update(asset.id, { kept: true })
      await linkKeptMedia(db, job, asset)
    } else await db.table('galleryImages').delete(asset.id)
    await releaseBatch(db, job)
    await db.table('imageJobs').update(id, { decision: keep ? 'kept' : 'discarded', sceneTarget: undefined, sources: undefined })
  })
  notifyImageStore()
}
export async function cancelImageJob(id: string) {
  const db = await database()
  await db.transaction('rw', db.table('imageJobs'), async () => {
    const job = await db.table('imageJobs').get(id)
    if (job && ['queued', 'running'].includes(job.status)) await db.table('imageJobs').update(id, { status: 'cancelled', completedAt: Date.now(), localAnlasAuthorization: undefined })
  })
  forgetMomentApproval(id)
  notifyImageStore()
}
export async function hideImageFromChat(id: string) {
  await (await database()).table('imageJobs').update(id, { hiddenInChat: true })
  notifyImageStore()
}
export async function clearSavedImageJobs(ids: string[]) {
  const db = await database()
  await db.table('imageJobs').where('id').anyOf(ids)
    .filter((job: ImageJob) => job.status === 'completed' && job.decision === 'kept')
    .modify({ hiddenInQueue: true })
  notifyImageStore()
}
export async function clearImageQueue(ids: string[]) {
  const db = await database()
  await db.transaction('rw', db.table('imageJobs'), db.table('galleryImages'), db.table('meta'), async () => {
    // Clear only the selected snapshot, so newly queued jobs are left alone.
    const jobs: (ImageJob | undefined)[] = await db.table('imageJobs').bulkGet([...new Set(ids)])
    for (const job of jobs) {
      if (!job || job.hiddenInQueue) continue
      const patch: Partial<ImageJob> = { hiddenInQueue: true, sources: undefined, editMask: undefined, novelaiInpaint: undefined, novelaiReference: undefined }
      if (['queued', 'running'].includes(job.status)) {
        patch.status = 'cancelled'
        patch.localAnlasAuthorization = undefined
        patch.completedAt = Date.now()
      }
      if (job.assetId) {
        const asset: GalleryImage | undefined = await db.table('galleryImages').get(job.assetId)
        if (!asset?.kept) {
          await db.table('galleryImages').delete(job.assetId)
          patch.assetId = undefined
          patch.decision = 'discarded'
        }
      }
      // Retain job metadata for chat references and kept-image backups.
      await releaseBatch(db, job)
      await db.table('imageJobs').update(job.id, patch)
    }
  })
  // The queue manager aborts local waiting; late responses cannot restore cancelled jobs.
  notifyImageStore()
}
export async function deleteGalleryImage(id: string) {
  const db = await database()
  await db.transaction('rw', db.table('galleryImages'), db.table('imageJobs'), db.table('entities'), db.table('snapshots'), db.table('vnShots'), db.table('meta'), async () => {
    if (await db.table('vnShots').filter((shot: ShotBinding) => shotAssetIds(shot).includes(id)).first()) throw new Error('This image belongs to a Visual Novel draft.')
    // Check durable references under the same lock as deletion, including history.
    // Use the backup inventory so alternate scene drafts also protect their images.
    const entity = await db.table('entities').filter((entry: ArcEntity) => referencedBookAssets([entry], []).has(id)).first()
    const snapshot = entity ? undefined : await db.table('snapshots').filter((row: { content?: string }) =>
      documentBlocks(row.content ?? '').some(item => item.block.assetId === id)).first()
    if (entity || snapshot) throw new Error('This image is used in a document, alternate scene draft, snapshot, or checkpoint. Remove those references before deleting it.')
    const item = await db.table('galleryImages').get(id)
    if (item?.kept) {
      // Only a Book's own lists and device lists can contain this ID.
      for (const owner of item.bookId ? [item.bookId, undefined] : [undefined]) {
        const catalog = await readCatalog(db, owner)
        catalog.labels = catalog.labels.filter(row => row.assetId !== id)
        for (const list of catalog.collections) list.members = list.members.filter(member => member !== id)
        if (catalog.sceneLinks) catalog.sceneLinks = catalog.sceneLinks.filter(link => link.assetId !== id)
        const direction = catalog.artDirection
        if (direction?.stills.includes(id)) {
          direction.stills = direction.stills.filter(still => still !== id)
          direction.missing = (direction.missing ?? 0) + 1
        }
        await writeCatalog(db, owner, catalog)
      }
    }
    await db.table('galleryImages').delete(id)
    await db.table('imageJobs').filter((j: ImageJob) => j.assetId === id).modify({ decision: 'discarded', assetId: undefined })
  })
  notifyImageStore()
}
// Call only while holding the provider's browser lock; no other tab can be its worker.
export async function recoverImageJobs(provider: ImageProvider, staleBefore?: number) {
  const db = await database()
  if (provider === 'novelai') await recoverNovelAiApprovals(db, staleBefore)
  await db.transaction('rw', db.table('imageJobs'), async () => {
    const jobs: ImageJob[] = await db.table('imageJobs').where('status').equals('running').toArray()
    for (const job of jobs) {
      if (job.provider !== provider || (staleBefore !== undefined && (job.heartbeat ?? job.startedAt ?? 0) >= staleBefore)) continue
      await db.table('imageJobs').update(job.id, provider === 'novelai' ? interruptedNovelAi(job) : {
        status: job.providerJobId ? 'queued' : 'interrupted',
        error: job.providerJobId ? undefined : 'The app closed before the response was saved. Check the provider before starting another paid generation.',
      })
    }
  })
  notifyImageStore()
}
export async function retryImageJob(id: string, reviewed?: { job: ImageJob; allowed: boolean; reference?: string; base?: string; inpaint?: string }) {
  const db = await database()
  const job: ImageJob | undefined = await db.table('imageJobs').get(id)
  if (!job || job.vnShot || !['failed', 'interrupted', 'cancelled', 'awaiting-confirmation'].includes(job.status)) throw new Error('This job cannot be retried.')
  if (reviewed && !sameNovelAiAttempt(job, reviewed.job)) throw new Error('The reviewed request has changed. Check Activity.')
  if (job.provider === 'novelai') {
    if (!reviewed) throw new Error('Review the original NovelAI request and confirm before retrying.')
    if (job.novelAiRetryId || job.batch || job.providerJobId || job.hiddenInQueue) throw new Error('This request has already been handled or is unavailable.')
    await queueImageJob(job, {
      bookId: job.bookId, sceneTarget: job.sceneTarget, chatId: job.chatId, messageId: job.messageId, proposalId: job.proposalId,
      novelAiReview: { fingerprint: job.localConnectionFingerprint, allowed: reviewed.allowed, reference: reviewed.reference, base: reviewed.base, inpaint: reviewed.inpaint },
    }, undefined, job)
    return
  }
  if (job.batch && job.hiddenInQueue) throw new Error('This batch item was cleared.')
  if (job.provider === 'pruna' && !job.providerJobId) assertPrunaEditSources(await hydrateBatch(db, job))
  if (job.batch && !job.providerJobId) {
    // Paid retry of one slot. Compare the observed failure to prevent two tabs
    // from starting two attempts, and keep the original immutable specification.
    const fingerprint = await imageConnectionFingerprint(job.provider, captureImageCredentials(job.provider))
    await db.transaction('rw', db.table('imageJobs'), async () => {
      const current: ImageJob | undefined = await db.table('imageJobs').get(id)
      if (!current || current.status !== job.status || current.completedAt !== job.completedAt || current.providerJobId ||
          current.hiddenInQueue || current.batch?.id !== job.batch?.id) throw new Error('This request has changed. Check Activity.')
      await db.table('imageJobs').update(id, { status: 'queued', error: undefined, owner: undefined, startedAt: undefined,
        completedAt: undefined, heartbeat: undefined, localConnectionFingerprint: fingerprint })
    })
    notifyImageStore()
  } else if (job.providerJobId) {
    const fingerprint = await imageConnectionFingerprint(job.provider, captureImageCredentials(job.provider))
    assertImageJobConnection(job, fingerprint)
    await db.transaction('rw', db.table('imageJobs'), async () => {
      const current: ImageJob | undefined = await db.table('imageJobs').get(id)
      if (current && current.providerJobId === job.providerJobId && (!current.batch || !current.hiddenInQueue) && ['failed', 'interrupted', 'cancelled'].includes(current.status)) {
        assertImageJobConnection(current, fingerprint)
        await db.table('imageJobs').update(id, { status: 'queued', error: undefined, hiddenInQueue: false })
      }
    })
    notifyImageStore()
  } else await queueImageJob(job, { bookId: job.bookId, ...(job.sceneTarget && { sceneTarget: job.sceneTarget }), chatId: job.chatId, messageId: job.messageId, proposalId: job.proposalId }, undefined, job.directUserMessageId ? job : undefined)
}
const imageDraftQueue = new KeyedAsyncQueue()
export async function saveImageProposalDraft(origin: Required<Pick<ImageJobOrigin, 'bookId' | 'chatId' | 'messageId' | 'proposalId'>>, draft: MediaGenerationDraft) {
  const snapshot = structuredClone(draft)
  return imageDraftQueue.run(origin.messageId, async () => {
    const db = await database()
    await db.transaction('rw', db.table('entities'), async () => {
      const message = await db.table('entities').get(origin.messageId)
      if (message?.type !== 'chatMessage' || message.bookId !== origin.bookId || message.parentId !== origin.chatId) throw new Error('The original chat is no longer available.')
      const proposals: ChatImageProposal[] = message.imageGenerations ?? []
      const proposal = proposals.find(item => item.id === origin.proposalId)
      if (!proposal || proposal.novelAiApproved || !['proposed', 'accepted'].includes(proposal.status)) throw new Error('This media proposal is no longer editable.')
      await db.table('entities').update(message.id, { imageGenerations: proposals.map(item => item.id === proposal.id ? { ...item, draft: snapshot } : item), updatedAt: Date.now() })
    })
    notifyImageStore()
  })
}

export async function setImageProposal(messageId: string, proposalId: string, status: 'accepted' | 'rejected', input?: MediaGenerationDraft) {
  const source = input ? await getEntity(messageId) : undefined
  if (input && source?.type !== 'chatMessage') throw new Error('This message no longer exists.')
  const spec = input ? resolveImageSpec(selectedMediaPrompt(input), input.alias, input.size, undefined, await loadBookImageSettings(source?.bookId), input.task ?? 'text-to-image', input.sources ?? [], { resolution: input.resolution, duration: input.duration, aspectRatio: input.aspectRatio, fps: input.fps, numFrames: input.numFrames, seed: input.seed, draft: input.draftVideo }, input.novelaiSampling) : undefined
  const db = await database()
  await db.transaction('rw', db.table('entities'), async () => {
    const message = await db.table('entities').get(messageId)
    if (message?.type !== 'chatMessage') throw new Error('This message no longer exists.')
    const proposals: ChatImageProposal[] = message.imageGenerations ?? []
    const proposal = proposals.find((p) => p.id === proposalId)
    if (!proposal || proposal.status !== 'proposed') throw new Error('This proposal has already been handled.')
    const next = { ...proposal, status, ...(input ? { draft: structuredClone(input) } : {}), ...(spec ? { prompt: spec.prompt, modelAlias: spec.modelAlias, size: spec.size.value, task: generationTask(spec) } : {}) }
    await db.table('entities').update(messageId, { imageGenerations: proposals.map((p) => p.id === proposalId ? next : p), updatedAt: Date.now() })
  })
  notifyImageStore()
}
export async function availableImageCodex(bookId?: string): Promise<ArcEntity[]> {
  return bookId ? (await (await database()).table('entities').where('bookId').equals(bookId).toArray()).filter((e: ArcEntity) => e.type === 'codexEntry' && !e.archivedAt) : []
}
export { getEntity }

// Resolve only stills the Gallery may expose. An old ID must never fall back to
// a replacement illustration, an undecided output or a private scene image.
export async function savedStill(id: string): Promise<GalleryImage | undefined> {
  const db = await database()
  if (id.startsWith('codex:')) {
    const row: Illustration | undefined = await db.table('illustrations').get(id.slice(6))
    if (row) return { ...row, prompt: row.caption, id, kept: true, illustrationId: row.id }
    return
  }
  const asset = await getGalleryImage(id)
  if (asset?.kept && asset.kind !== 'video') return asset
}

export async function savedRequest(assetId: string): Promise<ImageJob | undefined> {
  return (await database()).table('imageJobs').filter((job: ImageJob) =>
    job.assetId === assetId && !job.vnShot && job.decision === 'kept').first()
}

export async function stopBatchJobs(snapshot: ImageJob[], status: 'queued' | 'running') {
  const db = await database()
  await db.transaction('rw', db.table('imageJobs'), async () => {
    const jobs = db.table('imageJobs')
    const rows = await jobs.bulkGet(snapshot.map(item => item.id))
    for (const [index, row] of rows.entries()) {
      const expected = snapshot[index]
      if (!row?.batch || row.batch.id !== expected.batch?.id || row.bookId !== expected.bookId ||
          row.status !== status || expected.status !== status || row.owner !== expected.owner || row.vnShot || row.chatId) continue
      await jobs.update(row.id, { status: 'cancelled', completedAt: Date.now() })
    }
  })
  notifyImageStore()
}
