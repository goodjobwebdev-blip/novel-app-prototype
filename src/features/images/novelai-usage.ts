import { novelAiError, novelAiRequest } from '../../shared/ai/novelai.ts'
export { novelAiDefaults, novelAiSampling, novelAiFreeSteps, novelAiMaxSteps, novelAiMaxScale } from './novelai-capabilities.ts'
export { novelAiEstimate } from './novelai-pricing.ts'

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

export type NovelAiSubscription = {
  opus: boolean
  active?: boolean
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
    opus, active: data.active,
    included: count(data.trainingStepsLeft?.fixedTrainingStepsLeft),
    purchased: count(data.trainingStepsLeft?.purchasedTrainingSteps),
    usage: opus && percent !== undefined && extra !== undefined && extra <= 400 && typeof usage.isNegative === 'boolean'
      ? {
        percent, extra, exhausted: usage.isNegative || (percent === 0 && extra === 0),
        secondsPerPercent: count(usage.timeUntilNextPercent),
      } : undefined,
  }
}
