import { liveQuery, type Dexie } from 'dexie'
import { useEffect, useMemo, useState } from 'react'
import { database, type ArcEntity, type CodexEntryEntity } from '../../data/persistence'
import { projectBookLore } from '../scene-drafts/continuity'
import { isPlayableMain } from '../scene-drafts/scene-format'
import { visibleTimelineOutline } from './codex-timeline'

const empty = { entries: [] as CodexEntryEntity[], titles: new Map<string, string>() }

async function readDiscoveries(bookId: string, currentSceneId?: string) {
  const db: Dexie = await database()
  const rows = await db.table<ArcEntity>('entities').where('bookId').equals(bookId)
    .filter(row => ['act', 'chapter', 'scene'].includes(row.type) || row.settingsType === 'context-book').toArray()
  const { outline, limited, missing } = visibleTimelineOutline(bookId, rows, { currentSceneId, asOf: !!currentSceneId })
  if (missing) return empty

  // A protected Book caps the cutoff even when another tab moved the active
  // scene. Use the last visible scene as the exclusive boundary.
  const cutoff = limited ? outline.at(-1)?.id : undefined
  const titles = new Map(outline.filter(row => row.id !== cutoff && isPlayableMain(row)).map(scene => [scene.id, scene.title]))
  if (!titles.size) return empty
  const projected = await projectBookLore([], bookId, cutoff)
  const entries = projected.filter((row): row is CodexEntryEntity => {
    const source = (row as CodexEntryEntity).vnDiscovery
    return row.type === 'codexEntry' && row.bookId === bookId && !!source && titles.has(source.sceneId)
  })
  return { entries, titles }
}

/** Only the search results consume these rows. There is no editable article. */
export function useCodexDiscoveries(bookId: string | undefined, currentSceneId?: string) {
  const scope = useMemo(() => ({ bookId, currentSceneId }), [bookId, currentSceneId])
  const [snapshot, setSnapshot] = useState<{ scope: typeof scope; data: typeof empty }>()
  useEffect(() => {
    if (!bookId) return
    const sub = liveQuery(async () => await readDiscoveries(bookId, currentSceneId)).subscribe({
      next: data => setSnapshot({ scope, data }),
      error: () => setSnapshot({ scope, data: empty }),
    })
    return () => sub.unsubscribe()
  }, [scope, bookId, currentSceneId])
  return snapshot?.scope === scope ? snapshot.data : empty
}
