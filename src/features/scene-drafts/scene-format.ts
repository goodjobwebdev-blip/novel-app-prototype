import type { DraftMetadata } from './drafts.ts'

export function isPlayableMain(scene: { type: string; sceneDrafts?: unknown }) {
  return scene.type === 'scene' && (scene.sceneDrafts as DraftMetadata | undefined)?.main?.format === 'visualNovel'
}
