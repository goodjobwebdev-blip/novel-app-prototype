import type { ArcEntity } from '../../data/persistence'
import type { ContextDiagnostics, PreparedContextValues } from './context-service'
import type { DynamicContextSource, NormalizedAssembledRequest } from '../ai/prompt-composition'
import ProgressBar from '../ui/ProgressBar'
import Disclosure from '../ui/Disclosure'
export { ContextSourcePicker } from './ContextSourcePicker'

export function ContextBudget({ diagnostics, model, pending, error }: { diagnostics: ContextDiagnostics | null; model?: string; pending: boolean; error?: string }) {
  const blocked = !pending && diagnostics && (!diagnostics.fits || !diagnostics.limitValid)
  const showUsage = !pending && !error && model && diagnostics?.limitValid
  const message = pending ? 'Updating preview…' : error || (!model ? 'Choose a model to estimate tokens' : !diagnostics ? 'Token estimate unavailable' : undefined)
  return <div className={`context-budget-summary ${blocked || error ? 'error' : ''}`} role="status" aria-busy={pending}>
    {message && <span>{message}</span>}
    {showUsage && diagnostics && <>
      <div className="context-budget-line">
        <span>Estimated input</span>
        <strong>{diagnostics.requestTokens.toLocaleString()} / {diagnostics.usableInputTokens.toLocaleString()} tokens</strong>
      </div>
      <ProgressBar label="Estimated context budget used" value={Math.round(diagnostics.usageRatio * 100)} variant={blocked ? 'error' : diagnostics.warning ? 'warning' : 'default'} compact showLabel={false} />
      {diagnostics.warning && !blocked && <small>Near the context limit</small>}
    </>}
    {!pending && !error && blocked && <strong>{diagnostics.limitValid ? 'Generation blocked. Remove a source or use summaries to fit the token limit.' : diagnostics.limitError || 'Generation blocked. Check the configured context limit.'}</strong>}
  </div>
}

function requestSourceIds(request: NormalizedAssembledRequest | null) {
  const ids = new Set<string>()
  for (const part of request?.parts ?? []) {
    if (part.omitted) continue
    if (part.sourceKind === 'app-managed' && part.sourceId) ids.add(part.sourceId)
    for (const variable of part.dynamicVariables ?? []) {
      for (const source of variable.sources) ids.add(source.sourceId)
    }
  }
  return ids
}

export function unusedAdditionalSourceIds(preview: PreparedContextValues | null, request: NormalizedAssembledRequest | null) {
  if (!preview || !request) return undefined
  const sent = requestSourceIds(request)
  return new Set(preview.additionalSources?.filter(source => source.content.trim() && !sent.has(source.sourceId)).map(source => source.sourceId))
}

export function ContextSourceInventory({ preview, request, sources, pending, visualNovel = false }: { visualNovel?: boolean; preview: PreparedContextValues | null; request: NormalizedAssembledRequest | null; sources: ArcEntity[]; pending: boolean }) {
  const sentSources = request?.parts.filter(part => !part.omitted).flatMap(part => part.dynamicVariables?.flatMap(variable => variable.sources) ?? []) ?? []
  const sentIds = requestSourceIds(request)
  const automatic: DynamicContextSource[] = [
    ...(preview?.currentSceneId ? [{ sourceId: preview.currentSceneId, title: preview.currentSceneTitle, content: preview.currentSceneText, representation: visualNovel ? 'Play history' : 'Full text', reason: visualNovel ? 'Accepted turns, with recaps for older exchanges as needed' : 'Reference scene; available through scene variables' }] : []),
    ...(preview?.previousSceneText ? [{ sourceId: preview.previousSceneId, title: preview.previousSceneTitle, content: preview.previousSceneText, representation: 'Full text', reason: 'Previous scene because the reference scene is empty' }] : []),
    ...(preview?.storySoFarSources ?? []), ...(preview?.automaticSources ?? []),
    ...sentSources.filter(item => item.representation === 'Authoritative target'),
  ]
  if (visualNovel) {
    for (const source of [...automatic, ...(preview?.additionalSources ?? [])]) {
      if (source.content.trim()) sentIds.add(source.sourceId)
    }
  }
  const renderRows = (items: DynamicContextSource[]) => [...new Map(items.map(item => [item.sourceId, item])).values()].map(item => {
    const entity = sources.find(source => source.id === item.sourceId)
    const representation = entity?.type === 'summary' ? 'Summary' : sentSources.find(source => source.sourceId === item.sourceId)?.representation || preview?.codexRepresentations.find(entry => entry.entryId === item.sourceId)?.representation || item.representation || 'Full text'
    return <article className="context-source-row" key={item.sourceId}><strong>{entity?.title || item.title || 'Untitled'}</strong><span>{representation === 'Full' || representation === 'Selected' ? (entity?.type === 'codexEntry' ? 'Full entry' : 'Full text') : representation} · {sentIds.has(item.sourceId) ? 'Included in request' : item.content.trim() ? 'Available · not used by this prompt' : 'Empty · not included'}</span><small>{item.reason}</small>{preview?.codexRepresentations.find(entry => entry.entryId === item.sourceId)?.fallbackReason && <small>{preview.codexRepresentations.find(entry => entry.entryId === item.sourceId)?.fallbackReason} · Full entry used</small>}</article>
  })
  return <Disclosure className="settings-card context-inventory" title="Sources in the request" aria-busy={pending}><p className="context-help">{visualNovel ? 'Story references for the next turn. Regenerating uses the history before the turn being replaced.' : preview?.requiredCharacterSources?.length ? 'Character profiles and selected references are included automatically. Inspect the request for their exact text.' : 'Selections make material available to prompt variables. Only sources referenced by the rendered prompt are sent. Book metadata and the current target are configured by the prompt; inspect the request for their exact text.'}</p>{pending ? <p role="status">Updating sources…</p> : preview ? <><h3>Automatic sources</h3>{renderRows(automatic)}{!automatic.length && <p>No automatic sources available.</p>}<h3>Additional sources</h3>{renderRows(preview.additionalSources ?? [])}{!preview.additionalSources?.length && <p>No additional sources available.</p>}{request?.dynamicSourceDedupe.map(item => <p className="context-help" key={item.sourceId}>{item.omittedAdditional.title || item.sourceId} · Already included automatically; additional copy omitted.</p>)}{request?.dynamicSourceExclusions.map((item, index) => <p className="context-help" key={`${item.sourceId}-${index}`}>{item.omitted.title || item.sourceId} · Current target; excluded from additional context.</p>)}</> : <p>Sources are unavailable until the preview can be prepared.</p>}</Disclosure>
}
