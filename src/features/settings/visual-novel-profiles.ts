import { getBookProfileSelections } from '../../data/persistence'
import { loadSettingsProfiles, saveSettingsProfile, type SettingsProfile } from './settings-profiles'
import type { VisualNovelKind } from './visual-novel-profile-schema'

export async function readNovelProfiles(bookId: string) {
  const selections = await getBookProfileSelections(bookId)
  const { profiles } = loadSettingsProfiles()
  function selected(kind: VisualNovelKind) {
    const profile = profiles.find(row => row.kind === kind && row.id === selections[kind])
    if (!profile) throw new Error('A Visual Novel profile is unavailable. Check this Book’s Profiles.')
    return profile
  }
  return { selections, profiles, selected }
}

export async function loadVisualNovelSettings(bookId: string) {
  const { selected } = await readNovelProfiles(bookId)
  return {
    ...selected('visualNovel').visualNovel!,
    turnPrompt: selected('vnPrompt').template!,
    imagePrompt: selected('vnImagePrompt').template!,
  }
}

export async function setAutomaticIllustrations(bookId: string, enabled: boolean) {
  const { selected } = await readNovelProfiles(bookId)
  const profile = selected('visualNovel')
  saveSettingsProfile({ ...profile, visualNovel: { ...profile.visualNovel!, automaticIllustrations: enabled } })
}

export async function saveNovelPrompt(bookId: string, baseline: SettingsProfile, template: string) {
  const { selected } = await readNovelProfiles(bookId)
  if (baseline.kind !== 'vnPrompt' && baseline.kind !== 'vnImagePrompt') throw new Error('Choose a Visual Novel prompt.')
  const current = selected(baseline.kind)
  if (current.id !== baseline.id || current.template !== baseline.template) {
    throw new Error('The active prompt changed in another editor. Copy your edits and reopen the prompt.')
  }
  saveSettingsProfile({ ...current, template })
}
