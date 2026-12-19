import { useEffect, useRef, useState } from 'react'
import Checkbox from '../../../shared/ui/Checkbox'
import { loadVisualNovelSettings, setAutomaticIllustrations } from '../../settings/visual-novel-profiles'
import { imageModelLabel } from './queue'

// Keep approval with the draft. Opening and closing the controls never changes
// the selected model or requests images for previously generated turns.
export function useIllustrationOptions(bookId: string, active: boolean, revision: number) {
  const [model, setModel] = useState('')
  const [enabled, setEnabled] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const approved = useRef<string | null>(null)

  useEffect(() => {
    if (!active) return
    let current = true
    setModel('')
    setEnabled(false)
    setError('')
    loadVisualNovelSettings(bookId).then(async settings => {
      if (!current) return
      setEnabled(settings.automaticIllustrations)
      const name = await imageModelLabel(bookId)
      if (!current) return
      setModel(name)
      approved.current = settings.automaticIllustrations ? name : null
    }).catch(reason => {
      if (current) setError(reason instanceof Error ? reason.message : 'Check the image connection in Settings.')
    })
    return () => { current = false; approved.current = null }
  }, [bookId, active, revision])

  async function toggle(value: boolean) {
    approved.current = null
    setSaving(true)
    try {
      await setAutomaticIllustrations(bookId, value)
    } catch (reason) {
      // Fail closed until the user can review their saved settings.
      setEnabled(false)
      setError(reason instanceof Error ? reason.message : 'Could not save your illustration preference.')
    } finally {
      setSaving(false)
    }
  }

  return { model, enabled, error, saving, approved, toggle }
}

type Props = {
  options: ReturnType<typeof useIllustrationOptions>
  busy: boolean
}

export function IllustrationOptions({ options, busy }: Props) {
  const { model, enabled, error, saving, toggle } = options
  return <div className="vn-art-options">
    {(model || enabled) && <Checkbox label="Illustrate new turns automatically" checked={enabled} disabled={busy || saving}
      description={'Applies to all Books using this profile. One turn can request multiple images. Each may cost credits.'}
      onChange={event => { void toggle(event.target.checked) }} />}
    {model && <span>{model}</span>}
    {error ? <span role="alert">{error}</span> : !model && <span role="status">Reading image profile…</span>}
  </div>
}
