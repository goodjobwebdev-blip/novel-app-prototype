import { useMemo, useState } from 'react'
import { sceneDisplayTitle } from '../../data/outline-order'
import type { StructuralEntity } from '../../data/persistence'
import Disclosure from '../../shared/ui/Disclosure'
import SearchField from '../../shared/ui/SearchField'
import { projectProse } from '../editor/document-projection'
import { bookPlaceholders, filterPlaceholders, occurrenceCount, type PlaceholderGroup } from './placeholder-book'
import type { PlaceholderOccurrence } from './placeholders'
import './placeholders.css'

type Props = {
  bookId: string
  entities: StructuralEntity[]
  onNavigate: (scene: StructuralEntity, target: PlaceholderOccurrence) => void
}

function SceneResults({ scene, occurrences, onNavigate }: PlaceholderGroup & Pick<Props, 'onNavigate'>) {
  const prose = useMemo(() => projectProse(scene.content ?? ''), [scene.content])
  return <section className="placeholder-results">
    <h3>{sceneDisplayTitle(scene)} <span>({occurrences.length})</span></h3>
    {occurrences.map(item => {
      const start = prose.sourceToProse(item.from), end = start + item.raw.length
      return <button key={item.from} type="button" onClick={() => onNavigate(scene, item)}>
        <span>{start > 32 ? '…' : ''}{prose.text.slice(Math.max(start - 32, 0), start)}<mark>{item.description}</mark>
          {prose.text.slice(end, end + 32)}{prose.text.length > end + 32 ? '…' : ''}</span>
      </button>
    })}
  </section>
}

export default function PlaceholderOutline({ bookId, entities, onNavigate }: Props) {
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState(false)
  const groups = useMemo(() => bookPlaceholders(bookId, entities), [bookId, entities])
  const matches = useMemo(() => filterPlaceholders(groups, query), [groups, query])
  const total = occurrenceCount(groups)
  return <Disclosure className="placeholder-outline" title={<>Placeholders · {total} unresolved</>}
    onToggle={event => setExpanded(event.currentTarget.open)}>
    {expanded && (total === 0 ? <p>No unresolved placeholders in this book.</p> : <>
      <SearchField aria-label="Filter placeholders" placeholder="Filter by description" value={query} onChange={event => setQuery(event.target.value)} />
      {query.trim() && <p role="status">{occurrenceCount(matches)} of {total} unresolved</p>}
      {matches.map(group => <SceneResults key={group.scene.id} {...group} onNavigate={onNavigate} />)}
    </>)}
  </Disclosure>
}
