import { FileDown, FileUp } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { readBookArchive, type StructuralEntity } from './persistence'
import { orderedBookChapters } from './outline-order'
import { isPlayableMain } from '../features/scene-drafts/scene-format.ts'
import { exportManuscript, type ManuscriptFormat } from './manuscript-export'
import { encodeBookArchive } from './book-archive'
import { importBookArchiveBlob } from './book-import'
import { formatBytes, imageStorageError } from '../features/images/illustration-image'
import BookSyncControls from '../features/sync/BookSyncControls'
import { IMAGE_CHANGED } from '../features/codex/CodexIllustration'
import Button from '../shared/ui/Button'
import Select from '../shared/ui/Select'

function downloadBookFile(file: Blob, filename: string) {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  try { link.click() }
  finally {
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
}

export function BookBackupImport({ onImported }: { onImported: (bookId: string) => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null)
  const working = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function restore(file: File) {
    if (working.current) return
    working.current = true
    setBusy(true)
    setError('')
    try {
      await onImported(await importBookArchiveBlob(file))
    } catch (error) { setError(imageStorageError(error)) }
    finally { working.current = false; setBusy(false) }
  }
  return <div className="book-backup-import"><input hidden ref={input} type="file" accept=".arcbook" aria-label="Import book backup file" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void restore(file) }} /><Button loading={busy} leadingIcon={<FileUp />} onClick={() => input.current?.click()}>{busy ? 'Importing…' : 'Import book backup'}</Button>{error && <p className="illustration-error" role="alert">{error}</p>}</div>
}

export default function BookStorage({ bookId, title, outline, beforeExport, onImported }: { bookId: string; title: string; outline: StructuralEntity[]; beforeExport: () => Promise<void>; onImported: (bookId: string) => Promise<void> }) {
  const [estimate, setEstimate] = useState<StorageEstimate>()
  const [persistent, setPersistent] = useState<boolean>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [chapterId, setChapterId] = useState('')
  const [format, setFormat] = useState<ManuscriptFormat>('md')
  const [exporting, setExporting] = useState(false)
  const [exportMessage, setExportMessage] = useState('')
  const [exportError, setExportError] = useState('')
  const working = useRef(false)
  async function refresh() {
    try { setEstimate(await navigator.storage?.estimate?.()); setPersistent(await navigator.storage?.persisted?.()) } catch { setEstimate(undefined) }
  }
  useEffect(() => {
    void refresh()
    window.addEventListener(IMAGE_CHANGED, refresh)
    return () => window.removeEventListener(IMAGE_CHANGED, refresh)
  }, [bookId])
  async function backup() {
    if (working.current) return
    working.current = true
    setBusy(true)
    setMessage('')
    try {
      await beforeExport()
      const data = await readBookArchive(bookId)
      const file = encodeBookArchive(data)
      const title = String(data.entities.find((entry) => entry.type === 'book')?.title ?? 'book').replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 80)
      downloadBookFile(file, `${title}-${new Date().toISOString().slice(0, 10)}.arcbook`)
      setMessage('Backup download started. Keep the file somewhere safe.')
    } catch (error) { setMessage(imageStorageError(error)) }
    finally { working.current = false; setBusy(false); void refresh() }
  }
  async function manuscript() {
    if (working.current) return
    working.current = true
    setExporting(true)
    setExportMessage('')
    setExportError('')
    try {
      await beforeExport()
      const { file, filename, warnings } = await exportManuscript(bookId, chapterId, format)
      if (warnings.length && !window.confirm(`${warnings.join('\n')}\n\nDownload the manuscript with these gaps marked?`)) return
      downloadBookFile(file, filename)
      setExportMessage(`Download started for ${filename}.`)
    } catch (error) { setExportError(error instanceof Error ? error.message : 'The manuscript could not be exported.') }
    finally { working.current = false; setExporting(false) }
  }
  const usage = estimate?.usage ?? 0
  const quota = estimate?.quota ?? 0
  const chapters = orderedBookChapters(bookId, outline)
  const acts = new Map(outline.filter(entity => entity.type === 'act').map(act => [act.id, act.title]))
  return <><section className="book-storage" aria-label="Manuscript export"><h3>Manuscript export</h3>
    <div className="book-field-pair">
      <Select label="Include" value={chapterId} disabled={exporting} onChange={event => setChapterId(event.target.value)}>
        <option value="">Whole book</option>
        {chapters.map(chapter => <option key={chapter.id} value={chapter.id}>{acts.has(chapter.parentId) ? `${acts.get(chapter.parentId)} / ` : ''}{chapter.title}</option>)}
      </Select>
      <Select label="File format" value={format} disabled={exporting} onChange={event => setFormat(event.target.value === 'html' ? 'html' : 'md')}>
        <option value="md">Markdown (.md)</option><option value="html">HTML (.html)</option>
      </Select>
    </div>
    {outline.some(item => isPlayableMain(item) && (!chapterId || item.parentId === chapterId)) &&
      <p className="illustration-help">Finished Visual Novels with published results appear as labeled transcripts. You'll see a warning before downloading a manuscript with gaps.</p>}
    <div className="book-storage-actions"><Button loading={exporting} disabled={busy || !chapters.length} onClick={() => { void manuscript() }}>Export manuscript</Button></div>
    {exportMessage && <p role="status" className="illustration-help">{exportMessage}</p>}
    {exportError && <p role="alert" className="illustration-error">{exportError}</p>}
  </section><section className="book-storage" aria-label="Storage and backups"><h3>Storage & backups</h3>
    <BookSyncControls bookId={bookId} title={title} beforeSync={beforeExport} onImported={onImported} onRemoteApplied={() => onImported(bookId)} />
    {quota > 0 ? <><label className="storage-meter-label">{formatBytes(usage)} used · {formatBytes(quota)} browser allowance<meter min={0} max={quota} value={Math.min(usage, quota)} low={quota * .7} high={quota * .85} optimum={0} /></label><p className="illustration-help">Estimate for all books and app data on this browser. Available disk space may be lower.</p>{usage / quota > .85 && <p className="illustration-error">Storage is nearly full. Export a backup and free space before adding images.</p>}</> : <p className="illustration-help">This browser does not report its storage allowance.</p>}
    <div className="book-storage-actions">
      <Button onClick={() => { void refresh() }}>Refresh usage</Button>
      {navigator.storage?.persist && <Button disabled={persistent === true} onClick={() => { void navigator.storage.persist().then((granted) => { setPersistent(granted); setMessage(granted ? 'Persistent storage enabled. Clearing browser data can still remove your books.' : 'The browser did not grant persistent storage. Download backups regularly.') }).catch(() => setMessage('Persistent storage is unavailable. Download backups regularly.')) }}>{persistent ? 'Storage protection enabled' : 'Protect local storage'}</Button>}
    </div>
    <p className="illustration-help">Backups include this book’s text, chats, history, settings and illustrations. API keys are excluded. Import creates a new book; add your API keys again afterward.</p>
    <div className="book-storage-actions">
      <Button loading={busy} disabled={exporting} leadingIcon={<FileDown />} onClick={() => { void backup() }}>{busy ? 'Preparing backup…' : 'Export book backup'}</Button>
      <BookBackupImport onImported={onImported} />
    </div>
    {message && <p role="status" className="illustration-help">{message}</p>}
  </section></>
}
