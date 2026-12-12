import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { BookEntity, CodexEntryEntity, StructuralEntity } from '../../data/persistence'
import type { BookPromptValues } from '../../shared/ai/prompt-template'
import type { KeyedAsyncQueue } from '../../shared/utils/keyed-async-queue'
import type { EditorSelectionSnapshot, MarkdownEditorHandle } from '../editor/MarkdownEditor'
import type { SessionTracker } from '../editor/writing-session'
import type { QuickToolCapture } from '../writing/quick-tools'
import PlaceholderSheet, { type PlaceholderEdit } from './PlaceholderSheet'
import { commitPlaceholderPlan } from './placeholder-batch'
import { capturePlaceholder, createPlaceholder } from './placeholder-edit'
import type { PlaceholderBatch, ReplayPlaceholderBatch } from './placeholder-history'
import { validDescription, type PlaceholderOccurrence } from './placeholders'

type Props = {
  book: BookEntity | null
  scene: StructuralEntity | null
  alternateDraft?: boolean
  promptValues: (book: BookEntity) => BookPromptValues
  entities: StructuralEntity[]
  entries: CodexEntryEntity[]
  editor: RefObject<MarkdownEditorHandle | null>
  disabled: boolean
  report: (message: string) => void
  session: SessionTracker | null
  flush: () => Promise<boolean>
  queue: KeyedAsyncQueue
  onSaved: (active: StructuralEntity, updated: StructuralEntity[]) => void
}

type Target = { capture: QuickToolCapture; item?: PlaceholderOccurrence }
const stale = 'The scene changed. Open the placeholder again.'

export function usePlaceholders({
  book, scene, alternateDraft, promptValues, entities, entries, editor, disabled, report, session, flush, queue, onSaved,
}: Props) {
  const [target, setTarget] = useState<Target | null>(null)
  const [saving, setSaving] = useState(false)
  const pending = useRef(false)
  const restoreFocus = useRef<MarkdownEditorHandle | null>(null)
  useEffect(() => { setTarget(null) }, [scene?.id, book?.id])
  useLayoutEffect(() => {
    if (target) return
    // The editor is inert until the native dialog closes. Its trigger may
    // have disappeared with the resolved placeholder.
    if (restoreFocus.current && restoreFocus.current === editor.current) editor.current.focus()
    restoreFocus.current = null
  }, [target, editor])

  function open(item?: PlaceholderOccurrence) {
    if (disabled || pending.current || !book || scene?.type !== 'scene' || scene.bookId !== book.id || !editor.current) return
    const snapshot = capturePlaceholder(editor.current, item)
    if (!snapshot) { report(stale); return }
    setTarget({ capture: { bookId: book.id, book: promptValues(book), alternateDraft, document: scene, snapshot }, item })
  }

  function convert(snapshot: EditorSelectionSnapshot) {
    if (disabled || pending.current || !editor.current || !book || scene?.type !== 'scene' || scene.bookId !== book.id) return
    if (!validDescription(snapshot.text) || !createPlaceholder(editor.current, snapshot)) {
      report('Select a single line of prose outside existing placeholders and private blocks.')
    }
  }

  async function saveBatch(
    batch: PlaceholderBatch, direction: 'apply' | 'undo' | 'redo', current: () => boolean, applyActive: () => boolean,
  ) {
    const { plan, sceneId, origin } = batch
    const owner = editor.current
    const change = plan.changes.find(change => change.sceneId === sceneId)
    const expected = direction === 'undo' ? change?.after : change?.before
    const isCurrent = () => editor.current === owner && current()
    if (alternateDraft || pending.current || disabled || !owner || !change || sceneId !== scene?.id || plan.bookId !== book?.id || !isCurrent()
      || owner.captureSelection()?.document !== expected?.replace(/\r\n?/g, '\n')) throw new Error(stale)
    pending.current = true
    setSaving(true)
    try {
      // Flush the live scene through the workspace save queue before comparing
      // the confirmed manuscript against the database under a single lock.
      if (!await flush()) throw new Error('Save this scene before replacing placeholders across the book.')
      if (!isCurrent()) throw new Error(stale)
      await queue.run(sceneId, async () => {
        const updated = await commitPlaceholderPlan(plan, isCurrent, direction)
        if (!isCurrent() || !applyActive()) throw new Error(stale)
        const active = updated.find(item => item.id === sceneId)!
        onSaved(active, updated)
        // The editor's regular change listener accounts for the active scene.
        for (const other of plan.changes) {
          if (other.sceneId === sceneId) continue
          if (direction === 'undo') session?.record(other.after, other.before, origin, other.sceneId)
          else session?.record(other.before, other.after, origin, other.sceneId)
        }
      })
    } finally {
      pending.current = false
      setSaving(false)
    }
  }

  async function apply(edit: PlaceholderEdit) {
    if (disabled || !target || !editor.current || pending.current) throw new Error(stale)
    const { snapshot, document } = target.capture
    if (edit.kind === 'all') {
      const batch = { plan: edit.plan, sceneId: document.id, origin: edit.origin }
      const current = () => {
        const live = editor.current?.captureSelection()
        return live?.editorId === snapshot.editorId && live.revision === snapshot.revision
      }
      await saveBatch(batch, 'apply', current, () => Boolean(editor.current?.applyPlaceholderBatch(snapshot, batch)))
      restoreFocus.current = editor.current
      return
    }
    const ok = edit.kind === 'resolve'
      ? editor.current.replaceRange(snapshot, edit.text, false, edit.origin)
      : createPlaceholder(editor.current, snapshot, edit.description)
    if (!ok) throw new Error(stale)
    restoreFocus.current = editor.current
  }

  const replay: ReplayPlaceholderBatch = saveBatch
  const sheet = target && book && target.capture.bookId === book.id && target.capture.document.id === scene?.id
    ? <PlaceholderSheet alternateDraft={alternateDraft} capture={target.capture} item={target.item} book={book} entities={entities} entries={entries}
        onApply={apply} onClose={() => setTarget(null)} />
    : null
  return { open, convert, replay, sheet, busy: Boolean(sheet) || saving }
}
