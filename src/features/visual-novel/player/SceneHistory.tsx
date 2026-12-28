import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Maximize2, X } from 'lucide-react'
import Button, { IconButton } from '../../../shared/ui/Button'
import { useImageUrl } from '../../images/image-hooks'
import type { ScenePicture } from '../media/gallery'
import { useSceneViewer } from '../media/SceneViewer'
import { useScenePictures, type ReadPictures } from '../media/useScenePictures'
import type { PlayerTurn } from './VisualNovelPlayer'

type Props = {
  turns: readonly PlayerTurn[]
  busy: boolean
  readPictures?: ReadPictures
  onDelete: (turnId: string) => void
  onClose: () => void
}

function HistoryPicture({ picture, open }: { picture: ScenePicture; open: (button: HTMLButtonElement) => void }) {
  const [failed, setFailed] = useState<Blob>()
  const asset = picture.asset
  const thumb = useImageUrl(asset?.thumbnail)
  const full = useImageUrl(!asset?.thumbnail || failed === asset.thumbnail ? asset?.image : undefined)
  const url = full ?? thumb
  if (!asset || failed === asset.image) return null
  const label = `Illustration for turn ${picture.turn}, line ${picture.line}`
  return <button type="button" className="vn-history-picture" aria-haspopup="dialog"
    aria-label={label} onClick={event => open(event.currentTarget)}>
    {url && <img alt="" src={url} loading="lazy" onError={() => setFailed(full ? asset.image : asset.thumbnail)} />}
    <Maximize2 aria-hidden="true" />
  </button>
}

export function SceneHistory({ turns, busy, readPictures, onDelete, onClose }: Props) {
  const title = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const [target, setTarget] = useState<string | null>(null)
  const index = turns.findIndex(turn => turn.id === target)
  const activeCount = turns.length - index
  const count = Math.max(activeCount, turns[index]?.deletionCount ?? 0)
  const confirming = index >= 0
  const leave = () => confirming ? setTarget(null) : onClose()
  const pictures = useScenePictures(readPictures)
  const { open, viewer } = useSceneViewer(pictures?.rows, dialog)
  const byLine = useMemo(() => new Map(pictures?.rows?.filter(row => row.asset).map(row =>
    [JSON.stringify([row.shot.turnId, row.shot.elementIndex]), row])), [pictures?.rows])

  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])

  useLayoutEffect(() => {
    const node = dialog.current!
    if (confirming) node.querySelector('button')?.focus()
    else node.querySelector('h2')?.focus()
  }, [confirming])

  return <dialog ref={dialog} className="vn-history" aria-labelledby={title} onCancel={event => {
    event.preventDefault()
    leave()
  }}>
    {confirming ? <>
      <h2 id={title}>Delete from turn {index + 1}?</h2>
      <p>This will permanently remove {count} {count === 1 ? 'turn' : 'turns'}, including the current turn
        {count > activeCount ? ' and earlier versions' : ''}.</p>
      <div className="vn-row">
        <Button onClick={leave}>Cancel</Button>
        <Button variant="danger" disabled={busy} onClick={() => onDelete(turns[index].id)}>
          Delete {count} {count === 1 ? 'turn' : 'turns'}
        </Button>
      </div>
    </> : <>
      <header className="vn-row">
        <h2 id={title} tabIndex={-1}>History</h2>
        <IconButton aria-label="Close history" onClick={onClose}><X /></IconButton>
      </header>
      {pictures?.failed && <small role="status">Illustrations could not be loaded.</small>}
      <ol>
        {turns.map((turn, i) => <li key={turn.id}>
          <div className="vn-row">
            <h3>Turn {i + 1}</h3>
            <Button variant="ghost" disabled={busy} aria-label={`Delete from here, turn ${i + 1}`}
              onClick={() => setTarget(turn.id)}>Delete from here</Button>
          </div>
          {turn.playerResponse && <p><strong>You</strong>{turn.playerResponse}</p>}
          {turn.originalReply && <details className="vn-original-reply">
            <summary>Original input</summary>
            {turn.originalReply.map(part => <div key={part.kind}>
              {part.kind === 'say' ? 'Say' : 'Do'} · {part.text}
            </div>)}
          </details>}
          {turn.elements.map((line, j) => {
            const picture = byLine.get(JSON.stringify([turn.id, j]))
            return <div key={j} className="vn-history-line">
              {picture && <HistoryPicture picture={picture} open={button => open(picture, button)} />}
              <p><strong>{line.speakerLabel?.trim() || 'Narrator'}</strong>{line.text}</p>
            </div>
          })}
        </li>)}
      </ol>
    </>}
    {viewer}
  </dialog>
}
