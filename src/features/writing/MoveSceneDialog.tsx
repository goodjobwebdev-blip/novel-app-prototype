import { useRef, useState } from 'react'
import { orderedBookOutline, sceneDisplayTitle } from '../../data/outline-order'
import type { StructuralEntity } from '../../data/persistence'
import Button from '../../shared/ui/Button'
import Select from '../../shared/ui/Select'
import IllustrationModal from '../images/IllustrationModal'

export default function MoveSceneDialog({ scene, entities, onMove, onClose }: {
  scene: StructuralEntity
  entities: StructuralEntity[]
  onMove: (scene: StructuralEntity, chapter: StructuralEntity, beforeId?: string) => Promise<void>
  onClose: () => void
}) {
  const [chapterId, setChapterId] = useState('')
  const [beforeId, setBeforeId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const moving = useRef(false)
  const outline = orderedBookOutline(scene.bookId, entities)
  const chapters = outline.filter(item => item.type === 'chapter')
  const chapter = chapters.find(item => item.id === chapterId)
  const siblings = outline.filter(item => item.type === 'scene' && item.parentId === chapterId)

  async function move() {
    if (!chapter || moving.current) return
    moving.current = true
    setBusy(true)
    setError('')
    try {
      await onMove(scene, chapter, beforeId || undefined)
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not move this scene.')
    } finally {
      moving.current = false
      setBusy(false)
    }
  }

  return <IllustrationModal title={`Move scene · ${sceneDisplayTitle(scene)}`} onClose={() => { if (!moving.current) onClose() }} footer={<>
    <Button disabled={busy} onClick={onClose}>Cancel</Button>
    <Button variant="primary" loading={busy} disabled={!chapter} onClick={() => { void move() }}>Move scene</Button>
  </>}>
    <Select label="Destination chapter" aria-label="Destination chapter" value={chapterId} disabled={busy} onChange={event => {
      setChapterId(event.target.value)
      setBeforeId('')
      setError('')
    }}>
      <option value="">Choose a chapter</option>
      {chapters.map(item => {
        const act = entities.find(parent => parent.type === 'act' && parent.id === item.parentId)
        return <option key={item.id} value={item.id}>{act ? `${act.title} / ` : ''}{item.title}</option>
      })}
    </Select>
    <Select label="Scene position" aria-label="Scene position" value={beforeId} disabled={busy || !chapter} onChange={event => setBeforeId(event.target.value)}>
      <option value="">End of chapter</option>
      {siblings.map((item, index) => item.id !== scene.id && <option key={item.id} value={item.id}>Before scene {index + 1} · {sceneDisplayTitle(item)}</option>)}
    </Select>
    {error && <p role="alert">{error}</p>}
  </IllustrationModal>
}
