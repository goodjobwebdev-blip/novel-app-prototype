import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import type { BookEntity, WorldEntity } from '../../data/persistence'
import { listWorlds } from './world-service'
import BookWorldReview, { type LinkActions, type LinkRequest } from './BookWorldReview'
import Select from '../../shared/ui/Select'
import Button from '../../shared/ui/Button'

export default function BookWorldSelector({ book, actions, onOpen }: {
  book: BookEntity
  actions: LinkActions
  onOpen: (worldId?: string) => void
}) {
  const [worlds, setWorlds] = useState<WorldEntity[]>([])
  const [review, setReview] = useState<LinkRequest>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef(0)
  const load = useCallback(async () => {
    const version = ++request.current
    try {
      const next = await listWorlds()
      if (version === request.current) { setWorlds(next); setError('') }
    } catch (cause) { if (version === request.current) setError((cause as Error).message) }
  }, [])
  useEffect(() => {
    void load()
    window.addEventListener('arc-worlds-changed', load)
    window.addEventListener('focus', load)
    return () => {
      ++request.current
      window.removeEventListener('arc-worlds-changed', load)
      window.removeEventListener('focus', load)
    }
  }, [load])

  const linked = book.worldId ?? ''
  return <div className="book-world-selector">
    <Select label="World" aria-label="Book World" value={review?.nextWorldId ?? linked} disabled={busy} onChange={event => {
      const nextWorldId = event.target.value
      setReview(nextWorldId === linked ? undefined : { bookId: book.id, previousWorldId: linked, nextWorldId })
    }}>
      <option value="">No World · book-only Codex</option>
      {worlds.map(world => <option key={world.id} value={world.id}>{world.title}</option>)}
      {linked && !worlds.some(world => world.id === linked) && <option value={linked}>Loading linked World…</option>}
    </Select>
    {error && <p role="alert">{error} <Button onClick={load}>Retry</Button></p>}
    {review && <BookWorldReview key={review.nextWorldId} request={review} {...actions}
      onRefresh={async () => { await Promise.all([load(), actions.onRefresh()]) }}
      onBusyChange={setBusy} onClose={() => setReview(undefined)} />}
    {!review && <>
      <small>World articles appear alongside local lore. Edits to shared articles reach every linked Book.</small>
      <Button className="book-world-selector-open" variant="secondary" trailingIcon={<ArrowRight />} onClick={() => onOpen(book.worldId)}>Open World Building</Button>
    </>}
  </div>
}
