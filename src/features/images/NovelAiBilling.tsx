import { useEffect, useId, useState } from 'react'
import { AI_SETTINGS_EVENT, AI_SETTINGS_STORAGE_KEY } from '../../shared/ai/ai-settings'
import Button from '../../shared/ui/Button'
import { imageConnectionFingerprint } from './image-connection'
import type { FavoriteImageModel, NovelAiSampling } from './image-generation-types'
import { resolveImageKey } from './image-settings'
import {
  maySpendAnlas, novelAiMaxScale, novelAiMaxSteps,
  NOVELAI_ANLAS_PERMISSION, NOVELAI_USAGE_CHANGED,
  readNovelAiSubscription, setAnlasPermission, type NovelAiSubscription,
} from './novelai-usage'
import { novelAiCapabilities } from './novelai-capabilities'
import type { PreparedReference } from './novelai-reference'
import { novelAiBlocked, novelAiEstimate } from './novelai-pricing'
import './novelai-billing.css'

type Snapshot = { fingerprint?: string; account?: NovelAiSubscription; error?: string; loading?: boolean }

export function useNovelAiBilling(model: FavoriteImageModel | undefined, size: string, manual = false, sampling?: NovelAiSampling, reference?: PreparedReference, variation?: import('./novelai-base').Variation, inpainting?: number) {
  const defaults = model?.provider === 'novelai' ? novelAiCapabilities(model.id) : undefined
  const enabled = !!defaults
  const [snapshot, setSnapshot] = useState<Snapshot>({})
  const [permissionError, setPermissionError] = useState('')
  const [revision, setRevision] = useState(0)
  const [requested, setRequested] = useState(false)
  const refresh = () => setRevision(n => n + 1)
  useEffect(() => {
    if (!enabled) { setSnapshot({}); setRequested(false); return }
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      let fingerprint: string | undefined
      try {
        const key = resolveImageKey('novelai')
        if (!key) throw new Error('Add a NovelAI token in AI → Connections.')
        fingerprint = await imageConnectionFingerprint('novelai', key)
        if (signal.aborted) return
        // Opening a chat proposal must never contact an image provider.
        if (manual && !requested) { setSnapshot({ fingerprint }); return }
        setSnapshot({ fingerprint, loading: true })
        const account = await readNovelAiSubscription(key, signal)
        if (!signal.aborted) setSnapshot({ fingerprint, account })
      } catch (e) {
        if (!signal.aborted) setSnapshot({ fingerprint, error: e instanceof Error ? e.message : 'Allowance unavailable.' })
      }
    }
    setSnapshot({ loading: true })
    void load()
    return () => controller.abort()
  }, [enabled, manual, requested, revision])

  useEffect(() => {
    if (model?.provider !== 'novelai') return
    const changed = () => setSnapshot(current => ({ ...current }))
    const storage = (event: StorageEvent) => {
      if (event.key === NOVELAI_ANLAS_PERMISSION) changed()
      if (event.key === AI_SETTINGS_STORAGE_KEY || event.key === null) refresh()
    }
    window.addEventListener('storage', storage)
    window.addEventListener(NOVELAI_ANLAS_PERMISSION, changed)
    window.addEventListener(AI_SETTINGS_EVENT, refresh)
    if (!manual) {
      window.addEventListener('focus', refresh)
      window.addEventListener(NOVELAI_USAGE_CHANGED, refresh)
    }
    return () => {
      window.removeEventListener('storage', storage)
      window.removeEventListener(NOVELAI_ANLAS_PERMISSION, changed)
      window.removeEventListener(AI_SETTINGS_EVENT, refresh)
      window.removeEventListener('focus', refresh)
      window.removeEventListener(NOVELAI_USAGE_CHANGED, refresh)
    }
  }, [enabled, manual])

  if (model?.provider !== 'novelai') return
  const { fingerprint, account, loading, error } = snapshot
  const allowed = maySpendAnlas(fingerprint)
  const selection = !model.enabledSizes || model.enabledSizes.includes(size)
    ? model.sizes?.find(s => s.value === size) : undefined
  const estimate = novelAiEstimate(model.id, selection, account, sampling, reference, variation, inpainting)
  const values = sampling === undefined ? defaults : sampling
  function permit(allow: boolean) {
    if (!fingerprint) return
    try {
      setAnlasPermission(fingerprint, allow)
      setPermissionError('')
    } catch { setPermissionError('Could not save this change. Check your browser storage.') }
  }
  return {
    fingerprint, account, allowed, permit, loading, error, permissionError, estimate, defaults,
    steps: values?.steps ?? NaN, scale: values?.scale ?? NaN,
    refresh: () => { setRequested(true); refresh() },
    blocked: !fingerprint || !!loading || novelAiBlocked(estimate, allowed),
    canSwitch: !variation && !reference && estimate.kind !== 'unsupported' && defaults?.allowance === 'opus-v5' && account?.opus &&
      estimate.settings.sampling.steps <= defaults.freeSteps && estimate.kind !== 'expected-zero',
    canToggle: !!fingerprint,
  }
}

type SamplingProps = {
  billing: NonNullable<ReturnType<typeof useNovelAiBilling>>
  onSamplingChange: (next?: NovelAiSampling) => void
}

export function NovelAiSamplingFields({ billing, onSamplingChange }: SamplingProps) {
  const id = useId()
  const { steps, scale, defaults } = billing
  if (!defaults) return null
  const field = (key: keyof NovelAiSampling, label: string, min: number, max: number, step: number) => {
    const value = billing[key]
    const update = (next: number) => onSamplingChange({ steps, scale, [key]: next })
    // Empty number inputs have a NaN value until the writer finishes typing.
    const valid = Number.isFinite(value) && value >= min && value <= max && Number.isInteger(value * (step === 1 ? 1 : 10))
    return <div className="novelai-sampling-field">
      <label className="arc-field" htmlFor={id + key}>{label}</label>
      <input id={id + key} type="number" min={min} max={max} step={step} inputMode={step === 1 ? 'numeric' : 'decimal'}
        value={Number.isFinite(value) ? value : ''} aria-invalid={!valid} onChange={e => update(e.currentTarget.valueAsNumber)} />
      <input className="arc-input" type="range" aria-label={'Adjust ' + label.toLowerCase()} min={min} max={max} step={step}
        value={valid ? value : defaults[key]} onChange={e => update(e.currentTarget.valueAsNumber)} />
    </div>
  }
  return <div className="novelai-sampling">
    {field('steps', 'Steps', 1, novelAiMaxSteps, 1)}
    {field('scale', 'Prompt guidance', 0, novelAiMaxScale, 0.1)}
    <div className="novelai-billing-row">
      <small>Higher guidance follows the prompt more closely.</small>
      <Button size="small" variant="ghost" disabled={steps === defaults.steps && scale === defaults.scale}
        onClick={() => onSamplingChange()}>Reset to defaults</Button>
    </div>
  </div>
}

export function ReferenceCost({ estimate }: { estimate: ReturnType<typeof novelAiEstimate> }) {
  if (estimate.kind === 'unsupported' || !estimate.charges.recurring) return null
  const { base, recurring, total } = estimate.charges
  return <dl className="nai-cost">
    <div><dt>Base generation</dt><dd>{base ?? '0 or ≈' + (estimate.paid - recurring)} Anlas</dd></div>
    <div><dt>Character Reference</dt><dd>+{recurring} Anlas</dd></div>
    <div><dt>Estimated total</dt><dd>{total ?? recurring + ' or ≈' + estimate.paid} Anlas</dd></div>
  </dl>
}

export default function NovelAiBilling({ billing, onSamplingChange, switchModel, removeReference }: SamplingProps & {
  switchModel?: () => void; removeReference?: () => void
}) {
  const { account, estimate, loading, error, allowed, permit, refresh } = billing
  const usage = account?.usage
  const minutes = usage?.secondsPerPercent && Math.ceil(usage.secondsPerPercent / 60)
  const available = account?.included !== undefined && account.purchased !== undefined
    ? account.included + account.purchased : undefined
  const status = account ? account.opus ? 'Opus · Active' : account.active ? 'Active · Non-Opus' : 'Inactive'
    : loading ? 'Checking…' : error ? 'Unavailable' : 'Not checked'
  const allowance = account && !account.opus ? 'Opus only' : !usage ? 'Unavailable'
    : usage.exhausted ? 'Exhausted' : usage.percent + '%'
  const unsupported = estimate.kind === 'unsupported'
  const paidReference = !unsupported && estimate.settings.hasReference
  const reason = paidReference && !allowed ? 'Character Reference always costs extra. Remove it to keep spending protection on.'
    : unsupported || estimate.kind === 'estimated-paid' ? estimate.reason : loading ? '' : error || estimate.reason
  return <section className="novelai-billing" aria-label="NovelAI image costs">
    <div className="novelai-billing-row">
      <div className="novelai-price" aria-live="polite">
        <small>Per image</small>
        <strong>{estimate.label}</strong>
      </div>
      {billing.defaults && <Button size="small" variant="ghost" disabled={loading} onClick={refresh}>
        {loading ? 'Checking…' : account || error ? 'Refresh' : 'Check allowance'}
      </Button>}
    </div>
    <ReferenceCost estimate={estimate} />
    <div role="status" className="novelai-account">
      <dl>
        <div><dt>Subscription</dt><dd>{status}</dd></div>
        <div><dt>Available Anlas</dt><dd>{Number.isSafeInteger(available) ? available?.toLocaleString() : 'Unknown'}</dd></div>
        <div><dt>V5 allowance</dt><dd>{allowance}</dd></div>
      </dl>
      {usage && <meter aria-label="V5 allowance remaining" min={0} max={Math.max(100, usage.percent)}
        value={usage.exhausted ? 0 : usage.percent} />}
      {!!usage?.extra && !usage.exhausted && <span className="novelai-billing-row">
        <span>{usage.percent ? 'V5 boost' : 'Using V5 boost'}</span><b>{usage.extra}%</b>
      </span>}
      {reason && <p className="novelai-reason" data-blocked={billing.blocked}>
        {billing.blocked && <strong>Blocked · </strong>}{reason}
      </p>}
      {paidReference && !allowed && removeReference && <Button onClick={removeReference}>Remove reference · Use text only</Button>}
      {error && reason !== error && <small>{error}</small>}
      {estimate.kind === 'unknown' && !loading && <small>If charged, about {estimate.paid} Anlas per image.</small>}
    </div>
    {billing.canSwitch && switchModel && <Button size="small" onClick={switchModel}>Switch to V4.5</Button>}
    <div className="novelai-guard">
      <label className="arc-choice novelai-protection">
        <input type="checkbox" checked={!allowed} disabled={!billing.canToggle} onChange={event => permit(!event.target.checked)} />
        Prevent spending Anlas
      </label>
      <small>{allowed ? 'Spending enabled for this connection on this device.' : 'Arc rechecks eligibility before sending.'}
        {' '}NovelAI determines the final charge.</small>
      {billing.permissionError && <p role="alert">{billing.permissionError}</p>}
    </div>
    {billing.defaults && <details>
      <summary>Sampling <span>{Number.isFinite(billing.steps) && Number.isFinite(billing.scale)
        ? billing.steps + ' steps · ' + billing.scale + ' guidance' : 'Check settings'}</span></summary>
      <NovelAiSamplingFields billing={billing} onSamplingChange={onSamplingChange} />
    </details>}
    <details>
      <summary>Billing details</summary>
      <div className="novelai-breakdown">
        <span>Subscription Anlas · {account?.included?.toLocaleString() ?? 'Unknown'}</span>
        <span>Purchased Anlas · {account?.purchased?.toLocaleString() ?? 'Unknown'}</span>
        {!!minutes && usage && usage.percent < 100 && <span>V5 refill · About 1% every {minutes} min</span>}
        {billing.defaults && <small>Without a base image, Opus covers one image at a supported size with up to {billing.defaults.freeSteps} steps.
          {' '}V5 also needs remaining allowance or a boost.</small>}
      </div>
    </details>
  </section>
}
