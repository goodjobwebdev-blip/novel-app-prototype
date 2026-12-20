import { liveQuery } from 'dexie'
import { useEffect, useState } from 'react'
import { novelProfileLinks, type NovelProfileLinks } from '../../data/persistence'
import Select from '../../shared/ui/Select'
import type { SettingsProfile } from './settings-profiles'

type Props = {
  profile: SettingsProfile
  shared?: NovelProfileLinks
  onChange: (links?: NovelProfileLinks) => void
  disabled?: boolean
}

export function NovelProfileScope({ profile, shared, onChange, disabled }: Props) {
  const [links, setLinks] = useState<NovelProfileLinks>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setFailed(false)
    const subscription = liveQuery(async () => await novelProfileLinks(profile)).subscribe({
      next: setLinks,
      error: () => setFailed(true),
    })
    return () => subscription.unsubscribe()
  }, [profile])

  if (failed) return <small role="alert">Could not check linked Books. Reopen play settings to try again.</small>
  if (!links || links.id !== profile.id) return <small role="status">Checking linked Books…</small>
  if (!shared && !links.isDefault && links.books.length === 1 && !links.worlds.length) {
    return <small>Only this Book uses “{profile.name}”.</small>
  }
  const count = `${links.books.length} Book${links.books.length === 1 ? '' : 's'}`
    + (links.worlds.length ? ` and ${links.worlds.length} World${links.worlds.length === 1 ? '' : 's'}` : '')
  const impact = `“${profile.name}” is used by ${count}.` + (links.isDefault ? ' It is also the default for new Books.' : '')
  const automatic = profile.kind === 'visualNovel'
  const action = automatic ? ' Changing an illustration setting' : ' Saving'
  return <Select disabled={disabled} label={automatic ? 'Illustration setting applies to' : 'Save prompt for'}
    value={shared ? 'shared' : 'book'} onChange={event => onChange(event.target.value === 'shared' ? links : undefined)}
    description={impact + action + (shared ? ' updates this shared profile.' : ' makes a copy for this Book.')
      + (shared && profile.kind === 'vnImagePrompt' ? ' Each new illustration can cost credits.' : '')}>
    <option value="book">This Book only</option>
    <option value="shared">All linked Books</option>
  </Select>
}
