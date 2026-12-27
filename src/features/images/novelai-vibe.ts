import type Dexie from 'dexie'
import { checkedSource, type ReferenceSource } from './novelai-reference.ts'

export type Vibe = { source: ReferenceSource; strength: number; extraction: number }
export type VibeDraft = Vibe & { data: Blob }

export function supportsVibe(model: string) {
  return model === 'nai-diffusion-4-5-full' || model === 'nai-diffusion-4-5-curated'
}

export function checkedVibe(model: string, value: Vibe): Vibe {
  if (!supportsVibe(model)) throw new Error('Vibe Transfer requires V4.5 Full or Curated. Switch back or remove the Vibe.')
  if (!value?.source || value.source.codex || value.source.look ||
      ![value.strength, value.extraction].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) {
    throw new Error('Replace or remove this invalid Vibe.')
  }
  return { source: checkedSource(value.source), strength: value.strength, extraction: value.extraction }
}

// Keep the provider bytes in device metadata only. The key doubles as the
// cross-tab lock name. Strength is a generation parameter, never an input here.
export function vibeKey(model: string, value: Vibe, fingerprint?: string) {
  const { source, extraction } = checkedVibe(model, value)
  if (!fingerprint) throw new Error('Check the NovelAI connection.')
  return 'nai-vibe-v1:' + JSON.stringify([fingerprint, model, source.digest, extraction])
}

export async function cachedVibe(db: Dexie, key: string) {
  const row = await db.table('meta').get(key)
  if (!row) return
  if (!(row.value instanceof Blob) || !row.value.size) throw new Error('Invalid cached Vibe. Clear this encoding.')
  return row.value as Blob
}

export async function base64Bytes(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

export async function vibeParameters(db: Dexie, model: string, vibe: Vibe, fingerprint?: string) {
  const encoded = await cachedVibe(db, vibeKey(model, vibe, fingerprint))
  if (!encoded) throw new Error('Missing Vibe encoding. Return to Create to review the Vibe.')
  // Raw references instead require reference_information_extracted_multiple.
  return { reference_image_multiple: [await base64Bytes(encoded)], reference_strength_multiple: [vibe.strength],
    normalize_reference_strength_multiple: false }
}
