import type { CodexEntryEntity } from '../../data/persistence'
import { proseText } from '../editor/document-projection.ts'
export type CodexDashboardPreferences = { view: 'list' | 'cards'; sort: 'title' | 'edited' | 'type'; archived: boolean; typeId: string; scope: 'all' | 'book' | 'world' | 'inherited' | 'override'; status: 'all' | 'draft' | 'active'; summary: 'all' | 'missing' | 'current' | 'outdated'; triggers: 'all' | 'yes' | 'no'; query: string }
export const defaultCodexDashboard: CodexDashboardPreferences = { view: 'list', sort: 'title', archived: false, typeId: '', scope: 'all', status: 'all', summary: 'all', triggers: 'all', query: '' }
export function dashboardPreferences(value?: Partial<CodexDashboardPreferences>): CodexDashboardPreferences {
  return { view: value?.view === 'cards' ? 'cards' : 'list', sort: value?.sort === 'edited' || value?.sort === 'type' ? value.sort : 'title', archived: value?.archived === true, typeId: typeof value?.typeId === 'string' ? value.typeId : '', scope: value?.scope === 'inherited' ? 'world' : value?.scope === 'override' ? 'book' : value?.scope === 'book' || value?.scope === 'world' ? value.scope : 'all', status: value?.status === 'draft' || value?.status === 'active' ? value.status : 'all', summary: ['missing','current','outdated'].includes(value?.summary ?? '') ? value!.summary! : 'all', triggers: value?.triggers === 'yes' || value?.triggers === 'no' ? value.triggers : 'all', query: typeof value?.query === 'string' ? value.query : '' }
}
const normalize = (text: string) => text.trim().replace(/\s+/gu, ' ')

function articleText(entry: CodexEntryEntity) {
  return normalize(proseText(entry.content))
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

export function cardExcerpt(text: string, query: string) {
  const phrase = normalize(query)
  const index = phrase ? text.toLocaleLowerCase().indexOf(phrase.toLocaleLowerCase()) : -1
  if (index < 0) return { before: text.slice(0, 240) || 'No body yet', match: '', after: '' }
  const start = Math.max(0, index - 26)
  const end = index + phrase.length
  return {
    before: (start ? '…' : '') + text.slice(start, index),
    match: text.slice(index, end),
    after: text.slice(end, end + 160),
  }
}

export function queryCodexDashboard(entries: CodexEntryEntity[], preferences: CodexDashboardPreferences, summaries: Record<string, string>, textFor = articleText) {
  const query = normalize(preferences.query).toLocaleLowerCase()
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
    return !query || normalize(entry.title).toLocaleLowerCase().includes(query)
      || normalize(entry.category).toLocaleLowerCase().includes(query) || textFor(entry).toLocaleLowerCase().includes(query)
  }).sort((a, b) => (preferences.sort === 'edited' ? b.updatedAt - a.updatedAt : preferences.sort === 'type' ? a.category.localeCompare(b.category) : 0) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id))
}
export const CODEX_PAGE_SIZE = 40
