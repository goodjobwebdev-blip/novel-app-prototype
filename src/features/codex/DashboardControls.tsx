import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, LayoutGrid, List, Network, Plus, Search, SlidersHorizontal } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import Input from '../../shared/ui/Input'
import SegmentedControl from '../../shared/ui/SegmentedControl'
import Select from '../../shared/ui/Select'
import type { LoreType } from './lore-types'
import { defaultCodexDashboard, type CodexDashboardPreferences } from './codex-dashboard'
import type { useCodexBrowser } from './useCodexBrowser'

type Browser = ReturnType<typeof useCodexBrowser>

function filterLabels(prefs: CodexDashboardPreferences, types: LoreType[]) {
  return [
    prefs.archived && 'Archived',
    prefs.typeId && (types.find(type => type.id === prefs.typeId)?.name ?? 'Unavailable type'),
    prefs.scope !== 'all' && (prefs.scope === 'world' ? 'World' : 'Book-only'),
    !prefs.archived && prefs.status !== 'all' && (prefs.status === 'active' ? 'Active' : 'Draft'),
    prefs.summary !== 'all' && `${prefs.summary} summary`,
    prefs.triggers !== 'all' && (prefs.triggers === 'yes' ? 'With triggers' : 'Without triggers'),
    prefs.sort !== 'title' && (prefs.sort === 'edited' ? 'Recently edited' : 'By type'),
  ].filter(Boolean).join(' · ')
}

export function DashboardControls({ browser, types, onCreate, onMap, mapDisabled }: {
  browser: Browser; types: LoreType[]; onCreate: () => void; onMap: () => void; mapDisabled: boolean
}) {
  const { prefs, update, active, activePage, currentPage, pages, count, back, filtersOpen, setFiltersOpen, scroll } = browser
  const labels = filterLabels(prefs, types)
  const pageLabel = (index: number) => `Page ${index + 1} of ${pages}`
  const header = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(false)

  // Some phone keyboards shrink only the visual viewport. Keep the results
  // scroller inside it, including when the browser pans to a focused field.
  useLayoutEffect(() => {
    const viewport = window.visualViewport
    const dashboard = header.current!.parentElement!
    if (!viewport) return
    const resize = () => {
      const top = dashboard.getBoundingClientRect().top
      dashboard.style.maxHeight = `${Math.max(0, viewport.height + viewport.offsetTop - top)}px`
      const focused = document.activeElement
      if (focused instanceof HTMLElement && scroll.current?.contains(focused)) focused.scrollIntoView({ block: 'nearest' })
    }
    resize()
    viewport.addEventListener('resize', resize)
    viewport.addEventListener('scroll', resize)
    return () => { viewport.removeEventListener('resize', resize); viewport.removeEventListener('scroll', resize) }
  }, [scroll])

  return <div className="codex-dashboard-controls" ref={header}>
    <div className="codex-dashboard-primary">
      <Input className="codex-dashboard-search" type="search" aria-label="Search Codex" enterKeyHint="search"
        value={prefs.query} placeholder="Search Codex" leadingIcon={<Search />}
        onFocus={() => setExpanded(false)}
        onChange={event => { setFiltersOpen(false); update({ query: event.target.value }) }}
        onKeyDown={event => {
          if (filtersOpen || event.nativeEvent.isComposing || !['Enter', 'ArrowDown'].includes(event.key)) return
          event.preventDefault()
          const result = scroll.current?.querySelector<HTMLElement>('.codex-dashboard-entry :is(button, summary)')
          if (result) result.focus()
          else event.currentTarget.blur()
        }} />
      <IconButton className="codex-dashboard-more" aria-label="Codex controls" aria-expanded={expanded}
        onClick={() => { setExpanded(!expanded); setFiltersOpen(false) }}><SlidersHorizontal /></IconButton>
      <Button variant="primary" leadingIcon={<Plus />} onClick={onCreate}>New</Button>
    </div>
    <div className="codex-dashboard-toolbar">
      <Button variant="ghost" leadingIcon={<SlidersHorizontal />} aria-label="Filters and sort" aria-expanded={filtersOpen}
        aria-controls={browser.filtersId} onClick={() => setFiltersOpen(!filtersOpen)}>Filters</Button>
      <Button variant="ghost" leadingIcon={<Network />} disabled={mapDisabled} onClick={onMap}>Map</Button>
      <SegmentedControl label="Codex view" value={prefs.view}
        options={[{ value: 'list', label: 'List', icon: <List /> }, { value: 'cards', label: 'Cards', icon: <LayoutGrid /> }]}
        onChange={view => update({ view })} />
    </div>
    <div className="codex-dashboard-status">
      <span className="codex-results-count" role="status">
        {count} {count === 1 ? 'entry' : 'entries'}
        {pages > 1 && <span className="codex-page-announcement"> · {pageLabel(currentPage)}</span>}
      </span>
      {pages > 1 && <Select className="codex-page-picker" aria-label="Codex results page" value={currentPage + 1}
        onChange={event => browser.goTo(Number(event.currentTarget.value) - 1, 'preserve')}>
        {Array.from({ length: pages }, (_, index) => <option key={index} value={index + 1}>{pageLabel(index)}</option>)}
      </Select>}
      {!filtersOpen && labels && <span className="codex-dashboard-applied">{labels}</span>}
    </div>
    {!filtersOpen && back && <Button className="codex-dashboard-back" variant="ghost" leadingIcon={<ArrowLeft />} onClick={browser.returnToResults}>Back to results</Button>}
    {!filtersOpen && active && activePage !== currentPage && <div className="codex-dashboard-outside">
      <span><b>{active.title}</b> {activePage < 0 ? 'is outside these results' : `is on page ${activePage + 1}`}</span>
      <Button ref={browser.showButton} onClick={browser.showArticle}>Show article</Button>
    </div>}
  </div>
}

export function DashboardFilters({ browser, types, world, management }: {
  browser: Browser; types: LoreType[]; world: boolean; management?: ReactNode
}) {
  const { prefs, update, filtersOpen, setFiltersOpen } = browser
  return <div className="codex-dashboard-filters" id={browser.filtersId} hidden={!filtersOpen}>
    <div className="codex-dashboard-filter-grid">
      <Select className="codex-archive-mode" label="Archive" aria-label="Codex archive mode" value={prefs.archived ? 'archived' : 'active'} onChange={e => update({ archived: e.target.value === 'archived' })}>
        <option value="active">Unarchived</option><option value="archived">Archived</option>
      </Select>
      <Select label="Sort" aria-label="Codex sort" value={prefs.sort} onChange={e => update({ sort: e.target.value as CodexDashboardPreferences['sort'] })}>
        <option value="title">Title A–Z</option><option value="edited">Recently edited</option><option value="type">Type, then title</option>
      </Select>
      <Select label="Type" value={prefs.typeId} onChange={e => update({ typeId: e.target.value })}>
        <option value="">All types</option>{types.map(type => <option key={type.id} value={type.id}>{type.name}</option>)}
        {prefs.typeId && !types.some(type => type.id === prefs.typeId) && <option value={prefs.typeId}>Unavailable type</option>}
      </Select>
      {!world && <Select label="Scope" value={prefs.scope} onChange={e => update({ scope: e.target.value as CodexDashboardPreferences['scope'] })}>
        <option value="all">All scopes</option><option value="book">Book-only</option><option value="world">World</option>
      </Select>}
      <Select label="Status" value={prefs.status} disabled={prefs.archived} onChange={e => update({ status: e.target.value as CodexDashboardPreferences['status'] })}>
        <option value="all">Active and draft</option><option value="active">Active</option><option value="draft">Draft</option>
      </Select>
      <Select label="Summary" value={prefs.summary} onChange={e => update({ summary: e.target.value as CodexDashboardPreferences['summary'] })}>
        {['all', 'missing', 'current', 'outdated'].map(id => <option key={id} value={id}>{id === 'all' ? 'Any summary' : id}</option>)}
      </Select>
      <Select label="Triggers" value={prefs.triggers} onChange={e => update({ triggers: e.target.value as CodexDashboardPreferences['triggers'] })}>
        <option value="all">Any</option><option value="yes">With triggers</option><option value="no">Without triggers</option>
      </Select>
    </div>
    <div className="codex-dashboard-filter-actions">
      <Button variant="ghost" onClick={() => update({ ...defaultCodexDashboard, view: prefs.view })}>Clear filters</Button>
      <Button onClick={() => setFiltersOpen(false)}>Done</Button>
    </div>
    {management && <div className="codex-dashboard-management">{management}</div>}
  </div>
}
