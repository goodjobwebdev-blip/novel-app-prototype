import { useEffect, useRef, useState } from 'react'
import type { CodexEntryEntity } from '../../data/persistence'
import { getEntity, isCodexEntryArchived } from '../../data/persistence'
import { isPlannerCharacter } from '../book-plan/plan-character'
import { CheckpointVoiceProfile, VoiceProfilePreview } from '../character-voice/CharacterVoiceProfile'
import { entityAvailableInBook } from '../worlds/world-service'
import { checkpointBookAvailable, checkpointPlaced, inspectCodexTimeline, timelineScenes, type CodexCheckpoint, type TimelineWorld, type TimelineMode } from './codex-timeline'
import { generateTimelineSummary, readTimelineWorld, saveCodexCheckpoints } from './codex-timeline-service'
import Button from '../../shared/ui/Button'
import Disclosure from '../../shared/ui/Disclosure'
import ExpandableTextInput from '../../shared/ui/ExpandableTextInput'
import Input from '../../shared/ui/Input'
import Select from '../../shared/ui/Select'
import { ListTree } from 'lucide-react'
import './codex-ui-kit.css'

export default function CodexTimeline({ bookId, entry, currentSceneId, disabled, onBeforeChange, onRefresh, onViewChange, onShowTimeline, timelineDisabled }: { bookId: string; entry: CodexEntryEntity; currentSceneId?: string; disabled?: boolean; onBeforeChange: () => Promise<void>; onRefresh: () => Promise<void>; onViewChange?: (nonBaseline: boolean) => void; onShowTimeline?: (asOf: boolean) => void; timelineDisabled?: boolean }) {
  const [world, setWorld] = useState<TimelineWorld>(), [value, setValue] = useState(entry), [view, setView] = useState('baseline'), [draft, setDraft] = useState<CodexCheckpoint>(), [error, setError] = useState(''), [busy, setBusy] = useState(false), [summaryMode, setSummaryMode] = useState<TimelineMode>('cutoff')
  const [original, setOriginal] = useState<CodexCheckpoint>()
  const controller = useRef<AbortController | null>(null)
  const refresh = async () => { const latest = await getEntity<CodexEntryEntity>(entry.id); if (latest) setValue(latest); setWorld(await readTimelineWorld(bookId, entry)) }
  useEffect(() => { let live = true; const load = () => { void Promise.all([getEntity<CodexEntryEntity>(entry.id), readTimelineWorld(bookId, entry)]).then(([entry, world]) => { if (live) { if (entry) setValue(entry); setWorld(world) } }).catch(e => { if (live) setError(e.message) }) }; load(); window.addEventListener('focus', load); window.addEventListener('arc-worlds-changed', load); window.addEventListener('arc-entity-changed', load); return () => { live = false; controller.current?.abort(); window.removeEventListener('focus', load); window.removeEventListener('arc-worlds-changed', load); window.removeEventListener('arc-entity-changed', load) } }, [bookId, entry.id, entry.bookId, entry.worldId])
  const readOnly = disabled || isCodexEntryArchived(value) || !entityAvailableInBook(value, world?.books.find(book => book.id === bookId))
  const points = value.checkpoints ?? []
  let inspected: ReturnType<typeof inspectCodexTimeline> | undefined, resolutionError = ''
  try { if (world && currentSceneId) inspected = inspectCodexTimeline(value, { bookId, sceneId: currentSceneId }, world) } catch (reason) { resolutionError = (reason as Error).message }
  const resolved = inspected?.state
  // Only the authoring view lists future or unplaced checkpoints. Keep the
  // full collection for writes so editing never discards a hidden state.
  const visiblePoints = view === 'as-of' ? inspected?.eligible ?? [] : points
  const run = async (action: () => Promise<void>) => { if (busy) return; setBusy(true); setError(''); try { await onBeforeChange(); await action(); await refresh(); await onRefresh() } catch (reason) { setError((reason as Error).message) } finally { setBusy(false) } }
  const choose = (next: string) => { void run(async () => { setView(next); setDraft(undefined); onViewChange?.(next !== 'baseline') }) }
  const selected = points.find(point => point.id === view)
  function cancelEdit() {
    setDraft(undefined)
    setOriginal(undefined)
    setError('')
    const deleted = original && !selected
    if (deleted) setView('baseline')
    onViewChange?.(!deleted && view !== 'baseline')
  }
  async function saveDraft(point: CodexCheckpoint) {
    // Focus and entity notifications refresh the list while the editor is open.
    // Keep edits to other checkpoints, but never adopt a new version of ours.
    const current = points.find(item => item.id === point.id)
    if (JSON.stringify(current) !== JSON.stringify(original)) {
      throw new Error('This checkpoint changed or was deleted in another editor. Copy your unsaved changes before cancelling.')
    }
    await saveCodexCheckpoints(bookId, entry.id, points, [...points.filter(item => item.id !== point.id), point])
    setView(point.id)
    setDraft(undefined)
    setOriginal(undefined)
    onViewChange?.(true)
  }
  return <>
    {onShowTimeline && <Button className="character-timeline-action" size="small"
      leadingIcon={<ListTree />} disabled={timelineDisabled || readOnly || busy || Boolean(draft)} onClick={() => onShowTimeline(view === 'as-of')}>Timeline</Button>}
    <Disclosure className="codex-timeline" title={`Story checkpoints · ${visiblePoints.length}`} description={resolved ? (resolved.checkpointId === 'baseline' ? 'Baseline active' : 'Checkpoint active') : undefined}>
    <p>Baseline contains facts valid at the start. Checkpoints take effect at the start of their scene. Inspecting or editing one does not move the AI’s story cutoff.</p>
    <Select label="View" aria-label="Codex timeline view" disabled={busy || Boolean(draft)} value={view} onChange={e => choose(e.target.value)}><option value="baseline">Baseline</option><option value="as-of">As of current scene</option>{visiblePoints.map(point => <option key={point.id} value={point.id}>{point.label}{world && !checkpointPlaced(point, world) ? ' · Unplaced' : ''}{point.id === resolved?.checkpointId ? ' · Active' : ''}</option>)}</Select>
    <ul>{visiblePoints.map(point => <li key={point.id} className={world && !checkpointPlaced(point, world) ? 'unplaced' : ''}><strong>{point.label}</strong> · {world?.books.find(book => book.id === point.anchorBookId)?.title || 'Unavailable book'} / {world?.outline.find(scene => scene.id === point.sceneId)?.title || 'Unplaced scene'}{point.id === resolved?.checkpointId ? ' · Active' : ''}</li>)}</ul>
    {view === 'baseline' && <p>Use the baseline editor below.</p>}
    {view === 'as-of' && <><p>{resolutionError || (!resolved ? 'Choose a current scene to resolve this entry.' : resolved.checkpointId === 'baseline' ? 'Baseline at the current scene' : 'Eligible checkpoint body')}</p>{resolved && <pre>{resolved.content}</pre>}</>}
    {selected && !draft && <><pre>{selected.content || 'Empty state'}</pre><Button size="small" disabled={readOnly || busy} onClick={() => { setOriginal(selected); setDraft({ ...selected }) }}>Edit checkpoint</Button><Button size="small" variant="danger" disabled={readOnly || busy} onClick={() => { void run(async () => { await saveCodexCheckpoints(bookId, entry.id, points, points.filter(point => point.id !== selected.id)); setView('baseline'); onViewChange?.(false) }) }}>Delete checkpoint</Button></>}
    {!draft && isPlannerCharacter(value) && view !== 'baseline' && <VoiceProfilePreview value={view === 'as-of' ? resolved?.voiceProfile : selected?.voiceProfile} />}
    {!draft && <Button size="small" disabled={readOnly || busy} onClick={() => { void run(async () => { const latest = await getEntity<CodexEntryEntity>(entry.id); setDraft({ id: `checkpoint-${crypto.randomUUID()}`, label: '', anchorBookId: bookId, sceneId: currentSceneId ?? '', content: resolved?.content ?? latest?.content ?? '', revision: Date.now() }); onViewChange?.(true) }) }}>New checkpoint</Button>}
    {draft && <fieldset disabled={busy || readOnly}><Input label="Checkpoint label" aria-label="Checkpoint label" value={draft.label} onChange={e => { const label = e.target.value; setDraft(current => current ? { ...current, label } : current) }} /><Select label="Book" aria-label="Checkpoint book" value={draft.anchorBookId} onChange={e => { const anchorBookId = e.target.value; setDraft(current => current ? { ...current, anchorBookId, sceneId: '' } : current) }}>{world && world.books.filter(book => (book.id === bookId || value.worldId) && checkpointBookAvailable(value, book.id, bookId, world)).map(book => <option key={book.id} value={book.id}>{book.title} · {book.seriesOrder || 'order unset'}</option>)}</Select><Select label="Effective from scene" aria-label="Checkpoint scene" value={draft.sceneId} onChange={e => { const sceneId = e.target.value; setDraft(current => current ? { ...current, sceneId } : current) }}><option value="">Choose scene</option>{world && timelineScenes(world, draft.anchorBookId).map(scene => <option key={scene.id} value={scene.id}>{scene.title}</option>)}{draft.sceneId && world && !checkpointPlaced(draft, world) && <option value={draft.sceneId}>Unplaced — choose a new anchor</option>}</Select><label><span>Full state body</span><ExpandableTextInput aria-label="Checkpoint body" dialogTitle="Edit checkpoint body" value={draft.content} onChange={content => setDraft(current => current ? { ...current, content } : current)} /></label>
      {isPlannerCharacter(value) && <CheckpointVoiceProfile value={draft.voiceProfile} onChange={voiceProfile => setDraft(current => current ? { ...current, voiceProfile } : current)} />}
      <p>Unsaved checkpoint changes. The body is a full snapshot, independent of the baseline.</p><Button size="small" variant="ghost" onClick={cancelEdit}>Cancel checkpoint edit</Button><Button size="small" variant="primary" disabled={!draft.label.trim() || !draft.sceneId} onClick={() => { void run(() => saveDraft(draft)) }}>Save checkpoint</Button></fieldset>}
    {!draft && view !== 'as-of' && <div><Select label="Summary mode" value={summaryMode} onChange={e => setSummaryMode(e.target.value as TimelineMode)}><option value="cutoff">Story cutoff</option><option value="strict">Character cutoff (body only)</option></Select><Button size="small" disabled={busy || readOnly} onClick={() => { void run(async () => { controller.current = new AbortController(); await generateTimelineSummary(bookId, entry.id, selected?.id ?? 'baseline', summaryMode, controller.current.signal) }) }}>Summarize this state</Button>{busy && controller.current && <Button size="small" variant="ghost" onClick={() => controller.current?.abort()}>Stop summary</Button>}<small>Uses the Support model. Cached for this exact body, story order, and cutoff mode.</small></div>}
    {(error || resolutionError) && <p role="alert">{error || resolutionError}</p>}
    </Disclosure>
  </>
}
