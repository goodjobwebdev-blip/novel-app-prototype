import { getBookProfileSelections, saveBookNovelProfile, type NovelProfileLinks } from '../../data/persistence'
import { loadSettingsProfiles, type SettingsProfile } from './settings-profiles'
import type { VisualNovelKind } from './visual-novel-profile-schema'
import type { IllustrationTiming } from './visual-novel-profile-schema.ts'
import type { IllustrationReferences } from './illustration-references'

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
  return resolveVisualNovelSettings(await readNovelProfiles(bookId))
}

export function resolveVisualNovelSettings({ selected }: Awaited<ReturnType<typeof readNovelProfiles>>) {
  return {
    ...selected('visualNovel').visualNovel!,
    turnPrompt: selected('vnPrompt').template!,
    imagePrompt: selected('vnImagePrompt').template!,
  }
}

export async function setAutomaticIllustrations(bookId: string, enabled: boolean, baseline?: SettingsProfile, shared?: NovelProfileLinks) {
  const profile = baseline ?? (await readNovelProfiles(bookId)).selected('visualNovel')
  if (profile.kind !== 'visualNovel') throw new Error('Choose a Visual Novel model profile.')
  await saveBookNovelProfile(bookId, profile, enabled, shared)
}

export async function saveNovelPrompt(bookId: string, baseline: SettingsProfile, template: string, shared?: NovelProfileLinks) {
  if (baseline.kind !== 'vnPrompt' && baseline.kind !== 'vnImagePrompt') throw new Error('Choose a Visual Novel prompt.')
  await saveBookNovelProfile(bookId, baseline, template, shared)
}

export async function setIllustrationTiming(bookId: string, value: IllustrationTiming, baseline: SettingsProfile, shared?: NovelProfileLinks) {
  if (baseline.kind !== 'visualNovel') throw new Error('Choose a Visual Novel model profile.')
  await saveBookNovelProfile(bookId, baseline, value, shared)
}

export async function setIllustrationReferences(bookId: string, value: IllustrationReferences, baseline: SettingsProfile, shared?: NovelProfileLinks) {
  if (baseline.kind !== 'visualNovel') throw new Error('Choose a Visual Novel model profile.')
  await saveBookNovelProfile(bookId, baseline, value, shared)
}
