import { useImperativeHandle, useRef, useState, type Ref } from 'react'
import { MessageCircle, NotebookPen, Plus } from 'lucide-react'
import Button from '../../shared/ui/Button'
import Input from '../../shared/ui/Input'
import { useLoreTypes } from '../codex/LoreTypesControls'
import IllustrationModal from '../images/IllustrationModal'
import { renameWorld, type WorldEntity } from './world-service'
import './world-start.css'

export function WorldStart({ world, saveRef, beforeChange, onRefresh, onCreate, onOpen }: {
  world: WorldEntity
  saveRef: Ref<() => Promise<boolean>>
  beforeChange: () => Promise<void>
  onRefresh: () => Promise<void>
  onCreate: () => void
  onOpen: (tab: 'notes' | 'chat') => void
}) {
  const [draft, setDraft] = useState<{ name: string; revision: number }>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const pending = useRef<Promise<boolean> | null>(null)
  const create = useRef<HTMLButtonElement>(null)
  const reset = () => { setDraft(undefined); setError('') }

  // Codex → New must also wait for an in-flight rename and leave a failed draft intact.
  useImperativeHandle(saveRef, () => async () => !error && saveName())

  // A tap on Create can arrive while the field's blur is saving the same name.
  function saveName() {
    if (pending.current) return pending.current
    const name = draft?.name.trim()
    if (!draft || !name || name === world.title) { reset(); return Promise.resolve(true) }
    setSaving(true)
    pending.current = beforeChange().then(async () => {
      await renameWorld(world.id, name, error ? world.updatedAt : draft.revision)
      reset()
      return true
    }).catch(async reason => {
      setError(reason instanceof Error ? reason.message : 'Could not save the World name.')
      await onRefresh().catch(() => {})
      return false
    }).finally(() => {
      pending.current = null
      setSaving(false)
    })
    return pending.current
  }

  return <section className="world-start" aria-label="Start writing">
    <Input label="World name (optional)" placeholder="Untitled World" autoComplete="off" enterKeyHint="next"
      value={draft?.name ?? (world.title === 'Untitled World' ? '' : world.title)}
      readOnly={saving} aria-busy={saving} error={error || undefined}
      onChange={event => {
        setDraft({ name: event.target.value, revision: error ? world.updatedAt : draft?.revision ?? world.updatedAt })
        setError('')
      }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || saving) return
        if (event.key === 'Escape') { event.preventDefault(); reset() }
        if (event.key === 'Enter') {
          event.preventDefault()
          // Moving focus triggers the same blur save as Tab. Don't submit a second revision.
          if (error) void saveName()
          else create.current?.focus()
        }
      }}
      onBlur={() => { if (!error) void saveName() }} />
    {error && <div role="alert">
      <span>Currently saved as “{world.title}”</span>
      <Button disabled={saving} onClick={() => { void saveName() }}>Retry</Button>
      <Button variant="ghost" disabled={saving} onClick={reset}>Discard</Button>
    </div>}
    <Button ref={create} disabled={!!error} variant="primary" size="large" leadingIcon={<Plus />} aria-haspopup="dialog"
      onClick={onCreate}>Create first article</Button>
    <p>Books are optional.</p>
    <div>
      <Button variant="ghost" leadingIcon={<NotebookPen />} onClick={() => onOpen('notes')}>Notes</Button>
      <Button variant="ghost" leadingIcon={<MessageCircle />} onClick={() => onOpen('chat')}>Chat</Button>
    </div>
  </section>
}

export function WorldArticlePicker({ worldId, onChoose, onClose }: {
  worldId: string
  onChoose: (typeId: string) => void
  onClose: () => void
}) {
  const { types, error } = useLoreTypes(worldId)
  return <IllustrationModal title="Article type" onClose={onClose}>
    {error ? <p role="alert">{error}</p> : !types.length ? <p role="status">Loading article types…</p> :
      <div className="world-article-types">
        {types.map(type => <Button key={type.id} onClick={() => onChoose(type.id)}>{type.name}</Button>)}
      </div>}
  </IllustrationModal>
}
