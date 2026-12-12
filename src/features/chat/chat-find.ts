import type { ElementContent, Root, RootContent, Text } from 'hast'

function literalPattern(needle: string) {
  return new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
}

// The sidebar needs just one hit per saved message, even in a long conversation.
export function firstOffset(text: string, query: string) {
  const needle = query.trim()
  return needle && needle.length <= text.length ? text.search(literalPattern(needle)) : -1
}

/** Keep offsets in the original string, even when lowercasing would change its length. */
export function findOffsets(text: string, query: string) {
  const needle = query.trim()
  if (!needle || needle.length > text.length) return []
  return Array.from(text.matchAll(literalPattern(needle)), match => ({ start: match.index, end: match.index + match[0].length }))
}

const inline = new Set(['a', 'code', 'del', 'em', 'span', 'strong', 'sub', 'sup'])
const hidden = new Set(['script', 'style', 'template', 'title'])

/** Search visible text across inline formatting, then mark the original text
 * nodes. A phrase spanning several nodes still has just one navigation stop. */
export function highlightMatches(query: string) {
  return () => (tree: Root) => {
    if (!query.trim()) return
    const offsets = new Map<Text, number>()
    let text = ''
    function collect(nodes: RootContent[]) {
      for (const node of nodes) {
        if (node.type === 'text') {
          offsets.set(node, text.length)
          text += node.value
        } else if (node.type === 'element' && !hidden.has(node.tagName) && !node.properties.hidden) {
          const boundary = !inline.has(node.tagName)
          if (boundary) text += '\n'
          collect(node.children)
          if (boundary) text += '\n'
        }
      }
    }
    collect(tree.children)
    const matches = findOffsets(text, query)
    if (!matches.length) return

    let index = 0
    function decorate<T extends RootContent>(nodes: T[]): (T | ElementContent)[] {
      const result: (T | ElementContent)[] = []
      for (const node of nodes) {
        if (node.type === 'element') node.children = decorate(node.children)
        const offset = node.type === 'text' ? offsets.get(node) : undefined
        if (node.type !== 'text' || offset === undefined || !matches[index] || matches[index].start >= offset + node.value.length) {
          result.push(node)
          continue
        }
        let cursor = 0
        while (index < matches.length && matches[index].start < offset + node.value.length) {
          const match = matches[index]
          const start = Math.max(0, match.start - offset)
          const end = Math.min(node.value.length, match.end - offset)
          if (cursor < start) result.push({ type: 'text', value: node.value.slice(cursor, start) })
          result.push({
            type: 'element', tagName: 'mark',
            properties: { className: ['chat-find-match'], ...(match.start < offset ? { 'data-continuation': 'true' } : {}) },
            children: [{ type: 'text', value: node.value.slice(start, end) }],
          })
          cursor = end
          if (match.end > offset + node.value.length) break
          index++
        }
        if (cursor < node.value.length) result.push({ type: 'text', value: node.value.slice(cursor) })
      }
      return result
    }
    tree.children = decorate(tree.children)
  }
}
