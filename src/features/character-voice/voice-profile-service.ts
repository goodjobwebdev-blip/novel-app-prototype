import { database, type BookEntity, type CodexEntryEntity, type WorldEntity } from '../../data/persistence'
import { isPlannerCharacter } from '../book-plan/plan-character'
import { entityAvailableInOwner } from '../worlds/world-service'
import { readVoiceProfile, type VoiceProfile } from './voice-profile'

/** Change only the voice metadata, retaining concurrent edits to the article and timeline. */
export async function saveVoiceProfile(ownerId: string, before: CodexEntryEntity, draft: VoiceProfile) {
  const profile = readVoiceProfile(draft)
  const db = await database()
  const entities = db.table('entities')
  const saved = await db.transaction('rw', entities, async () => {
    const owner = await entities.get(ownerId) as BookEntity | WorldEntity | undefined
    const current = await entities.get(before.id) as CodexEntryEntity | undefined
    if (!owner || !['book', 'world'].includes(owner.type) || current?.type !== 'codexEntry' ||
      current.bookId !== before.bookId || current.worldId !== before.worldId ||
      !entityAvailableInOwner(current, owner) || !isPlannerCharacter(current)) {
      throw new Error('This character is no longer available in this workspace.')
    }
    if (JSON.stringify(readVoiceProfile(current.voiceProfile)) !== JSON.stringify(readVoiceProfile(before.voiceProfile))) {
      throw new Error('The saved voice changed. Discard your draft to load the latest version.')
    }
    const updatedAt = Math.max(Date.now(), current.updatedAt + 1)
    const next = {
      ...current, updatedAt, sourceRevision: current.sourceRevision ?? current.updatedAt,
      voiceProfile: Object.keys(profile).length ? profile : undefined,
    }
    await entities.put(next)
    await entities.update(current.bookId, { updatedAt })
    return next
  })
  // Match checkpoint changes so the open timeline and automatic sync also
  // observe metadata-only edits, including canonical World characters.
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('arc-entity-changed', { detail: { bookId: ownerId, entityId: saved.id, worldId: saved.worldId } }))
    if (saved.worldId) window.dispatchEvent(new Event('arc-worlds-changed'))
  }
  return saved
}
