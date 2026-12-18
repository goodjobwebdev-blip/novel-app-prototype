import { orderedBookOutline, sceneDisplayTitle } from '../../data/outline-order'
import { database, type ArcEntity, type StructuralEntity } from '../../data/persistence'
import { protectedRanges, type SourceRange } from '../editor/document-projection'
import { isPlayableMain, projectBookScenes } from '../scene-drafts/scene-reader'
import type { ChatToolCall, ChatToolDefinition } from './chat-api'

export type PassageCitation = SourceRange & {
  bookId: string
  sceneId: string
  sceneTitle: string
  quote: string
  /** A portable copy could not confirm the original location. Only a unique visible match can recover it. */
  requireUniqueMatch?: boolean
}

type TranscriptExcerpt = Pick<PassageCitation, 'bookId' | 'sceneId' | 'sceneTitle' | 'quote'> & { format: 'visualNovel' }

const MAX_QUERY = 256
const MAX_QUOTE = 640
const MAX_PAGE = 20

export const passageSearchTools: ChatToolDefinition[] = [{
  type: 'function',
  function: {
    name: 'search_passages',
    description: 'Find exact words or phrases in this book’s prose and public playable transcripts, ignoring case. Results follow manuscript order with one excerpt per matching paragraph. Use before_current_scene for earlier descriptions and continuity checks. Try specific words, names, or phrase variants for broader questions. Cite prose with a Markdown link using the exact href returned for that result, e.g. [Scene title](href). Transcript excerpts have no editor link. Cite them by scene title. Follow next_offset for more passages.',
    parameters: {
      type: 'object', required: ['query'], additionalProperties: false,
      properties: {
        query: { type: 'string', minLength: 1, maxLength: MAX_QUERY, description: 'A literal word or phrase in the manuscript’s language.' },
        before_current_scene: { type: 'boolean', description: 'Search only scenes strictly earlier than the current writing scene.' },
        offset: { type: 'integer', minimum: 0, description: 'Use next_offset from the previous page.' },
        limit: { type: 'integer', minimum: 1, maximum: MAX_PAGE },
      },
    },
  },
}]

function passageArguments(call: ChatToolCall) {
  const args = JSON.parse(call.function.arguments)
  const query = typeof args?.query === 'string' ? args.query.trim() : ''
  if (!query || query.length > MAX_QUERY) throw new Error(`Provide a search phrase of 1–${MAX_QUERY} characters.`)
  const { offset = 0, limit = 8, before_current_scene = false } = args
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE) {
    throw new Error(`offset must be a nonnegative integer and limit must be 1–${MAX_PAGE}.`)
  }
  if (typeof before_current_scene !== 'boolean') throw new Error('before_current_scene must be a boolean.')
  return { query, offset, limit, earlierOnly: before_current_scene }
}

async function manuscriptScenes(bookId: string) {
  const db = await database()
  const entities = db.table('entities')
  const outline: StructuralEntity[] = await db.transaction('r', entities, async () => {
    if ((await entities.get(bookId))?.type !== 'book') throw new Error('The book is no longer available.')
    return entities.where('bookId').equals(bookId).filter((entity: ArcEntity) =>
      !entity.hiddenInBook && (entity.type === 'scene' || entity.type === 'chapter' || entity.type === 'act'),
    ).toArray()
  })
  return orderedBookOutline(bookId, outline).filter(item => item.type === 'scene')
}

function excerptRange(source: string, from: number, to: number, pattern: RegExp): SourceRange | undefined {
  const match = pattern.exec(source.slice(from, to))
  if (!match) return
  // Center a long excerpt on the actual match in the original UTF-16 source.
  const padding = Math.floor((MAX_QUOTE - match[0].length) / 2)
  let start = from + Math.max(0, Math.min(match.index - padding, to - from - MAX_QUOTE))
  let end = Math.min(to, start + MAX_QUOTE)
  if (start > from && /[\uDC00-\uDFFF]/.test(source[start])) start++
  if (end < to && /[\uD800-\uDBFF]/.test(source[end - 1])) end--
  const excerpt = source.slice(start, end)
  return { from: start + excerpt.length - excerpt.trimStart().length, to: start + excerpt.trimEnd().length }
}

function* matchingParagraphs(source: string, pattern: RegExp, literal: boolean): Generator<SourceRange> {
  if (!pattern.test(source)) return
  const blocked = literal ? [] : protectedRanges(source)
  let firstBlock = 0
  // A soft line break belongs to the paragraph. Blank lines separate paragraphs.
  for (const paragraph of source.matchAll(/[^\r\n]+(?:(?:\r\n|\n|\r)(?![ \t]*(?:[\r\n]|$))[^\r\n]+)*/g)) {
    let from = paragraph.index
    const end = from + paragraph[0].length
    while (firstBlock < blocked.length && blocked[firstBlock].to <= from) firstBlock++
    for (let i = firstBlock; from < end; i++) {
      const block = blocked[i]
      const to = Math.min(end, block?.from ?? end)
      if (from < to) {
        const hit = excerptRange(source, from, to, pattern)
        if (hit) { yield hit; break }
      }
      if (!block || block.to >= end) break
      from = block.to
    }
  }
}

export async function executePassageSearch(bookId: string, call: ChatToolCall, currentSceneId?: string): Promise<{ content: string }> {
  try {
    const { query, offset, limit, earlierOnly } = passageArguments(call)
    const scenes = await manuscriptScenes(bookId)
    const end = earlierOnly ? scenes.findIndex(scene => scene.id === currentSceneId) : scenes.length
    if (end < 0) throw new Error('An earlier-passage search requires a current scene in this book.')
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu')
    const citations: (PassageCitation | TranscriptExcerpt)[] = []
    let total = 0
    for (const scene of await projectBookScenes(scenes.slice(0, end))) {
      const playable = isPlayableMain(scene)
      const source = scene.content ?? ''
      for (const range of matchingParagraphs(source, pattern, playable)) {
        if (total >= offset && citations.length < limit) {
          const excerpt = { bookId, sceneId: scene.id, sceneTitle: playable ? scene.title : sceneDisplayTitle(scene), quote: source.slice(range.from, range.to) }
          citations.push(playable ? { ...excerpt, format: 'visualNovel' } : { ...excerpt, ...range })
        }
        total++
      }
    }
    const results = citations.map((citation, index) => 'from' in citation
      ? { ...citation, href: `arc-passage:${encodeURIComponent(call.id)}:${index + 1}` } : citation)
    const next = offset + results.length
    return { content: JSON.stringify({ ok: true, results, total, offset, next_offset: next < total ? next : null }) }
  } catch (error) {
    return { content: JSON.stringify({ ok: false, error: error instanceof Error ? error.message : 'Passage search failed.' }) }
  }
}
