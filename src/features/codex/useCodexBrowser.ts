import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CodexEntryEntity } from '../../data/persistence'
import {
  CODEX_PAGE_SIZE, dashboardPreferences, dashboardTextCache, defaultCodexDashboard,
  queryCodexDashboard, type CodexDashboardPreferences,
} from './codex-dashboard'

type Position = { prefs: CodexDashboardPreferences; page: number; scrollTop: number }
type BrowserState = Position & { back?: Position }

function position(value: Partial<Position>, world: boolean): Position {
  const { page = 0, scrollTop = 0 } = value
  const prefs = dashboardPreferences(value.prefs)
  if (world) prefs.scope = 'all'
  return {
    prefs,
    page: Number.isSafeInteger(page) && page > 0 ? page : 0,
    scrollTop: Number.isFinite(scrollTop) && scrollTop > 0 ? scrollTop : 0,
  }
}

function readBrowser(key: string, world: boolean): BrowserState {
  let prefs = defaultCodexDashboard
  try {
    // Older versions used the Book key for both kinds of workspace.
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
    const legacy = world && !saved ? JSON.parse(localStorage.getItem(key.replace('world-', '')) ?? 'null') : null
    prefs = dashboardPreferences(saved ?? (legacy?.ownerKind ? null : legacy))
    if (world) prefs.scope = 'all'
    const savedPosition: BrowserState | null = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (savedPosition && JSON.stringify(savedPosition.prefs) === JSON.stringify(prefs)) {
      return { ...position(savedPosition, world), back: savedPosition.back && position(savedPosition.back, world) }
    }
  } catch { /* Storage can be disabled or contain outdated data. */ }
  return { prefs, page: 0, scrollTop: 0 }
}

export function useCodexBrowser(bookId: string, world: boolean, entries: CodexEntryEntity[], activeId: string | null, summaries: Record<string, string>, ready: boolean) {
  const key = `arc-${world ? 'world-' : ''}codex-dashboard-${bookId}`
  const [state, setState] = useState(() => readBrowser(key, world))
  const { prefs, page, back } = state
  const [saveError, setSaveError] = useState(false)
  const filtersId = useId()
  const [filtersOpen, setFiltersOpen] = useState(false)
  const scroll = useRef<HTMLDivElement>(null)
  const showButton = useRef<HTMLButtonElement>(null)
  const pending = useRef<'restore' | 'return' | 'current' | 'first' | null>('restore')
  const textFor = useMemo(dashboardTextCache, [])
  const filtered = useMemo(() => queryCodexDashboard(entries, prefs, summaries, textFor), [entries, prefs, summaries, textFor])
  const pages = Math.max(1, Math.ceil(filtered.length / CODEX_PAGE_SIZE))
  const currentPage = Math.min(page, pages - 1)
  const visible = filtered.slice(currentPage * CODEX_PAGE_SIZE, (currentPage + 1) * CODEX_PAGE_SIZE)
  const active = entries.find(entry => entry.id === activeId && !entry.vnDiscovery && !entry.hiddenInBook)
  const activePage = active ? Math.floor(filtered.indexOf(active) / CODEX_PAGE_SIZE) : -1

  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify({ ...prefs, ownerKind: world ? 'world' : 'book' }))
      setSaveError(false)
    } catch { setSaveError(true) }
  }, [key, prefs, world])

  // Capture the real scroller before React removes it, without writing on every swipe.
  useLayoutEffect(() => {
    const panel = scroll.current!
    const save = () => {
      try {
        sessionStorage.setItem(key, JSON.stringify({ ...state, scrollTop: panel.scrollTop }))
      } catch { /* The current session may not support storage. */ }
    }
    window.addEventListener('pagehide', save)
    return () => { window.removeEventListener('pagehide', save); save() }
  }, [key, state])

  useLayoutEffect(() => {
    if (!ready || filtersOpen) return
    if (page !== currentPage) setState(value => ({ ...value, page: currentPage }))
    const target = pending.current
    const panel = scroll.current!
    if (target === 'restore' || target === 'return') {
      panel.scrollTop = state.scrollTop
      if (target === 'return') showButton.current?.focus({ preventScroll: true })
    } else if (target) {
      const row = panel.querySelector<HTMLElement>(target === 'current' ? '[aria-current="true"]' : '.codex-dashboard-entry :is(button, summary)')
      if (target === 'first') panel.scrollTop = 0
      row?.focus({ preventScroll: true })
      row?.scrollIntoView({ block: 'nearest' })
    }
    pending.current = null
  }, [state, currentPage, page, ready, filtersOpen])

  const update = (patch: Partial<CodexDashboardPreferences>) => {
    const viewOnly = Object.keys(patch).every(key => key === 'view')
    pending.current = 'restore'
    setState({ prefs: { ...prefs, ...patch }, page: viewOnly ? currentPage : 0, scrollTop: 0, back: viewOnly ? back : undefined })
  }
  const goTo = (page: number, focus: 'first' | 'preserve' = 'first') => {
    // Native selects fire change on each arrow key. Keep focus there for the next key.
    pending.current = focus === 'first' ? 'first' : 'restore'
    setFiltersOpen(false)
    setState({ ...state, page, scrollTop: 0 })
  }
  const showArticle = () => {
    if (!active) return
    const next = activePage < 0 ? { ...defaultCodexDashboard, archived: !!active.archivedAt, view: prefs.view, sort: prefs.sort } : prefs
    const index = activePage < 0 ? queryCodexDashboard(entries, next, summaries, textFor).indexOf(active) : filtered.indexOf(active)
    if (index < 0) return
    pending.current = 'current'
    setFiltersOpen(false)
    setState({ prefs: next, page: Math.floor(index / CODEX_PAGE_SIZE), scrollTop: 0, back: back ?? { prefs, page: currentPage, scrollTop: scroll.current!.scrollTop } })
  }
  const returnToResults = () => {
    if (!back) return
    pending.current = 'return'
    setFiltersOpen(false)
    setState(back)
  }

  return {
    prefs, saveError, filtersId, filtersOpen, setFiltersOpen, currentPage, pages, count: filtered.length,
    visible, textFor, scroll, update, goTo, active, activePage, showButton, showArticle, back, returnToResults,
  }
}
