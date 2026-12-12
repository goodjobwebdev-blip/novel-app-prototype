import { markdownLanguage } from '@codemirror/lang-markdown'
import { projectProse, protectedRanges, type SourceRange } from '../editor/document-projection.ts'

export type PlaceholderOccurrence = SourceRange & { description: string; raw: string }

export function validDescription(value: string) {
  return Boolean(value.trim()) && !/[\[\]\r\n]/.test(value) && !protectedRanges(value).length
}

export function placeholderMarkup(description: string) {
  if (!validDescription(description)) throw new Error('Use one line of text without square brackets or private blocks.')
  return '[[' + description.trim() + ']]'
}

export function validReplacement(text: string) {
  return Boolean(text.trim()) && !/[\r\n]|\[\[|\]\]/.test(text) && !protectedRanges(text).length
}

// Only scan Markdown syntax when it could obscure a marker. Ordinary prose and
// partial markers on the typing path don't require building a syntax tree.
function exclusions(source: string, hidden: SourceRange[]) {
  if (!/`|\]\(|\]\[|^ {0,3}~~~|^ {4}|\]:/m.test(source)) return hidden
  const ranges = hidden.slice()
  markdownLanguage.parser.parse(source).iterate({ enter(node) {
    if (['InlineCode', 'FencedCode', 'CodeBlock', 'LinkReference', 'URL'].includes(node.name)
      || (node.name === 'Link' && (node.node.getChild('URL') || node.node.getChild('LinkLabel')))) {
      ranges.push({ from: node.from, to: node.to })
      return false
    }
  } })
  return ranges.sort((a, b) => a.from - b.from)
}

/** Offsets address the original UTF-16 source, including private blocks and CRLF. */
export function findPlaceholders(source: string, hidden?: SourceRange[]): PlaceholderOccurrence[] {
  if (!source.includes('[[') || !source.includes(']]')) return []
  const blocked = exclusions(source, hidden ?? protectedRanges(source))
  const items: PlaceholderOccurrence[] = []
  let index = 0
  for (const match of source.matchAll(/(?<!\[)\[\[([^\[\]\r\n]+)\]\](?!\])/gu)) {
    const from = match.index, to = from + match[0].length
    const description = match[1].trim()
    if (!description) continue
    let start = from
    while (source[start - 1] === '\\') start--
    if ((from - start) % 2) continue
    while (blocked[index]?.to <= from) index++
    if (blocked[index]?.from < to) continue
    items.push({ from, to, description, raw: match[0] })
  }
  return items
}

/** Apply sorted, nonoverlapping ranges literally, without re-parsing replacements. */
export function replaceOccurrences(source: string, items: PlaceholderOccurrence[], replacement: string) {
  let result = '', cursor = 0
  for (const { from, to, raw } of items) {
    if (from < cursor || to <= from || to > source.length || source.slice(from, to) !== raw) {
      throw new Error('The scene changed. Open the placeholder again.')
    }
    result += source.slice(cursor, from) + replacement
    cursor = to
  }
  return result + source.slice(cursor)
}

/** Counts and speech omit markers. Generation keeps the normal prose projection. */
export function readingProse(source: string) {
  const projection = projectProse(source)
  const items = findPlaceholders(source, projection.ranges)
  if (!items.length) return projection.text
  let hidden = 0, index = 0
  return replaceOccurrences(projection.text, items.map(item => {
    while (projection.ranges[index]?.to <= item.from) {
      const range = projection.ranges[index++]
      hidden += range.to - range.from
    }
    return { ...item, from: item.from - hidden, to: item.to - hidden }
  }), ' ')
}

/** Get sentence context without exposing source-only material in the sheet. */
export function placeholderSentence(source: string, range: SourceRange) {
  const projection = projectProse(source)
  const from = projection.sourceToProse(range.from), to = projection.sourceToProse(range.to)
  // Segment with a stand-in so punctuation inside a description can't split it.
  const before = projection.text.slice(0, from).split(/\r?\n/).at(-1) ?? ''
  const after = projection.text.slice(to).split(/\r?\n/, 1)[0]
  if (typeof Intl.Segmenter !== 'function') return { before, after }
  const line = before + 'X' + after
  const sentence = new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(line).containing(before.length)
  return sentence
    ? { before: before.slice(sentence.index), after: line.slice(before.length + 1, sentence.index + sentence.segment.length).trimEnd() }
    : { before, after }
}
