import { liveQuery } from 'dexie'
import { useEffect, useMemo, useState } from 'react'
import type { StructuralEntity } from '../../data/persistence'
import { isPlayableMain, playableNeedsReview, playableSpokenText, playableStatus, projectBookScenes } from '../scene-drafts/scene-reader'
import { countLiteralWords } from './writing-session'

type Count = number | 'unfinished' | 'unavailable' | 'needs review'
type Counts = ReadonlyMap<string, Count>
const empty: Counts = new Map()

export async function playableWordCounts(scenes: StructuralEntity[]): Promise<Counts> {
  const rows = await projectBookScenes(scenes.filter(isPlayableMain))
  return new Map<string, Count>(rows.map(row => {
    if (playableNeedsReview(row)) return [row.id, 'needs review'] as const
    const status = playableStatus(row)
    return [row.id, status === 'ready' ? countLiteralWords(playableSpokenText(row)) : status ?? 'unavailable'] as const
  }))
}

/** A new selected turn or result can change the total without updating the outline row. */
export function usePlayableCounts(outline: StructuralEntity[]): Counts {
  const scenes = useMemo(() => outline.filter(isPlayableMain), [outline])
  const [snapshot, setSnapshot] = useState<{ scenes: StructuralEntity[]; counts: Counts }>()
  useEffect(() => {
    if (!scenes.length) return
    const subscription = liveQuery(async () => await playableWordCounts(scenes)).subscribe({
      next: counts => setSnapshot({ scenes, counts }),
      error: () => setSnapshot({ scenes, counts: new Map(scenes.map(scene => [scene.id, 'unavailable'] as const)) }),
    })
    return () => subscription.unsubscribe()
  }, [scenes])
  return snapshot?.scenes === scenes ? snapshot.counts : empty
}
