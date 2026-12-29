import { useEffect, useRef, useState } from 'react'
import { ArrowRight, BookOpen } from 'lucide-react'
import Button from '../../shared/ui/Button'
import type { KeyedAsyncQueue } from '../../shared/utils/keyed-async-queue'
import IllustrationModal from '../images/IllustrationModal'
import { changeBookWorld, getBookWorldChangeImpact, StaleBookWorldImpactError, type BookWorldChangeImpact } from './world-service'
import './book-world-review.css'

export type LinkRequest = Pick<BookWorldChangeImpact, 'bookId' | 'previousWorldId' | 'nextWorldId'>
export type LinkActions = {
  beforeChange: () => Promise<void>
  onRefresh: () => Promise<void>
  queue?: KeyedAsyncQueue
}

const changedLinkMessage = 'This Book’s World changed. Close this review and choose again.'
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

function ImpactSummary({ impact }: { impact: BookWorldChangeImpact }) {
  const gained = impact.gainedEntryIds.length, lost = impact.lostEntryIds.length
  return <>
    <div className="link-review-book"><BookOpen aria-hidden="true" /><strong>{impact.bookTitle}</strong></div>
    <div className="link-review-route">
      <span>{impact.previousWorldTitle || 'No World'}</span>
      <ArrowRight role="img" aria-label="to" />
      <span>{impact.nextWorldTitle || 'No World'}</span>
    </div>
    <dl className="link-review-counts">
      <div><dt>Articles gained</dt><dd>{gained}</dd></div>
      <div><dt>Articles this Book loses access to</dt><dd>{lost}</dd></div>
      <div><dt>Dependencies removed</dt><dd>{impact.unavailableDependencies}</dd></div>
    </dl>
    {!gained && !lost && !impact.unavailableDependencies && <p>Only the World link changes.</p>}
    <p>The manuscript and local lore stay in this Book. Shared articles stay in their Worlds.</p>
  </>
}

// Each selection mounts a separate review. Background refreshes must never
// replace the snapshot under an enabled confirmation button.
export default function BookWorldReview({ request, beforeChange, queue, onRefresh, onClose, onBusyChange }: LinkActions & {
  request: LinkRequest
  onClose: () => void
  onBusyChange: (busy: boolean) => void
}) {
  const { bookId, previousWorldId, nextWorldId } = request
  const [impact, setImpact] = useState<BookWorldChangeImpact>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const live = useRef(false), lock = useRef(false)
  const inline = useRef<HTMLDivElement>(null)
  const action = !previousWorldId ? 'Connect Book' : nextWorldId ? 'Move Book' : 'Disconnect Book'
  const changedLink = impact && impact.previousWorldId !== previousWorldId
  const unchanged = impact && impact.previousWorldId === nextWorldId

  useEffect(() => {
    let current = true
    live.current = true
    void getBookWorldChangeImpact(bookId, nextWorldId).then(result => {
      if (!current) return
      setImpact(result)
      if (result.previousWorldId !== previousWorldId) {
        setError(changedLinkMessage)
        return onRefresh()
      }
    }, async reason => {
      if (!current) return
      setError(message(reason))
      await onRefresh()
    }).catch(reason => { if (current) setError(message(reason)) })
    return () => { current = false; live.current = false }
    // Refresh callbacks change with every workspace render. Read only on a new selection or explicit retry.
  }, [bookId, previousWorldId, nextWorldId, attempt])

  useEffect(() => {
    if (impact || error) inline.current?.scrollIntoView?.({ block: 'nearest' })
  }, [impact, error])

  const close = () => { if (!lock.current) onClose() }
  const submit = async () => {
    if (lock.current || !impact || unchanged || changedLink) return
    lock.current = true
    setBusy(true); onBusyChange(true); setError('')
    let committed = saved
    try {
      if (!committed) {
        await beforeChange()
        const write = async () => {
          if (!live.current) return
          // The service compares these exact identities under the write lock,
          // including on first connection. Never substitute a later preview.
          await changeBookWorld(bookId, nextWorldId, {
            reviewedImpact: impact,
            expectedWorldId: impact.previousWorldId,
            confirmed: impact.requiresConfirmation,
          })
          committed = true
        }
        if (queue) await queue.run(bookId, write)
        else await write()
      }
      if (!live.current) return
      await onRefresh()
      if (live.current) onClose()
    } catch (reason) {
      if (!live.current) return
      if (committed) {
        setSaved(true)
        setError('The link was saved, but the workspace could not refresh.')
      } else if (reason instanceof StaleBookWorldImpactError) {
        // The user must decide again, even when the counts look identical.
        try {
          await onRefresh()
          const fresh = await getBookWorldChangeImpact(bookId, nextWorldId)
          if (!live.current) return
          setImpact(fresh)
          setError(fresh.previousWorldId !== previousWorldId ? changedLinkMessage
            : 'The impact changed. Review the updated details before continuing.')
        } catch (readError) {
          if (live.current) { setImpact(undefined); setError(message(readError)) }
        }
      } else setError(message(reason))
    } finally {
      lock.current = false
      if (live.current) { setBusy(false); onBusyChange(false) }
    }
  }
  const body = <div className="link-review" aria-live="polite">
    {error && <p className="world-error" role="alert">{error}</p>}
    {!impact && !error && <p role="status">Checking shared articles…</p>}
    {unchanged && <p>This Book is already {nextWorldId ? 'connected to this World' : 'disconnected'}. Nothing changes.</p>}
    {impact && !saved && !unchanged && <ImpactSummary impact={impact} />}
  </div>
  const submitLabel = saved ? 'Retry refresh' : action
  const actions = <>
    <Button disabled={busy} onClick={close}>{saved || changedLink || unchanged ? 'Close' : 'Cancel'}</Button>
    {!impact && error && <Button disabled={busy} onClick={() => { setError(''); setAttempt(n => n + 1) }}>Retry</Button>}
    {impact && !changedLink && !unchanged && <Button variant={nextWorldId || saved ? 'primary' : 'danger'} loading={busy} onClick={() => { void submit() }}>
      {busy ? (saved ? 'Refreshing…' : 'Saving…') : submitLabel}
    </Button>}
  </>
  if (!previousWorldId) return <div ref={inline} className="link-review-inline">
    {body}<div className="link-review-actions">{actions}</div>
  </div>
  return <IllustrationModal title={nextWorldId ? 'Move Book?' : 'Disconnect Book?'} onClose={close} footer={actions}>{body}</IllustrationModal>
}
