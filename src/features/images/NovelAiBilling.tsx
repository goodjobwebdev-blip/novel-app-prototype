import { useEffect, useId, useState } from 'react'
import { AI_SETTINGS_EVENT, AI_SETTINGS_STORAGE_KEY } from '../../shared/ai/ai-settings'
import Button from '../../shared/ui/Button'
import { imageConnectionFingerprint } from './image-connection'
import type { FavoriteImageModel, NovelAiSampling } from './image-generation-types'
import { resolveImageKey } from './image-settings'
import {
  maySpendAnlas, novelAiDefaults, novelAiEstimate, novelAiFreeSteps, novelAiMaxScale, novelAiMaxSteps,
  NOVELAI_ANLAS_PERMISSION, NOVELAI_USAGE_CHANGED,
  readNovelAiSubscription, setAnlasPermission, type NovelAiSubscription,
} from './novelai-usage'
import './novelai-billing.css'

type Snapshot = { fingerprint?: string; account?: NovelAiSubscription; error?: string; loading?: boolean }

export function useNovelAiBilling(model: FavoriteImageModel | undefined, size: string, manual = false, sampling?: NovelAiSampling) {
  const enabled = model?.provider === 'novelai'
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
    if (!enabled) return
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

  if (!enabled) return
  const { fingerprint, account, loading, error } = snapshot
  const allowed = maySpendAnlas(fingerprint)
  const estimate = novelAiEstimate(model.id, model.sizes.find(s => s.value === size) ?? model.sizes[0], account, sampling)
  const defaults = novelAiDefaults(model.id)
  const { steps, scale } = sampling ?? defaults
  function permit(allow: boolean) {
    if (!fingerprint) return
    try {
      setAnlasPermission(fingerprint, allow)
      setPermissionError('')
    } catch { setPermissionError('Could not save this change. Check your browser storage.') }
  }
  return {
    fingerprint, account, allowed, permit, loading, error, permissionError, estimate, steps, scale, defaults,
    refresh: () => { setRequested(true); refresh() },
    blocked: !fingerprint || !!loading || estimate.paid === undefined || (!allowed && estimate.cost !== 0),
    canSwitch: defaults.v5 && account?.opus && steps <= novelAiFreeSteps && estimate.paid !== undefined && estimate.cost !== 0,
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

export default function NovelAiBilling({ billing, onSamplingChange, switchModel }: SamplingProps & { switchModel?: () => void }) {
  const { account, estimate, loading, error, allowed, permit, refresh } = billing
  const usage = account?.usage
  const minutes = usage?.secondsPerPercent && Math.ceil(usage.secondsPerPercent / 60)
  return <section className="novelai-billing" aria-label="NovelAI image costs">
    <NovelAiSamplingFields billing={billing} onSamplingChange={onSamplingChange} />
    <div className="novelai-billing-row">
      <strong>{estimate.label}</strong>
      <Button size="small" variant="ghost" disabled={loading} onClick={refresh}>
        {loading ? 'Checking…' : account || error ? 'Refresh' : 'Check allowance'}
      </Button>
    </div>
    <div role="status">
      {account?.opus && <>
        <div className="novelai-billing-row">
          <span>V5 allowance · {usage ? (usage.exhausted ? 0 : usage.percent) + '%' : 'Unavailable'}</span>
          {!!minutes && usage && usage.percent < 100 && <small>+1% every ~{minutes} min</small>}
        </div>
        {usage && <meter aria-label="V5 allowance remaining" min={0} max={Math.max(100, usage.percent)}
          value={usage.exhausted ? 0 : usage.percent} />}
        {!!usage?.extra && <p>Extra V5 usage · {usage.extra}%{!usage.percent && !usage.exhausted && ' · Using boost'}</p>}
      </>}
      {account && <div className="novelai-billing-row">
        <small>Subscription Anlas · {account.included?.toLocaleString() ?? 'Unknown'}</small>
        <small>Purchased Anlas · {account.purchased?.toLocaleString() ?? 'Unknown'}</small>
      </div>}
      {estimate.paid === undefined || billing.steps > novelAiFreeSteps
        ? <p role="alert">{estimate.reason}</p>
        : !loading && (error || estimate.reason) && <p>{error || estimate.reason}</p>}
    </div>
    {billing.canSwitch && switchModel && <Button size="small" onClick={switchModel}>Switch to V4.5</Button>}
    <label className="novelai-protection">
      <input type="checkbox" checked={!allowed} disabled={!billing.canToggle} onChange={event => permit(!event.target.checked)} />
      Prevent spending Anlas
    </label>
    <small>{allowed
      ? 'Spending enabled for this connection on this device.' +
        (estimate.paid === undefined ? '' : ` If charged, expect about ${estimate.paid} Anlas per image.`)
      : 'On for this connection on this device. Arc blocks requests unless it can verify free generation. NovelAI determines the final charge.'}</small>
    {billing.permissionError && <p role="alert">{billing.permissionError}</p>}
  </section>
}
