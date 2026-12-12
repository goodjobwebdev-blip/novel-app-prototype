import { useEffect, useState } from 'react'
import { orderedBookOutline } from '../../data/outline-order'
import { getBookContextSettings, isCodexEntryArchived, listEntitiesByBook, type ArcEntity, type GenerationContextProfile } from '../../data/persistence'
import { ContextSourcePicker } from '../../shared/context/ContextSourcePicker'
import Button from '../../shared/ui/Button'
import type { BookReferences } from './chat-attachments'
import IllustrationModal from './IllustrationModal'

async function availableSources(bookId: string, cutoff: boolean, currentSceneId?: string | null) {
  const [entities, settings] = await Promise.all([listEntitiesByBook(bookId), getBookContextSettings(bookId)])
  const anchorId = currentSceneId || settings.lastOpenedSceneId
  const scenes = orderedBookOutline(bookId, entities).filter(item => item.type === 'scene')
  const end = cutoff ? scenes.findIndex(item => item.id === anchorId) + 1 : scenes.length
  // Keep individual scene IDs. An attached chapter could include later scenes
  // when the context builder expands it, even after the outline changes.
  const sources: ArcEntity[] = scenes.slice(0, end).map((scene, order) => ({ ...scene, order }))
  for (const entity of entities) {
    if (entity.hiddenInBook) continue
    if (entity.type === 'note' || (entity.type === 'codexEntry' && !isCodexEntryArchived(entity))) sources.push(entity)
  }
  return { sources, anchorId }
}

// Drafts may outlive their original story position or a selected source.
export async function validateBookReferences(bookId: string, profile: GenerationContextProfile, currentSceneId: string | null | undefined, value: BookReferences) {
  const { sources } = await availableSources(bookId, Boolean(profile.loreAtCurrentScene), currentSceneId)
  const types = new Map(sources.map(item => [item.id, item.type]))
  if (value.structuralIds.some(id => types.get(id) !== 'scene') || value.noteIds.some(id => types.get(id) !== 'note')
    || value.codexEntryIds.some(id => types.get(id) !== 'codexEntry')) {
    throw new Error('A reference is unavailable at this story position. Review or clear Book references before sending.')
  }
}

type Props = {
  bookId: string
  profile: GenerationContextProfile
  currentSceneId?: string | null
  value: BookReferences
  onChange: (value: BookReferences) => Promise<void>
  onClose: () => void
}

export default function ChatBookReferences({ bookId, profile, currentSceneId, value, onChange, onClose }: Props) {
  const [available, setAvailable] = useState<Awaited<ReturnType<typeof availableSources>>>()
  const [selection, setSelection] = useState(value)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let disposed = false
    setAvailable(undefined)
    setError('')
    void availableSources(bookId, Boolean(profile.loreAtCurrentScene), currentSceneId)
      .then(result => { if (!disposed) setAvailable(result) })
      .catch(() => { if (!disposed) setError('Could not load book references. Close and reopen the picker to try again.') })
    return () => { disposed = true }
  }, [bookId, currentSceneId, profile.loreAtCurrentScene])

  function toggle(key: keyof BookReferences, id: string) {
    setSelection(previous => {
      const ids = previous[key]
      return { ...previous, [key]: ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id] }
    })
  }

  async function save() {
    setBusy(true)
    try {
      await validateBookReferences(bookId, profile, currentSceneId, selection)
      await onChange(selection)
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not attach book references.')
      setBusy(false)
    }
  }

  return <IllustrationModal title="Book references" onClose={() => { if (!busy) onClose() }} footer={<>
    <Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
    <Button variant="primary" disabled={!available} loading={busy} onClick={() => void save()}>Done</Button>
  </>}>
    <p className="illustration-help">Choose sources for this message only. Your saved Chat context stays the same.</p>
    {error && <p className="illustration-error" role="alert">{error}</p>}
    {!available && !error && <p role="status">Loading book references…</p>}
    {available && <div inert={busy}>
      <ContextSourcePicker sources={available.sources} anchorId={available.anchorId} profile={{ ...profile, ...selection }}
        onToggle={toggle} onSelectionsChange={setSelection} />
    </div>}
  </IllustrationModal>
}
