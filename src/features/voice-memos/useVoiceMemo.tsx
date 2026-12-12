import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { NoteEntity } from '../../data/persistence'
import type { SpeechSettings } from '../../shared/ai/ai-settings'
import Toast from '../../shared/ui/Toast'
import { cancelSttSession, dismissSttState, getSttState, startSttSession } from '../speech/stt-service'
import { saveVoiceMemo } from './voice-memo'
import './voice-memo.css'

export function useVoiceMemo({ bookId, starting, getSettings, onSaved, onOpen, report }: {
  bookId?: string
  starting: RefObject<boolean>
  getSettings: () => Promise<SpeechSettings>
  onSaved: (note: NoteEntity) => void
  onOpen: (noteId: string) => void
  report: (message: string) => void
}) {
  const [saved, setSaved] = useState<NoteEntity>()
  const dismiss = useCallback(() => setSaved(undefined), [])
  const scope = useRef(0)
  useLayoutEffect(() => {
    dismiss()
    return () => {
      scope.current++
      if (bookId && getSttState().target === 'memo') {
        cancelSttSession()
        dismissSttState()
      }
    }
  }, [bookId, dismiss])

  async function record() {
    if (!bookId || starting.current || getSttState().canRetry) return
    const owner = scope.current
    const isCurrent = () => scope.current === owner
    dismiss()
    if (getSttState().target === 'memo') dismissSttState()
    try {
      // The service owns concurrency while permission is pending. Releasing
      // this short lock lets Cancel work even if the browser prompt stays up.
      starting.current = true
      const settings = await getSettings().finally(() => { starting.current = false })
      if (!isCurrent()) return
      await startSttSession(settings, {
        kind: 'memo', label: 'Voice memo', isValid: isCurrent,
        onFinal: async transcript => {
          const note = await saveVoiceMemo(bookId, transcript, isCurrent)
          if (!isCurrent()) return
          setSaved(note)
          // A sync or UI error after commit must never cause another insertion.
          try { onSaved(note) } catch { report('Memo saved. Reopen Notes to refresh the list.') }
        },
      })
    } catch (error) {
      const state = getSttState()
      if (isCurrent() && !(state.target === 'memo' && state.status === 'failed')) {
        report(error instanceof Error ? error.message : 'Could not start a voice memo.')
      }
    }
  }

  const confirmation = saved && saved.bookId === bookId &&
    <Toast key={saved.id} fixed variant="success" title="Memo saved" duration={3000} onDismiss={dismiss}
      action={{ label: 'Open', onClick: () => { dismiss(); onOpen(saved.id) } }} />
  return { start: bookId ? () => { void record() } : undefined, confirmation }
}
