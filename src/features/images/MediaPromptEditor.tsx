import { useEffect, useRef, useState, type ReactNode } from 'react'
import ExpandableTextInput, { type ExpandableTextInputDictationTarget } from '../../shared/ui/ExpandableTextInput'
import IllustrationModal from './IllustrationModal'
import SegmentedControl from '../../shared/ui/SegmentedControl'
import { SETTINGS_PROFILES_EVENT } from '../settings/settings-profiles'
import Button from '../../shared/ui/Button'
import Disclosure from '../../shared/ui/Disclosure'
import { Sparkles, Square } from 'lucide-react'
import { loadAiSettings } from '../../shared/ai/ai-settings'
import { defaultBookProfileSelections, resolveProfileSettings } from '../settings/settings-profiles'
import { getBookAiSettings } from '../../data/persistence'
import { cancelSttSession, getSttState, normalizeTranscriptForInsertion, startSttSession, stopSttSession, subscribeSttState } from '../speech/stt-service'
import { novelAiReviewNotice, standardPreset } from './enhancement-presets'
import type { EnhancementPreset, MediaGenerationDraft } from './image-generation-types'
import { enhanceMediaPrompt, mediaEnhancementFingerprint, normalizeMediaPromptDraft, revisePrompt } from './media-prompt'

const sceneGuidance = [
  ['Portrait', 'Frame a portrait around the face, gaze and expression. Keep identifying features intact.'],
  ['Full body', 'Show the full figure from head to feet, with a clear silhouette and room around the pose.'],
  ['Emotion', 'Convey the emotion through expression, posture and distance between subjects. Keep it understated.'],
  ['Environment', 'Emphasize the setting, depth and atmosphere. Keep empty spaces empty.'],
  ['Cinematic', 'Stage a single cinematic shot with a clear focal point, depth and directional light.'],
  ['Visual novel', 'Compose a visual novel illustration. Keep faces and key action clear of the lower dialogue area. Do not add UI.'],
]
const videoGuidance = ['Preserve character', 'Improve motion', 'Refine lighting'].map(label => [label, label])

export default function MediaPromptEditor({ nativePrompt, children, placeholder, value, onChange, capability, bookId, confirmDiscard, preset = standardPreset }: { nativePrompt?: boolean; preset?: EnhancementPreset; children?: ReactNode; confirmDiscard?: boolean; placeholder?: string; value: MediaGenerationDraft; onChange: (value: MediaGenerationDraft) => void; capability: string; bookId?: string }) {
  const draft = normalizeMediaPromptDraft(value)
  const [busy, setBusy] = useState(false), [status, setStatus] = useState('')
  const [preview, setPreview] = useState<{ original: string; suggested: string; fingerprint: string }>()
  const [side, setSide] = useState<'original' | 'suggested'>('suggested')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [undo, setUndo] = useState<string>()
  const history = draft.promptHistory ?? []
  const guidance = draft.enhancementGuidance ?? ''
  const lines = guidance.split('\n')
  const notice = preview && novelAiReviewNotice(preset, preview.original, preview.suggested)
  const shortcuts = draft.task?.endsWith('video') ? videoGuidance : sceneGuidance
  const owner = useRef<AbortController | null>(null)
  const expandedEditorOpen = useRef(false)
  const [sttState, setSttState] = useState(getSttState)
  const dictationTarget = useRef<ExpandableTextInputDictationTarget | null>(null)
  const ownsDictation = useRef(false)
  const current = useRef({ value, onChange, capability, preset }); current.current = { value, onChange, capability, preset }
  useEffect(() => () => { owner.current?.abort(); owner.current = null }, [bookId])
  // A round trip to another model must also retire the first request, even
  // when the original fingerprint would match again by the time it finishes.
  useEffect(() => {
    if (owner.current) {
      owner.current.abort()
      owner.current = null
      setBusy(false)
      setStatus('The model or preset changed. Enhance again when ready.')
    }
    setPreview(undefined)
  }, [draft.alias, draft.task, capability, preset.id, preset.instructions])
  useEffect(() => {
    function invalidate() {
      if (owner.current || preview) {
        owner.current?.abort()
        owner.current = null
        setBusy(false)
        setPreview(undefined)
        setStatus('Settings changed. Review the draft and enhance again.')
      }
    }
    const storage = (event: StorageEvent) => { if (!event.key || /profile|ai-settings/i.test(event.key)) invalidate() }
    window.addEventListener(SETTINGS_PROFILES_EVENT, invalidate)
    window.addEventListener('storage', storage)
    return () => {
      window.removeEventListener(SETTINGS_PROFILES_EVENT, invalidate)
      window.removeEventListener('storage', storage)
    }
  }, [preview])
  useEffect(() => subscribeSttState(setSttState), [])
  useEffect(() => () => cancelPromptDictation(), [bookId])
  const change = (patch: Partial<MediaGenerationDraft>) => {
    if (owner.current) {
      owner.current.abort()
      owner.current = null
      setBusy(false)
      setStatus('The draft changed while enhancing. Your edits were kept.')
    }
    if (patch.prompt !== undefined) {
      // Retain the just-accepted revision when typing resumes. Do not record
      // intermediate keystrokes or provisional dictation.
      if (undo !== undefined) patch.promptHistory = revisePrompt(value, patch.prompt).promptHistory
      setUndo(undefined)
    }
    onChange({ ...draft, ...patch })
  }

  function accept(text: string) {
    if (expandedEditorOpen.current || dictationTarget.current || owner.current) return
    if (preview && preview.fingerprint !== mediaEnhancementFingerprint(value, capability, preset)) {
      setStatus('The draft changed. Your edits were kept.')
    } else {
      setUndo(draft.prompt)
      onChange(revisePrompt(value, text))
      setStatus('Prompt updated')
    }
    setPreview(undefined)
    setHistoryOpen(false)
  }

  function cancelPromptDictation() {
    if (ownsDictation.current) cancelSttSession()
    ownsDictation.current = false
    dictationTarget.current = null
  }

  async function dictatePrompt(target: ExpandableTextInputDictationTarget) {
    if (busy || !target.isValid()) return false
    dictationTarget.current = target
    // Clear the previous session's terminal status before asynchronously loading settings.
    setSttState({ status: 'idle', label: '', target: 'media-prompt', live: false })
    const valid = () => dictationTarget.current === target && target.isValid()
    const base = target.value
    const before = base.slice(0, target.selectionStart), after = base.slice(target.selectionEnd)
    const write = (text: string) => valid() && target.setValue(text)
    const render = (transcript: string) => {
      const insertion = normalizeTranscriptForInsertion(transcript, before, after)
      return { value: before + insertion + after, cursor: before.length + insertion.length }
    }
    try {
      const defaults = loadAiSettings()
      const settings = bookId ? await getBookAiSettings(bookId, defaults.favorites) : resolveProfileSettings(defaultBookProfileSelections())
      if (!valid()) return false
      if (!['idle', 'completed', 'cancelled', 'failed'].includes(getSttState().status)) throw new Error('Another dictation session is already active.')
      ownsDictation.current = true
      await startSttSession(settings.speech, {
        kind: 'media-prompt', presentation: 'expanded', label: 'Dictate media prompt',
        isValid: valid,
        onProvisional: transcript => {
          if (!write(render(transcript).value)) throw new Error('The media prompt is no longer available.')
        },
        onFinal: transcript => {
          const next = render(transcript)
          if (!write(next.value)) throw new Error('The media prompt is no longer available.')
          target.focus(next.cursor)
          ownsDictation.current = false
          dictationTarget.current = null
        },
        onCancel: () => {
          write(base)
          ownsDictation.current = false
          dictationTarget.current = null
        },
      })
      return true
    } catch (reason) {
      if (dictationTarget.current === target) {
        write(base)
        if (valid()) target.reportError(reason instanceof Error ? reason.message : 'Could not start media prompt dictation.')
        ownsDictation.current = false
        dictationTarget.current = null
      }
      return false
    }
  }
  async function enhance() {
    if (owner.current || expandedEditorOpen.current || dictationTarget.current || !draft.prompt.trim()) return
    const controller = new AbortController(); owner.current = controller
    const snapshot = draft
    const fingerprint = mediaEnhancementFingerprint(snapshot, capability, preset)
    setBusy(true); setStatus('Enhancing…')
    try {
      const output = await enhanceMediaPrompt(snapshot, capability, bookId, controller.signal, undefined, undefined, preset)
      if (owner.current !== controller) return
      // Expanded editors hold unapplied local text that the fingerprint cannot see.
      if (expandedEditorOpen.current) {
        setStatus('An expanded editor is open. Your text was kept; apply or close it before enhancing again.')
        return
      }
      if (mediaEnhancementFingerprint(current.current.value, current.current.capability, current.current.preset) !== fingerprint) {
        setStatus('The draft changed while enhancing. Your edits were kept; enhance again when ready.')
        return
      }
      setSide('suggested')
      setPreview({ original: snapshot.prompt, suggested: output, fingerprint })
      setStatus('')
    } catch (reason) {
      if (owner.current === controller) setStatus(controller.signal.aborted ? 'Stopped. Previous text kept.' : reason instanceof Error ? reason.message : 'Enhancement failed. Previous text kept.')
    } finally { if (owner.current === controller) { owner.current = null; setBusy(false) } }
  }
  return <section className="media-prompt-editor">
    <label className="media-prompt-field"><span>Prompt</span><ExpandableTextInput confirmDiscard={confirmDiscard} maxLength={nativePrompt ? undefined : 32000} value={draft.prompt} onChange={prompt => change({ prompt })} aria-label="Media prompt" dialogTitle="Media prompt" onOpenChange={open => { expandedEditorOpen.current = open }} placeholder={placeholder ?? "Describe your image or video…"} onDictate={dictatePrompt} dictationStatus={sttState.target === 'media-prompt' ? sttState.status : 'idle'} dictationError={sttState.target === 'media-prompt' ? sttState.error : undefined} dictationDisabled={busy} onStopDictation={() => { if (ownsDictation.current) stopSttSession() }} onCancelDictation={cancelPromptDictation} /></label>
    {children}
    <div className="media-prompt-tools">
      <Button variant="ghost" className="media-enhance-action" leadingIcon={busy ? <Square /> : <Sparkles />}
        disabled={!busy && !draft.prompt.trim()} onClick={() => busy ? owner.current?.abort() : void enhance()}>
        {busy ? 'Stop enhancement' : 'Enhance'}
      </Button>
      {!!history.length && <Button variant="ghost" disabled={busy} onClick={() => setHistoryOpen(true)}>History</Button>}
      {undo !== undefined && <Button variant="ghost" disabled={busy} onClick={() => {
        onChange(revisePrompt(value, undo))
        setUndo(undefined)
        setStatus('Previous prompt restored')
      }}>Undo</Button>}
    </div>
    <Disclosure title="Guidance" description={`${preset.name} · Enhance sends text to your Support model.`}>
      <div className="media-prompt-tools guidance-shortcuts" role="group" aria-label="Guidance shortcuts">
        {shortcuts.map(([label, instruction]) => {
          const selected = lines.includes(instruction)
          const next = selected ? lines.filter(line => line !== instruction).join('\n') : [guidance, instruction].filter(Boolean).join('\n')
          return <Button key={label} aria-pressed={selected} disabled={next.length > 32000}
            onClick={() => change({ enhancementGuidance: next })}>{label}</Button>
        })}
      </div>
      <div className="media-guidance">
        <label className="media-prompt-field"><span>Guidance (optional)</span><ExpandableTextInput confirmDiscard={confirmDiscard} maxLength={32000} aria-label="Enhancement guidance" dialogTitle="Enhancement guidance" onOpenChange={open => { expandedEditorOpen.current = open }} value={guidance} onChange={enhancementGuidance => change({ enhancementGuidance })} placeholder="How should the prompt be improved?" /></label>
      </div>
    </Disclosure>
    {status && <p role="status">{status}</p>}
    {preview && <IllustrationModal title="Review prompt" onClose={() => setPreview(undefined)} footer={<>
      <Button onClick={() => setPreview(undefined)}>Cancel</Button>
      <Button variant="primary" disabled={!preview.suggested.trim()} onClick={() => accept(preview.suggested)}>Apply</Button>
    </>}>
      <div className="prompt-comparison">
        <SegmentedControl fullWidth label="Compare prompts" value={side} onChange={setSide}
          options={[{ value: 'original', label: 'Original' }, { value: 'suggested', label: 'Suggested' }]} />
        {notice && <p className="illustration-help" role="status">{notice}</p>}
        <textarea readOnly aria-label="Original prompt" hidden={side !== 'original'} value={preview.original} />
        <textarea aria-label="Suggested prompt" hidden={side !== 'suggested'} maxLength={nativePrompt ? undefined : 32000} value={preview.suggested}
          onChange={event => setPreview({ ...preview, suggested: event.target.value })} />
      </div>
    </IllustrationModal>}
    {historyOpen && <IllustrationModal title="Prompt history" onClose={() => setHistoryOpen(false)}
      footer={<><Button variant="danger" onClick={() => {
        if (!window.confirm('Clear this draft’s prompt history? The current prompt will stay.')) return
        change({ promptHistory: [] })
        setUndo(undefined)
        setHistoryOpen(false)
      }}>Clear history</Button><Button onClick={() => setHistoryOpen(false)}>Done</Button></>}>
      <p className="illustration-help">Up to 10 earlier versions of this draft. Restoring keeps the current wording in history.</p>
      {history.map((text, index) => <article key={index} className="prompt-revision">
        <p>{text}</p><Button onClick={() => accept(text)}>Restore</Button>
      </article>)}
    </IllustrationModal>}
  </section>
}
