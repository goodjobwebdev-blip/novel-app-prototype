import type Dexie from 'dexie'
import type { ArcEntity } from './persistence.ts'
import type { DraftKey } from '../features/interactive-story/types.ts'
import type { DraftMetadata } from '../features/scene-drafts/drafts.ts'

const key = '[bookId+sceneId+draftId]'
const indexes = key + ',bookId,sceneId'

export const playSchema = {
  vnStates: indexes,
  vnFrames: 'id,' + indexes,
  vnTurns: 'id,' + indexes,
  vnResults: '[bookId+sceneId+draftId+headTurnId],' + indexes,
  vnShots: '[bookId+sceneId+draftId+turnId+elementIndex+requestId],' + indexes,
}

export function playTables(db: Dexie) {
  return Object.keys(playSchema).map(name => db.table(name))
}

// Call inside the same transaction that removes the descriptor. Only the
// bindings belong to this draft. Assets may be referenced by other drafts.
export async function clearPlayDraft(db: Dexie, draft: DraftKey) {
  const identity = [draft.bookId, draft.sceneId, draft.draftId]
  for (const table of playTables(db)) await table.where(key).equals(identity).delete()
}

export async function clearPlayOwners(db: Dexie, root: ArcEntity | undefined, ids: string[]) {
  for (const table of playTables(db)) {
    if (root?.type === 'book') await table.where('bookId').equals(root.id).delete()
    else await table.where('sceneId').anyOf(ids).delete()
  }
}

// Applies to local backups and the second snapshot taken under the sync
// replacement lock. Even an unplayed alternate would lose its setup on copy.
export function assertTransferSupported(entities: readonly ArcEntity[]) {
  for (const entity of entities) {
    if (entity.type !== 'scene') continue
    const drafts = entity.sceneDrafts as DraftMetadata | undefined
    if (drafts?.main?.format === 'visualNovel'
      || (Array.isArray(drafts?.alternatives) && drafts.alternatives.some(item => item?.format === 'visualNovel'))) {
      throw new Error('Book backup, import and sync cannot preserve Visual Novel drafts yet. Nothing was transferred.')
    }
  }
}
