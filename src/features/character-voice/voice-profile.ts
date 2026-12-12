import { proseText } from '../editor/document-projection.ts'

export const voiceFields = {
  speakingStyle: 'Speaking style',
  vocabulary: 'Vocabulary',
  accent: 'Accent or dialect',
  mannerisms: 'Speech mannerisms',
  expressions: 'Typical expressions',
  examples: 'Example dialogue',
} as const

export type VoiceProfile = Partial<Record<keyof typeof voiceFields, string>>
export const voiceKeys = Object.keys(voiceFields) as (keyof VoiceProfile)[]

// Keep the author’s text intact in storage. Only project private blocks out of AI context.
export function readVoiceProfile(input: unknown, project = false): VoiceProfile {
  const profile: VoiceProfile = {}
  if (!input || typeof input !== 'object') return profile
  for (const key of voiceKeys) {
    const value = (input as VoiceProfile)[key]
    if (typeof value !== 'string') continue
    const text = project ? proseText(value) : value
    if (text.trim()) profile[key] = text
  }
  return profile
}

// Body-only checkpoints leave the voice in effect. An explicit empty override clears it.
export function resolveVoiceProfile(baseline: VoiceProfile | undefined, eligible: { voiceProfile?: VoiceProfile }[]) {
  let profile = baseline
  for (const point of eligible) {
    if (point.voiceProfile !== undefined) profile = point.voiceProfile
  }
  return profile
}
