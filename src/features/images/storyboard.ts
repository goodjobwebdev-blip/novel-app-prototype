import { orderedBookOutline, sceneDisplayTitle } from '../../data/outline-order.ts'
import type { ArcEntity } from '../../data/persistence'
import { readDrafts } from '../scene-drafts/drafts.ts'
import type { GalleryImage } from './image-generation-types'
import type { SceneLink, SceneTarget } from './media-catalog'

export type BoardDraft = { id: string; name: string; main: boolean; art: GalleryImage[] }
export type BoardScene = { id: string; title: string; drafts: BoardDraft[]; primary?: GalleryImage; alternateCount: number }
type Chapter = { id: string; title: string; scenes: BoardScene[] }
const key = ({ sceneId, draftId }: SceneTarget) => JSON.stringify([sceneId, draftId])

// Draft IDs (notably "original") are only unique inside their scene.
// Store no text, titles, chapter positions or copies of the artwork in links.
export function storyboard(bookId: string, entities: ArcEntity[], assets: GalleryImage[], links: SceneLink[] = []) {
  const available = new Map(assets.filter(asset => asset.kept && asset.bookId === bookId).map(asset => [asset.id, asset]))
  const art = new Map<string, GalleryImage[]>()
  for (const link of links) {
    const asset = available.get(link.assetId)
    if (!asset) continue
    const id = key(link)
    const group = art.get(id) ?? []
    if (link.primary) group.unshift(asset)
    else group.push(asset)
    art.set(id, group)
  }

  const chapters = new Map<string, Chapter>()
  let total = 0, illustrated = 0
  for (const item of orderedBookOutline(bookId, entities)) {
    if (item.type === 'chapter') chapters.set(item.id, { id: item.id, title: item.title, scenes: [] })
    if (item.type !== 'scene') continue
    const drafts = (readDrafts(item) ?? []).filter(row => row.format !== 'visualNovel')
      .map(({ id, name, main }) => ({ id, name, main, art: art.get(key({ sceneId: item.id, draftId: id })) ?? [] }))
    if (!drafts.length) continue
    const chapter = chapters.get(item.parentId)
    if (!chapter) continue
    // A playable main draft can coexist with manuscript alternatives. Keep
    // those reachable without counting a playable scene as a gap in coverage.
    const main = drafts.find(row => row.main)
    const primary = main?.art[0]
    const alternateCount = drafts.reduce((n, row) => row.main ? n : n + row.art.length, 0)
    if (main) total++
    if (primary) illustrated++
    chapter.scenes.push({ id: item.id, title: sceneDisplayTitle(item), drafts, primary, alternateCount })
  }
  return { chapters: [...chapters.values()].filter(row => row.scenes.length), total, illustrated }
}

export function missingArtwork(scene: BoardScene) {
  return scene.drafts[0].main && !scene.primary
}
