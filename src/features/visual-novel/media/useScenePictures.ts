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
        const assets = new Map(priorRows?.flatMap(row => [row.asset, row.previous].map(asset => [asset?.id, asset] as const)))
        function stable(asset: ScenePicture['asset']) {
          const prior = assets.get(asset?.id)
          return prior && prior.createdAt === asset?.createdAt ? prior : asset
        }
        return { read, rows: rows.map(row => ({ ...row, asset: stable(row.asset), previous: stable(row.previous) })) }
      }),
      error: () => setResult({ read, failed: true }),
    })
    return () => sub.unsubscribe()
  }, [read])
  return result?.read === read ? result : undefined
}
