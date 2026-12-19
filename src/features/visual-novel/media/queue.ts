import type Dexie from 'dexie'
import { database, type BookEntity, type CodexEntryEntity, type Illustration } from '../../../data/persistence'
import { readPlay } from '../../../data/visual-novel'
import { playCleanupTables } from '../../../data/visual-novel-tables'
import { timelineScenes } from '../../codex/codex-timeline'
import { readBookContinuity } from '../../scene-drafts/continuity'
import { publishedResult } from '../../scene-drafts/continuity-lore'
import { loadVisualNovelSettings } from '../../settings/visual-novel-profiles'
import { entityAvailableInBook } from '../../worlds/world-service'
import { loadBookImageSettings } from '../../images/book-image-settings'
import { captureImageCredentials } from '../../images/image-connection'
import {
  modelTasks, type FavoriteImageModel, type GalleryImage, type GenerationSource,
  type ImageJob, type ImageSettings,
} from '../../images/image-generation-types'
import { resolveImageSpec } from '../../images/image-settings'
import { enqueueImageJob } from '../../images/image-store'
import { replay, type ShotBinding, type Story } from '../../interactive-story/index'
import { activeShot, shotKey, shotTables } from './bindings'
import { illustrationModel, illustrationSizes } from './illustrationSizes'
import { planShots, shotRequestId, type ShotPlan } from './shots'

function selectedModel(settings: ImageSettings, override: string, ratio?: string) {
  const model = illustrationModel(settings, override)
  if (!model || !modelTasks(model).some(task => task.endsWith('-image'))) {
    if (override) throw new Error('The Visual Novel image model is missing from this Book’s image profile. Check the selected alias in Settings.')
    throw new Error('Choose an image model in the Book’s image profile to enable illustrations.')
  }
  const credentials = captureImageCredentials(model.provider)
  if (!(typeof credentials === 'string' ? credentials : credentials.key && credentials.gatewayUrl)) {
    throw new Error('Set up the ' + model.provider + ' connection in Settings to enable illustrations.')
  }
  const size = ratio ? illustrationSizes(model).get(ratio)?.value : model.defaultSize
  if (!size) throw new Error(`No enabled ${ratio} size for ${model.alias}. Change the Visual Novel aspect ratio or enable a matching size in Images.`)
  const options = [model.provider, model.id, ratio, size, model.quality].filter(Boolean).join(' · ')
  return { model, size, label: model.alias + ' (' + options + ')' }
}

export async function imageModelLabel(bookId: string) {
  const [settings, visual] = await Promise.all([loadBookImageSettings(bookId), loadVisualNovelSettings(bookId)])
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

type ShotMedia = { status: 'pending' | 'failed'; asset?: never } | { status: 'ready'; asset: GalleryImage }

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

export async function readShotMedia(shot: ShotBinding): Promise<ShotMedia> {
  const db: Dexie = await database()
  const failed = { status: 'failed' } as const
  return db.transaction('r', [db.table('imageJobs'), db.table('galleryImages'), ...shotTables(db)], async (): Promise<ShotMedia> => {
    const stored = await db.table<ShotBinding>('vnShots').get(shotKey(shot))
    if (!stored || stored.requestId !== shotRequestId(shot, shot.turnId, shot.elementIndex)
      || stored.jobId !== shot.jobId || stored.assetId !== shot.assetId || !await activeShot(db, stored, 'display')) return failed

    const job = stored.jobId ? await db.table<ImageJob>('imageJobs').get(stored.jobId) : undefined
    const asset = stored.assetId ? await db.table<GalleryImage>('galleryImages').get(stored.assetId) : undefined
    return boundMedia(stored, job, asset)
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

async function references(plan: ShotPlan, story: Story, model: FavoriteImageModel) {
  const limit = modelTasks(model).includes('image-to-image') ? model.maxSourceImages ?? 0 : 0
  const sources: GenerationSource[] = []
  if (!limit) return sources
  const db: Dexie = await database()
  const book = await db.table<BookEntity>('entities').get(plan.bookId)
  for (const ref of plan.references) {
    if (sources.length >= limit) break
    let row: Illustration | GalleryImage | undefined
    if (ref.kind === 'codex') {
      const entry = await db.table<CodexEntryEntity>('entities').get(ref.entryId)
      if (entry && (entry.type !== 'codexEntry' || entry.hiddenInBook || entry.archivedAt || !entityAvailableInBook(entry, book))) continue
      if (entry?.primaryImageId) {
        row = await db.table<Illustration>('illustrations').get(entry.primaryImageId)
        if (row?.entryId !== entry.id || row.bookId !== entry.bookId) continue
      } else if (entry || ref.entryId.startsWith('vn-')) {
        row = await discoveryPicture(db, plan, ref.entryId)
      }
    } else {
      const binding = story.shots.find(shot => shot.assetId === ref.assetId)
      row = binding && await readAsset(binding)
    }
    if (!row) continue
    const { id, image, width, height } = row
    const mime = image.type
    if (!image.size || (mime !== 'image/png' && mime !== 'image/jpeg' && mime !== 'image/webp') || sources.some(source => source.id === id)) continue
    sources.push({ id, mime, width, height, data: image })
  }
  return sources
}

// Only the new-turn commit path calls this. Reopening and advancing use the
// read functions above and never submit, resume or retry an image request.
export async function queueTurnShots(accepted: Story, approvedModel: string | null): Promise<void> {
  if (!approvedModel || !accepted.state.headTurnId || accepted.opening.inputRevision === 'script-1') return
  const { story } = await readPlay(accepted.state)
  if (!story || story.state.headTurnId !== accepted.state.headTurnId || story.state.contextId !== accepted.state.contextId ||
      story.state.phase !== 'playing' || story.opening.inputRevision === 'script-1') return
  const visual = await loadVisualNovelSettings(story.state.bookId)
  // The committed cap takes precedence over later profile edits. Plan before
  // deduplication so a second tab cannot start a skipped direction.
  const plans = planShots(story, visual.imagePrompt, visual.illustrationFrequency)
    .filter(plan => !story.shots.some(shot => shot.requestId === plan.requestId))
  if (!plans.length) return
  const settings = await loadBookImageSettings(story.state.bookId)
  const { model, size, label } = selectedModel(settings, visual.imageAlias, visual.illustrationRatio)
  if (approvedModel !== label) throw new Error('The image model changed. Review it before enabling illustrations again.')
  // Resolve one set of reference images at a time. The shared queue handles
  // provider concurrency independently, without blocking the next line.
  let failure: unknown
  for (const plan of plans) {
    try {
      const sources = await references(plan, story, model)
      const spec = resolveImageSpec(plan.prompt, model.alias, size, undefined, settings,
        sources.length ? 'image-to-image' : 'text-to-image', sources)
      const { bookId, sceneId, draftId, turnId, elementIndex, requestId } = plan
      await enqueueImageJob(spec, { bookId, submissionId: requestId, vnShot: { bookId, sceneId, draftId, turnId, elementIndex, requestId } })
    } catch (reason) {
      // A missing reference for one shot need not suppress later shots.
      failure ??= reason
    }
  }
  if (failure) throw failure
}

/** A separate, explicit paid action. Never call this when browsing or resuming. */
export async function regenerateIllustration(shot: ShotBinding, approvedModel: string, direction: string) {
  const { story } = await readPlay(shot)
  if (!story || story.opening.inputRevision === 'script-1'
    || !replay(story).shots.some(row => row.requestId === shot.requestId)) {
    throw new Error('This illustration is no longer in the current playthrough.')
  }
  const [settings, visual] = await Promise.all([loadBookImageSettings(shot.bookId), loadVisualNovelSettings(shot.bookId)])
  const { model, size, label } = selectedModel(settings, visual.imageAlias, visual.illustrationRatio)
  if (approvedModel !== label) throw new Error('The image model or size changed. Review it before regenerating.')
  const plan = planShots(story, visual.imagePrompt, undefined, shot.turnId).find(row => row.requestId === shot.requestId)
  if (!plan) throw new Error('This shot is no longer available.')
  const sources = await references(plan, story, model)
  const prompt = direction.trim() ? plan.prompt + '\n\n' + direction.trim() : plan.prompt
  const spec = resolveImageSpec(prompt, model.alias, size, undefined, settings,
    sources.length ? 'image-to-image' : 'text-to-image', sources)
  return enqueueImageJob(spec, { bookId: shot.bookId, submissionId: shot.requestId, vnShot: shot, replaceShot: true })
}
