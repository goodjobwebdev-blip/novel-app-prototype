import type Dexie from 'dexie'
import { novelAiRequest, novelAiError } from '../../shared/ai/novelai.ts'
import { imageConnectionFingerprint } from './image-connection'
import { resolveImageKey } from './image-settings'
import { checkStorageHeadroom, prepareIllustrationPixels } from './illustration-image'
import { checkReferenceSource } from './novelai-artwork'
import { referenceDigest } from './novelai-reference'
import { maySpendAnlas, NOVELAI_USAGE_CHANGED } from './novelai-usage'
import { base64Bytes, cachedVibe, checkedVibe, vibeKey, type VibeDraft } from './novelai-vibe'

export async function verifyVibeSource(db: Dexie, bookId: string | undefined, vibe: VibeDraft) {
  if (bookId && (await db.table('entities').get(bookId))?.type !== 'book') throw new Error('This Book is no longer available.')
  if (vibe.source.gallery) {
    await db.transaction('r', ['entities', 'meta', 'galleryImages', 'illustrations', 'visualReferences'],
      () => checkReferenceSource(db, bookId, vibe.source, undefined, 'vibe'))
  }
  if (!(vibe.data instanceof Blob) || await referenceDigest(vibe.data) !== vibe.source.digest) {
    throw new Error('The Vibe image changed. Replace or remove it.')
  }
}

// A click authorizes just this snapshot. Never wait behind another charge
// and then retry it if that tab failed to persist its response.
export async function encodeVibe(db: Dexie, bookId: string | undefined, model: string, draft: VibeDraft,
  fingerprint: string, current: () => boolean, fetcher = fetch) {
  const vibe = { ...checkedVibe(model, draft), data: draft.data }
  const key = vibeKey(model, vibe, fingerprint)
  if (!navigator.locks) throw new Error('Encoding needs browser support for cross-tab locks.')
  await navigator.locks.request(key, { ifAvailable: true }, async lock => {
    if (!lock) throw new Error('Another tab is encoding this Vibe.')
    if (await cachedVibe(db, key)) return
    const token = resolveImageKey('novelai')
    if (!token || await imageConnectionFingerprint('novelai', token) !== fingerprint || !maySpendAnlas(fingerprint)) {
      throw new Error('Check the connection and Anlas protection.')
    }
    await checkStorageHeadroom(1_000_000)
    const pixels = await prepareIllustrationPixels(vibe.data)
    const init = novelAiRequest(token, 'application/binary', {
      model, image: await base64Bytes(pixels.image), information_extracted: vibe.extraction,
    })
    await verifyVibeSource(db, bookId, vibe)
    if (!current() || token !== resolveImageKey('novelai') || !maySpendAnlas(fingerprint)) {
      throw new Error('Settings changed. Review this Vibe again.')
    }
    try {
      const result = await fetcher('https://image.novelai.net/ai/encode-vibe', init)
      if (!result.ok) throw novelAiError(result.status, 'image')
      const value = await result.blob()
      if (!value.size || !/^application\/(binary|octet-stream)(;|$)/i.test(value.type)) {
        throw new Error('NovelAI returned no usable encoding.')
      }
      await db.table('meta').put({ key, value })
    } catch (error) {
      throw new Error((error instanceof Error ? error.message : 'Encoding failed.') + ' Check usage before trying again.')
    } finally {
      if (typeof window !== 'undefined') window.dispatchEvent(new (window.Event ?? Event)(NOVELAI_USAGE_CHANGED))
    }
  })
}
