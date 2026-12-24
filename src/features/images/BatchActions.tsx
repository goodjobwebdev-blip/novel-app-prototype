import { useState } from 'react'
import Button from '../../shared/ui/Button'
import Select from '../../shared/ui/Select'
import { listEntitiesByBook } from '../../data/persistence'
import { useImageQuery } from './image-hooks'
import type { GalleryImage } from './image-generation-types'
import { storyboard } from './storyboard'
import { changeSceneMedia, loadBookCatalog } from './scene-media'
import IllustrationModal from './IllustrationModal'

export default function AssignScene({ bookId, asset, close }: { bookId: string; asset: GalleryImage; close: () => void }) {
  const [target, choose] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const choices = useImageQuery(async () => {
    const [entities, catalog] = await Promise.all([listEntitiesByBook(bookId), loadBookCatalog(bookId)])
    return storyboard(bookId, entities, [], []).chapters.flatMap(chapter => chapter.scenes.flatMap(scene =>
      scene.drafts.map(draft => {
        const links = catalog.sceneLinks?.filter(link => link.sceneId === scene.id && link.draftId === draft.id)
        return { sceneId: scene.id, draftId: draft.id, key: JSON.stringify([scene.id, draft.id]),
          title: [chapter.title, scene.title, draft.name].join(' · '), linked: links?.find(link => link.assetId === asset.id), empty: !links?.length }
      })))
  }, [bookId, asset.id], [], true)
  const row = choices.data.find(choice => choice.key === target)
  async function save() {
    if (!row || busy) return
    setBusy(true)
    try {
      await changeSceneMedia(bookId, { sceneId: row.sceneId, draftId: row.draftId }, asset.id, row.linked ? 'primary' : 'link')
      close()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not link artwork.'); setBusy(false) }
  }
  return <IllustrationModal title="Scene artwork" onClose={() => { if (!busy) close() }}>
    <div className="media-sheet-body">
      <Select label="Scene and draft" value={target} onChange={event => choose(event.target.value)}>
        <option value="">Choose a draft…</option>
        {choices.data.map(item => <option key={item.key} value={item.key}>{item.title}</option>)}
      </Select>
      {row && <small>{row.linked?.primary ? 'Already primary artwork.' : row.linked ? 'This will replace the current primary. Both pictures stay linked.'
        : row.empty ? 'First artwork for this draft. It will become primary.' : 'The existing primary will stay in place.'}</small>}
      <Button variant="primary" loading={busy} disabled={!row || row.linked?.primary} onClick={() => void save()}>{row?.linked ? 'Make primary' : 'Link artwork'}</Button>
      {(error || choices.error) && <p role="alert">{error || choices.error}</p>}
    </div>
  </IllustrationModal>
}
