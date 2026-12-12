import { createNote, database } from '../../data/persistence'

export async function saveVoiceMemo(bookId: string, transcript: string, isCurrent: () => boolean) {
  const text = transcript.trim()
  if (!text) throw new Error('No speech was transcribed.')
  const opening = text.split(/\s+/, 6).join(' ')
  const title = Array.from(opening).slice(0, 60).join('').trimEnd()
  const db = await database()
  // Keep the ownership check and the ordinary Note write under the same lock.
  return db.transaction('rw', db.table('entities'), async () => {
    const owner = await db.table('entities').get(bookId)
    if (owner?.type !== 'book' || !isCurrent()) throw new Error('The original book is no longer available.')
    const note = await createNote(bookId, title, text)
    if (!isCurrent()) throw new Error('The original book is no longer available.')
    return note
  })
}
