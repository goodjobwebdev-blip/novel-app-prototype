import { markdownLanguage } from '@codemirror/lang-markdown'

/** Only copy answer prose. Leading spaces and trailing line breaks can be Markdown syntax. */
export function replyNoteText(messages: readonly { content: string }[]): string {
  return messages.map(message => message.content).filter(text => text.trim()).join('\n\n')
}

function firstSentence(text: string) {
  const meaningful = /[\p{L}\p{N}]/u
  if (typeof Intl.Segmenter !== 'function') {
    const sentence = text.match(/[^.!?。！？]+[.!?。！？]*/gu)?.find(value => meaningful.test(value))
    return Array.from(sentence?.trim() ?? '').slice(0, 60).join('').trimEnd()
  }
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(text)) {
    if (!meaningful.test(segment)) continue
    let title = '', length = 0
    for (const part of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(segment.trim())) {
      title += part.segment
      if (++length === 60) break
    }
    return title.trimEnd()
  }
  return ''
}

const markup = new Set(['HeaderMark', 'QuoteMark', 'TaskMarker', 'LinkMark', 'LinkLabel', 'LinkTitle',
  'URL', 'EmphasisMark', 'StrikethroughMark', 'CodeMark', 'HTMLTag', 'Comment'])

export function replyNoteTitle(markdown: string, chatTitle: string, timestamp: number): string {
  let heading = '', sentence = ''
  // The editor grammar recognizes both heading styles and skips headings in code examples.
  markdownLanguage.parser.parse(markdown).iterate({ enter(node) {
    if (heading) return false
    // Built-in headings have level-specific node names in the editor grammar.
    const isHeading = /^(?:ATX|Setext)Heading[1-6]$/.test(node.name)
    if (!isHeading && (sentence || (node.name !== 'Paragraph' && node.name !== 'Task'))) return
    let from = node.from, text = ''
    node.node.cursor().iterate(child => {
      if (!markup.has(child.name)) return
      text += markdown.slice(from, child.from)
      from = child.to
      return false
    })
    text = (text + markdown.slice(from, node.to)).replace(/\s+/g, ' ').trim()
    if (isHeading) heading = text
    else sentence = firstSentence(text)
    return false
  } })
  return heading || sentence || (chatTitle.trim() || 'Chat') + ' · ' + new Date(timestamp).toLocaleDateString()
}
