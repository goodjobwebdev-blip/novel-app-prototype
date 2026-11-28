import { useRef, useState, type RefObject } from 'react'
import type { StructuralEntity } from '../../data/persistence'
import Button from '../../shared/ui/Button'
import Select from '../../shared/ui/Select'

export type PlanFormTarget =
  | { kind: 'chapter'; parentId: string }
  | { kind: 'scene'; chapter: StructuralEntity; afterId?: string }
  | { kind: 'description'; entity: StructuralEntity }

export function initialPlanText(target: PlanFormTarget) {
  return target.kind === 'description' ? target.entity.planDescription ?? '' : ''
}

export default function PlanForm({ target, draftRef, bookId, acts, busy, error, onCancel, onSubmit }: {
  target: PlanFormTarget
  draftRef: RefObject<string>
  bookId: string
  acts: Map<string, string>
  busy: boolean
  error: string
  onCancel: () => void
  onSubmit: (text: string, startNextScene: () => void, parentId?: string) => void
}) {
  const initial = initialPlanText(target)
  const [draft, setDraft] = useState(() => draftRef.current)
  const [parentId, setParentId] = useState(target.kind === 'chapter' ? target.parentId : bookId)
  const chapterParent = acts.has(parentId) ? parentId : bookId
  const input = useRef<HTMLTextAreaElement>(null)
  const label = target.kind === 'chapter' ? 'Chapter title' : target.kind === 'scene' ? 'New scene description'
    : target.entity.type === 'chapter' ? 'Chapter description' : 'Scene description'

  function change(value: string) {
    draftRef.current = value
    setDraft(value)
  }

  function startNextScene() {
    change('')
    requestAnimationFrame(() => input.current?.focus())
  }

  const canSave = target.kind === 'description' ? draft !== initial : Boolean(draft.trim())
  return <form className="plan-form" onSubmit={event => {
    event.preventDefault()
    if (canSave) onSubmit(draft.trim(), startNextScene, target.kind === 'chapter' ? chapterParent : undefined)
  }}>
    <label><span>{label}</span><textarea ref={input} rows={target.kind === 'chapter' ? 1 : 3} autoFocus aria-label={label}
      placeholder={target.kind === 'scene' ? 'What happens in this scene?' : undefined}
      value={draft} disabled={busy} onChange={event => change(event.target.value)} onKeyDown={event => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault()
          event.currentTarget.form?.requestSubmit()
        }
      }} /></label>
    {target.kind === 'chapter' && acts.size > 0 && <Select label="Chapter placement" aria-label="Chapter placement"
      disabled={busy} value={chapterParent} onChange={event => setParentId(event.target.value)}>
      <option value={bookId}>Outside an act</option>
      {[...acts].map(([id, title]) => <option key={id} value={id}>{title}</option>)}
    </Select>}
    <div className="plan-actions"><Button size="small" type="submit" variant="primary" loading={busy} disabled={!canSave}>
      {target.kind === 'chapter' ? 'Save chapter' : target.kind === 'scene' ? 'Save scene' : 'Save description'}
    </Button><Button size="small" variant="ghost" disabled={busy} onClick={onCancel}>{target.kind === 'scene' && !draft ? 'Done' : 'Cancel'}</Button></div>
    {error && <p className="plan-error" role="alert">{error}</p>}
  </form>
}
