import { useId, useRef, useState } from 'react'
import { Check, ChevronDown, Clapperboard, Footprints, MessageCircle, Pencil, RotateCcw } from 'lucide-react'
import Button from '../../../shared/ui/Button'
import ExpandableTextInput from '../../../shared/ui/ExpandableTextInput'
import ActionMenu from '../../../shared/ui/ActionMenu'
import type { ReplyPart } from '../../interactive-story/types'
import { ReplySuggestions } from './ReplySuggestions'

export type LiveControls = {
  reply: (parts: ReplyPart[], edit: boolean) => void
  guide: (direction: string) => void
  suggest?: (signal: AbortSignal) => Promise<ReplyPart[]>
}

type Mode = ReplyPart['kind'] | 'guide'
type Draft = { text: string; extra: string; paired: boolean }
type Props = {
  live: LiveControls
  busy: boolean
  original?: ReplyPart[]
  submit: (work: () => void) => void
  onDismissRetry?: () => void
  onContinue?: () => void
  regenerate?: () => void
  finish?: () => void
  closeEdit?: () => void
}

const choices = [
  { kind: 'say', label: 'Say', icon: <MessageCircle /> },
  { kind: 'do', label: 'Do', icon: <Footprints /> },
  { kind: 'guide', label: 'Guide', icon: <Clapperboard /> },
] as const
const labels = { say: 'Say', do: 'Do', guide: 'Guide' }
const hints = { say: 'What do you say?', do: 'What do you do?', guide: 'Direct the next turn only. This stays out of the story.' }
const empty: Draft = { text: '', extra: '', paired: false }

export function LiveReplies({ live, busy, original, submit, onDismissRetry, onContinue, regenerate, finish, closeEdit }: Props) {
  const inputId = useId()
  const extraId = useId()
  const initial = original?.[0]
  const [mode, setMode] = useState<Mode>(closeEdit && initial ? initial.kind : 'say')
  const [writing, setWriting] = useState(!!closeEdit)
  const [editing, setEditing] = useState(!!closeEdit)
  const [menu, setMenu] = useState<'mode' | 'more'>()
  const [drafts, setDrafts] = useState<Partial<Record<Mode, Draft>>>({})
  const [editDraft, setEditDraft] = useState<Draft>(() => ({
    text: initial?.text ?? '', paired: !!original?.[1], extra: original?.[1]?.text ?? '',
  }))
  const [undo, setUndo] = useState<{ kind: Mode; draft: Draft }>()
  const primary = useRef<HTMLTextAreaElement>(null)
  const draft = editing ? editDraft : drafts[mode] ?? empty
  const other = mode === 'say' ? 'do' : 'say'

  function change(update: Partial<Draft>) {
    onDismissRetry?.()
    const value = { ...draft, ...update }
    if (editing) setEditDraft(value)
    else setDrafts({ ...drafts, [mode]: value })
  }
  function open(next: Mode, edit = false) {
    onDismissRetry?.()
    setMode(next)
    setEditing(edit)
    setWriting(true)
    primary.current?.focus()
  }
  function cancel() {
    onDismissRetry?.()
    if (closeEdit) return closeEdit()
    if (editing) setMode('say')
    setWriting(false)
    setEditing(false)
  }
  const picker = <ActionMenu menuClassName="vn-reply-menu" title="reply mode" triggerIcon={<ChevronDown />} disabled={busy}
    open={menu === 'mode' && !busy} onToggle={() => setMenu(menu ? undefined : 'mode')} onClose={() => setMenu(undefined)}
    actions={choices.map(item => ({
      label: item.label, icon: item.kind === mode ? <Check /> : item.icon, onSelect: () => open(item.kind),
    }))} />

  if (!writing) return <div className="vn-row vn-reply-controls">
    <div className="vn-split">
      <Button variant="primary" disabled={busy} onClick={() => open(mode)}>{labels[mode]}</Button>
      {picker}
    </div>
    {onContinue && <Button disabled={busy} onClick={() => submit(onContinue)}>Continue</Button>}
    <ActionMenu menuClassName="vn-reply-menu" title="turn" disabled={busy} open={menu === 'more' && !busy}
      onToggle={() => setMenu(menu ? undefined : 'more')} onClose={() => setMenu(undefined)}
      actions={[
        ...(initial ? [{ label: 'Edit reply', icon: <Pencil />, onSelect: () => open(initial.kind, true) }] : []),
        ...(regenerate ? [{ label: original ? 'Regenerate reaction' : 'Regenerate', icon: <RotateCcw />, onSelect: regenerate }] : []),
        ...(finish ? [{ label: 'Finish scene', onSelect: finish }] : []),
      ]} />
  </div>

  const valid = draft.text.trim() && (!draft.paired || draft.extra.trim())
  return <form className="vn-composer vn-live-reply" onSubmit={event => {
    event.preventDefault()
    if (busy || !valid) return
    const text = draft.text.trim()
    if (mode === 'guide') return submit(() => live.guide(text))
    const parts: ReplyPart[] = [{ kind: mode, text }]
    if (draft.paired) parts.push({ kind: other, text: draft.extra.trim() })
    submit(() => live.reply(parts, editing))
  }} onKeyDown={event => {
    if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing && !busy) {
      event.preventDefault()
      event.stopPropagation()
      cancel()
    }
  }}>
    <div className="vn-row">
      <label id={inputId + '-label'} htmlFor={inputId}>{editing ? 'Edit original reply' : hints[mode]}</label>
      {!editing && picker}
    </div>
    <ExpandableTextInput className="arc-input" id={inputId} key={mode} ref={primary} rows={2} autoFocus disabled={busy} required
      aria-labelledby={inputId + '-label'} aria-label={labels[mode]} dialogTitle={editing ? 'Edit original reply' : labels[mode]}
      value={draft.text} onChange={text => change({ text })} />
    {draft.paired && <>
      <label id={extraId + '-label'} htmlFor={extraId}>{hints[other]}</label>
      <ExpandableTextInput className="arc-input" id={extraId} rows={2} autoFocus required disabled={busy}
        aria-labelledby={extraId + '-label'} aria-label={labels[other]} dialogTitle={labels[other]}
        value={draft.extra} onChange={extra => change({ extra })} />
    </>}
    {mode !== 'guide' && <Button variant="ghost" disabled={busy} onClick={() => change({ paired: !draft.paired })}>
      {draft.paired ? 'Remove' : '+ Add'} {other === 'say' ? 'speech' : 'action'}
    </Button>}
    {!editing && undo && undo.kind === mode && <Button variant="ghost" disabled={busy} onClick={() => {
      setDrafts({ ...drafts, [undo.kind]: undo.draft })
      setUndo(undefined)
      primary.current?.focus()
    }}>Undo suggestion</Button>}
    {!editing && !busy && mode !== 'guide' && live.suggest && <ReplySuggestions key={mode} request={live.suggest}
      choose={part => {
        open(part.kind)
        const previous = drafts[part.kind] ?? empty
        setUndo({ kind: part.kind, draft: previous })
        setDrafts({ ...drafts, [part.kind]: { ...previous, text: part.text } })
      }} />}
    <div className="vn-row">
      <Button variant="ghost" disabled={busy} onClick={cancel}>Cancel</Button>
      <Button type="submit" variant="primary" disabled={busy || !valid}>
        {editing ? 'Update reply' : mode === 'guide' ? 'Apply guide' : labels[mode]}
      </Button>
    </div>
  </form>
}
