import type { GenerationSource, ImageGenerationSpec } from './image-generation-types'
import { novelAiSampling, requireNovelAiModel } from './novelai-capabilities.ts'
import { isReferenceSize, verifyReferenceImage, referenceDigest } from './novelai-fit.ts'

// The original and the rendered PNG have distinct digests. The original can
// change without its ID changing. The rendered bytes are what the writer saw.
export type ReferenceSource = {
  id: string; name: string; digest: string
  codex?: GenerationSource['codex']
  gallery?: GenerationSource['gallery']
  look?: { entryId: string; lookId: string }
}
export type ReferenceRecord = {
  role: 'character'; source: ReferenceSource; strength: number
  fidelity?: number; preferSameOutfit?: boolean
}
export type PreparedReference = ReferenceRecord & {
  data: Blob; digest: string; width: number; height: number
}

export { referenceDigest }

function label(value: string) {
  return typeof value === 'string' && !!value.trim() && value.length <= 512 && !/^data:/i.test(value)
}
function revision(value: number) {
  return Number.isSafeInteger(value) && value >= 0
}
function validDigest(value: string) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}
export function checkedSource(source: ReferenceSource): ReferenceSource {
  const { id, name, digest, codex, gallery, look } = source
  if (!label(id) || !label(name) || name.length > 160 || !validDigest(digest) ||
      (codex !== undefined && (!codex || gallery !== undefined || !label(codex.entryId) || !label(codex.owner) ||
        !revision(codex.updatedAt) || (codex.slot === undefined ? !id.startsWith('codex:') : !label(codex.slot)))) ||
      (gallery !== undefined && (!gallery || !revision(gallery.createdAt) || (gallery.owner !== undefined && !label(gallery.owner)))) ||
      (look !== undefined && (!look || !label(look.entryId) || !label(look.lookId) || (!codex && !gallery))) ||
      (!codex && !gallery && !/^upload:[\w-]+$/.test(id))) {
    throw new Error('Invalid image source. Replace or remove it.')
  }
  return { id, name, digest,
    ...(codex && { codex: { entryId: codex.entryId, owner: codex.owner, updatedAt: codex.updatedAt,
      ...(codex.slot && { slot: codex.slot }) } }),
    ...(gallery && { gallery: { createdAt: gallery.createdAt, ...(gallery.owner && { owner: gallery.owner }) } }),
    ...(look && { look: { entryId: look.entryId, lookId: look.lookId } }) }
}

export function referenceRecord(model: string, ref: ReferenceRecord): ReferenceRecord {
  const { fit, maxStrength } = requireNovelAiModel(model).reference
  if (!ref || ref.role !== 'character' || !ref.source || !Number.isFinite(ref.strength) ||
      ref.strength < 0 || ref.strength > maxStrength ||
      (fit === 'pad' ? ref.preferSameOutfit !== undefined || ref.fidelity === undefined ||
        !Number.isFinite(ref.fidelity) || ref.fidelity < 0 || ref.fidelity > 1
        : ref.fidelity !== undefined || typeof ref.preferSameOutfit !== 'boolean')) {
    throw new Error('Choose a Character Reference again for this model, or remove it.')
  }
  return { role: 'character', source: checkedSource(ref.source), strength: ref.strength,
    ...(fit === 'pad' ? { fidelity: ref.fidelity } : { preferSameOutfit: ref.preferSameOutfit }) }
}

export function checkedReference(model: string, ref: PreparedReference): PreparedReference {
  const record = referenceRecord(model, ref)
  const { data, digest, width, height } = ref
  if (!(data instanceof Blob) || data.type !== 'image/png' || !data.size || data.size > 20 * 1024 * 1024 ||
      !validDigest(digest) || !isReferenceSize(model, width, height)) {
    throw new Error('The prepared Character Reference is missing or invalid. Replace or remove it.')
  }
  return { ...record, data, digest, width, height }
}

// Approval and duplicate checks include both the identity and actual PNG
// digest. JSON.stringify alone would treat every Blob as an empty object.
export function referenceSignature(spec: ImageGenerationSpec) {
  const { data, ...reference } = checkedReference(spec.model, spec.novelaiReference!)
  return JSON.stringify([spec.model, spec.size.value, spec.prompt, spec.novelaiNegativePrompt || '',
    spec.novelaiCharacters, novelAiSampling(spec.model, spec.novelaiSampling), spec.imageSeed,
    reference, data.size])
}

export function referenceApproval(spec: ImageGenerationSpec) {
  return referenceDigest(new Blob([referenceSignature(spec)]))
}

export async function referenceParameters(model: string, ref: PreparedReference) {
  await verifyReferenceImage(model, ref)
  return {
    director_reference_images: [await pngBase64(ref.data)],
    director_reference_descriptions: [{
      caption: { base_caption: ref.preferSameOutfit ? 'character_mainoutfit' : 'character', char_captions: [] },
      legacy_uc: false,
    }],
    director_reference_information_extracted: [1],
    director_reference_strength_values: [ref.strength],
    director_reference_secondary_strength_values: [ref.fidelity === undefined ? 0 : 1 - ref.fidelity],
  }
}

export async function pngBase64(data: Blob) {
  const bytes = new Uint8Array(await data.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}
