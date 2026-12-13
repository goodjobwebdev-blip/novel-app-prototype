import { compareOutlineSiblings } from '../../data/outline-order'
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { ChevronRight, Search } from 'lucide-react'
import { isCodexEntryArchived, type ArcEntity, type GenerationContextProfile } from '../../data/persistence'
import { proseText } from '../../features/editor/document-projection'
import Button from '../ui/Button'
import Input from '../ui/Input'
import { orderedContextScenes } from './context-source-selection'
import './context-source-picker.css'

type SelectionKey = 'structuralIds' | 'noteIds' | 'codexEntryIds'
type Selections = Pick<GenerationContextProfile, SelectionKey>
type PickerProps = {
  sources: ArcEntity[]
  currentDocumentId?: string
  anchorId?: string
  profile: GenerationContextProfile
  onToggle: (key: SelectionKey, id: string) => void
  onSelectionsChange: (selections: Selections) => void
  fullCodex?: boolean
  unusedSourceIds?: ReadonlySet<string>
}

const isStructural = (item: ArcEntity) => !item.hiddenInBook && (item.type === 'act' || item.type === 'chapter' || item.type === 'scene')
const titleOf = (item: ArcEntity) => item.title || 'Untitled'
const selectionKey = (item: ArcEntity): SelectionKey =>
  item.type === 'note' ? 'noteIds' : item.type === 'codexEntry' ? 'codexEntryIds' : 'structuralIds'

function indexSources(sources: ArcEntity[], currentDocumentId?: string) {
  const available = sources.filter(item => item.id !== currentDocumentId &&
    (isStructural(item) || item.type === 'note' || (item.type === 'codexEntry' && !isCodexEntryArchived(item))))
  const outline = sources.filter(isStructural)
  const byId = new Map(outline.map(item => [item.id, item]))
  const children = new Map<string | undefined, ArcEntity[]>()
  const ancestors = new Map<string, ArcEntity[]>()

  for (const item of available.filter(isStructural)) {
    const parent = byId.get(item.parentId ?? '')
    const parentId = parent?.id === currentDocumentId ? undefined : parent?.id
    const siblings = children.get(parentId) ?? []
    siblings.push(item)
    children.set(parentId, siblings)
    const path: ArcEntity[] = []
    const seen = new Set([item.id])
    let ancestor = parent
    while (ancestor && !seen.has(ancestor.id)) {
      path.push(ancestor)
      seen.add(ancestor.id)
      ancestor = byId.get(ancestor.parentId ?? '')
    }
    ancestors.set(item.id, path)
  }
  for (const siblings of children.values()) siblings.sort(compareOutlineSiblings)
  return { available, children, ancestors, sceneOrder: orderedContextScenes(outline).map(item => item.id) }
}

function sourceMeta(item: ArcEntity, fullCodex: boolean) {
  if (item.type === 'codexEntry') {
    const representation = fullCodex || !item.preferSummaryForContext ? 'Full entry' : 'Summary preferred'
    return [item.category, representation].filter(Boolean).join(' · ')
  }
  if (item.type === 'act') return 'Act · Includes scenes'
  if (item.type === 'chapter') return 'Chapter · Includes scenes'
  return 'Full text'
}

type Expansion = { open: boolean; controls: string; toggle: () => void }
type RowProps = {
  item: ArcEntity
  meta: string
  checked: boolean
  mixed: boolean
  inherited?: ArcEntity
  later: boolean
  unused: boolean
  onToggle: () => void
  expansion?: Expansion
}

function SourceRow({ item, meta, checked, mixed, inherited, later, unused, onToggle, expansion }: RowProps) {
  const id = useId()
  const [explained, setExplained] = useState(false)
  const title = titleOf(item)
  const emptyNote = useMemo(() => checked && item.type === 'note' && !proseText(item.content ?? '').trim(), [checked, item.type, item.content])
  const description = [emptyNote ? 'Empty note · Add prose to include it' : meta, inherited && `Included via ${titleOf(inherited)}`, later && 'Later than reference scene'].filter(Boolean).join(' · ')
  return <div className={`context-selection-row${isStructural(item) ? ' context-outline-row' : ''}`}>
    {expansion && <button type="button" className="context-expand-source" aria-label={`${expansion.open ? 'Collapse' : 'Expand'} ${title}`}
      aria-expanded={expansion.open} aria-controls={expansion.controls} onClick={expansion.toggle}><ChevronRight aria-hidden="true" /></button>}
    <input type="checkbox" id={id} aria-labelledby={id + '-title'} aria-describedby={id + '-description'}
      checked={checked} disabled={Boolean(inherited)} onChange={onToggle}
      ref={input => { if (input) input.indeterminate = mixed }} />
    <div className="context-source-copy">
      <label htmlFor={id}>
        <strong id={id + '-title'} className="arc-rich-choice__title">{title}</strong>
        <small id={id + '-description'}>{description}</small>
      </label>
      {unused && !emptyNote && <div className="context-unused-source">
        <button type="button" aria-expanded={explained} aria-controls={id + '-reason'} onClick={() => setExplained(!explained)}>Unused by this prompt</button>
        <p id={id + '-reason'} hidden={!explained}>The current request omits this selection. Include <code>{'{{context.additional}}'}</code> in an enabled prompt message to send selected sources.</p>
      </div>}
    </div>
  </div>
}

export function ContextSourcePicker({ sources, currentDocumentId, anchorId, profile, onToggle, onSelectionsChange, fullCodex = false, unusedSourceIds }: PickerProps) {
  const id = useId()
  const [query, setQuery] = useState('')
  const [selectedOnly, setSelectedOnly] = useState(false)
  const [openItems, setOpenItems] = useState(() => new Set(['Manuscript', 'Notes', 'Codex']))
  const [closedMatches, setClosedMatches] = useState<Set<string>>(new Set())
  const [cleared, setCleared] = useState<Selections | null>(null)

  const { structuralIds, noteIds, codexEntryIds } = profile
  useEffect(() => {
    // A source selected again after Clear belongs to that newer edit, even if later removed.
    const reselected = new Set([...structuralIds, ...noteIds, ...codexEntryIds])
    if (!reselected.size) return
    setCleared(snapshot => {
      if (!snapshot) return null
      const untouched = (ids: string[]) => ids.filter(sourceId => !reselected.has(sourceId))
      const remaining = { structuralIds: untouched(snapshot.structuralIds), noteIds: untouched(snapshot.noteIds), codexEntryIds: untouched(snapshot.codexEntryIds) }
      return Object.values(remaining).some(ids => ids.length) ? remaining : null
    })
  }, [structuralIds, noteIds, codexEntryIds])

  const index = useMemo(() => indexSources(sources, currentDocumentId), [sources, currentDocumentId])
  const explicit = new Set([...structuralIds, ...noteIds, ...codexEntryIds])
  const queryText = query.trim().toLowerCase()
  const filtering = Boolean(queryText || selectedOnly)
  const anchorIndex = anchorId ? index.sceneOrder.indexOf(anchorId) : -1
  const laterScenes = new Set(anchorIndex < 0 ? [] : index.sceneOrder.slice(anchorIndex + 1))
  const includedVia = new Map<string, ArcEntity>()
  const mixedParents = new Set<string>()
  const visible = new Set<string>()
  let selectedScenes = 0
  let laterSelected = false
  for (const item of index.available) {
    const parents = index.ancestors.get(item.id) ?? []
    const ancestor = parents.find(parent => explicit.has(parent.id))
    if (ancestor) includedVia.set(item.id, ancestor)
    const direct = explicit.has(item.id)
    if (direct) parents.forEach(parent => mixedParents.add(parent.id))
    const checked = Boolean(direct || ancestor)
    if (item.type === 'scene' && checked) {
      selectedScenes++
      if (laterScenes.has(item.id)) laterSelected = true
    }
    const searchable = `${item.title ?? ''} ${item.type} ${item.type === 'codexEntry' ? 'Codex entry' : ''} ${item.category ?? ''}`
    if ((!selectedOnly || checked) && searchable.toLowerCase().includes(queryText)) {
      visible.add(item.id)
      parents.forEach(parent => visible.add(parent.id))
    }
  }

  function expansion(key: string): Expansion {
    const open = filtering ? !closedMatches.has(key) : openItems.has(key)
    return {
      open,
      controls: id + '-' + encodeURIComponent(key),
      toggle() {
        const setItems = filtering ? setClosedMatches : setOpenItems
        setItems(previous => {
          const next = new Set(previous)
          if (next.has(key)) next.delete(key)
          else next.add(key)
          return next
        })
      },
    }
  }
  function clear() {
    setCleared({ structuralIds: [...profile.structuralIds], noteIds: [...profile.noteIds], codexEntryIds: [...profile.codexEntryIds] })
    onSelectionsChange({ structuralIds: [], noteIds: [], codexEntryIds: [] })
  }
  function undo() {
    if (!cleared) return
    const restore = (key: SelectionKey) => [...new Set([...cleared[key], ...profile[key]])]
    onSelectionsChange({ structuralIds: restore('structuralIds'), noteIds: restore('noteIds'), codexEntryIds: restore('codexEntryIds') })
    setCleared(null)
  }
  function renderItem(item: ArcEntity): ReactNode {
    const children = index.children.get(item.id)?.filter(child => visible.has(child.id)) ?? []
    const branch = children.length ? expansion('source-' + item.id) : undefined
    const inherited = includedVia.get(item.id)
    const checked = Boolean(explicit.has(item.id) || inherited)
    return <div key={item.id}>
      <SourceRow item={item} meta={sourceMeta(item, fullCodex)} checked={checked} mixed={!checked && mixedParents.has(item.id)}
        inherited={inherited} later={laterScenes.has(item.id)} unused={checked && Boolean(unusedSourceIds?.has(item.id))}
        onToggle={() => onToggle(selectionKey(item), item.id)} expansion={branch} />
      {branch && <div id={branch.controls} hidden={!branch.open} className="context-tree-children">{branch.open && children.map(renderItem)}</div>}
    </div>
  }
  function renderGroup(name: string, items: ArcEntity[]) {
    if (filtering && !items.length) return null
    const group = expansion(name)
    return <details className="context-source-group" open={group.open}>
      <summary onClick={event => { event.preventDefault(); group.toggle() }}><ChevronRight aria-hidden="true" />{name}</summary>
      {items.length ? items.map(renderItem) : <p className="context-picker-empty">No sources available.</p>}
    </details>
  }
  const visibleSources = index.available.filter(item => visible.has(item.id))
  const roots = (index.children.get(undefined) ?? []).filter(item => visible.has(item.id))
  const notes = visibleSources.filter(item => item.type === 'note')
  const codex = visibleSources.filter(item => item.type === 'codexEntry')

  return <div className="context-picker">
    <div className="context-source-search">
      <Input type="search" aria-label="Find sources" placeholder="Search sources" leadingIcon={<Search />} value={query}
        onChange={event => { setQuery(event.target.value); setClosedMatches(new Set()) }} />
      <Button size="small" className="context-selected-chip" aria-pressed={selectedOnly}
        onClick={() => { setSelectedOnly(!selectedOnly); setClosedMatches(new Set()) }}>Selected ({explicit.size})</Button>
    </div>
    {laterSelected && <p className="context-caution" role="status">Selected sources include scenes later than “{sources.find(item => item.id === anchorId)?.title || 'Untitled'}”. These may reveal later story events.</p>}
    <div className="context-source-groups">
      {renderGroup('Manuscript', roots)}
      {renderGroup('Notes', notes)}
      {renderGroup('Codex', codex)}
      {filtering && !roots.length && !notes.length && !codex.length && <p className="context-picker-empty" role="status">{queryText ? 'No matching sources.' : explicit.size ? 'No selected sources available.' : 'No sources selected.'}</p>}
    </div>
    <div className="context-selection-actions">
      {cleared ? <span role="status">Selections cleared. <Button size="small" variant="ghost" onClick={undo}>Undo</Button></span>
        : <span>{selectedScenes} {selectedScenes === 1 ? 'scene' : 'scenes'} selected</span>}
      <Button size="small" variant="ghost" disabled={!explicit.size} onClick={clear}>Clear selections</Button>
    </div>
  </div>
}
