import { useEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, CirclePlus, Focus, List, Network, Search, X } from 'lucide-react'
import type { BookEntity, CodexDependencyEdge, CodexEntryEntity } from '../../data/persistence'
import Button, { IconButton } from '../../shared/ui/Button'
import Input from '../../shared/ui/Input'
import Select from '../../shared/ui/Select'
import IllustrationModal from '../images/IllustrationModal'
import { entityAvailableInBook } from '../worlds/world-service'
import GraphStage from './GraphStage'
import RelationshipEditor from './RelationshipEditor'
import RelationshipList from './RelationshipList'
import { buildGraph, explore, focusOn, searchEntries, type Neighborhood } from './graph'
import { readVisit, saveVisit } from './session'
import './relationship-map.css'

type Props = {
  owner: BookEntity | 'world'
  bookId: string
  entries: CodexEntryEntity[]
  dependencies: CodexDependencyEdge[]
  activeId: string | null
  onOpen: (id: string) => void
  onClose: () => void
  onBeforeChange: () => Promise<void>
  onRefresh: () => Promise<void>
}

export default function RelationshipMap({ owner, bookId, entries, dependencies, activeId, onOpen, onClose, onBeforeChange, onRefresh }: Props) {
  const graph = useMemo(() => buildGraph(entries.filter(entry => owner === 'world'
    ? entry.bookId === bookId && entry.worldId === bookId
    : entityAvailableInBook(entry, owner)), dependencies), [bookId, owner, entries, dependencies])
  const key = `arc-relationship-map-${owner === 'world' ? 'world' : 'book'}-${bookId}`
  const [visit] = useState(() => readVisit(key, graph, activeId))
  const [scope, setScope] = useState(visit.scope)
  const [selection, select] = useState(visit.selected)
  const [revision, setRevision] = useState(0)
  const saved = useRef(visit.frame)
  const [list, setList] = useState(false)
  const [query, setQuery] = useState('')
  const [editor, setEditor] = useState<{ sourceId: string; edge?: CodexDependencyEdge }>()
  const searching = Boolean(query.trim())
  const matches = useMemo(() => searching ? searchEntries(graph, query, scope.category) : [], [graph, query, scope.category, searching])
  const visible = useMemo(() => explore(graph, scope), [graph, scope])
  const selected = visible.ids.has(selection) ? selection : visible.entries[0]?.id
  const entry = graph.byId.get(selected)
  const neighbors = graph.neighbors.get(selected)
  const additional = !scope.all && neighbors && [...neighbors].filter(id => !visible.ids.has(id)).length

  useEffect(() => {
    const save = () => saveVisit(key, { scope, selected, activeId, frame: saved.current })
    window.addEventListener('pagehide', save)
    document.addEventListener('visibilitychange', save)
    return () => {
      save()
      window.removeEventListener('pagehide', save)
      document.removeEventListener('visibilitychange', save)
    }
  }, [scope, selected, activeId, key])

  function navigate(next: Neighborhood, id = next.focus) {
    saved.current = undefined
    setRevision(value => value + 1)
    setQuery('')
    setScope(next)
    select(id)
  }
  useEffect(() => {
    // Deletion, archive, or a World visibility change can invalidate a saved focus.
    if (graph.first && (!graph.byId.has(scope.focus) || !visible.entries.length)) navigate(focusOn(graph.first.id))
  }, [graph, scope, visible])

  function open(id: string) {
    if (!graph.byId.has(id)) return
    onClose()
    onOpen(id)
  }
  function create(sourceId: string) {
    if (graph.byId.has(sourceId)) setEditor({ sourceId })
  }
  function edit(id: string) {
    const edge = graph.edges.find(item => item.id === id)
    if (edge) setEditor({ sourceId: edge.sourceId, edge })
  }
  async function refresh(edge: CodexDependencyEdge) {
    await onRefresh()
    if (!editor?.edge) {
      // Make the new target visible even if the source was changed in the sheet.
      navigate({ ...focusOn(edge.sourceId), expanded: [edge.sourceId] })
    }
    setEditor(undefined)
  }
  function focus(id: string) { navigate(focusOn(id)) }
  const viewSwitch = <Button size="small" variant="ghost" leadingIcon={list ? <Network /> : <List />}
    onClick={() => { setList(!list); setQuery('') }}>{list ? 'Graph' : 'List'}</Button>

  return <>
    <IllustrationModal title="Relationship map" fullScreen onClose={onClose} headerActions={viewSwitch}>
      <div className="relationship-map">
        <div className="map-tools">
          <div className="map-search">
            <Input type="search" aria-label="Find a Codex entry" placeholder="Find entry" leadingIcon={<Search />}
              value={query} onChange={event => setQuery(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && matches.length) { event.preventDefault(); focus(matches[0].id) }
                if (event.key === 'Escape' && query) { event.preventDefault(); setQuery('') }
              }} />
            {searching && <IconButton aria-label="Clear search" onClick={() => setQuery('')}><X /></IconButton>}
          </div>
          <Select aria-label="Filter by category" value={scope.category}
            onChange={event => navigate({ ...focusOn(selected), all: true, category: event.target.value })}>
            <option value="">All types</option>
            {graph.categories.map(category => <option key={category}>{category}</option>)}
          </Select>
          {scope.all && !scope.category && !searching
            ? <Button size="small" onClick={() => focus(selected)}>Focus</Button>
            : <Button size="small" onClick={() => navigate({ ...focusOn(selected), all: true })}>Show all</Button>}
        </div>
        {searching ? <div className="map-search-results">
          <p role="status">{matches.length > 40 ? `First 40 of ${matches.length} matches. Refine your search to see others.`
            : matches.length ? `${matches.length} matching ${matches.length === 1 ? 'entry' : 'entries'}` : 'No matching entries. Try a different name or category.'}</p>
          {matches.slice(0, 40).map(item => <button key={item.id} type="button" className="arc-button map-search-result" onClick={() => focus(item.id)}>
            <strong>{item.title}</strong><small>{item.category}{item.worldId ? ' · World' : ''}</small>
          </button>)}
        </div> : !entry ? <div className="map-empty">
          <Network aria-hidden="true" /><strong>Start with a Codex entry</strong>
          <p>Add or restore entries in the Codex to explore their relationships here.</p>
          <Button size="small" onClick={onClose}>Back to Codex</Button>
        </div> : <>
          {list ? <RelationshipList key={revision} graph={graph} visible={visible} selected={selected} onSelect={select} onEdge={edit} />
            : <GraphStage key={revision} graph={graph} visible={visible} selected={selected} saved={saved} disabled={Boolean(editor)} fitAll={scope.all}
              onSelect={select} onOpen={open} onCreate={create} onEdge={edit} />}
          <div className="map-selection">
            {!visible.edges.length && <p>{graph.entries.length === 1 ? 'Add another Codex entry to start connecting.'
              : scope.category ? 'No connections within this category. Show all to see other types.'
              : graph.edges.length ? 'No connections here yet. Connect this entry or show all.' : 'Connect two entries to draw your first relationship.'}</p>}
            <div className="map-selected-name" aria-live="polite">
              <strong>{entry.title}</strong><small>{entry.category}{entry.worldId ? ' · World' : ''} · {neighbors?.size} {neighbors?.size === 1 ? 'connection' : 'connections'}</small>
            </div>
            <div className="map-actions">
              <IconButton aria-label="Open Codex article" variant="secondary" onClick={() => open(selected)}><BookOpen /></IconButton>
              {!scope.all && (scope.focus !== selected || scope.expanded.length > 0) && <IconButton aria-label="Focus on selected entry" onClick={() => focus(selected)}><Focus /></IconButton>}
              {!!additional && <Button size="small" variant="secondary" onClick={() => navigate({ ...scope, expanded: [...scope.expanded, selected] }, selected)}>Expand +{additional}</Button>}
              <Button size="small" variant="primary" leadingIcon={<CirclePlus />} disabled={graph.entries.length < 2} onClick={() => create(selected)}>Connect</Button>
            </div>
          </div>
        </>}
      </div>
    </IllustrationModal>
    {editor && <RelationshipEditor bookId={bookId} entries={graph.entries} dependencies={graph.edges} sourceId={editor.sourceId}
      edge={editor.edge} onBeforeChange={onBeforeChange} onSaved={refresh} onClose={() => setEditor(undefined)} />}
  </>
}
