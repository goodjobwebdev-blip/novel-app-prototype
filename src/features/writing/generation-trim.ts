export type GenerationTrim = 'off' | 'sentence' | 'paragraph'

// Only inspect the model's own text. An inline continuation may finish a
// sentence that began in the manuscript, even with just a punctuation mark.
function lastSentenceEnd(text: string) {
  let end = 0
  for (const match of text.matchAll(/[\p{Sentence_Terminal}…]+["'\p{Pf}\p{Pe}*_~]*/gu)) {
    const next = match.index + match[0].length
    // Ignore internal periods in numbers, URLs and abbreviations. CJK prose
    // commonly starts the next sentence without a separating space.
    if (next < text.length && !/\s/u.test(text[next]) && !/[。！？]/u.test(match[0])) continue
    if (match[0] === '.' && /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|e\.g|i\.e)$/i.test(text.slice(Math.max(0, next - 8), next - 1))) continue
    end = next
  }
  return end
}

export function trimGeneratedProse(text: string, mode: GenerationTrim): string {
  if (mode === 'off') return text
  const prose = text.trimEnd()
  const end = lastSentenceEnd(prose)
  if (mode === 'sentence') return prose.slice(0, end)
  if (end === prose.length) return prose
  // Providers use both single and blank lines between paragraphs. CodeMirror
  // has already normalized CRLF, including line breaks split across chunks.
  const boundary = prose.lastIndexOf('\n')
  return boundary < 0 ? '' : prose.slice(0, boundary).trimEnd()
}
