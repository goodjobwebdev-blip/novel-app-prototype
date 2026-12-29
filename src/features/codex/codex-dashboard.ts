import { markdownLanguage } from '@codemirror/lang-markdown'
import type { CodexEntryEntity } from '../../data/persistence'
import { proseText } from '../editor/document-projection.ts'
export type CodexDashboardPreferences = { view: 'list' | 'cards'; sort: 'title' | 'edited' | 'type'; archived: boolean; typeId: string; scope: 'all' | 'book' | 'world' | 'inherited' | 'override'; status: 'all' | 'draft' | 'active'; summary: 'all' | 'missing' | 'current' | 'outdated'; triggers: 'all' | 'yes' | 'no'; query: string }
export const defaultCodexDashboard: CodexDashboardPreferences = { view: 'list', sort: 'title', archived: false, typeId: '', scope: 'all', status: 'all', summary: 'all', triggers: 'all', query: '' }
export function dashboardPreferences(value?: Partial<CodexDashboardPreferences>): CodexDashboardPreferences {
  return { view: value?.view === 'cards' ? 'cards' : 'list', sort: value?.sort === 'edited' || value?.sort === 'type' ? value.sort : 'title', archived: value?.archived === true, typeId: typeof value?.typeId === 'string' ? value.typeId : '', scope: value?.scope === 'inherited' ? 'world' : value?.scope === 'override' ? 'book' : value?.scope === 'book' || value?.scope === 'world' ? value.scope : 'all', status: value?.status === 'draft' || value?.status === 'active' ? value.status : 'all', summary: ['missing','current','outdated'].includes(value?.summary ?? '') ? value!.summary! : 'all', triggers: value?.triggers === 'yes' || value?.triggers === 'no' ? value.triggers : 'all', query: typeof value?.query === 'string' ? value.query : '' }
}
const normalize = (text: string) => text.trim().replace(/\s+/gu, ' ')

const markup = new Set([
  'HeaderMark', 'QuoteMark', 'ListMark', 'TaskMarker', 'HorizontalRule', 'TableDelimiter',
  'EmphasisMark', 'StrikethroughMark', 'SubscriptMark', 'SuperscriptMark', 'CodeMark', 'CodeInfo',
  'LinkMark', 'LinkReference', 'Image', 'HardBreak', 'Escape', 'HTMLTag', 'HTMLBlock',
])

function readableMarkdown(source: string) {
  // Avoid building a syntax tree for plain paragraphs.
  if (!/[\[\\*_~^#<>|`]|^ {0,3}(?:[-+=]|\d+[.)]\s)/mu.test(source)) return source

  let text = '', cursor = 0
  markdownLanguage.parser.parse(source).iterate({ enter(node) {
    const { name, from, to } = node
    if (from < cursor) return false
    // A bracketed aside without a destination is also parsed as a potential link.
    if (name === 'Link' && source[to - 1] === ']' && !node.node.getChild('LinkLabel')
      && !source.startsWith('(arc-codex:', to)) return false
    if (!markup.has(name)) return
    text += source.slice(cursor, from)
    if (name === 'Escape') text += source.slice(from + 1, to)
    if (name === 'HTMLBlock') text += source.slice(from, to).replace(/<\/?[a-z][^>]*>/gi, ' ')
    if (name === 'HardBreak' || name === 'TableDelimiter' || (name === 'HTMLTag' && /^<br\b/i.test(source.slice(from, to)))) text += ' '
    // Skip everything after the authored label, including angled URLs, titles and reference IDs.
    cursor = name === 'LinkMark' && source[from] === ']' ? node.node.parent!.to : to
    return false
  } })
  return text + source.slice(cursor)
}

function articleText(entry: CodexEntryEntity) {
  // Exclude private blocks and images first, as in the editor's prose projection.
  const text = readableMarkdown(proseText(entry.content))
  // Pasted IDs and unfinished destinations may not be part of a Markdown link.
  return normalize(text
    .replace(/\(?<?arc-codex:(?:[\p{L}\p{N}_%'~-]|[.!*](?=\w))*>?\)?/giu, '')
    .replace(/\bcodex-(?:\d{13}-[a-z0-9]{7}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\b/giu, ''))
}

// Project Markdown lazily and at most once per entry while typing a search.
export function dashboardTextCache() {
  const cache = new WeakMap<CodexEntryEntity, { source: string; text: string }>()
  return (entry: CodexEntryEntity) => {
    const previous = cache.get(entry)
    if (previous && previous.source === entry.content) return previous.text
    const text = articleText(entry)
    cache.set(entry, { source: entry.content, text })
    return text
  }
}

// Match the original string so a case fold that changes length cannot shift the highlight.
function searchPattern(query: string) {
  const phrase = normalize(query)
  return phrase ? new RegExp(phrase.replace(/[.*+?^$()|[\]\\]/g, '\\$&'), 'iu') : null
}

const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null
function boundary(text: string, index: number) {
  if (index <= 0 || index >= text.length) return Math.max(0, index)
  return graphemes?.segment(text).containing(index)?.index ?? (/[\uDC00-\uDFFF]/u.test(text[index]) ? index - 1 : index)
}

export function cardExcerpt(text: string, query: string) {
  const hit = searchPattern(query)?.exec(text)
  if (!hit) return { before: text.slice(0, boundary(text, 240)) || 'No body yet', match: '', after: '' }
  // Leave room for the match even in a two-line preview. Prefer a whole word at the left edge.
  let start = boundary(text, hit.index - 20)
  if (start && text[start - 1] !== ' ') {
    const space = text.indexOf(' ', start)
    if (space >= start && space < hit.index - 10) start = space + 1
  }
  const end = hit.index + hit[0].length
  return {
    before: (start ? '…' : '') + text.slice(start, hit.index),
    match: hit[0],
    after: text.slice(end, boundary(text, end + 160)),
  }
}

export function queryCodexDashboard(entries: CodexEntryEntity[], preferences: CodexDashboardPreferences, summaries: Record<string, string>, textFor = articleText) {
  const query = searchPattern(preferences.query)
  return entries.filter(entry => {
    const archived = Boolean(entry.archivedAt)
    if (entry.hiddenInBook || archived !== preferences.archived) return false
    const scope = entry.worldId ? 'world' : entry.codexScope === 'inherited' ? 'inherited' : entry.codexScope === 'override' ? 'override' : 'book'
    const status = entry.codexStatus === 'draft' ? 'draft' : 'active'
    if (!archived && preferences.status !== 'all' && preferences.status !== status) return false
    if (preferences.typeId && (entry.typeId ?? entry.category) !== preferences.typeId) return false
    if (preferences.scope !== 'all' && preferences.scope !== scope && !(preferences.scope === 'world' && scope === 'inherited')) return false
    if (preferences.summary !== 'all' && preferences.summary !== (summaries[entry.id] ?? 'missing')) return false
    if (preferences.triggers !== 'all' && Boolean(entry.autoIncludeTriggers?.some(text => text.trim())) !== (preferences.triggers === 'yes')) return false
    return !query || query.test(normalize(entry.title)) || query.test(normalize(entry.category)) || query.test(textFor(entry))
  }).sort((a, b) => (preferences.sort === 'edited' ? b.updatedAt - a.updatedAt : preferences.sort === 'type' ? a.category.localeCompare(b.category) : 0) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id))
}
export const CODEX_PAGE_SIZE = 40
