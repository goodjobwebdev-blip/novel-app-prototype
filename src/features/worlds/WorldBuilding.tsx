import { useCallback, useEffect, useRef, useState } from 'react'
import { BookOpen, Copy, Globe2, Pencil, Plus, Trash2, Unlink2, WandSparkles } from 'lucide-react'
import { getWorld, listBooks, type BookEntity, type CodexEntryEntity } from '../../data/persistence'
import { deleteWorldWithTombstone } from '../../data/world-archive'
import WorldSyncPanel from '../sync/WorldSyncPanel'
import CloudWorldImport from '../sync/CloudWorldImport'
import DeletedWorldSync from '../sync/DeletedWorldSync'
import { loadAiSettings } from '../../shared/ai/ai-settings'
import ActionMenu from '../../shared/ui/ActionMenu'
import Button from '../../shared/ui/Button'
import Select from '../../shared/ui/Select'
import BookWorldReview, { type LinkRequest } from './BookWorldReview'
import Disclosure from '../../shared/ui/Disclosure'
import { listWorldLibrary } from './world-library'
import Input from '../../shared/ui/Input'
import PanelHeader from '../../shared/ui/PanelHeader'
import ResourceListRow from '../../shared/ui/ResourceListRow'
import IllustrationModal from '../images/IllustrationModal'
import { loadSettingsProfiles, resolveProfileSettings } from '../settings/settings-profiles'
import { generateAutotitleSuggestion, prepareAutotitleRequest, type AutotitleRequest } from '../writing/autotitle-service'
import { copyWorldEntryToAllBooksAndRemove, createWorld, createBookInWorld, getWorldDeletionImpact, listWorldEntries, renameWorld, worldDemotionConflicts, type WorldDeletionImpact, type WorldEntity, type WorldTriggerConflict } from './world-service'
import TriggerConflictsDialog from './TriggerConflictsDialog'
import '../images/illustrations.css'
import './worlds.css'

const message = (reason: unknown) => reason instanceof Error ? reason.message : String(reason)
type WorldRecord = { world: WorldEntity; entries: CodexEntryEntity[]; books: BookEntity[]; impact: WorldDeletionImpact }

type PanelProps = {
  world: WorldEntity
  tab: 'world' | 'books'
  beforeChange: () => Promise<void>
  onOpenBook: (id: string) => void
  onRefresh: () => Promise<void>
  onHome: () => void
}

export function WorldWorkspacePanel(props: PanelProps) {
  return props.tab === 'books' ? <LinkedBooks key={props.world.id} {...props} /> : <WorldSettings {...props} />
}

function LinkedBooks({ world, beforeChange, onOpenBook, onRefresh }: PanelProps) {
  const { records: books, loading, error: loadError, reload } = useWorldLibrary(listBooks)
  const [menu, setMenu] = useState('')
  const [review, setReview] = useState<LinkRequest>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const creating = useRef(false)
  const linked = books.filter(book => book.worldId === world.id)
  const disabled = busy || loading || Boolean(loadError)
  const refresh = async () => { await Promise.all([reload(), onRefresh()]) }
  const create = async () => {
    if (creating.current || disabled || review) return
    creating.current = true
    setBusy(true); setError('')
    try {
      await beforeChange()
      await createBookInWorld(world.id, loadAiSettings())
      await refresh()
    } catch (reason) { setError(message(reason)) }
    finally { creating.current = false; setBusy(false) }
  }
  useEffect(() => {
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [reload])

  return <section className="linked-books" aria-label="Linked Books">
    <PanelHeader title="Books" actions={<Button leadingIcon={<Plus />} disabled={disabled || !!review}
      onClick={() => { void create() }}>New Book in this World</Button>} />
    {(error || loadError) && <p role="alert">{error || loadError} <Button onClick={() => { setError(''); void refresh().catch(reason => setError(message(reason))) }}>Retry</Button></p>}
    {loading && !books.length && <p role="status">Loading Books…</p>}
    {!loading && !loadError && !linked.length && <p>No Books linked. You can use this World on its own.</p>}
    {linked.map(book => <ResourceListRow key={book.id} icon={<BookOpen />} title={book.title}
      onOpen={() => { if (!busy) onOpenBook(book.id) }}
      actions={<ActionMenu title={book.title} open={menu === book.id} disabled={disabled}
        onClose={() => setMenu('')} onToggle={() => setMenu(menu === book.id ? '' : book.id)}
        actions={[{ label: 'Disconnect Book', icon: <Unlink2 />, disabled, onSelect: () => {
          setReview({ bookId: book.id, previousWorldId: world.id, nextWorldId: '' })
        } }]} />} />)}
    <Select label="Connect existing Book" aria-label="Connect existing Book" disabled={disabled}
      value={review?.nextWorldId ? review.bookId : ''} onChange={event => {
        const book = books.find(item => item.id === event.target.value)
        setReview(book && { bookId: book.id, previousWorldId: book.worldId ?? '', nextWorldId: world.id })
      }}>
      <option value="">Choose Book</option>
      {books.filter(book => book.worldId !== world.id).map(book => <option key={book.id} value={book.id}>{book.title}</option>)}
    </Select>
    {review && <BookWorldReview key={review.bookId} request={review} beforeChange={beforeChange} onRefresh={refresh}
      onBusyChange={setBusy} onClose={() => setReview(undefined)} />}
  </section>
}

function WorldSettings({ world, beforeChange, onRefresh, onHome }: PanelProps) {
  const loadWorld = useCallback(async () => {
    const [current, books] = await Promise.all([getWorld(world.id), listBooks()])
    if (!current) return []
    return [{ world: current, entries: await listWorldEntries(world.id), books: books.filter(book => book.worldId === world.id), impact: await getWorldDeletionImpact(world.id) }]
  }, [world.id])
  const { records, loading, error: loadError, reload } = useWorldLibrary(loadWorld)
  const record = records.find(item => item.world.id === world.id)
  return <section className="world-workspace-panel" aria-label="World settings">
    <PanelHeader title={world.title} eyebrow="World workspace" />
    {loadError && <p role="alert">{loadError}<Button onClick={() => { void reload() }}>Retry</Button></p>}
    {loading && <p role="status">Loading World…</p>}
    {record && <WorldActions record={record} disabled={loading} beforeChange={beforeChange} onDeleted={onRefresh} />}
    <WorldSyncPanel worldId={world.id} beforeSync={beforeChange} onRemoteApplied={onRefresh} />
    <p>Articles, Notes and Chat belong to this World. Only an empty World can be deleted; linked Books are disconnected, never deleted.</p>
    <Button onClick={onHome}>Home</Button>
    {record && record.books.length > 0 && <details><summary>Transfer World entries to all linked Books</summary>{record.entries.map(entry => <WorldEntryRow key={entry.id} entry={entry} worldId={world.id} books={record.books} disabled={loading} beforeChange={beforeChange} />)}</details>}
  </section>
}

// These views are mounted only after the parent has finished main-library startup.
function useWorldLibrary<T>(load: () => Promise<T[]>) {
  const [records, setRecords] = useState<T[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const request = useRef(0)
  const reload = useCallback(async () => {
    const token = ++request.current
    setLoading(true)
    setError('')
    try {
      const next = await load()
      if (token === request.current) setRecords(next)
    } catch (reason) {
      if (token === request.current) setError(message(reason))
    } finally {
      if (token === request.current) setLoading(false)
    }
  }, [load])
  useEffect(() => {
    let live = true, queued = false
    // One World mutation can notify every linked Book; coalesce that event burst.
    const refresh = () => {
      if (queued) return
      queued = true
      queueMicrotask(() => { queued = false; if (live) void reload() })
    }
    void reload()
    window.addEventListener('arc-worlds-changed', refresh)
    window.addEventListener('arc-entity-changed', refresh)
    return () => {
      live = false
      ++request.current
      window.removeEventListener('arc-worlds-changed', refresh)
      window.removeEventListener('arc-entity-changed', refresh)
    }
  }, [reload])
  return { records, loading, error, reload }
}

function NewWorldButton({ onOpen, disabled = false }: { onOpen: (id: string) => void; disabled?: boolean }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const live = useRef(false), lock = useRef(false)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const add = async () => {
    if (lock.current || disabled) return
    lock.current = true
    setBusy(true); setError('')
    try {
      const world = await createWorld()
      if (live.current) await onOpen(world.id)
    } catch (reason) {
      if (live.current) setError(message(reason))
    } finally {
      lock.current = false
      if (live.current) setBusy(false)
    }
  }
  return <div className="library-primary-action world-new-action"><Button variant="primary" size="large" leadingIcon={<Plus />} loading={busy} disabled={disabled} onClick={() => { void add() }}>New World</Button>{error && <p role="alert">{error}</p>}</div>
}

export function WorldsHomeSection({ onOpen, onConfigure }: {
  onOpen: (worldId: string) => void | Promise<void>
  onConfigure: () => void
}) {
  const { records, loading, error, reload } = useWorldLibrary(listWorldLibrary)
  const empty = !loading && !error && !records.length
  const imported = async (worldId: string) => { await reload(); await onOpen(worldId) }
  return <section className="worlds-home-section" aria-label="World library">
    <NewWorldButton disabled={loading || Boolean(error)} onOpen={onOpen} />
    {loading && <p role="status">Loading Worlds…</p>}
    {error && <p className="world-error" role="alert">{error} <Button size="small" onClick={() => { void reload() }}>Retry</Button></p>}
    {empty && <div className="world-library-empty">
      <h2>No Worlds yet</h2>
      <p>Start with a character, a place or an idea. Books are optional. You can link them later.</p>
    </div>}
    <Disclosure className="world-library-import" title="Import from archive or cloud" open={empty}>
      <CloudWorldImport onImported={imported} onConfigure={onConfigure} />
    </Disclosure>
    <DeletedWorldSync onRemoteApplied={reload} />
    {records.map(({ id, title, articleCount, bookCount, resume }) =>
      <ResourceListRow key={id} icon={<Globe2 />} title={title} onOpen={() => onOpen(id)} meta={<>
        {articleCount} {articleCount === 1 ? 'article' : 'articles'} · {bookCount} linked {bookCount === 1 ? 'Book' : 'Books'}
        {resume && <span className="world-library-resume">{resume.title ? `Continue with ${resume.title}` : 'Continue last article'}</span>}
      </>} />)}
  </section>
}

function WorldTitleDialog({ world, autotitle, onClose, beforeChange }: { world: WorldEntity; autotitle: boolean; onClose: () => void; beforeChange?: () => Promise<void> }) {
  const [title, setTitle] = useState(world.title)
  const [request, setRequest] = useState<AutotitleRequest>()
  const [suggestion, setSuggestion] = useState('')
  const [generating, setGenerating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const live = useRef(false), saveLock = useRef(false), generation = useRef(0), controller = useRef<AbortController | null>(null)
  const generate = useCallback(async () => {
    if (controller.current || saveLock.current) return
    const token = ++generation.current
    const abort = new AbortController()
    controller.current = abort
    setGenerating(true); setSuggestion(''); setRequest(undefined); setError('')
    try {
      await beforeChange?.()
      const settings = resolveProfileSettings(loadSettingsProfiles().defaults)
      const prepared = await prepareAutotitleRequest(world.id, world.id, settings)
      if (!live.current || token !== generation.current || abort.signal.aborted) return
      setRequest(prepared)
      const next = await generateAutotitleSuggestion(settings, prepared, abort.signal)
      if (live.current && token === generation.current && !abort.signal.aborted) setSuggestion(next)
    } catch (reason) {
      if (live.current && token === generation.current && !abort.signal.aborted) setError(message(reason))
    } finally {
      if (token === generation.current) {
        controller.current = null
        if (live.current) setGenerating(false)
      }
    }
  }, [world.id])
  useEffect(() => {
    live.current = true
    if (autotitle) void generate()
    return () => { live.current = false; ++generation.current; controller.current?.abort(); controller.current = null }
  }, [autotitle, generate])
  const stop = () => {
    ++generation.current
    controller.current?.abort(); controller.current = null
    setGenerating(false); setSuggestion(''); setRequest(undefined); setError('Generation stopped. Regenerate when ready.')
  }
  const save = async () => {
    const next = autotitle ? suggestion : title.trim()
    if (saveLock.current || generating || !next || (autotitle && !request)) return
    saveLock.current = true; setSaving(true); setError('')
    try {
      await beforeChange?.()
      await renameWorld(world.id, next, autotitle ? request!.expectedUpdatedAt : world.updatedAt)
      if (live.current) onClose()
    } catch (reason) {
      if (live.current) setError(message(reason))
    } finally {
      saveLock.current = false
      if (live.current) setSaving(false)
    }
  }
  return <IllustrationModal title={autotitle ? `Autotitle World · ${world.title}` : 'Rename World'} onClose={() => { if (!saveLock.current) onClose() }} footer={<>
    <Button disabled={saving} onClick={onClose}>Cancel</Button>
    {autotitle && (generating ? <Button variant="danger" onClick={stop}>Stop</Button> : <Button disabled={saving} onClick={() => { void generate() }}>Regenerate</Button>)}
    <Button variant="primary" loading={saving} disabled={generating || !(autotitle ? suggestion && request : title.trim())} onClick={() => { void save() }}>{autotitle ? 'Use title' : 'Save title'}</Button>
  </>}>
    {autotitle ? <div className="world-autotitle">
      <p className="world-help">Uses the global default text profile and this World’s Codex lore. Nothing changes until you accept a suggestion.</p>
      {generating && <p role="status">Generating suggestion…</p>}
      {suggestion && <div className="world-title-suggestion" aria-live="polite"><small>Suggested title</small><strong>{suggestion}</strong></div>}
      {request && <p className="world-help world-request-meta">{request.model} · ~{request.diagnostics.requestTokens.toLocaleString()} input tokens</p>}
    </div> : <Input label="World title" aria-label="World title" value={title} disabled={saving} onChange={event => setTitle(event.target.value)} />}
    {error && <p className="world-error" role="alert">{error}</p>}
  </IllustrationModal>
}

function WorldActions({ record, disabled, beforeChange, onDeleted }: { record: WorldRecord; disabled: boolean; beforeChange?: () => Promise<void>; onDeleted?: () => Promise<void> }) {
  const { world, books, entries } = record
  const [open, setOpen] = useState(false)
  const [dialog, setDialog] = useState<'rename' | 'autotitle' | 'delete'>()
  const [snapshot, setSnapshot] = useState(world)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const live = useRef(false), lock = useRef(false)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const show = (next: typeof dialog) => { setSnapshot(world); setError(''); setDialog(next) }
  const remove = async () => {
    if (lock.current || disabled || !record.impact.canDelete) return
    lock.current = true; setBusy(true); setError('')
    try {
      await beforeChange?.()
      await deleteWorldWithTombstone(world.id)
      await onDeleted?.()
      if (live.current) setDialog(undefined)
    } catch (reason) {
      if (live.current) setError(message(reason))
    } finally {
      lock.current = false
      if (live.current) setBusy(false)
    }
  }
  return <>
    <ActionMenu title={world.title} open={open} onToggle={() => setOpen(value => !value)} onClose={() => setOpen(false)} actions={[
      { label: 'Rename', icon: <Pencil />, disabled, onSelect: () => show('rename') },
      { label: 'Autotitle', icon: <WandSparkles />, disabled, onSelect: () => show('autotitle') },
      { label: 'Delete World', icon: <Trash2 />, danger: true, disabled: disabled || !record.impact.canDelete, onSelect: () => show('delete') },
    ]} />
    {!record.impact.canDelete && <p className="world-help">Only an empty World can be deleted. This World contains {record.impact.entries} articles (including archived), {record.impact.notes} Notes, {record.impact.chats} Chats and {record.impact.messages} messages.</p>}
    {(dialog === 'rename' || dialog === 'autotitle') && <WorldTitleDialog world={snapshot} autotitle={dialog === 'autotitle'} beforeChange={beforeChange} onClose={() => setDialog(undefined)} />}
    {dialog === 'delete' && <IllustrationModal title={`Delete World · ${world.title}`} onClose={() => { if (!lock.current) setDialog(undefined) }} footer={<><Button disabled={busy} onClick={() => setDialog(undefined)}>Cancel</Button><Button variant="danger" loading={busy} disabled={disabled || !record.impact.canDelete} onClick={() => { void remove() }}>Delete empty World</Button></>}>
      <p>Delete this empty World and its World-owned history and media? This cannot be undone.</p>
      <p>{books.length ? `${books.length} linked Books will be disconnected: ${books.map(book => book.title).join(', ')}. Their local content will remain.` : 'No Books are linked to this World.'}</p>
      {Boolean(entries.length) && <p>Only an empty World can be deleted. Its Codex entries must be moved first.</p>}
      {error && <p className="world-error" role="alert">{error}</p>}
    </IllustrationModal>}
  </>
}

function WorldEntryRow({ entry, worldId, books, disabled, beforeChange }: { entry: CodexEntryEntity; worldId: string; books: BookEntity[]; disabled: boolean; beforeChange?: () => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const [conflicts, setConflicts] = useState<WorldTriggerConflict[]>([])
  const [checking, setChecking] = useState(true)
  const [checkError, setCheckError] = useState('')
  const [dialog, setDialog] = useState<'conflicts' | 'copy'>()
  const [approvedBooks, setApprovedBooks] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const live = useRef(false), checkToken = useRef(0), lock = useRef(false)
  const check = useCallback(async () => {
    const token = ++checkToken.current
    setChecking(true); setCheckError('')
    try {
      const next = await worldDemotionConflicts(worldId, entry.id)
      if (!live.current || token !== checkToken.current) return false
      setConflicts(next)
      return true
    } catch (reason) {
      if (live.current && token === checkToken.current) setCheckError(message(reason))
      return false
    } finally {
      if (live.current && token === checkToken.current) setChecking(false)
    }
  }, [worldId, entry, books])
  useEffect(() => {
    live.current = true
    void check()
    return () => { live.current = false; ++checkToken.current }
  }, [check])
  const blocked = disabled || busy || checking || Boolean(checkError) || Boolean(conflicts.length) || !books.length
  const reason = !books.length ? 'Connect at least one Book before copying and removing this source.' : checking || disabled ? 'Checking linked Books and trigger conflicts…' : checkError || (conflicts.length ? 'Resolve trigger conflicts before copying and removing this source.' : '')
  const viewConflicts = async () => {
    if (await check()) { if (live.current) setDialog('conflicts') }
  }
  const copy = async () => {
    if (lock.current || blocked) return
    lock.current = true; setBusy(true); setError('')
    try {
      await beforeChange?.()
      const currentBooks = (await listBooks()).filter(book => book.worldId === worldId).map(book => book.id).sort()
      if (currentBooks.join('\n') !== [...approvedBooks].sort().join('\n')) throw new Error('Linked Books changed. Cancel and review the linked Books before confirming again.')
      await copyWorldEntryToAllBooksAndRemove(worldId, entry.id)
      if (live.current) setDialog(undefined)
    } catch (reason) {
      if (live.current) { setError(message(reason)); void check() }
    } finally {
      lock.current = false
      if (live.current) setBusy(false)
    }
  }
  return <article className="world-entry">
    <div className="world-entry-identity"><BookOpen aria-hidden="true" /><div><strong>{entry.title}</strong><small>{entry.category}</small></div>
      <ActionMenu title={entry.title} open={open} onToggle={() => setOpen(value => !value)} onClose={() => setOpen(false)} actions={[
        { label: 'Copy to all linked books and remove from World', icon: <Copy />, disabled: blocked, onSelect: () => { setApprovedBooks(books.map(book => book.id)); setError(''); setDialog('copy') } },
      ]} />
    </div>
    <div className="world-entry-controls"><Button size="small" variant="ghost" disabled={disabled || busy || checking} onClick={() => { void viewConflicts() }}>View trigger conflicts with Books</Button>{reason && <small className={checkError ? 'world-error' : 'world-help'} role={checkError ? 'alert' : undefined}>{reason}</small>}</div>
    {dialog === 'conflicts' && <TriggerConflictsDialog title={`Trigger conflicts · ${entry.title}`} conflicts={conflicts} onClose={() => setDialog(undefined)} />}
    {dialog === 'copy' && <IllustrationModal title={`Copy and remove · ${entry.title}`} onClose={() => { if (!lock.current) setDialog(undefined) }} footer={<><Button disabled={busy} onClick={() => setDialog(undefined)}>Cancel</Button><Button variant="danger" loading={busy} disabled={blocked} onClick={() => { void copy() }}>Copy to all Books and remove source</Button></>}>
      <p>Create an independent local copy in every linked Book, including Books that hide this entry, then remove the shared World source. This cannot be undone here.</p>
      <p>{books.length} linked Books: {books.map(book => book.title).join(', ')}.</p>
      <p>Future edits to the copies will no longer be shared. Trigger conflicts are checked again in the transaction; no partial copies are saved if the operation fails.</p>
      <p>Dependencies referring to the removed World source become unavailable and are removed; dependencies are not silently redirected to the independent copies.</p>
      {reason && <p className="world-help">{reason}</p>}{error && <p className="world-error" role="alert">{error}</p>}
    </IllustrationModal>}
  </article>
}
