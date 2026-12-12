import type { CodexDependencyEdge, CodexEntryEntity } from '../../data/persistence'

export type Neighborhood = { focus: string; expanded: string[]; all: boolean; category: string }

export function focusOn(focus: string): Neighborhood {
  return { focus, expanded: [], all: false, category: '' }
}

// Inputs are already scoped to the current workspace by the dashboard.
// Index both directions for navigation, retaining the original directed edges.
export function buildGraph(visible: CodexEntryEntity[], dependencies: CodexDependencyEdge[]) {
  const entries = visible.filter(entry => !entry.hiddenInBook && !entry.archivedAt)
  const byId = new Map(entries.map(entry => [entry.id, entry]))
  const neighbors = new Map(entries.map(entry => [entry.id, new Set<string>()]))
  const outgoing = new Map(entries.map(entry => [entry.id, new Set<string>()]))
  const edges = dependencies.filter(edge => {
    const source = byId.get(edge.sourceId), target = byId.get(edge.targetId)
    if (!source || !target || source === target || source.bookId !== edge.bookId) return false
    if (source.worldId && source.worldId !== target.worldId) return false
    if (outgoing.get(source.id)!.has(target.id)) return false
    outgoing.get(source.id)!.add(target.id)
    neighbors.get(source.id)!.add(target.id)
    neighbors.get(target.id)!.add(source.id)
    return true
  })
  const connected = entries.filter(entry => neighbors.get(entry.id)!.size)
  const character = (entry: CodexEntryEntity) => entry.typeId === 'lore-character' || entry.category === 'Character'
  const first = connected.find(character) ?? connected[0] ?? entries.find(character) ?? entries[0]
  const categories = [...new Set(entries.map(entry => entry.category))].sort((a, b) => a.localeCompare(b))
  return { entries, byId, neighbors, outgoing, edges, first, categories }
}

export type Graph = ReturnType<typeof buildGraph>

export function searchEntries(graph: Graph, query: string, category: string) {
  const term = query.trim().toLocaleLowerCase()
  return graph.entries.filter(entry => (!category || entry.category === category)
    && `${entry.title} ${entry.category}`.toLocaleLowerCase().includes(term))
}

export function explore(graph: Graph, scope: Neighborhood) {
  const ids = new Set<string>()
  const eligible = (id: string) => graph.byId.has(id) && (!scope.category || graph.byId.get(id)?.category === scope.category)
  const visit = (id: string) => { if (eligible(id)) ids.add(id) }
  visit(scope.focus)
  if (scope.all) {
    // Keep connected components together, starting with the focus component.
    // Queue iteration visits neighbors added during the walk, once per ID.
    const addComponent = (start: string) => {
      if (!eligible(start)) return
      const queue = [start]
      ids.add(start)
      for (const id of queue) {
        for (const next of graph.neighbors.get(id)!) {
          if (!ids.has(next) && eligible(next)) { ids.add(next); queue.push(next) }
        }
      }
    }
    addComponent(scope.focus)
    for (const entry of graph.entries) if (!ids.has(entry.id)) addComponent(entry.id)
  } else {
    // Keep high-degree hubs legible until the writer asks to see more.
    for (const id of graph.neighbors.get(scope.focus) ?? []) {
      if (ids.size >= 7) break
      visit(id)
    }
    for (const id of scope.expanded) {
      if (ids.has(id)) graph.neighbors.get(id)?.forEach(visit)
    }
  }
  const entries = Array.from(ids, id => graph.byId.get(id)!)
  const edges = graph.edges.filter(edge => ids.has(edge.sourceId) && ids.has(edge.targetId))
  const remaining = new Map<string, number>()
  if (!scope.all) {
    for (const id of ids) {
      let count = 0
      for (const next of graph.neighbors.get(id)!) if (!ids.has(next)) count++
      if (count) remaining.set(id, count)
    }
  }
  return { entries, edges, ids, remaining }
}

export type VisibleGraph = ReturnType<typeof explore>

export function edgeLabel(edge: CodexDependencyEdge) {
  return edge.relationLabel?.trim() || 'Related to'
}

export function edgeColor(edge: CodexDependencyEdge) {
  return edge.color && /^#[0-9a-f]{6}$/i.test(edge.color) ? edge.color : 'var(--accent)'
}
