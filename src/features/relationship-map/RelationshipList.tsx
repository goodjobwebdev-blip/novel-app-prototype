import { useMemo, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import Button from '../../shared/ui/Button'
import { edgeColor, edgeLabel, type Graph, type VisibleGraph } from './graph'

const pageSize = 40

/** The same set of entries and edges as the graph, including isolated entries. */
export default function RelationshipList({ graph, visible, selected, onSelect, onEdge }: {
  graph: Graph; visible: VisibleGraph; selected: string; onSelect: (id: string) => void; onEdge: (id: string) => void
}) {
  const [offset, setOffset] = useState(0)
  const rows = useMemo(() => {
    const linked = new Set(visible.edges.flatMap(edge => [edge.sourceId, edge.targetId]))
    return [
      ...visible.edges.map(edge => ({ id: edge.id, from: edge.sourceId, edge })),
      ...visible.entries.filter(entry => !linked.has(entry.id)).map(entry => ({ id: entry.id, from: entry.id, edge: undefined })),
    ]
  }, [visible])
  const start = offset >= rows.length ? 0 : offset
  const entryButton = (id: string) => {
    const entry = graph.byId.get(id)!
    return <button className="arc-button map-entry-link" type="button" onClick={() => onSelect(id)} aria-pressed={selected === id}>
      <strong>{entry.title}</strong><small>{entry.category}</small>
    </button>
  }
  return <div className="map-list" aria-label="Relationships">
    <ul key={start}>
      {rows.slice(start, start + pageSize).map(({ id, from, edge }) => <li key={id}>
        {entryButton(from)}
        {edge ? <>
          <button type="button" className="arc-button map-relation-link" onClick={() => onEdge(id)}
            aria-label={`Edit relationship: ${graph.byId.get(from)!.title} → ${edgeLabel(edge)} → ${graph.byId.get(edge.targetId)!.title}`}>
            <span>{edgeLabel(edge)}</span><ArrowRight style={{ color: edgeColor(edge) }} aria-hidden="true" />
          </button>
          {entryButton(edge.targetId)}
        </> : <small>No visible connections</small>}
      </li>)}
    </ul>
    {rows.length > pageSize && <nav aria-label="Relationship pages">
      <Button size="small" disabled={!start} onClick={() => setOffset(start - pageSize)}>Previous</Button>
      <span>{1 + start / pageSize} / {Math.ceil(rows.length / pageSize)}</span>
      <Button size="small" disabled={start + pageSize >= rows.length} onClick={() => setOffset(start + pageSize)}>Next</Button>
    </nav>}
  </div>
}
