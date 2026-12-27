import { useState } from 'react'
import Button from '../../shared/ui/Button'
import { draftStatus, retryDraft } from './chat-drafts'

export async function copyChatText(text: string) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text)
  const field = document.createElement('textarea')
  field.value = text
  field.readOnly = true
  field.style.position = 'fixed'
  field.style.opacity = '0'
  const active = document.activeElement
  const parent = active?.closest('dialog') ?? document.body
  parent.appendChild(field)
  try {
    field.select()
    if (!document.execCommand('copy')) throw new Error('Copy command was not accepted.')
  } finally {
    field.remove()
    if (active instanceof HTMLElement) active.focus({ preventScroll: true })
  }
}

type Status = ReturnType<typeof draftStatus>

const notices = {
  blocked: 'Can’t read saved drafts.',
  clearing: 'Couldn’t clear the saved copy.',
  position: 'Cursor position only in this tab.',
  conflict: 'Only in this tab',
  pending: 'Only in this tab',
}

export function DraftRecovery({ storageKey, status, text, quote }: {
  storageKey: string; status: Status; text: string; quote?: string
}) {
  const [feedback, setFeedback] = useState('')
  if (status === 'saved') return null
  if (status === 'restored') return <small className="chat-draft-restored">Last saved copy · Check for missing edits</small>

  async function copy() {
    try {
      await copyChatText([quote, text].filter(Boolean).join('\n\n'))
      setFeedback('Copied')
    } catch {
      setFeedback('Copy failed. Select and copy the text manually.')
    }
  }

  function retry() {
    const conflict = status === 'conflict'
    if (conflict && !window.confirm('Replace the change from another tab with this draft?')) return
    retryDraft(storageKey, conflict)
    setFeedback('Storage still unavailable.')
  }

  return <div className="chat-draft-recovery">
    <div role="status">
      <strong>{notices[status]}</strong>
      {status === 'conflict' ? <span>Saved copy changed elsewhere.</span> :
        status === 'pending' && <span>Copy before closing or reloading.</span>}
      {feedback && <span>{feedback}</span>}
    </div>
    {(text || quote) && <Button variant="ghost" onClick={() => void copy()}>Copy</Button>}
    <Button onClick={retry}>{status === 'conflict' ? 'Save mine' : 'Retry'}</Button>
  </div>
}
