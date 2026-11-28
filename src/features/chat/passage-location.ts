import { protectedRanges, type SourceRange } from '../editor/document-projection'
import type { PassageCitation } from './chat-passages'

export type EditorPassage = { from: number; to: number; quote: string }
export type CitedSourcePassage = Pick<PassageCitation, 'from' | 'to' | 'quote' | 'requireUniqueMatch'>

export function locateCitedSourceRange(source: string, citation: CitedSourcePassage, excluded?: SourceRange[]): SourceRange | 'invalid' | 'missing' | 'ambiguous' {
  const { from, to, quote } = citation
  if (!quote.trim() || !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to !== from + quote.length) return 'invalid'
  const hidden = excluded ?? protectedRanges(source)
  let start = from
  if (citation.requireUniqueMatch || source.slice(from, to) !== quote || hidden.some(range => range.from < to && range.to > from)) {
    // Search each visible span independently so hidden text cannot be selected or bridge two matches.
    let cursor = 0
    start = -1
    for (const range of [...hidden, { from: source.length, to: source.length }]) {
      const visible = source.slice(cursor, range.from)
      const offset = visible.indexOf(quote)
      if (offset >= 0) {
        if (start >= 0 || visible.indexOf(quote, offset + 1) >= 0) return 'ambiguous'
        start = cursor + offset
      }
      cursor = range.to
    }
    if (start < 0) return 'missing'
  }

  return { from: start, to: start + quote.length }
}

export function locateCitedPassage(source: string, citation: PassageCitation): EditorPassage | 'missing' | 'ambiguous' {
  const range = locateCitedSourceRange(source, citation)
  if (range === 'invalid') return 'missing'
  if (typeof range === 'string') return range
  // Persisted citations address raw Markdown. CodeMirror represents CRLF and CR with one LF.
  const editorStart = source.slice(0, range.from).replace(/\r\n?/g, '\n').length
  const editorQuote = citation.quote.replace(/\r\n?/g, '\n')
  return { from: editorStart, to: editorStart + editorQuote.length, quote: editorQuote }
}
