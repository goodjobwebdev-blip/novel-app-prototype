import type { StructuralEntity } from '../../data/persistence'

type EventNote = { entryId: string; checkpointId?: string; text: string }

// The owning scene supplies the book and scene identity. A checkpoint and
// an appearance in that same scene can each have their own note.
export function isEventNotes(value: unknown): value is EventNote[] {
  if (!Array.isArray(value)) return false
  const keys = new Set<string>()
  for (const note of value) {
    if (typeof note?.entryId !== 'string' || !note.entryId.trim() || typeof note.text !== 'string') return false
    if (note.checkpointId !== undefined && (typeof note.checkpointId !== 'string' || !note.checkpointId.trim())) return false
    const key = JSON.stringify([note.entryId, note.checkpointId])
    if (keys.has(key)) return false
    keys.add(key)
  }
  return true
}

export function readEventNote(scene: StructuralEntity, entryId: string, checkpointId?: string): string {
  const notes = scene.characterEventNotes
  if (scene.type !== 'scene' || !isEventNotes(notes)) return ''
  return notes.find(note => note.entryId === entryId && note.checkpointId === checkpointId)?.text ?? ''
}
