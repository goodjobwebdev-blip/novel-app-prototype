import { useEffect, useRef, useState } from 'react'
import type { NovelProfileLinks } from '../../../data/persistence'
import Checkbox from '../../../shared/ui/Checkbox'
import { NovelProfileScope } from '../../settings/NovelProfileScope'
import type { SettingsProfile } from '../../settings/settings-profiles'
import { readNovelProfiles, setAutomaticIllustrations } from '../../settings/visual-novel-profiles'
import { imageModelLabel } from './queue'

// Keep approval with the draft. Opening and closing the controls never changes
// the selected model or requests images for previously generated turns.
export function useIllustrationOptions(bookId: string, active: boolean, revision: number) {
  const [model, setModel] = useState('')
  const [profile, setProfile] = useState<SettingsProfile>()
  const enabled = profile?.visualNovel?.automaticIllustrations ?? false
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const approved = useRef<string | null>(null)

  useEffect(() => {
    if (!active) return
    let current = true
    setModel('')
    setProfile(undefined)
    setError('')
    readNovelProfiles(bookId).then(async ({ selected }) => {
      if (!current) return
      const currentProfile = selected('visualNovel')
      setProfile(currentProfile)
      const name = await imageModelLabel(bookId)
      if (!current) return
      setModel(name)
      approved.current = currentProfile.visualNovel!.automaticIllustrations ? name : null
    }).catch(reason => {
      if (current) setError(reason instanceof Error ? reason.message : 'Check the image connection in Settings.')
    })
    return () => { current = false; approved.current = null }
  }, [bookId, active, revision])

  async function toggle(value: boolean, shared?: NovelProfileLinks) {
    if (!profile || saving) return
    approved.current = null
    setSaving(true)
    try {
      await setAutomaticIllustrations(bookId, value, profile, shared)
    } catch (reason) {
      // Fail closed until the user can review their saved settings.
      setError(reason instanceof Error ? reason.message : 'Could not save your illustration preference.')
    } finally {
      setSaving(false)
    }
  }

  return { model, enabled, error, saving, approved, toggle, profile }
}

type Props = {
  options: ReturnType<typeof useIllustrationOptions>
  busy: boolean
}

export function IllustrationOptions({ options, busy }: Props) {
  const { model, enabled, error, saving, toggle, profile } = options
  const [shared, setShared] = useState<{ profile: SettingsProfile; links: NovelProfileLinks }>()
  const scope = shared?.profile === profile ? shared?.links : undefined
  return <div className="vn-art-options">
    {profile && (model || enabled) && <>
      <NovelProfileScope profile={profile} shared={scope} disabled={busy || saving}
        onChange={links => setShared(links && { profile, links })} />
      <Checkbox label="Illustrate new turns automatically" checked={enabled} disabled={busy || saving}
        description="One turn can request multiple images. Each may cost credits."
        onChange={event => { void toggle(event.target.checked, scope); setShared(undefined) }} />
    </>}
    {model && <span>{model}</span>}
    {error ? <span role="alert">{error}</span> : !model && <span role="status">Reading image profile…</span>}
  </div>
}
