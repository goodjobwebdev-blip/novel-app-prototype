import type Dexie from 'dexie'
import { database } from '../../../data/persistence'
import { readPlay } from '../../../data/visual-novel'
import { playCleanupTables } from '../../../data/visual-novel-tables'
import { redactCompletionKey } from '../../../shared/ai/completion-stream'
import { timelineScenes } from '../../codex/codex-timeline'
import { readBookContinuity } from '../../scene-drafts/continuity'
import { publishedResult } from '../../scene-drafts/continuity-lore'
import { resolveProfileMediaSettings } from '../../settings/settings-profiles'
import { loadVisualNovelSettings, readNovelProfiles, resolveVisualNovelSettings } from '../../settings/visual-novel-profiles'
import { resolveReferences } from './references'
import { captureImageCredentials } from '../../images/image-connection'
import {
  IMAGE_QUEUE_CONCURRENCY, modelTasks, type FavoriteImageModel, type GalleryImage,
  type ImageJob, type ImageSettings,
} from '../../images/image-generation-types'
import { resolveImageSpec } from '../../images/image-settings'
import { enqueueImageJob } from '../../images/image-store'
import { replay, type ShotBinding, type Story } from '../../interactive-story/index'
import { activeShot, shotJobMatches, shotKey, shotTables } from './bindings'
import { illustrationModel, illustrationSizes, referenceCapacity, referenceLimit } from './illustrationSizes'
import { planShots, shotRequestId, type ShotPlan } from './shots'

function selectedModel(settings: ImageSettings, override: string, ratio?: string) {
  const model = illustrationModel(settings, override)
  if (!model || !modelTasks(model).some(task => task.endsWith('-image'))) {
    if (override) throw new Error('The Visual Novel image model is missing from this Book’s image profile. Check the selected alias in Settings.')
    throw new Error('Choose an image model in the Book’s image profile to enable illustrations.')
  }
  if (model.provider === 'novelai') throw new Error('Generate NovelAI illustrations individually in Images. Choose another model for automatic illustrations.')
  const credentials = captureImageCredentials(model.provider)
  if (!(typeof credentials === 'string' ? credentials : credentials.key && credentials.gatewayUrl)) {
    throw new Error('Set up the ' + model.provider + ' connection in Settings to enable illustrations.')
  }
  const size = ratio ? illustrationSizes(model).get(ratio)?.value : model.defaultSize
  if (!size) throw new Error(`No enabled ${ratio} size for ${model.alias}. Change the Visual Novel aspect ratio or enable a matching size in Images.`)
  const options = [model.provider, model.id, ratio === size ? undefined : ratio, size, model.quality].filter(Boolean).join(' · ')
  return { model, size, label: model.alias + ' (' + options + ') · ' + referenceCapacity(referenceLimit(model)) }
}

export async function imageModelLabel(book: string | Awaited<ReturnType<typeof readNovelProfiles>>) {
  const profiles = typeof book === 'string' ? await readNovelProfiles(book) : book
  const visual = resolveVisualNovelSettings(profiles)
  const settings = resolveProfileMediaSettings(profiles.selections)
  return selectedModel(settings, visual.imageAlias, visual.illustrationRatio).label
}

export async function readShotBindings(story: Story): Promise<ShotBinding[]> {
  const db: Dexie = await database()
  const { bookId, sceneId, draftId, headTurnId, contextId } = story.state
  const key = [bookId, sceneId, draftId]
  return db.transaction('r', db.table('vnStates'), db.table('vnShots'), async () => {
    const current = await db.table<Story['state']>('vnStates').get(key)
    if (!current?.cursor || current.headTurnId !== headTurnId || current.contextId !== contextId) return []
    const shots = await db.table<ShotBinding>('vnShots').where('[bookId+sceneId+draftId]').equals(key).toArray()
    // Never reveal a future binding even if another tab has already read ahead.
    return replay({ ...story, shots }).shots.filter(shot =>
      shot.turnId !== headTurnId || shot.elementIndex <= current.cursor!.elementIndex)
  })
}

export type ImageRequest = Pick<ImageJob, 'provider' | 'model' | 'status' | 'error'> & {
  size: string
  prompt?: string
  references: number
  replacement: boolean
}
type ShotMedia = ({ status: 'pending' | 'failed'; asset?: never } | { status: 'ready'; asset: GalleryImage }) & {
  request?: ImageRequest
}

// A restored shot has no device job. Local images must match their original job.
export function boundMedia(shot: ShotBinding, job?: ImageJob, asset?: GalleryImage): ShotMedia {
  const failed = { status: 'failed' } as const
  if (shot.jobId !== undefined) {
    if (!job || job.id !== shot.jobId || job.bookId !== shot.bookId || job.vnShot?.requestId !== shot.requestId
      || job.assetId !== shot.assetId) return failed
    if (job.status === 'queued' || job.status === 'running') return { status: 'pending' }
    if (job.status !== 'completed') return failed
  } else if (asset?.kept !== false) return failed
  if (!asset || asset.id !== shot.assetId || asset.bookId !== shot.bookId || asset.kind === 'video' || asset.kept) return failed
  return { status: 'ready', asset }
}

export async function readShotMedia(shot: ShotBinding, inspect?: { showPrompt: boolean }): Promise<ShotMedia> {
  const db: Dexie = await database()
  const failed = { status: 'failed' } as const
  return db.transaction('r', [db.table('imageJobs'), db.table('galleryImages'), ...shotTables(db)], async (): Promise<ShotMedia> => {
    const stored = await db.table<ShotBinding>('vnShots').get(shotKey(shot))
    if (!stored || stored.requestId !== shotRequestId(shot, shot.turnId, shot.elementIndex)
      || stored.jobId !== shot.jobId || stored.assetId !== shot.assetId || !await activeShot(db, stored, 'display')) return failed

    const jobs = db.table<ImageJob>('imageJobs')
    const job = stored.jobId ? await jobs.get(stored.jobId) : undefined
    const asset = stored.assetId ? await db.table<GalleryImage>('galleryImages').get(stored.assetId) : undefined
    const media = boundMedia(stored, job, asset)
    if (!inspect) return media
    // A replacement may be pending or failed while the original is still on
    // screen. Report that attempt without exposing the job or source images.
    const attempt = stored.replacementJobId ? await jobs.get(stored.replacementJobId) : job
    if (!attempt?.size || !shotJobMatches(attempt, stored)) return media
    const { provider, model, status, error, size, sources } = attempt
    const request: ImageRequest = {
      provider, model, status, error, size: size.value, references: sources?.length ?? 0,
      replacement: !!stored.replacementJobId,
    }
    if (inspect.showPrompt && attempt.prompt) {
      const credentials = captureImageCredentials(provider)
      request.prompt = redactCompletionKey(attempt.prompt, typeof credentials === 'string' ? credentials : credentials.key)
    }
    return { ...media, request }
  })
}

export async function readShotStatus(shot: ShotBinding) {
  return (await readShotMedia(shot)).status
}

async function readAsset(shot: ShotBinding) {
  return (await readShotMedia(shot)).asset
}

export async function readShotAsset(shot: ShotBinding): Promise<Blob | undefined> {
  return (await readAsset(shot))?.image
}

// A discovered character or place can be saved to the Codex, but its picture
// remains a private scene still. A frozen opening alone cannot authorize it.
async function discoveryPicture(db: Dexie, { bookId, sceneId }: ShotPlan, entryId: string) {
  const { world, sources } = await readBookContinuity(bookId)
  if (!world || !sources.length) return
  const order = timelineScenes(world, bookId).map(scene => scene.id)
  const cutoff = order.indexOf(sceneId)
  if (cutoff < 1) return
  const earlier = new Set(order.slice(0, cutoff))
  const source = sources.find(row => row.bookId === bookId && earlier.has(row.sceneId)
    && row.discoveries.some(item => item.entryId === entryId && item.assetId))
  if (!source) return
  const assetId = source.discoveries.find(item => item.entryId === entryId)?.assetId
  if (!assetId) return

  // Recheck the selected ending and the actual shot in one read. Promotion
  // or deletion between planning and this read must revoke the reference.
  return db.transaction('r', [db.table('entities'), ...playCleanupTables(db)], async () => {
    const { story, result } = await readPlay(source, { mainOnly: true })
    if (!story || !result || result.headTurnId !== source.headTurnId || result.inputRevision !== source.inputRevision
      || !publishedResult(result, story.state).discoveries.some(item => item.entryId === entryId && item.assetId === assetId)) return
    const shot = story.shots.find(row => row.assetId === assetId
      && row.requestId === shotRequestId(source, row.turnId, row.elementIndex))
    return shot && readAsset(shot)
  }).catch(reason => {
    if (reason?.code !== 'DOCUMENT_CONFLICT') throw reason
    return undefined
  })
}

async function prepareShot(plan: ShotPlan, story: Story, model: FavoriteImageModel, visual: Awaited<ReturnType<typeof loadVisualNovelSettings>>) {
  const inputs = await resolveReferences(plan, referenceLimit(model), async ref => {
    if (ref.kind === 'codex') return discoveryPicture(await database(), plan, ref.entryId)
    const binding = story.shots.find(shot => shot.assetId === ref.assetId)
    return binding && readAsset(binding)
  })
  if (inputs.usesSlots) {
    const latest = await loadVisualNovelSettings(plan.bookId)
    if (JSON.stringify(latest.illustrationReferences) !== JSON.stringify(visual.illustrationReferences)
      || latest.imageAlias !== visual.imageAlias || latest.illustrationRatio !== visual.illustrationRatio
      || latest.automaticIllustrations !== visual.automaticIllustrations) {
      throw new Error('Illustration settings changed while preparing the references. Review them before generating.')
    }
  }
  if (!inputs.sources.length && !modelTasks(model).includes('text-to-image')) {
    throw new Error('This model requires a reference image. Add an eligible picture or choose a model that supports text-to-image in the Visual Novel profile.')
  }
  return inputs
}

// Only the new-turn commit path calls this. Reopening and advancing use the
// read functions above and never submit, resume or retry an image request.
export async function queueTurnShots(accepted: Story, approvedModel: string | null): Promise<void> {
  if (!approvedModel || !accepted.state.headTurnId || accepted.opening.inputRevision === 'script-1') return
  const { story } = await readPlay(accepted.state)
  if (!story || story.state.headTurnId !== accepted.state.headTurnId || story.state.contextId !== accepted.state.contextId ||
      story.state.phase !== 'playing' || story.opening.inputRevision === 'script-1') return
  const profiles = await readNovelProfiles(story.state.bookId)
  const visual = resolveVisualNovelSettings(profiles)
  // The committed cap takes precedence over later profile edits. Plan before
  // deduplication so a second tab cannot start a skipped direction.
  const plans = planShots(story, visual.imagePrompt, {
    fallbackFrequency: visual.illustrationFrequency, preferences: visual.illustrationReferences,
  }).filter(plan => !story.shots.some(shot => shot.requestId === plan.requestId))
  if (!plans.length) return
  const settings = resolveProfileMediaSettings(profiles.selections)
  const { model, size, label } = selectedModel(settings, visual.imageAlias, visual.illustrationRatio)
  if (approvedModel !== label) throw new Error('The image model changed. Review it before enabling illustrations again.')
  // Start in reading order, but let each ready line enter the shared queue
  // immediately. Bound simultaneous bitmap decodes even for long turns.
  const head = story.turns.find(turn => turn.id === story.state.headTurnId)
  const concurrency = head?.illustrationMode === 'line' ? IMAGE_QUEUE_CONCURRENCY : 1
  const pending = plans.entries()
  let failure: { index: number; reason: unknown } | undefined
  const submit = async () => {
    for (const [index, plan] of pending) {
      try {
        const { sources, prompt } = await prepareShot(plan, story, model, visual)
        const spec = resolveImageSpec(prompt, model.alias, size, undefined, settings,
          sources.length ? 'image-to-image' : 'text-to-image', sources)
        const { bookId, sceneId, draftId, turnId, elementIndex, requestId } = plan
        await enqueueImageJob(spec, { bookId, submissionId: requestId, vnShot: { bookId, sceneId, draftId, turnId, elementIndex, requestId } })
      } catch (reason) {
        // Continue independent shots and report the earliest line that failed.
        if (!failure || index < failure.index) failure = { index, reason }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, plans.length) }, submit))
  if (failure) throw failure.reason
}

async function prepareRegeneration(shot: ShotBinding, approvedModel?: string) {
  const { story } = await readPlay(shot)
  if (!story || story.opening.inputRevision === 'script-1'
    || !replay(story).shots.some(row => row.requestId === shot.requestId)) {
    throw new Error('This illustration is no longer in the current playthrough.')
  }
  const profiles = await readNovelProfiles(shot.bookId)
  const visual = resolveVisualNovelSettings(profiles)
  const settings = resolveProfileMediaSettings(profiles.selections)
  const { model, size, label } = selectedModel(settings, visual.imageAlias, visual.illustrationRatio)
  if (approvedModel !== undefined && approvedModel !== label) throw new Error('The image model or size changed. Review it before regenerating.')
  const plan = planShots(story, visual.imagePrompt, {
    targetTurnId: shot.turnId, preferences: visual.illustrationReferences,
  }).find(row => row.requestId === shot.requestId)
  if (!plan) throw new Error('This shot is no longer available.')
  const inputs = await prepareShot(plan, story, model, visual)
  return { settings, model, size, label, inputs }
}

// Review exposes only user-facing roles and a local comparison key. No
// credentials or source blobs are retained by the gallery component.
export async function reviewIllustration(shot: ShotBinding) {
  const { label, inputs } = await prepareRegeneration(shot)
  return { label, references: inputs.labels, version: inputs.version }
}

/** A separate, explicit paid action. Never call this when browsing or resuming. */
export async function regenerateIllustration(shot: ShotBinding, approvedModel: string, direction: string, reviewedVersion?: string) {
  const { settings, model, size, inputs } = await prepareRegeneration(shot, approvedModel)
  if (reviewedVersion !== undefined && reviewedVersion !== inputs.version) {
    throw new Error('The reference images changed. Cancel and reopen Regenerate image to review them.')
  }
  const { sources } = inputs
  const prompt = direction.trim() ? inputs.prompt + '\n\n' + direction.trim() : inputs.prompt
  const spec = resolveImageSpec(prompt, model.alias, size, undefined, settings,
    sources.length ? 'image-to-image' : 'text-to-image', sources)
  return enqueueImageJob(spec, { bookId: shot.bookId, submissionId: shot.requestId, vnShot: shot, replaceShot: true })
}
