import { useEffect, useRef, useState } from 'react'
import type { NovelProfileLinks } from '../../../data/persistence'
import Checkbox from '../../../shared/ui/Checkbox'
import { NovelProfileScope } from '../../settings/NovelProfileScope'
import type { SettingsProfile } from '../../settings/settings-profiles'
import { readNovelProfiles, setAutomaticIllustrations, setIllustrationReferences, setIllustrationTiming } from '../../settings/visual-novel-profiles'
import { IllustrationTimingFields } from '../../settings/IllustrationTimingFields'
import type { IllustrationTiming } from '../../settings/visual-novel-profile-schema'
import { IllustrationReferenceFields } from '../../settings/IllustrationReferenceFields'
import type { IllustrationReferences } from '../../settings/illustration-references'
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
    readNovelProfiles(bookId).then(async profiles => {
      if (!current) return
      const currentProfile = profiles.selected('visualNovel')
      setProfile(currentProfile)
      const name = await imageModelLabel(profiles)
      if (!current) return
      setModel(name)
      approved.current = currentProfile.visualNovel!.automaticIllustrations ? name : null
    }).catch(reason => {
      if (current) setError(reason instanceof Error ? reason.message : 'Check the image connection in Settings.')
    })
    return () => { current = false; approved.current = null }
  }, [bookId, active, revision])

  async function toggle(value: boolean | IllustrationReferences | IllustrationTiming, shared?: NovelProfileLinks) {
    if (!profile || saving) return
    approved.current = null
    setSaving(true)
    try {
      if (typeof value === 'boolean') await setAutomaticIllustrations(bookId, value, profile, shared)
      else if ('illustrationFrequency' in value) await setIllustrationTiming(bookId, value, profile, shared)
      else await setIllustrationReferences(bookId, value, profile, shared)
    } catch (reason) {
      // Fail closed until the user can review their saved settings.
      setError(reason instanceof Error ? reason.message : 'Could not save your illustration preference.')
    } finally {
      setSaving(false)
    }
  }

  const loading = active && !error && (!profile || (enabled && !model))
  return { model, enabled, error, saving, approved, toggle, profile, loading }
}

type Props = {
  options: ReturnType<typeof useIllustrationOptions>
  busy: boolean
  finished?: boolean
}

export function IllustrationOptions({ options, busy, finished }: Props) {
  const { model, enabled, error, saving, toggle, profile } = options
  const [shared, setShared] = useState<{ profile: SettingsProfile; links: NovelProfileLinks }>()
  const scope = shared?.profile === profile ? shared?.links : undefined
  const [expanded, setExpanded] = useState(false)
  return <div className="vn-art-options">
    {profile && (model || enabled || error) && <>
      <NovelProfileScope profile={profile} shared={scope} disabled={busy || saving}
        onChange={links => setShared(links && { profile, links })} />
      {!finished && <Checkbox label="Illustrate new turns automatically" checked={enabled} disabled={busy || saving || (!model && !enabled)}
        description="Request images when a new AI turn is saved, starting with the opening line. This won’t illustrate existing lines or cancel queued images. Each image may cost credits."
        onChange={event => { void toggle(event.target.checked, scope); setShared(undefined) }} />}
      {!finished && profile.visualNovel && <IllustrationTimingFields value={profile.visualNovel} disabled={busy || saving}
        onChange={value => { void toggle(value, scope); setShared(undefined) }} />}
      <details className="vn-quick-profiles" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
        <summary>Visual references</summary>
        <IllustrationReferenceFields value={profile.visualNovel?.illustrationReferences} disabled={busy || saving}
          onChange={value => { void toggle(value, scope); setShared(undefined) }} />
      </details>
    </>}
    {model && <span>{model}</span>}
    {error ? <span role="alert">{error}</span> : !model && <span role="status">Reading image profile…</span>}
  </div>
}
