import type { PromptBoundaries } from './prompt-boundaries'
import type { ShotBinding } from '../interactive-story/types'
import type { LeonardoOptions } from './leonardo-contracts'
export type ImageProvider = 'nanogpt' | 'openai' | 'pruna' | 'leonardo' | 'novelai'
export const IMAGE_QUEUE_CONCURRENCY = 3
export type GenerationTask = 'text-to-image' | 'image-to-image' | 'text-to-video' | 'image-to-video'
export type MediaKind = 'image' | 'video'
export type OpenAIImageQuality = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'auto'
export type OpenAIImageModeration = 'low' | 'auto'
// Optional for favorites and jobs saved before these controls were added.
export type OpenAIImageOptions = { quality?: OpenAIImageQuality; moderation?: OpenAIImageModeration }
// NanoGPT can specify a ratio or a named resolution without promising pixel dimensions.
export type ImageSize =
  | { value: string; width: number; height: number; kind?: never }
  | { value: string; kind: 'ratio' | 'preset'; width?: never; height?: never }
export const isImageRatio = (value: string) => /^[1-9]\d{0,4}(?:\.\d{1,4})?:[1-9]\d{0,4}(?:\.\d{1,4})?$/.test(value)
export type GenerationSource = {
  originalDigest?: string // Codex draft pixels may differ from the stored artwork.
  codex?: { entryId: string; owner: string; slot?: string; updatedAt: number }
  gallery?: { owner?: string; createdAt: number }
  id: string
  name?: string
  mime: 'image/png' | 'image/jpeg' | 'image/webp'
  data: Blob
  width: number
  height: number
}
export type VideoGenerationOptions = {
  resolution?: string
  duration?: number
  aspectRatio?: string
  fps?: number
  numFrames?: number
  seed?: number
  draft?: boolean
}
export type ImageModel = {
  id: string
  name: string
  provider: ImageProvider
  sizes: ImageSize[]
  source: string
  cost?: number
  description?: string
  tasks?: GenerationTask[]
  supportsSeed?: boolean
  maxSourceImages?: number
  videoResolutions?: string[]
  videoDurations?: number[]
  aspectRatios?: string[]
}
export type EnhancementPreset = { id: string; name: string; instructions: string }
export type FavoriteImageModel = ImageModel & OpenAIImageOptions & { enhancementPresetId?: string; alias: string; enabledSizes: string[]; defaultSize: string; leonardoOptions?: LeonardoOptions }
export type ImageSettings = {
  keys: Record<ImageProvider, string>
  favorites: FavoriteImageModel[]
  enhancementPresets?: EnhancementPreset[]
  defaultAlias: string
  defaultAliases?: Partial<Record<GenerationTask, string>>
}
export type NovelAiSampling = { steps: number; scale: number }
export type NovelAiCenter = { x: number; y: number }
// Only approved text and positions belong to a request. Studio IDs and editable
// overrides stay in the local draft.
export type NovelAiCharacter = { positive: string; negative: string; center?: NovelAiCenter }
export type ImageGenerationSpec = OpenAIImageOptions & PromptBoundaries & {
  novelaiInpaint?: import('./novelai-inpaint').NovelAiInpaint
  novelaiBase?: import('./novelai-base').NovelAiBase
  novelaiVibe?: import('./novelai-vibe').Vibe
  novelaiReference?: import('./novelai-reference').PreparedReference
  novelaiCharacters?: NovelAiCharacter[]
  novelaiSampling?: NovelAiSampling
  novelaiNegativePrompt?: string
  imageSeed?: number
  seedOverride?: number | null
  batch?: import('./media-batch').Batch
  preset?: import('./generation-presets').PresetInput
  fromStudio?: boolean
  baseSourceCount?: number
  lineage?: import('./media-catalog').Derivation
  // A matching PNG. Transparent pixels are editable, opaque pixels protected.
  editMask?: Blob
  leonardoOptions?: LeonardoOptions
  leonardoContractVersion?: number
  prompt: string
  modelAlias: string
  provider: ImageProvider
  model: string
  size: ImageSize
  task?: GenerationTask
  sources?: GenerationSource[]
  video?: VideoGenerationOptions
}
export type MediaGenerationDraft = {
  novelaiSampling?: NovelAiSampling
  derive?: { action: 'variation' | 'animate' | 'recipe'; parent: string }
  promptHistory?: string[]
  enhancementGuidance?: string
  // Compatibility fields for drafts persisted before the single-prompt editor.
  enhancedPrompt?: string
  enhancementTemplate?: string
  enhancementFingerprint?: string
  enhancementMode?: 'standard' | 'guided'
  promptSelection?: 'original' | 'enhanced'
  prompt: string
  alias: string
  size: string
  task?: GenerationTask
  sources?: GenerationSource[]
  resolution?: string
  duration?: number
  aspectRatio?: string
  fps?: number
  numFrames?: number
  seed?: number
  draftVideo?: boolean
}
export type ChatImageProposal = {
  id: string; prompt: string; modelAlias: string; size: string
  novelAiApproved?: true
  draft?: MediaGenerationDraft
  task?: GenerationTask
  status: 'proposed' | 'accepted' | 'rejected' | 'stale'; createdAt: number
}
export type ImageJob = ImageGenerationSpec & {
  sceneTarget?: import('./media-catalog').SceneTarget
  vnShot?: ShotBinding & { previousVersion?: number }
  directUserMessageId?: string
  id: string; bookId?: string; bookTitle?: string; chatId?: string; messageId?: string; proposalId?: string; submissionId?: string
  status: 'awaiting-confirmation' | 'queued' | 'running' | 'completed' | 'failed' | 'interrupted' | 'cancelled'
  createdAt: number; startedAt?: number; completedAt?: number; error?: string
  assetId?: string; decision?: 'kept' | 'discarded'; hiddenInChat?: boolean; hiddenInQueue?: boolean
  // Device-local digest of the endpoint/account approved at enqueue and retained by durable tickets; never export.
  localConnectionFingerprint?: string
  // Snapshot at enqueue only. Excluded from exports, drafts and profile settings.
  localAnlasAuthorization?: true
  localReferenceApproval?: string
  // False until the one-way, pre-POST commit. Missing on legacy requests.
  novelAiSubmitted?: boolean
  novelAiRetryId?: string
  providerJobId?: string; owner?: string; heartbeat?: number
}
export function imageJobNeedsAttention(job: ImageJob) {
  return !job.novelAiRetryId && ['failed', 'interrupted', 'awaiting-confirmation'].includes(job.status)
}

export type GalleryImage = PromptBoundaries & {
  novelaiRecipe?: import('./novelai-recipe').NovelAiRecipe
  batch?: import('./media-batch').Batch
  preset?: import('./generation-presets').PresetInput
  fromStudio?: boolean
  baseSourceCount?: number
  lineage?: import('./media-catalog').Derivation
  id: string; bookId?: string; bookTitle?: string; prompt: string; provider?: ImageProvider; model?: string; modelAlias?: string
  requestedSize?: string; width: number; height: number; createdAt: number; durationMs?: number
  seed?: number; cost?: number; revisedPrompt?: string; kept: boolean
  image: Blob; thumbnail: Blob
  kind?: MediaKind
  task?: GenerationTask
  mediaDurationMs?: number
  sourceIds?: string[]
  // Existing Codex uploads remain in their original store and are shown in the gallery too.
  entryId?: string; illustrationId?: string
}

export function generationTask(spec: Pick<ImageGenerationSpec, 'task'>): GenerationTask {
  return spec.task ?? 'text-to-image'
}

export function outputKind(spec: Pick<ImageGenerationSpec, 'task'>): MediaKind {
  return generationTask(spec).endsWith('video') ? 'video' : 'image'
}

export function modelTasks(model: Pick<ImageModel, 'tasks'>): GenerationTask[] {
  return model.tasks?.length ? model.tasks : ['text-to-image']
}
