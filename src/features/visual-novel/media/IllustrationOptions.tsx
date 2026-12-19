import { useEffect, useState } from 'react'
import Button from '../../../shared/ui/Button'
import Checkbox from '../../../shared/ui/Checkbox'
import { imageModelLabel } from './queue'

type Props = {
  bookId: string
  busy: boolean
  onApproval: (model: string | null) => void
}

export function IllustrationOptions({ bookId, busy, onApproval }: Props) {
  const [model, setModel] = useState('')
  const [error, setError] = useState('')
  const [enabled, setEnabled] = useState(false)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let current = true
    imageModelLabel(bookId).then(name => {
      if (current) setModel(name)
    }).catch(reason => {
      if (current) setError(reason instanceof Error ? reason.message : 'Check the image connection in Settings.')
    })
    return () => { current = false; onApproval(null) }
  }, [bookId, revision, onApproval])

  return <details className="vn-art-options">
    <summary>{enabled ? 'Automatic illustrations on' : 'Text only'} · Illustration settings</summary>
    {model && <Checkbox label="Illustrate new turns automatically" checked={enabled} disabled={busy}
      description={'Use ' + model + ' for this session. Each requested shot can cost credits. One turn can request multiple images.'}
      onChange={event => {
        setEnabled(event.target.checked)
        onApproval(event.target.checked ? model : null)
      }} />}
    {!model && <span role="status">{error || 'Reading the Book’s image profile…'}</span>}
    <Button size="small" variant="ghost" disabled={busy} onClick={() => {
      setEnabled(false)
      onApproval(null)
      setModel('')
      setError('')
      setRevision(value => value + 1)
    }}>Refresh image model</Button>
  </details>
}
