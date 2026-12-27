import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { getEntity, type EditableEntity, type StructuralEntity } from '../../data/persistence'
import Button from '../../shared/ui/Button'
import type { KeyedAsyncQueue } from '../../shared/utils/keyed-async-queue'
import DraftSheet from './DraftSheet'
import { capturePlayVersions, changeSceneDrafts, sceneDraftKey, sceneDrafts, type DraftAction, type DraftFormat, type DraftKey } from './drafts'
import './draft-selector.css'

type SheetTarget = { scene: StructuralEntity; initialFormat?: DraftFormat; versions: Awaited<ReturnType<typeof capturePlayVersions>> }

export function useSceneDrafts({ scene, bookId, disabled, queue, flush, capture, onUpdate, onOpen, report }: {
  scene?: StructuralEntity
  bookId?: string
  disabled: boolean
  queue: KeyedAsyncQueue
  flush: () => Promise<boolean>
  capture: () => () => boolean
  onUpdate: (updated: StructuralEntity, draftChanged: boolean, content: string) => void
  onOpen: (sceneId: string, draftId: string) => Promise<void>
  report: (message: string) => void
}) {
  // Read synchronously in debounced, lifecycle and queued saves. A save for
  // one editor must never follow a later selection within the same scene.
  const selected = useRef<DraftKey | null>(null)
  const [sheet, setSheet] = useState<SheetTarget>()
  const target = sheet?.scene
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const scope = useRef(0)
  useLayoutEffect(() => {
    setSheet(undefined)
    return () => { scope.current++ }
  }, [bookId])

  function active(entity?: EditableEntity | null) {
    if (entity?.type !== 'scene') return
    const drafts = sceneDrafts(entity)
    const selection = selected.current
    if (selection && selection.bookId === entity.bookId && selection.sceneId === entity.id) {
      return drafts.find(item => item.id === selection.draftId) ?? drafts[0]
    }
    return drafts[0]
  }
  function bind(entity?: EditableEntity | null, id?: string) {
    selected.current = entity?.type === 'scene' ? sceneDraftKey(entity, id ?? sceneDrafts(entity)[0].id) : null
  }
  const current = active(scene)
  const alternate = Boolean(current && !current.main)
  const editorKey = scene && current && current.id !== 'original' ? scene.id + '/draft/' + current.id : scene?.id
  function captureTarget(epoch = scope.current) {
    const sameEditor = capture()
    return () => scope.current === epoch && sameEditor()
  }
  async function run(task: (valid: () => boolean) => Promise<void>) {
    if (pending.current) return
    if (disabled) { report('Finish the current edit before managing drafts.'); return }
    pending.current = true
    setBusy(true)
    const epoch = scope.current
    const valid = captureTarget(epoch)
    try {
      if (!await flush()) throw new Error('Save the current draft before continuing.')
      if (valid()) await task(valid)
    } catch (error) {
      if (scope.current === epoch) {
        setSheet(undefined)
        report(error instanceof Error ? error.message : 'Could not update scene drafts.')
      }
    } finally { pending.current = false; setBusy(false) }
  }

  function open(entity: StructuralEntity, initialFormat?: DraftFormat) {
    void run(async valid => {
      const row = await getEntity<StructuralEntity>(entity.id)
      if (!valid()) return
      if (!row || row.type !== 'scene' || row.bookId !== bookId || row.bookId !== entity.bookId
        || row.createdAt !== entity.createdAt || row.worldId !== undefined || row.hiddenInBook) {
        throw new Error('This scene is no longer available.')
      }
      const versions = await capturePlayVersions(row)
      if (valid()) setSheet({ scene: row, initialFormat, versions })
    })
  }
  async function choose(entity: StructuralEntity, id: string) {
    setSheet(undefined)
    await onOpen(entity.id, id)
  }
  function change(action: DraftAction) {
    if (!target) return
    void run(async valid => {
      const checked = action.type === 'delete' ? { ...action, expectedPlay: sheet?.versions.get(action.id) } : action
      const updated = await queue.run(target.id, async () => valid() ? changeSceneDrafts(target, checked) : undefined)
      if (!updated || !valid()) return
      const next = sceneDrafts(updated)
      const editing = scene?.id === target.id
      const retained = editing && next.find(item => item.id === current?.id)
      const visible = retained || next[0]
      if (editing) bind(updated, visible.id)
      onUpdate(updated, editing && !retained, visible.content)
      if (action.type === 'create') await choose(updated, next[next.length - 1].id)
      else {
        // Deleting the open draft intentionally switches editors in onUpdate.
        // Guard the sheet refresh against changes after that switch.
        const stillCurrent = captureTarget()
        const versions = await capturePlayVersions(updated)
        if (stillCurrent()) setSheet({ scene: updated, versions })
      }
    })
  }

  return {
    active, bind, alternate, editorKey, open, busy,
    selector: scene && current && (current.format === 'visualNovel' || sceneDrafts(scene).length > 1) &&
      <Button className="scene-draft-selector" size="small" variant="ghost" aria-label="Scene drafts"
        aria-haspopup="dialog" disabled={busy || disabled} onClick={() => open(scene)} trailingIcon={<ChevronDown />}>
        {current.name}{current.main ? ' · Main' : ''}
      </Button>,
    sheet: target && target.bookId === bookId && <DraftSheet
      sceneTitle={target.title} initialFormat={sheet?.initialFormat} drafts={sceneDrafts(target)} activeId={active(target)!.id} busy={busy || disabled}
      onSelect={id => { void run(() => choose(target, id)) }} onAction={change}
      onClose={() => { if (!pending.current) setSheet(undefined) }} />,
  }
}
