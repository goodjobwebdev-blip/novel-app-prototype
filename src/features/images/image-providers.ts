import { assertAreaEdit } from './area-pixels'
import { assertPrunaEditSources, documentedImageModels, imageRatio, imageSize, prunaGatewayBase, prunaImageModels } from './image-settings'
import { generationTask, modelTasks, outputKind, type GenerationSource, type ImageJob, type ImageModel, type ImageProvider, type ImageSize } from './image-generation-types'
import { assertImageFile, makeThumbnail, MAX_IMAGE_PIXELS, MAX_UPLOAD_BYTES, MAX_VIDEO_BYTES } from './illustration-image'
import { generateNovelAiImage } from './novelai-image.ts'
import { generateLeonardo } from './leonardo-adapter'
export type ImageOutput = ProviderResult & { thumbnail: Blob; width: number; height: number; mediaDurationMs?: number }
export type ProviderResult = { novelaiRecipe?: import('./novelai-recipe').NovelAiRecipe; image: Blob; kind?: 'image' | 'video'; seed?: number; cost?: number; revisedPrompt?: string }
export type ImageProviderCredentials = string | { key: string; gatewayUrl: string }
const PRUNA = 'https://api.pruna.ai'
const NANO = 'https://nano-gpt.com'
export function safeImageError(error: unknown, key = '') {
  const text = error instanceof Error ? error.message : 'Media generation failed.'
  return (key ? text.split(key).join('[redacted]') : text).slice(0, 1000)
}
function providerError(data: any, fallback: string) {
  const value = data?.error ?? data?.detail ?? data?.message
  if (typeof value === 'string') return value
  if (typeof value?.message === 'string') return value.message
  if (value != null) try { return JSON.stringify(value) } catch { /* Use fallback. */ }
  return fallback
}
async function jsonResponse(response: Response, key = '') {
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(safeImageError(new Error(`Generation provider (${response.status}): ${providerError(data, response.statusText)}`), key))
  return data
}
function nanoImageSizes(parameters: any): ImageSize[] {
  const options = parameters?.parameters?.size?.options
  const values = Array.isArray(parameters?.resolutions) && parameters.resolutions.length
    ? parameters.resolutions : Array.isArray(options) ? options.map(option => option?.value ?? option) : []
  const sizes = new Map<string, ImageSize>()
  for (const value of values) {
    const size = typeof value === 'string' && imageSize(value, 'nanogpt')
    if (size) sizes.set(size.value, size)
  }
  // Keep the existing pixel choices for models that already expose dimensions.
  const all = [...sizes.values()]
  const pixels = all.filter(size => !size.kind)
  return pixels.length ? pixels : all
}
function nanoImageTasks(model: any) {
  const capabilities = model?.capabilities ?? {}
  const inputs = Array.isArray(model?.architecture?.input_modalities) ? model.architecture.input_modalities : []
  const edit = capabilities.image_editing === true || capabilities.image_edit === true
    || (capabilities.image_to_image ?? inputs.includes('image')) === true
  // NanoGPT also sets image_generation for image-only operations such as upscaling.
  const generate = capabilities.text_to_image ?? (capabilities.image_generation === true && (!inputs.length || inputs.includes('text')))
  return [...(generate === true ? ['text-to-image' as const] : []), ...(edit ? ['image-to-image' as const] : [])]
}
export function normalizeNanoImageModels(payload: any): ImageModel[] {
  return (Array.isArray(payload?.data) ? payload.data : []).map((model: any): ImageModel | undefined => {
    if (typeof model?.id !== 'string' || !model.id.trim()) return
    const tasks = nanoImageTasks(model)
    const modelSizes = nanoImageSizes(model.supported_parameters)
    if (!tasks.length || !modelSizes.length || (model.supported_parameters?.fixed_image_count && model.supported_parameters.fixed_image_count !== 1)) return
    const limit = model.capabilities?.max_input_images ?? model.supported_parameters?.max_input_images ?? model.supported_parameters?.input_image_constraints?.max_items
    const maxSourceImages = tasks.includes('image-to-image') ? Math.min(10, Number(limit) || 4) : undefined
    return { id: String(model.id), name: String(model.name || model.id), provider: 'nanogpt', source: 'https://docs.nano-gpt.com/api-reference/endpoint/image-models', sizes: modelSizes, tasks, maxSourceImages }
  }).filter((model: ImageModel | undefined): model is ImageModel => Boolean(model))
}
export function normalizeNanoVideoModels(payload: any): ImageModel[] {
  return (Array.isArray(payload?.data) ? payload.data : []).map((model: any): ImageModel | undefined => {
    const capabilities = model?.capabilities ?? {}
    const modalities = Array.isArray(model?.architecture?.input_modalities) ? model.architecture.input_modalities : []
    const tasks = [...(capabilities.text_to_video === true ? ['text-to-video' as const] : []), ...(capabilities.image_to_video === true || modalities.includes('image') ? ['image-to-video' as const] : [])]
    if (!tasks.length) return
    const parameters = model?.supported_parameters?.parameters ?? {}
    const options = (name: string) => Array.isArray(parameters[name]?.options) ? parameters[name].options.map((option: any) => String(option?.value ?? option)).filter(Boolean) : []
    const supportsSeed = parameters.seed != null && parameters.seed !== false
    const resolutions = options('resolution')
    const aspectRatios = options('aspect_ratio')
    const durations = options('duration').map(Number).filter(Number.isFinite)
    const sizes = resolutions.map((resolution: string) => resolution === '1080p' ? imageSize('1920x1080') : resolution === '720p' ? imageSize('1280x720') : imageSize('854x480')).filter(Boolean) as ImageSize[]
    return { id: String(model.id), name: String(model.name || model.id), description: typeof model.description === 'string' ? model.description : undefined, provider: 'nanogpt', source: 'https://docs.nano-gpt.com/api-reference/endpoint/video-models', sizes: sizes.length ? sizes : [imageSize('1280x720')!], tasks, ...(supportsSeed && { supportsSeed: true }), maxSourceImages: tasks.includes('image-to-video') ? 1 : undefined, videoResolutions: resolutions.length ? resolutions : ['720p'], videoDurations: durations.length ? durations : undefined, aspectRatios: aspectRatios.length ? aspectRatios : ['16:9'] }
  }).filter((model: ImageModel | undefined): model is ImageModel => Boolean(model))
}
export async function fetchImageModels(provider: ImageProvider, key: string, fetcher = fetch): Promise<ImageModel[]> {
  if (provider === 'pruna' || provider === 'novelai') return documentedImageModels.filter((model) => model.provider === provider)
  if (provider === 'leonardo') {
    const curated = documentedImageModels.filter(model => model.provider === provider)
    if (!key) return curated
    const response = await fetcher('https://cloud.leonardo.ai/api/rest/v2/models', { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(30000) })
    if (!response.ok) throw new Error(`Leonardo catalog request failed (${response.status}).`)
    const data = await response.json().catch(() => null)
    const records = data?.productionApiAvailableModels
    if (!Array.isArray(records) || records.some(record => !record || typeof record.id !== 'string' || typeof record.name !== 'string' || !record.parameters || typeof record.parameters !== 'object' || Array.isArray(record.parameters))) throw new Error('Leonardo returned an invalid model catalog. Saved favorites were not changed.')
    const checkedAt = new Date().toISOString()
    // Only exact, explicitly returned generation IDs can be matched. Never infer
    // a slug from display names or execute/merge remote parameter schemas.
    return curated.map(model => ({ ...model, description: records.some(record => record.id === model.id)
      ? `Discovery ID confirmed at ${checkedAt}; local documented contract retained. Live generation and browser CORS not verified.`
      : `Account availability not confirmed at ${checkedAt}: discovery ID mapping or model access requires verification. Local documented contract retained.` }))
  }
  if (provider === 'nanogpt') {
    const imagePromise = jsonResponse(await fetcher(`${NANO}/api/v1/image-models?detailed=true`, { credentials: 'omit', signal: AbortSignal.timeout(30000) }))
    const videoPromise = key ? fetcher(`${NANO}/api/v1/video-models?detailed=true`, { headers: { Authorization: `Bearer ${key}` }, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(30000) }).then((response) => jsonResponse(response, key)).catch(() => ({ data: [] })) : Promise.resolve({ data: [] })
    const [images, videos] = await Promise.all([imagePromise, videoPromise])
    return [...normalizeNanoImageModels(images), ...normalizeNanoVideoModels(videos)]
  }
  if (!key) return documentedImageModels.filter((model) => model.provider === provider)
  const data = await jsonResponse(await fetcher('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${key}` }, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(30000) }), key)
  const documented = documentedImageModels.filter((model) => model.provider === 'openai')
  return (data.data ?? []).filter((model: any) => /^gpt-image-/.test(model.id)).map((model: any) => documented.find((item) => item.id === model.id) ?? ({ id: model.id, name: model.id, provider, sizes: documented[0].sizes, tasks: ['text-to-image', 'image-to-image'], maxSourceImages: 4, source: documented[0].source }))
}
function prunaRequestUrl(value: string, gatewayUrl: string) {
  const upstream = new URL(value, PRUNA)
  if (upstream.origin !== PRUNA) throw new Error('Pruna returned an unexpected API URL.')
  if (!gatewayUrl) throw new Error('Configure the LiteLLM base URL or Pruna gateway URL in Global Settings → AI → Connections (LiteLLM), then save connections before using Pruna.')
  const gateway = prunaGatewayBase(gatewayUrl)
  if (!gateway) throw new Error('The Pruna gateway URL must use HTTPS without credentials, a query or a fragment.')
  return `${gateway}${upstream.pathname}${upstream.search}`
}
function prunaHeaders(key: string, extra: Record<string, string> = {}) {
  return { Authorization: `Bearer ${key}`, ...extra }
}
function deliveryUrl(value: string, provider: ImageProvider) {
  const url = new URL(value, provider === 'pruna' ? PRUNA : undefined)
  if (url.protocol !== 'https:' || url.username || url.password || /^(localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|\[)/i.test(url.hostname)) throw new Error('The provider returned an invalid media URL.')
  if (provider === 'pruna' && (url.origin !== PRUNA || !url.pathname.startsWith('/v1/predictions/delivery/'))) throw new Error('Pruna returned an unexpected delivery URL.')
  return url.href
}
async function boundedResponse(response: Response, kind: 'image' | 'video') {
  if (!response.ok) throw new Error(`The generated ${kind} could not be downloaded (${response.status}).`)
  const limit = kind === 'video' ? MAX_VIDEO_BYTES : MAX_UPLOAD_BYTES
  const declared = Number(response.headers.get('content-length'))
  if (declared > limit) throw new Error(`Generated ${kind} exceeds the ${kind === 'video' ? 200 : 20} MB limit.`)
  const reader = response.body?.getReader()
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let length = 0
  if (reader) {
    try { while (true) { const { done, value } = await reader.read(); if (done) break; length += value.byteLength; if (length > limit) throw new Error(`Generated ${kind} exceeds the ${kind === 'video' ? 200 : 20} MB limit.`); chunks.push(value) } }
    finally { await reader.cancel().catch(() => undefined) }
  } else {
    const blob = await response.blob()
    if (blob.size > limit) throw new Error(`Generated ${kind} exceeds the ${kind === 'video' ? 200 : 20} MB limit.`)
    return blob
  }
  return new Blob(chunks, { type: response.headers.get('content-type')?.split(';')[0] || 'application/octet-stream' })
}
function base64Blob(encoded: string, type: string, limit: number) {
  if (encoded.length > Math.ceil(limit * 4 / 3) + 16) throw new Error('Generated media exceeds the local size limit.')
  const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0))
  return new Blob([bytes], { type })
}
async function assertVideoFile(video: Blob) {
  if (!video.size || video.size > MAX_VIDEO_BYTES) throw new Error('Generated video is empty or exceeds the 200 MB limit.')
  const bytes = new Uint8Array(await video.slice(0, 12).arrayBuffer())
  const mp4 = bytes.length >= 8 && String.fromCharCode(...bytes.slice(4, 8)) === 'ftyp'
  const webm = bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3
  if (!mp4 && !webm) throw new Error('The provider returned an unsupported video file.')
  return video.slice(0, video.size, mp4 ? 'video/mp4' : 'video/webm')
}
function outputUrl(data: any, kind: 'image' | 'video', provider: ImageProvider) {
  if (provider === 'pruna') return [data.generation_url, data.output].flat().find((value) => typeof value === 'string')
  if (kind === 'video') {
    const nested = data?.output && typeof data.output === 'object' ? data.output : {}
    return [data.url, data.video, typeof data.output === 'string' ? data.output : undefined, nested.video, nested.url].find((value) => typeof value === 'string')
  }
  return data.data?.[0]?.url
}
async function decodeOutput(data: any, provider: ImageProvider, key: string, signal: AbortSignal, fetcher: typeof fetch, kind: 'image' | 'video', staticCost?: number, gatewayUrl = ''): Promise<ProviderResult> {
  const item = provider === 'pruna' ? data : data.data?.[0] ?? data
  let media: Blob
  const encoded = kind === 'image' ? item?.b64_json : item?.b64_json ?? item?.video_base64
  if (typeof encoded === 'string') media = base64Blob(encoded, kind === 'image' ? 'image/png' : 'video/mp4', kind === 'image' ? MAX_UPLOAD_BYTES : MAX_VIDEO_BYTES)
  else {
    const rawUrl = outputUrl(data, kind, provider)
    if (typeof rawUrl !== 'string') throw new Error(`The provider returned no downloadable ${kind}.`)
    const url = deliveryUrl(rawUrl, provider)
    media = await boundedResponse(await fetcher(provider === 'pruna' ? prunaRequestUrl(url, gatewayUrl) : url, { headers: provider === 'pruna' ? prunaHeaders(key) : provider === 'nanogpt' && kind === 'video' ? { 'x-api-key': key } : {}, signal, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: provider === 'pruna' || provider === 'leonardo' ? 'error' : 'follow' }), kind)
  }
  if (kind === 'image') {
    await assertImageFile(media)
    const signature = new Uint8Array(await media.slice(0, 4).arrayBuffer())
    media = media.slice(0, media.size, signature[0] === 137 ? 'image/png' : signature[0] === 255 ? 'image/jpeg' : 'image/webp')
  } else media = await assertVideoFile(media)
  return { image: media, kind, ...(Number.isFinite(data.seed ?? item?.seed) ? { seed: data.seed ?? item.seed } : {}), ...(Number.isFinite(staticCost ?? data.cost) ? { cost: staticCost ?? data.cost } : {}), ...(typeof item?.revised_prompt === 'string' ? { revisedPrompt: item.revised_prompt } : {}) }
}
export function dataUrl(source: GenerationSource) {
  return source.data.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer)
    let binary = ''
    for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
    return `data:${source.mime};base64,${btoa(binary)}`
  })
}
function extension(mime: string) { return mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png' }
function missingFilesFields(data: any) {
  // LiteLLM can wrap an upstream JSON body in error.message.
  let body = data?.error?.message ?? data
  if (typeof body === 'string') {
    try { body = JSON.parse(body) } catch { return false }
  }
  const details = body?.detail ?? body
  return Array.isArray(details) && ['purpose', 'file'].every(field => details.some(issue =>
    Array.isArray(issue?.loc) && issue.loc.length === 2 && issue.loc[0] === 'body' && issue.loc[1] === field &&
    (issue.type === 'missing' || issue.type === 'value_error.missing' || /^field required$/i.test(issue.msg))))
}

async function uploadPrunaSource(source: GenerationSource, key: string, gatewayUrl: string, signal: AbortSignal, fetcher: typeof fetch) {
  const form = new FormData()
  form.append('content', source.data, `${source.name || source.id}.${extension(source.mime)}`)
  const response = await fetcher(prunaRequestUrl('/v1/files', gatewayUrl), { method: 'POST', headers: prunaHeaders(key), body: form, credentials: 'omit', redirect: 'error', signal })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const detail = response.status === 422 && missingFilesFields(data)
      ? 'Missing body.purpose and body.file. Check the Pruna pass-through route in LiteLLM. The generic Files handler may have received this upload.'
      : providerError(data, response.statusText)
    throw new Error(`HTTP ${response.status}. ${detail}`)
  }
  const value = data?.urls?.get ?? data?.url ?? (data?.id ? `${PRUNA}/v1/files/${encodeURIComponent(data.id)}` : '')
  if (typeof value !== 'string' || !value) throw new Error('Pruna file upload returned no URL.')
  const url = new URL(value, PRUNA)
  if (url.origin !== PRUNA || !url.pathname.startsWith('/v1/files/')) throw new Error('Pruna returned an unexpected uploaded-file URL.')
  return url.href
}
const SUCCESS = ['succeeded', 'success', 'completed', 'complete']
const FAILURE = ['failed', 'error', 'canceled', 'cancelled']
function status(data: any) { return typeof data?.status === 'string' ? data.status.toLowerCase() : '' }
async function openAI(job: ImageJob, key: string, signal: AbortSignal, fetcher: typeof fetch) {
  if (generationTask(job) === 'image-to-image') {
    const form = new FormData()
    form.append('model', job.model); form.append('prompt', job.prompt); form.append('n', '1'); form.append('size', job.size.value); form.append('output_format', 'png'); form.append('quality', job.quality ?? 'low'); form.append('moderation', job.moderation ?? 'low')
    for (const source of job.sources ?? []) form.append('image[]', source.data, `${source.name || source.id}.${extension(source.mime)}`)
    if (job.editMask) form.append('mask', job.editMask, 'selection.png')
    return jsonResponse(await fetcher('https://api.openai.com/v1/images/edits', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form, credentials: 'omit', redirect: 'error', signal }), key)
  }
  return jsonResponse(await fetcher('https://api.openai.com/v1/images/generations', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, credentials: 'omit', redirect: 'error', signal, body: JSON.stringify({ model: job.model, prompt: job.prompt, size: job.size.value, n: 1, output_format: 'png', quality: job.quality ?? 'low', moderation: job.moderation ?? 'low' }) }), key)
}
async function nano(job: ImageJob, key: string, signal: AbortSignal, onSubmitted: (id: string) => Promise<void>, fetcher: typeof fetch, pause: (ms: number) => Promise<void>) {
  const task = generationTask(job)
  if (!task.endsWith('video')) {
    const urls = await Promise.all((job.sources ?? []).map(dataUrl))
    return jsonResponse(await fetcher(`${NANO}/v1/images/generations`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, credentials: 'omit', redirect: 'error', signal, body: JSON.stringify({ model: job.model, prompt: job.prompt, size: job.size.value, n: 1, response_format: 'b64_json', ...(urls.length === 1 ? { imageDataUrl: urls[0] } : urls.length ? { imageDataUrls: urls } : {}) }) }), key)
  }
  let id = job.providerJobId
  if (!id) {
    const source = job.sources?.[0] ? await dataUrl(job.sources[0]) : undefined
    const request = await jsonResponse(await fetcher(`${NANO}/api/generate-video`, { method: 'POST', headers: { 'x-api-key': key, 'Content-Type': 'application/json' }, credentials: 'omit', redirect: 'error', signal, body: JSON.stringify({ model: job.model, prompt: job.prompt, ...(source ? { imageDataUrl: source } : {}), ...(job.video?.resolution ? { resolution: job.video.resolution } : {}), ...(job.video?.duration ? { duration: String(job.video.duration) } : {}), ...(job.video?.aspectRatio ? { aspect_ratio: job.video.aspectRatio } : {}), ...(job.video?.seed !== undefined ? { seed: job.video.seed } : {}) }) }), key)
    id = [request.requestId, request.runId, request.id].find((value) => typeof value === 'string' && value)
    if (!id) throw new Error('NanoGPT returned no video job ID. Check the provider before retrying.')
    await onSubmitted(id)
  }
  while (true) {
    signal.throwIfAborted()
    const data = await jsonResponse(await fetcher(`${NANO}/api/video/status?requestId=${encodeURIComponent(id)}`, { headers: { 'x-api-key': key }, credentials: 'omit', redirect: 'error', signal }), key)
    const state = status(data)
    if (SUCCESS.includes(state)) return data
    if (FAILURE.includes(state)) throw new Error(providerError(data, 'NanoGPT video generation failed.'))
    await pause(3000)
  }
}
function prunaInput(job: ImageJob, uploaded: string[]) {
  const task = generationTask(job), ratio = job.video?.aspectRatio ?? imageRatio(job.size, { provider: job.provider, id: job.model }), seed = job.video?.seed ?? job.imageSeed
  if (job.model === 'p-image-edit') return { prompt: job.prompt, images: uploaded, aspect_ratio: ratio, turbo: true, disable_safety_checker: true, ...(seed !== undefined ? { seed } : {}) }
  if (job.model === 'qwen-image-edit-plus') return { prompt: job.prompt, image: uploaded, aspect_ratio: ratio, go_fast: true, output_format: 'webp', output_quality: 95, disable_safety_checker: true, ...(seed !== undefined ? { seed } : {}) }
  if (job.model === 'wan-i2v') return { prompt: job.prompt, image: uploaded[0], resolution: job.video?.resolution ?? '480p', num_frames: job.video?.numFrames ?? 81, frames_per_second: job.video?.fps ?? 16, go_fast: true, ...(seed !== undefined ? { seed } : {}) }
  if (job.model === 'p-video') return { prompt: job.prompt, ...(uploaded[0] ? { image: uploaded[0] } : {}), resolution: job.video?.resolution ?? '720p', duration: job.video?.duration ?? 5, fps: job.video?.fps ?? 24, aspect_ratio: ratio, draft: job.video?.draft ?? false, ...(seed !== undefined ? { seed } : {}) }
  if (job.model === 'wan-t2v') return { prompt: job.prompt, resolution: job.video?.resolution ?? '480p', num_frames: job.video?.numFrames ?? 81, frames_per_second: job.video?.fps ?? 16, aspect_ratio: ratio, ...(seed !== undefined ? { seed } : {}) }
  const model = prunaImageModels.find((candidate) => candidate.id === job.model)
  if (!model || !modelTasks(model).includes(task)) throw new Error(`Unsupported Pruna task or model: ${task}/${job.model}`)
  return model.sizeMode === 'dimensions' ? { prompt: job.prompt, width: job.size.width, height: job.size.height } : { prompt: job.prompt, aspect_ratio: imageRatio(job.size, { provider: job.provider, id: job.model }) }
}
async function pruna(job: ImageJob, key: string, gatewayUrl: string, signal: AbortSignal, onSubmitted: (id: string) => Promise<void>, fetcher: typeof fetch, pause: (ms: number) => Promise<void>) {
  const model = prunaImageModels.find((candidate) => candidate.id === job.model)
  if (!model || !modelTasks(model).includes(generationTask(job))) throw new Error(`Unsupported Pruna task or model: ${generationTask(job)}/${job.model}`)
  let id = job.providerJobId
  if (!id) {
    assertPrunaEditSources(job)
    const uploaded = await Promise.all((job.sources ?? []).map((source) => uploadPrunaSource(source, key, gatewayUrl, signal, fetcher))).catch(error => {
      signal.throwIfAborted()
      throw new Error(`Pruna source upload failed. ${safeImageError(error, key)}`)
    })
    const data = await jsonResponse(await fetcher(prunaRequestUrl('/v1/predictions', gatewayUrl), { method: 'POST', headers: prunaHeaders(key, { 'x-pass-model': model.id, 'Content-Type': 'application/json' }), credentials: 'omit', redirect: 'error', signal, body: JSON.stringify({ input: prunaInput(job, uploaded) }) }), key)
    const state = status(data)
    if (SUCCESS.includes(state)) return data
    if (FAILURE.includes(state)) throw new Error(safeImageError(new Error(providerError(data, 'Pruna generation failed.')), key))
    if (typeof data.id !== 'string' || !data.id || data.id.length > 200) throw new Error('Pruna returned no job ID. Check the provider before retrying.')
    const submittedId = data.id as string
    id = submittedId
    await onSubmitted(submittedId)
  }
  if (!id) throw new Error('Pruna returned no job ID. Check the provider before retrying.')
  while (true) {
    signal.throwIfAborted()
    const data = await jsonResponse(await fetcher(prunaRequestUrl(`/v1/predictions/status/${encodeURIComponent(id)}`, gatewayUrl), { headers: prunaHeaders(key), signal, credentials: 'omit', redirect: 'error' }), key)
    const state = status(data)
    if (SUCCESS.includes(state)) return data
    if (FAILURE.includes(state)) throw new Error(safeImageError(new Error(providerError(data, 'Pruna generation failed.')), key))
    await pause(2000)
  }
}
export async function generateProviderImage(job: ImageJob, credentials: ImageProviderCredentials, signal: AbortSignal, onSubmitted: (id: string) => Promise<void>, fetcher = fetch, pause = (ms: number) => new Promise<void>((resolve, reject) => {
  const abort = () => { clearTimeout(timer); reject(new DOMException('Stopped', 'AbortError')) }
  const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve() }, ms)
  if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true })
})): Promise<ProviderResult> {
  const key = typeof credentials === 'string' ? credentials : credentials.key
  const gatewayUrl = typeof credentials === 'string' ? '' : credentials.gatewayUrl
  if (!key.trim()) throw new Error(`Add a ${job.provider === 'pruna' ? 'LiteLLM' : job.provider} media key or configure its AI-settings key first.`)
  signal.throwIfAborted()
  if (job.provider !== 'novelai' && job.novelaiInpaint !== undefined) throw new Error('This edit requires NovelAI.')
  if (job.provider !== 'novelai' && job.novelaiBase !== undefined) throw new Error('This base image requires NovelAI.')
  if (job.provider !== 'novelai' && job.novelaiCharacters !== undefined) throw new Error('Character prompts require NovelAI.')
  if (job.editMask !== undefined) await assertAreaEdit(job)
  const kind = outputKind(job)
  if (job.provider === 'novelai') {
    const data = await generateNovelAiImage(job, key, signal, fetcher)
    return { ...await decodeOutput(data, 'novelai', key, signal, fetcher, 'image'), novelaiRecipe: data.novelaiRecipe }
  }
  if (job.provider === 'leonardo') {
    const url = await generateLeonardo(job, key, signal, onSubmitted, fetcher, pause)
    return decodeOutput({ data: [{ url }] }, 'leonardo', key, signal, fetcher, 'image')
  }
  if (job.provider === 'openai') {
    if (kind === 'video') throw new Error('OpenAI video generation is not configured in this product.')
    return decodeOutput(await openAI(job, key, signal, fetcher), 'openai', key, signal, fetcher, 'image')
  }
  if (job.provider === 'nanogpt') return decodeOutput(await nano(job, key, signal, onSubmitted, fetcher, pause), 'nanogpt', key, signal, fetcher, kind)
  const model = prunaImageModels.find((candidate) => candidate.id === job.model)
  const prunaFetch: typeof fetch = async (input, init) => {
    try { return await fetcher(input, init) }
    catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof TypeError)) throw error
      if (init?.body instanceof FormData) throw new Error('Could not reach the LiteLLM Pruna gateway. Check its HTTPS URL, CORS configuration and availability. No prediction was submitted.')
      throw new Error('Could not reach the LiteLLM Pruna gateway. Check its HTTPS URL, CORS configuration, pass-through route, and availability. Check your Pruna history before starting a new generation; the request may already have been accepted.')
    }
  }
  return decodeOutput(await pruna(job, key, gatewayUrl, signal, onSubmitted, prunaFetch, pause), 'pruna', key, signal, prunaFetch, kind, model?.cost, gatewayUrl)
}
async function prepareVideo(video: Blob) {
  const url = URL.createObjectURL(video)
  try {
    const element = document.createElement('video')
    element.preload = 'metadata'; element.muted = true; element.playsInline = true; element.src = url
    await new Promise<void>((resolve, reject) => { const timer = setTimeout(() => reject(new Error('Timed out reading generated video metadata.')), 15000); element.onloadedmetadata = () => { clearTimeout(timer); resolve() }; element.onerror = () => { clearTimeout(timer); reject(new Error('The generated video could not be decoded.')) } })
    const width = element.videoWidth, height = element.videoHeight
    if (!width || !height || width * height > 40_000_000) throw new Error('Generated video has invalid dimensions.')
    element.currentTime = Math.min(0.1, Number.isFinite(element.duration) ? element.duration / 2 : 0.1)
    await new Promise<void>((resolve) => { const timer = setTimeout(resolve, 3000); element.onseeked = () => { clearTimeout(timer); resolve() } })
    const scale = Math.min(1, 640 / width, 640 / height), canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale))
    canvas.getContext('2d')?.drawImage(element, 0, 0, canvas.width, canvas.height)
    const thumbnail = await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Could not create a video poster.')), 'image/jpeg', 0.82))
    return { width, height, mediaDurationMs: Number.isFinite(element.duration) ? Math.round(element.duration * 1000) : undefined, thumbnail }
  } finally { URL.revokeObjectURL(url) }
}
export async function prepareGeneratedImage(output: ProviderResult, area?: Pick<GenerationSource, 'width' | 'height'>): Promise<ImageOutput> {
  if (output.kind === 'video') return { ...output, ...(await prepareVideo(output.image)), kind: 'video' }
  if (output.image.size > MAX_UPLOAD_BYTES) {
    if (!area || output.image.type !== 'image/png') throw new Error('The generated image exceeds 20 MiB.')
    // Both compositors encode at the validated original dimensions. Keep
    // the exact local PNG available even if a second large decode would
    // fail. Queue previews already fall back to the image without a thumbnail.
    return { ...output, kind: 'image', width: area.width, height: area.height, thumbnail: new Blob() }
  }
  const bitmap = await createImageBitmap(output.image)
  try {
    if (bitmap.width * bitmap.height > MAX_IMAGE_PIXELS) throw new Error('Generated image exceeds 40 megapixels.')
    return { ...output, kind: 'image', width: bitmap.width, height: bitmap.height, thumbnail: await makeThumbnail(output.image) }
  } finally { bitmap.close() }
}
