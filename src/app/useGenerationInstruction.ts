import { useState, type SetStateAction } from 'react'
import type { EditableEntity, StructuralEntity } from '../data/persistence'
import { sceneDrafts, type SceneDraft } from '../features/scene-drafts/drafts'
import type { WorkspaceOwner } from './workspace-owner'

type Instruction = { workspaceId: string; documentId: string; draftId?: string; text: string }

export function generationInstructionKey(owner: WorkspaceOwner | null, document: EditableEntity | null, draft?: SceneDraft) {
  if (!owner || (document?.type !== 'scene' && document?.type !== 'codexEntry')) return
  if (document.type === 'scene' && (!draft || draft.format === 'visualNovel')) return
  // A shared article can be opened from several Books. Creation times also
  // distinguish replacements that reuse an imported Book or document ID.
  return JSON.stringify([owner.id, owner.createdAt, document.type, document.id, document.createdAt, draft?.id])
}

// Read the active field directly on render, including when returning from Ask
// Chat. A delayed edit stays bound to its source and never touches the manuscript.
export function useGenerationInstruction(owner: WorkspaceOwner | null, document: EditableEntity | null, draft?: SceneDraft) {
  const [instructions, setInstructions] = useState(() => new Map<string, Instruction>())
  const key = generationInstructionKey(owner, document, draft)

  function setInstruction(update: SetStateAction<string>) {
    if (!key || !owner || !document) return
    setInstructions(previous => {
      const current = previous.get(key)?.text ?? ''
      const text = typeof update === 'function' ? update(current) : update
      if (text === current) return previous
      const next = new Map(previous)
      if (text) next.set(key, { workspaceId: owner.id, documentId: document.id, draftId: draft?.id, text })
      else next.delete(key)
      return next
    })
  }

  function forgetDeleted(ids: string[]) {
    const deleted = new Set(ids)
    setInstructions(previous => new Map([...previous].filter(([, item]) =>
      !deleted.has(item.workspaceId) && !deleted.has(item.documentId))))
  }

  function pruneDrafts(scene: StructuralEntity) {
    const remaining = new Set(sceneDrafts(scene).map(draft => draft.id))
    setInstructions(previous => new Map([...previous].filter(([, item]) =>
      item.workspaceId !== scene.bookId || item.documentId !== scene.id || !item.draftId || remaining.has(item.draftId))))
  }

  return { key, instruction: key ? instructions.get(key)?.text ?? '' : '', setInstruction, forgetDeleted, pruneDrafts }
}
