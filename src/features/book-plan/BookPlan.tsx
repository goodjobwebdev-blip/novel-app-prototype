import { memo, useMemo, useRef, useState } from 'react'
import { ArrowLeft, BookOpen, ChevronDown, ChevronRight, GitFork, ListFilter, Pencil, Plus, Users } from 'lucide-react'
import type { BookEntity, CodexEntryEntity, OutlinePlanFields, StructuralEntity, SummaryEntity } from '../../data/persistence'
import { sceneDisplayTitle } from '../../data/outline-order'
import Button, { IconButton } from '../../shared/ui/Button'
import Select from '../../shared/ui/Select'
import ThreadSheet from '../plot-threads/ThreadSheet'
import { SceneThreadEditor, SceneThreads, ThreadFilters, ThreadIndicators } from '../plot-threads/PlanThreads'
import { buildThreadTimelines, readThreads, readThreadLinks, type PlotThread, type ThreadLink } from '../plot-threads/threads'
import MoveSceneDialog from '../writing/MoveSceneDialog'
import type { SummaryState } from '../writing/summary-service'
import { availablePlanCharacters, buildBookPlan, filterBookPlan } from './book-plan'
import ScenePlanDetails from './ScenePlanDetails'
import PlanForm, { initialPlanText, type PlanFormTarget } from './PlanForm'
import './book-plan.css'

type BookPlanProps = {
  visible?: boolean
  book: BookEntity
  entities: StructuralEntity[]
  entries: CodexEntryEntity[]
  summaries: SummaryEntity[]
  summaryStates: Record<string, SummaryState>
  onBack: () => void
  onOpenScene: (scene: StructuralEntity) => Promise<boolean>
  onCreateChapter: (title: string, parentId?: string) => Promise<void>
  onCreateScene: (chapterId: string, description: string, afterSceneId?: string) => Promise<void>
  onSavePlan: (entity: StructuralEntity, changes: OutlinePlanFields) => Promise<void>
  onSaveThread?: (thread: PlotThread, previous?: PlotThread) => Promise<void>
  onSaveThreadLinks?: (scene: StructuralEntity, links: ThreadLink[]) => Promise<void>
  onMoveScene: (scene: StructuralEntity, chapter: StructuralEntity, beforeId?: string) => Promise<void>
}

function BookPlan({ visible = true, book, entities, entries, summaries, summaryStates, onBack, onOpenScene,
  onCreateChapter, onCreateScene, onSavePlan, onSaveThread, onSaveThreadLinks, onMoveScene }: BookPlanProps) {
  const [chapterId, setChapterId] = useState('')
  const [characterId, setCharacterId] = useState('')
  const [progress, setProgress] = useState<'all' | 'planned' | 'drafted'>('all')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [threadsOpen, setThreadsOpen] = useState(false)
  const [threadIds, setThreadIds] = useState<string[]>([])
  const [linkScene, setLinkScene] = useState<StructuralEntity>()
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [expandedSceneId, setExpandedSceneId] = useState('')
  const [movingId, setMovingId] = useState('')
  const [form, setForm] = useState<PlanFormTarget>()
  const draftRef = useRef('')
  const formVersion = useRef(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const lock = useRef(false)
  const scroll = useRef<HTMLElement>(null)
  const bookPosition = useRef(0)
  const chapters = useMemo(() => buildBookPlan(book.id, entities, entries), [book.id, entities, entries])
  const acts = useMemo(() => new Map(entities.filter(item => item.type === 'act' && item.bookId === book.id)
    .sort((a, b) => a.order - b.order).map(item => [item.id, item.title])), [book.id, entities])
  const characters = useMemo(() => availablePlanCharacters(entries), [entries])
  const activeChapter = chapters.find(item => item.chapter.id === chapterId)
  const activeCharacterId = characters.some(item => item.id === characterId) ? characterId : ''
  const threads = useMemo(() => readThreads(book), [book])
  const threadsById = useMemo(() => new Map(threads.map(thread => [thread.id, thread])), [threads])
  const timelines = useMemo(() => buildThreadTimelines(threads, chapters), [threads, chapters])
  const activeThreadIds = threadIds.filter(id => threadsById.has(id))
  const visibleChapters = filterBookPlan(chapters, {
    chapterId: activeChapter?.chapter.id, characterId: activeCharacterId, progress, threadIds: activeThreadIds,
  })
  const summaryBySource = useMemo(() => new Map(summaries.map(summary => [summary.sourceEntityId, summary.content])), [summaries])
  const moving = movingId && entities.find(item => item.type === 'scene' && item.id === movingId)
  const filterCount = Number(Boolean(activeCharacterId)) + Number(progress !== 'all') + activeThreadIds.length
  function leaveForm() {
    if (lock.current) return false
    if (form && draftRef.current !== initialPlanText(form) && !window.confirm('Discard your unsaved planning text?')) return false
    setForm(undefined)
    draftRef.current = ''
    setError('')
    setNotice('')
    return true
  }

  function startForm(next: PlanFormTarget) {
    if (!leaveForm()) return
    draftRef.current = initialPlanText(next)
    formVersion.current += 1
    setForm(next)
  }

  function focusChapter(id: string) {
    if (!leaveForm()) return
    if (scroll.current) {
      if (!activeChapter) bookPosition.current = scroll.current.scrollTop
      scroll.current.scrollTop = 0
    }
    setChapterId(id)
    setExpandedSceneId('')
    if (!id) requestAnimationFrame(() => { if (scroll.current) scroll.current.scrollTop = bookPosition.current })
  }

  async function run(action: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try { await action() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not update this plan.') }
    finally { lock.current = false; setBusy(false) }
  }

  async function openScene(scene: StructuralEntity) {
    if (!await onOpenScene(scene)) {
      throw new Error('Could not open this scene. It may have changed or been removed. Reopen Plan to refresh the scene list.')
    }
    setThreadsOpen(false)
  }

  function submit(text: string, startNextScene: () => void, parentId?: string) {
    if (!form) return
    void run(async () => {
      if (form.kind === 'description') {
        await onSavePlan(form.entity, { planDescription: text })
      } else if (form.kind === 'chapter') {
        await onCreateChapter(text, parentId)
        setChapterId('')
        setNotice('Chapter added.')
      } else {
        await onCreateScene(form.chapter.id, text, form.afterId)
        setNotice(`Scene added to ${form.chapter.title}.`)
        if (!form.afterId) {
          startNextScene()
          return
        }
      }
      setForm(undefined)
      draftRef.current = ''
    })
  }

  const formView = form && <PlanForm key={formVersion.current} target={form} busy={busy} error={error}
    draftRef={draftRef} bookId={book.id} acts={acts} onSubmit={submit} onCancel={leaveForm} />

  // A concurrent edit can move a scene out of the focused chapter or
  // active filters. Keep the writer's text and the conflict visible.
  const detachedDescription = form?.kind === 'description' && !visibleChapters.some(({ chapter, scenes }) =>
    chapter.id === form.entity.id || ((activeChapter || !collapsed.has(chapter.id))
      && expandedSceneId === form.entity.id && scenes.some(row => row.scene.id === form.entity.id)))

  function toggleChapter(id: string) {
    if (!leaveForm()) return
    setCollapsed(previous => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return <main hidden={!visible} className="book-plan" aria-label="Book plan" ref={scroll}>
    <header className="plan-header"><div>
      <IconButton variant="secondary" aria-label="Back to workspace" disabled={busy} onClick={() => { if (leaveForm()) onBack() }}><ArrowLeft /></IconButton>
      <div className="plan-heading"><h1>Plan</h1></div>
      <Button size="small" leadingIcon={<Plus />} disabled={busy} onClick={() => startForm({ kind: 'chapter', parentId: activeChapter?.chapter.parentId ?? book.id })}>Add chapter</Button>
    </div></header>
    <div className="plan-body">
      {form?.kind === 'chapter' && formView}
      {detachedDescription && <><p className="plan-muted">“{form.entity.title}” is no longer in this view.</p>{formView}</>}
      <div className="plan-toolbar">
        <Select aria-label="Planning scope" value={activeChapter?.chapter.id ?? ''} disabled={busy} onChange={event => focusChapter(event.target.value)}>
          <option value="">Whole book</option>
          {chapters.map(item => <option key={item.chapter.id} value={item.chapter.id}>{item.chapterLabel}</option>)}
        </Select>
        {onSaveThread && <Button variant="ghost" size="small" aria-label="Threads" aria-haspopup="dialog" leadingIcon={<GitFork />}
          disabled={busy} onClick={() => { if (leaveForm()) setThreadsOpen(true) }}>Threads</Button>}
        <Button variant={filtersOpen || filterCount ? 'secondary' : 'ghost'} size="small" aria-label="Filters" aria-expanded={filtersOpen}
          leadingIcon={<ListFilter />} onClick={() => setFiltersOpen(!filtersOpen)}>Filters{filterCount ? ` · ${filterCount}` : ''}</Button>
      </div>
      {filtersOpen && <div className="plan-filters">
        <Select label="Character" aria-label="Filter by character" value={activeCharacterId} disabled={busy} onChange={event => { if (leaveForm()) setCharacterId(event.target.value) }}>
          <option value="">All characters</option>
          {characters.map(entry => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
        </Select>
        <Select label="Writing progress" value={progress} disabled={busy} onChange={event => {
          const value = event.target.value
          if ((value === 'all' || value === 'planned' || value === 'drafted') && leaveForm()) setProgress(value)
        }}>
          <option value="all">All scenes</option><option value="planned">Planned, no draft yet</option><option value="drafted">With a draft</option>
        </Select>
        <ThreadFilters threads={threads} selected={activeThreadIds} disabled={busy} onChange={ids => { if (leaveForm()) setThreadIds(ids) }} />
        {filterCount > 0 && <Button variant="ghost" size="small" disabled={busy} onClick={() => { if (leaveForm()) { setCharacterId(''); setProgress('all'); setThreadIds([]) } }}>Clear filters</Button>}
      </div>}
      {error && !form && <p className="plan-error" role="alert">{error}</p>}
      {notice && <p className="plan-notice" role="status">{notice}</p>}
      {!chapters.length && <section className="plan-empty"><BookOpen aria-hidden="true" /><h2>Plan your first chapter</h2>
        <Button leadingIcon={<Plus />} disabled={busy} onClick={() => startForm({ kind: 'chapter', parentId: book.id })}>Add a chapter</Button></section>}
      {visibleChapters.map(({ chapter, chapterNumber, scenes, totalScenes }) => {
        const expanded = Boolean(activeChapter) || !collapsed.has(chapter.id)
        const actTitle = acts.get(chapter.parentId)
        const gap = Boolean(filterCount && !activeChapter && !scenes.length)
        return <section key={chapter.id} className={`plan-chapter${gap ? ' plan-chapter-gap' : ''}`} aria-label={chapter.title}>
          <header className="plan-chapter-heading">
            <div className="plan-chapter-copy">
              <small>Chapter {chapterNumber}{actTitle ? ` · ${actTitle}` : ''}</small>
              <h2>{activeChapter ? chapter.title : <button type="button" aria-label={`Focus on ${chapter.title}`} disabled={busy} onClick={() => focusChapter(chapter.id)}>{chapter.title}<ChevronRight aria-hidden="true" /></button>}</h2>
            </div>
            {gap && <small className="plan-gap-label">No matching scenes</small>}
            {!gap && !activeChapter && <IconButton aria-label={`${expanded ? 'Collapse' : 'Expand'} ${chapter.title}`} aria-expanded={expanded} disabled={busy} onClick={() => toggleChapter(chapter.id)}>
              {expanded ? <ChevronDown /> : <ChevronRight />}</IconButton>}
          </header>
          {form?.kind === 'description' && form.entity.id === chapter.id ? formView : !gap && <div className="plan-chapter-intent">
            {chapter.planDescription && <p>{chapter.planDescription}</p>}
            {activeChapter && <Button variant="ghost" size="small" leadingIcon={<Pencil />} disabled={busy} onClick={() => startForm({ kind: 'description', entity: chapter })}>
              {chapter.planDescription ? 'Edit chapter description' : 'Add chapter description'}</Button>}
          </div>}
          {!gap && !expanded && <p className="plan-muted">{filterCount ? `${scenes.length} of ${totalScenes} scenes` : `${totalScenes} ${totalScenes === 1 ? 'scene' : 'scenes'}`}</p>}
          {!gap && expanded && <>
            {scenes.length > 0 && <ol className="plan-timeline">{scenes.map(row => {
              const { scene } = row
              const selected = expandedSceneId === scene.id
              const displayTitle = sceneDisplayTitle(scene)
              const ideaAsTitle = displayTitle !== scene.title
              return <li key={scene.id}><article className={`plan-scene${selected ? ' is-expanded' : ''}`} aria-label={displayTitle}>
                <button className="plan-scene-toggle" type="button" aria-label={`Plan ${displayTitle}`} aria-describedby={`plan-chapter-${scene.id}`} aria-expanded={selected} disabled={busy}
                  onClick={() => { if (leaveForm()) setExpandedSceneId(selected ? '' : scene.id) }}>
                  <span id={`plan-chapter-${scene.id}`} className="plan-scene-meta"><span>{row.chapterLabel}</span><span>{row.hasDraft ? 'Drafted' : 'Planned'}</span></span>
                  <strong className={ideaAsTitle ? 'plan-idea-title' : undefined}>{displayTitle}</strong>
                  <ThreadIndicators links={readThreadLinks(scene)} threads={threadsById} />
                  {scene.planDescription && !ideaAsTitle && <span className="plan-scene-description">{scene.planDescription}</span>}
                  {!selected && row.characters.length > 0 && <span className="plan-character-list"><Users aria-hidden="true" />
                    {row.characters.map(link => link.entry.title).join(' · ')}</span>}
                </button>
                {selected && <ScenePlanDetails row={row} characters={characters} busy={busy}
                  summary={summaryBySource.get(scene.id)} summaryState={summaryStates[scene.id] ?? 'missing'}
                  descriptionEditor={form?.kind === 'description' && form.entity.id === scene.id ? formView : undefined}
                  threadEditor={onSaveThreadLinks && <SceneThreads scene={scene} threads={threadsById} disabled={busy}
                    onEdit={() => { if (leaveForm()) setLinkScene(scene) }} />}
                  onEdit={() => startForm({ kind: 'description', entity: scene })}
                  onCharacters={changes => { if (leaveForm()) void run(() => onSavePlan(scene, changes)) }}
                  onInsert={() => startForm({ kind: 'scene', chapter, afterId: scene.id })}
                  onMove={() => { if (leaveForm()) setMovingId(scene.id) }}
                  onOpen={() => { if (leaveForm()) void run(() => openScene(scene)) }} />}
              </article>
              {form?.kind === 'scene' && form.chapter.id === chapter.id && form.afterId === scene.id && formView}</li>
            })}</ol>}
            {!scenes.length && <p className="plan-muted">{totalScenes ? 'No matching scenes' : 'No scenes yet'}</p>}
            {form?.kind === 'scene' && form.chapter.id === chapter.id && !form.afterId ? formView : <Button className="plan-add-scene" size="small" variant="ghost" leadingIcon={<Plus />} disabled={busy}
              onClick={() => startForm({ kind: 'scene', chapter })}>Add scene</Button>}
          </>}
        </section>
      })}
    </div>
    {visible && threadsOpen && onSaveThread && <ThreadSheet timelines={timelines} onSave={onSaveThread}
      onOpenScene={openScene} onClose={() => setThreadsOpen(false)} />}
    {visible && linkScene && onSaveThreadLinks && <SceneThreadEditor scene={linkScene} threads={threads}
      onSave={onSaveThreadLinks} onClose={() => setLinkScene(undefined)} />}
    {moving && <MoveSceneDialog scene={moving} entities={entities} onMove={onMoveScene} onClose={() => setMovingId('')} />}
  </main>
}

// Keep the timeline's scroll and selection between visits without reconciling
// the whole book on every keystroke in the manuscript editor.
export default memo(BookPlan, (previous, next) => previous.visible === false && next.visible === false)
