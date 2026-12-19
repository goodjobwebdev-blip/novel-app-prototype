// The three existing roles retain their order. Uploading dedicated Codex
// artwork always requires a separate choice, including for imported profiles.
export const defaultReferences = {
  focus: true, previous: true, location: true, characterSheet: false, environment: false,
}
export type IllustrationReferences = typeof defaultReferences

export function validateReferences(value?: Partial<IllustrationReferences>) {
  if (value === undefined) return
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid illustration references.')
  const result = { ...defaultReferences }
  let changed = false
  for (const key of Object.keys(result) as (keyof IllustrationReferences)[]) {
    const enabled = value[key]
    if (enabled === undefined) continue
    if (typeof enabled !== 'boolean') throw new Error('Invalid illustration references.')
    result[key] = enabled
    if (enabled !== defaultReferences[key]) changed = true
  }
  return changed ? result : undefined
}
