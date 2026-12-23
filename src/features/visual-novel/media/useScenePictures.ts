import { liveQuery } from 'dexie'
import { useEffect, useState } from 'react'
import type { ScenePicture } from './gallery'

export type ReadPictures = () => Promise<ScenePicture[]>

// Only open dialogs subscribe. Both use the gallery's active-path and cursor checks.
export function useScenePictures(read?: ReadPictures) {
  const [result, setResult] = useState<{ read: ReadPictures; rows?: ScenePicture[]; failed?: boolean }>()
  useEffect(() => {
    if (!read) return
    // Dexie needs an async querier to track reads after awaiting the database.
    const sub = liveQuery(async () => await read()).subscribe({
      next: rows => setResult(previous => {
        // Keep object URLs stable across job updates with unchanged image bytes.
        const priorRows = previous?.read === read ? previous.rows : undefined
        const assets = new Map(priorRows?.map(row => [row.asset?.id, row.asset]))
        return { read, rows: rows.map(row => {
          const prior = assets.get(row.asset?.id)
          return prior && prior.createdAt === row.asset?.createdAt ? { ...row, asset: prior } : row
        }) }
      }),
      error: () => setResult({ read, failed: true }),
    })
    return () => sub.unsubscribe()
  }, [read])
  return result?.read === read ? result : undefined
}
