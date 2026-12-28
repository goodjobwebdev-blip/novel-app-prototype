import type Dexie from 'dexie'
import { database, installedBookProfiles } from '../../../data/persistence'
import { loadPlay } from '../../../data/visual-novel-read'
import { playCleanupTables } from '../../../data/visual-novel-tables'
import { captureImageCredentials, imageConnectionFingerprint } from '../../images/image-connection'
import type { GalleryImage, ImageJob } from '../../images/image-generation-types'
import { assignImageRequestNumbers } from '../../images/image-request-numbers'
import { imageId, notifyImageStore } from '../../images/image-store'
import { novelAiApprovalOwner, registerMomentApproval } from '../../images/novelai-approval'
import { checkedRecipe } from '../../images/novelai-recipe'
import { maySpendAnlas } from '../../images/novelai-usage'
import { revealedMoment } from '../../interactive-story/engine'
import type { PlayState, ShotBinding } from '../../interactive-story/types'
import { ownsShot, reserveReplacement, shotJobMatches, shotKey } from './bindings'
import { bookMomentModels, momentSlot, prepareMoment, reviewMoment, type MomentDraft } from './moment'
import { shotRequestId } from './shots'

export async function momentAttempt(state: PlayState, turnId: string, elementIndex: number) {
  const db: Dexie = await database()
  const requestId = shotRequestId(state, turnId, elementIndex)
  const shot = await db.table<ShotBinding>('vnShots').get(shotKey({ ...state, turnId, elementIndex, requestId }))
  return readAttempt(db, shot)
}

async function readAttempt(db: Dexie, shot?: ShotBinding) {
  if (!shot?.replacementJobId) return
  const job = await db.table<ImageJob>('imageJobs').get(shot.replacementJobId)
  if (job?.provider === 'novelai' && job.vnShot?.manual && shotJobMatches(job, shot)) return job
}

async function displayedPicture(db: Dexie, slot: MomentDraft['slot']) {
  const shot = slot.displayed
  if (!shot?.assetId) return
  const asset = await db.table<GalleryImage>('galleryImages').get(shot.assetId)
  if (asset?.kept !== false || asset.bookId !== shot.bookId) throw new Error('The displayed picture is unavailable.')
  const version = { requestId: shot.requestId, assetId: shot.assetId, jobId: shot.jobId, previousAssetId: shot.previousAssetId, createdAt: asset.createdAt }
  return { version, asset }
}

// A held or repeated picture participates in the version check, but only
// this line's own private delivery can supply replacement text.
function savedPrompts({ own, displayed, requestId }: MomentDraft['slot'], asset?: GalleryImage) {
  if (!own?.manual || displayed?.requestId !== requestId || !asset || own.assetId !== asset.id ||
    asset.provider !== 'novelai' || asset.task !== 'text-to-image' || asset.sourceIds?.length ||
    typeof asset.prompt !== 'string' || !asset.prompt.trim()) return
  try {
    const recipe = checkedRecipe(asset)
    if (!recipe || recipe.characters.length > 1 || recipe.reference || recipe.vibe || recipe.base || recipe.inpaint) return
    return { prompt: asset.prompt, character: recipe.characters[0]?.positive ?? '', negative: recipe.negative,
      source: 'Saved illustration' }
  } catch {
    // An unreadable recipe leaves the fresh suggestions intact.
    return
  }
}

function restoreEdits(draft: MomentDraft, edits: MomentDraft | ImageJob) {
  const alias = 'modelAlias' in edits ? edits.modelAlias : edits.alias
  const size = 'modelAlias' in edits ? edits.size.value : edits.size
  const options = draft.models.find(item => item.alias === alias)
  return {
    prompt: edits.prompt,
    character: 'character' in edits ? edits.character : edits.novelaiCharacters?.[0]?.positive ?? '',
    negative: 'negative' in edits ? edits.negative : edits.novelaiNegativePrompt ?? '',
    source: 'source' in edits ? edits.source : 'Previous attempt',
    ...(options && { alias, size: options.sizes.some(item => item.value === size) ? size : options.defaultSize }),
  }
}

// No account lookups or provider requests while browsing. Only the digest
// and the local permission travel with the editable draft.
export async function openMoment(state: PlayState, turnId: string, elementIndex: number, previous?: MomentDraft) {
  const draft = await prepareMoment(state, turnId, elementIndex)
  const credentials = captureImageCredentials('novelai')
  const fingerprint = credentials ? await imageConnectionFingerprint('novelai', credentials) : undefined
  const db: Dexie = await database()
  const picture = await displayedPicture(db, draft.slot)
  // A review refresh keeps unsent edits. On reopen, use the bound attempt
  // even if the reader's live status subscription hasn't emitted yet.
  const edits = previous?.slot.requestId === draft.slot.requestId ? previous : await readAttempt(db, draft.slot.own)
  const fields = edits ? restoreEdits(draft, edits) : savedPrompts(draft.slot, picture?.asset)
  return { ...draft, ...fields, version: picture?.version, fingerprint, allowed: maySpendAnlas(fingerprint) }
}

export type MomentPreview = Awaited<ReturnType<typeof openMoment>>

function changed(): never {
  throw new Error('The line, picture or settings changed. Review the updated request before generating.')
}

// At reservation and again at the POST boundary, hold the story, profile,
// image and queue locks together. No external work inside this transaction.
async function checkMoment(db: Dexie, draft: MomentPreview, reviewed: string, job?: ImageJob) {
  const { bookId, turnId, elementIndex } = draft.target
  const { session: { story }, book } = await loadPlay(db, draft.target)
  if (!story || story.opening.inputRevision === 'script-1') changed()
  const { contextId, headTurnId, revision, cursor } = story.state
  if (contextId !== draft.target.contextId || headTurnId !== draft.target.headTurnId || revision !== draft.target.revision ||
    cursor?.turnId !== draft.target.cursor?.turnId || cursor?.elementIndex !== draft.target.cursor?.elementIndex) changed()
  const { turnIndex } = revealedMoment(story, turnId, elementIndex)
  const slot = momentSlot(story, turnId, turnIndex, elementIndex)
  if (slot.requestId !== draft.slot.requestId || turnIndex !== draft.turnIndex ||
    JSON.stringify((await displayedPicture(db, slot))?.version) !== JSON.stringify(draft.version)) changed()
  if (job) {
    if (slot.own?.replacementJobId !== job.id || !await ownsShot(db, job)) changed()
  } else if (JSON.stringify(slot.own) !== JSON.stringify(draft.slot.own)) changed()

  const selections = await installedBookProfiles(db, bookId)
  const models = bookMomentModels(selections)
  const current = reviewMoment({ ...draft, models })
  if (!current?.spec || selections.image !== draft.profileId || JSON.stringify(models) !== JSON.stringify(draft.models)
    || JSON.stringify(current) !== reviewed) changed()
  if (!draft.fingerprint || maySpendAnlas(draft.fingerprint) !== draft.allowed) changed()
  return { spec: current.spec, title: book.title }
}

// The only writer of manual NovelAI reservations. The caller supplies the
// displayed fields, never a job, arbitrary request options or image inputs.
export async function confirmMoment(preview: MomentPreview, displayed: ReturnType<typeof reviewMoment>) {
  if (!displayed?.spec) changed()
  const reviewed = JSON.stringify(displayed)
  const draft = structuredClone(preview)
  const credentials = captureImageCredentials('novelai')
  if (!credentials || draft.fingerprint !== await imageConnectionFingerprint('novelai', credentials)) {
    throw new Error('The NovelAI connection changed. Review the request again.')
  }
  const owner = await novelAiApprovalOwner()
  const db: Dexie = await database()
  const { bookId, sceneId, draftId, turnId, elementIndex } = draft.target
  const { requestId, own } = draft.slot
  const record = await db.transaction('rw', [db.table('entities'), db.table('meta'), ...playCleanupTables(db)], async () => {
    const { spec, title } = await checkMoment(db, draft, reviewed)
    const vnShot: ShotBinding = { bookId, sceneId, draftId, turnId, elementIndex, requestId, manual: true,
      ...(own?.previousAssetId && { previousAssetId: own.previousAssetId }),
      ...(own?.jobId && { jobId: own.jobId }), ...(own?.assetId && { assetId: own.assetId }) }
    const now = Date.now()
    const job: ImageJob = {
      ...spec, id: imageId('image-job'), bookId, bookTitle: title, submissionId: requestId,
      vnShot: own?.assetId ? { ...vnShot, previousVersion: draft.version?.createdAt } : vnShot,
      owner, status: 'queued', createdAt: now, heartbeat: now, novelAiSubmitted: false,
      hiddenInChat: true, hiddenInQueue: true, localConnectionFingerprint: draft.fingerprint,
      ...(draft.allowed && { localAnlasAuthorization: true }),
    }
    // Even an empty slot gets a version. A second approval of the same
    // preview loses this comparison even if the first job already failed.
    if (own) await reserveReplacement(db, own, job.id)
    else await db.table('vnShots').add({ ...vnShot, replacementJobId: job.id })
    await db.table('imageJobs').add(job)
    await assignImageRequestNumbers([job.id])
    return job
  })
  registerMomentApproval(record, async db => { await checkMoment(db, draft, reviewed, record) })
  notifyImageStore()
  return record.id
}
