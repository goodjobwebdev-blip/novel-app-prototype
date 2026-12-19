import { liveQuery, type Dexie } from 'dexie'
import { useLayoutEffect, useRef, useState } from 'react'
import { database, isCodexEntryArchived, type BookEntity, type CodexEntryEntity } from '../../data/persistence'
import { entityAvailableInBook } from '../worlds/world-service'

export type Destination = { title: string; archived: boolean } | null
type Links = Map<string, Destination>

// Read the owner's current permissions and the saved IDs in one snapshot.
// Never infer a link from a name or from a legacy scene result.
export async function readDiscoveryLinks(bookId: string, ids: string[]): Promise<Links> {
  const db: Dexie = await database()
  const [book, ...rows] = await db.table<BookEntity | CodexEntryEntity>('entities').bulkGet([bookId, ...ids])
  const links: Links = new Map()
  for (const [index, id] of ids.entries()) {
    const row = rows[index]
    links.set(id, book?.type === 'book' && row?.type === 'codexEntry' && !row.hiddenInBook && entityAvailableInBook(row, book)
      ? { title: row.title, archived: isCodexEntryArchived(row) } : null)
  }
  return links
}

export function useDiscoveryLinks(
  bookId: string, discoveries: { entryId?: string }[], disabled: boolean, onOpen: (id: string) => void,
) {
  const [snapshot, setSnapshot] = useState<{ bookId: string; links: Links }>()
  const pending = useRef<symbol | null>(null)

  useLayoutEffect(() => {
    const ids = discoveries.flatMap(item => item.entryId ? [item.entryId] : [])
    if (!ids.length) return
    // Dexie tracks reads after database() resolves only inside an async query.
    const subscription = liveQuery(async () => await readDiscoveryLinks(bookId, ids)).subscribe({
      next: links => setSnapshot({ bookId, links }),
      error: () => setSnapshot({ bookId, links: new Map(ids.map(id => [id, null])) }),
    })
    return () => subscription.unsubscribe()
  }, [bookId, discoveries])

  useLayoutEffect(() => () => { pending.current = null }, [bookId, discoveries, disabled])

  async function open(id: string) {
    if (disabled || pending.current) return
    const request = Symbol()
    pending.current = request
    // A deletion or permission change can beat the live query notification.
    // Recheck before closing the controls or switching away from the player.
    const links = await readDiscoveryLinks(bookId, [id]).catch(() => null)
    if (pending.current !== request) return
    pending.current = null
    if (links?.get(id)) onOpen(id)
    else setSnapshot(previous => previous && { bookId, links: new Map(previous.links).set(id, null) })
  }

  return { links: snapshot?.bookId === bookId ? snapshot.links : undefined, open }
}
