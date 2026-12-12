import { protectedRanges, type SourceRange } from '../editor/document-projection.ts'
import { countWords } from '../editor/writing-session.ts'

type PassageSource = {
  bookId: string
  sceneId: string
  draftId?: string
  chapterTitle: string
  sceneTitle: string
  scrollTop: number
}

export type DiscussionPassage = PassageSource & SourceRange & { text: string; wordCount: number }

// Project the whole scene first. A selection can start or end inside a private block,
// where a parser reading just the selected substring would miss its opening marker.
function visibleRanges(source: string, { from, to }: SourceRange): SourceRange[] {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || from >= to || to > source.length) return []
  const visible: SourceRange[] = []
  let start = from
  for (const range of protectedRanges(source)) {
    if (range.from >= to) break
    if (start < range.from) visible.push({ from: start, to: range.from })
    start = Math.max(start, range.to)
  }
  if (start < to) visible.push({ from: start, to })
  return visible
}

function quotation(source: string, ranges: SourceRange[]) {
  return ranges.map(range => source.slice(range.from, range.to)).join('')
}

export function captureDiscussionPassage(origin: PassageSource, selection: SourceRange & { document: string }): DiscussionPassage | undefined {
  const { document, from, to } = selection
  const text = quotation(document, visibleRanges(document, selection))
  if (!text.trim()) return
  // Only projected prose goes into a draft or message. Never spread a selection snapshot.
  return { ...origin, from, to, text, wordCount: countWords(text) }
}

export function locateDiscussionPassage(source: string, passage: DiscussionPassage): SourceRange[] {
  // Offsets are CodeMirror positions. Do not jump to a different occurrence when
  // the original has changed, even if the same text can still be found elsewhere.
  const document = source.replace(/\r\n?/g, '\n')
  const ranges = visibleRanges(document, passage)
  return quotation(document, ranges) === passage.text ? ranges : []
}
