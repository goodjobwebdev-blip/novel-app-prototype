import type { PlayState, SceneResult, ShotBinding, TurnRecord } from '../features/interactive-story/types.ts'
import type { MemoryFrame } from '../features/visual-novel/live/memory.ts'
import type { Opening } from './visual-novel-read.ts'

// Book archive v5. Draft descriptors live on their scenes, including untouched
// drafts with no state row. Image bytes use the existing binary gallery section.
export type VisualNovelArchive = {
  states: PlayState[]
  turns: TurnRecord[]
  frames: (Opening | MemoryFrame)[]
  shots: ShotBinding[]
  results: SceneResult[]
}
