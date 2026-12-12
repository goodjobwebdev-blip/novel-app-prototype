import { focusOn, type Graph, type Neighborhood } from './graph.ts'
import type { Size } from './layout'
import { MAX_ZOOM, MIN_ZOOM, type Viewport } from './viewport.ts'

export type Frame = Size & Viewport
type Visit = { scope: Neighborhood; selected: string; activeId: string | null; frame?: Frame }

export function readVisit(key: string, graph: Graph, activeId: string | null): Visit {
  const initial = activeId && graph.byId.has(activeId) ? activeId : graph.first?.id ?? ''
  try {
    const visit = JSON.parse(localStorage.getItem(key) ?? 'null') as Visit | null
    if (visit && (!activeId || activeId === visit.activeId || activeId === visit.selected)
        && graph.byId.has(visit.scope.focus) && graph.byId.has(visit.selected)
        && Array.isArray(visit.scope.expanded) && (!visit.scope.category || graph.categories.includes(visit.scope.category))) {
      const { frame, scope, selected } = visit
      const valid = frame && [frame.x, frame.y, frame.width, frame.height, frame.zoom].every(Number.isFinite)
        && frame.width > 0 && frame.height > 0 && frame.zoom >= MIN_ZOOM && frame.zoom <= MAX_ZOOM
      return { activeId, selected, frame: valid ? frame : undefined,
        scope: { focus: scope.focus, expanded: scope.expanded.filter(id => graph.byId.has(id)), all: scope.all === true, category: scope.category || '' } }
    }
  } catch { /* Invalid or unavailable device storage. */ }
  return { scope: focusOn(initial), selected: initial, activeId }
}

export function saveVisit(key: string, visit: Visit) {
  try { localStorage.setItem(key, JSON.stringify(visit)) } catch { /* Device storage may be disabled. */ }
}
