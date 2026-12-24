import { useState } from 'react'
import Button from '../../shared/ui/Button'
import { database } from '../../data/persistence'
import type { GalleryImage } from './image-generation-types'
import { emptyOrganization } from './gallery-organization'
import { useImageQuery } from './image-hooks'
import IllustrationModal from './IllustrationModal'
import { Compare } from './MediaVersions'
import { MediaThumbnail } from './MediaThumbnail'
import type { ReviewItem } from './media-review'

export default function BatchOverview({ batch, close, keep, inspect }: {
  batch: ReviewItem[]; close: () => void; keep: (selected: string[]) => void; inspect: (item: ReviewItem) => void
}) {
  const [picked, setPicked] = useState<string[]>([])
  const [compare, setCompare] = useState(false)
  const { data, error } = useImageQuery(async () => {
    const db = await database()
    const rows: (GalleryImage | undefined)[] = await db.table('galleryImages').bulkGet(batch.map(item => item.assetId))
    return rows.filter((item): item is GalleryImage => !!item && !item.kept && !!item.batch && item.bookId === batch[0].bookId && item.batch.id === batch[0].batch?.id)
  }, [batch], [] as GalleryImage[], true)
  const selection = data.filter(row => picked.includes(row.id))
  const first = data[0]
  return <IllustrationModal title="Review batch" onClose={close}
    footer={<><Button disabled={selection.length !== 2} onClick={() => setCompare(true)}>Compare two</Button>
      <Button variant="primary" disabled={!selection.length} onClick={() => keep(selection.map(row => row.id))}>Keep selected ({selection.length})</Button></>}>
    <div className="media-sheet-body">
      {first && <strong>{first.preset?.definition.name ?? first.modelAlias} · {first.bookTitle || 'Library'}</strong>}
      <small>{data.length} ready of {batch[0].batch?.count}. Tap a preview to review individually. Unselected results stay for later.</small>
      {error && <p role="alert">{error}</p>}
      <div className="batch-overview">
        {data.map(asset => {
          const selected = picked.includes(asset.id)
          const item = batch.find(row => row.assetId === asset.id)!
          return <div key={asset.id}>
            <button type="button" className="image-result-preview" aria-label={'Review output ' + asset.batch!.position} onClick={() => inspect(item)}>
              <MediaThumbnail asset={asset} />
            </button>
            <Button aria-pressed={selected} onClick={() => setPicked(selected ? picked.filter(id => id !== asset.id) : [...picked, asset.id])}>
              {selected ? 'Selected' : 'Select'} {asset.batch!.position}
            </Button>
          </div>
        })}
      </div>
      {compare && selection.length === 2 && <Compare alternatives group={selection} active={selection[0]} catalog={emptyOrganization} close={() => setCompare(false)} />}
    </div>
  </IllustrationModal>
}
