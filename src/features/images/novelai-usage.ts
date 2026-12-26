import { novelAiError, novelAiRequest } from '../../shared/ai/novelai.ts'
import type { ImageSize } from './image-generation-types'

const subscriptionUrl = 'https://image.novelai.net/user/subscription'
export const NOVELAI_USAGE_CHANGED = 'arc-novelai-usage-changed'
export const NOVELAI_ANLAS_PERMISSION = 'arc-novelai-anlas-permission-v1'

// Store only the current connection digest. Never inherit paid access from a
// profile, imported book, old queue item or a different NovelAI connection.
export function maySpendAnlas(fingerprint?: string) {
  try { return !!fingerprint && localStorage.getItem(NOVELAI_ANLAS_PERMISSION) === fingerprint }
  catch { return false }
}

export function setAnlasPermission(fingerprint: string, allow: boolean) {
  if (allow) localStorage.setItem(NOVELAI_ANLAS_PERMISSION, fingerprint)
  else localStorage.removeItem(NOVELAI_ANLAS_PERMISSION)
  window.dispatchEvent(new (window.Event ?? Event)(NOVELAI_ANLAS_PERMISSION))
}

export function novelAiDefaults(model: string) {
  const v5 = model === 'nai-diffusion-5-full' || model === 'nai-diffusion-5-curated'
  return { v5, steps: v5 ? 23 : 28, scale: v5 ? 7 : 5, params_version: v5 ? 4 : 3 }
}

export type NovelAiSubscription = {
  opus: boolean
  included?: number
  purchased?: number
  usage?: { percent: number; extra: number; exhausted: boolean; secondsPerPercent?: number }
}

function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

// Keep only the fields we display. In particular, never cache payment data.
export async function readNovelAiSubscription(key: string, signal: AbortSignal, fetcher = fetch): Promise<NovelAiSubscription> {
  const init = novelAiRequest(key, 'application/json')
  signal.throwIfAborted()
  let response: Response
  try {
    response = await fetcher(subscriptionUrl, {
      ...init, cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    })
  } catch {
    signal.throwIfAborted()
    throw new Error('Could not check the NovelAI subscription. Check your connection and refresh.')
  }
  if (!response.ok) throw novelAiError(response.status, 'image')
  const data = await response.json().catch(() => null)
  signal.throwIfAborted()
  if (typeof data?.active !== 'boolean' || count(data.tier) === undefined) {
    throw new Error('NovelAI returned incomplete subscription information.')
  }
  const opus = data.active && data.tier === 3
  const usage = data.usage
  const percent = count(usage?.percent)
  const extra = usage?.purchasedPercent === undefined ? 0 : count(usage.purchasedPercent)
  return {
    opus,
    included: count(data.trainingStepsLeft?.fixedTrainingStepsLeft),
    purchased: count(data.trainingStepsLeft?.purchasedTrainingSteps),
    usage: opus && percent !== undefined && extra !== undefined && extra <= 400 && typeof usage.isNegative === 'boolean'
      ? {
        percent, extra, exhausted: usage.isNegative || (percent === 0 && extra === 0),
        secondsPerPercent: count(usage.timeUntilNextPercent),
      } : undefined,
  }
}

// Estimate for one plain text-to-image request. These sizes and step counts
// all map to the same price within each family. Revisit if the catalog grows.
// https://github.com/RhNu/novelai-bridge/blob/main/docs/anlas-pricing.md
export function novelAiEstimate(model: string, size: ImageSize, account?: NovelAiSubscription) {
  const { v5, steps } = novelAiDefaults(model)
  const pixels = (size.width ?? 0) * (size.height ?? 0)
  const base = Math.ceil(pixels * (2.951823174884865e-6 + 5.753298233447344e-7 * steps))
  const paid = Math.max(2, Math.ceil(base * (v5 ? 1.5 : 1)))
  let reason = ''
  if (!account) reason = 'Check your NovelAI subscription to verify free generation.'
  else if (!account.opus) reason = 'Free image generation requires active Opus.'
  else if (!pixels || pixels > 1024 * 1024 || steps > 28) reason = 'These settings are outside the Opus allowance.'
  else if (v5 && !account.usage) reason = 'V5 allowance unavailable. Refresh or choose V4.5.'
  else if (v5 && account.usage?.exhausted) reason = 'V5 allowance exhausted. Choose V4.5 or wait for a refill.'
  const unknown = !account || account.opus && v5 && !account.usage
  const cost = unknown ? undefined : reason ? paid : 0
  return { cost, paid, reason, label: cost === undefined ? `If charged ≈ ${paid} Anlas` : `Est. ${cost} Anlas` }
}
