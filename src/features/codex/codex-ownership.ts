import { useEffect, useState } from 'react'
import { getOwner, getWorld, listBooks, type BookEntity, type CodexEntryEntity } from '../../data/persistence'

export function linkedBookCount(count: number) {
  return count === 0 ? 'No linked Books' : `${count} linked Book${count === 1 ? '' : 's'}`
}

// A Book supplies its own Notes even when the article belongs to its World.
export async function codexOwners(workspaceId: string) {
  const workspace = await getOwner(workspaceId)
  if (!workspace) throw new Error('This workspace is unavailable.')
  const world = workspace.type === 'world' ? workspace : workspace.worldId ? await getWorld(workspace.worldId) : undefined
  return { workspace, world }
}

export type WorldSharing = { title: string; books: BookEntity[] }

async function readWorldSharing(id: string): Promise<WorldSharing> {
  // The worldId index also contains article bodies and Chats. Read only Book records.
  const [world, books] = await Promise.all([getWorld(id), listBooks()])
  if (!world) throw new Error('This World is unavailable.')
  return { title: world.title, books: books.filter(book => book.worldId === id).sort((a, b) => a.title.localeCompare(b.title)) }
}

export function useWorldSharing(worldId?: string) {
  const [state, setState] = useState<{ id: string; sharing: WorldSharing | null }>()
  useEffect(() => {
    if (!worldId) return
    let request = 0
    const load = () => {
      const version = ++request
      void readWorldSharing(worldId).then(sharing => {
        if (request === version) setState({ id: worldId, sharing })
      }).catch(() => {
        if (request === version) setState({ id: worldId, sharing: null })
      })
    }
    load()
    window.addEventListener('arc-worlds-changed', load)
    window.addEventListener('focus', load)
    return () => {
      request++
      window.removeEventListener('arc-worlds-changed', load)
      window.removeEventListener('focus', load)
    }
  }, [worldId])
  return state?.id === worldId ? state?.sharing : undefined
}

export async function worldArticleConfirmation(action: 'Archive' | 'Delete', entry: CodexEntryEntity) {
  if (!entry.worldId) throw new Error('This article has no World owner.')
  const { title, books } = await readWorldSharing(entry.worldId)
  const effect = books.length ? ` This ${action === 'Archive' ? 'archives' : 'removes'} the shared article for ${linkedBookCount(books.length)}.` : ''
  return action === 'Archive'
    ? `Archive “${entry.title}” in World “${title}”?${effect} It will be read-only and excluded from AI context, Chat discovery and normal Codex search until restored.`
    : `Delete “${entry.title}” from World “${title}”?${effect} Dependencies referring to this article will be removed. This cannot be undone.`
}
