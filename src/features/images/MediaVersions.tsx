import { useEffect, useRef, useState } from 'react'
import { Columns2, Image, Play } from 'lucide-react'
import Button from '../../shared/ui/Button'
import SegmentedControl from '../../shared/ui/SegmentedControl'
import { organize, type Organization } from './gallery-organization'
import type { GalleryImage } from './image-generation-types'
import { useImageUrl } from './image-hooks'
import { centeredImageView } from './image-gestures'
import IllustrationModal from './IllustrationModal'
import GeneratedMedia from './GeneratedMedia'

type Props = {
  group: GalleryImage[]
  active: GalleryImage
  catalog: Organization
  select: (id: string) => void
}

function VersionTile({ asset, selected, title, onClick }: {
  asset: GalleryImage; selected: boolean; title: string; onClick: () => void
}) {
  const url = useImageUrl(asset.thumbnail?.size ? asset.thumbnail : asset.kind === 'video' ? undefined : asset.image)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (selected) button.current?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })
  }, [selected])
  return <Button ref={button} aria-label={title} aria-pressed={selected} title={title} onClick={onClick}>
    {url && <img alt="" src={url} loading="lazy" />}
    {asset.kind === 'video' && <Play fill="currentColor" />}
  </Button>
}

function Strip({ group, active, catalog, select, comparison }: Props & { comparison?: string }) {
  return <div className="version-strip" role="group" aria-label="Related media">
    {group.map((row, i) => comparison && row.id === comparison ? null : <VersionTile key={row.id} asset={row} selected={row.id === active.id} onClick={() => select(row.id)}
      title={(row.batch && comparison ? 'Output ' + row.batch.position : (row.kind === 'video' ? 'Clip ' : 'Version ') + (i + 1)) + ' · ' + (catalog.labels.get(row.id)?.name || row.prompt.slice(0, 60))} />)}
  </div>
}

function ComparisonImage({ asset }: { asset: GalleryImage }) {
  const [view, setView] = useState(centeredImageView)
  const url = useImageUrl(asset.image)
  return url && <GeneratedMedia asset={asset} url={url} view={view} onChange={setView} />
}

export function Compare({ group, active, catalog, close, alternatives }: Omit<Props, 'select'> & { close: () => void; alternatives?: boolean }) {
  const choices = group.filter(item => item.id !== active.id && (alternatives || item.kind !== 'video'))
  const [id, setId] = useState(choices[0].id)
  const [side, setSide] = useState<'original' | 'result'>('result')
  const other = choices.find(item => item.id === id) ?? choices[0]
  const label = (item: GalleryImage) => alternatives ? 'Output ' + item.batch?.position : 'Version ' + (group.indexOf(item) + 1)
  return <IllustrationModal fullScreen title={alternatives ? 'Compare outputs' : 'Compare versions'} onClose={close}>
    <SegmentedControl className="review-switch" fullWidth label={alternatives ? 'Compare outputs' : 'Compare versions'} value={side} onChange={setSide}
      options={[{ value: 'original', label: 'A · ' + label(active) }, { value: 'result', label: 'B · ' + label(other) }]} />
    <div className="review-preview comparing" data-view={side}>
      <div className="review-original"><strong>A · {label(active)}</strong><ComparisonImage asset={active} /></div>
      <div className="review-result"><strong>B · {label(other)}</strong><ComparisonImage key={other.id} asset={other} /></div>
    </div>
    {choices.length > 1 && <div className="compare-pick">
      <small>Choose B</small>
      <Strip group={alternatives ? group : group.filter(row => row.kind !== 'video')} active={other} catalog={catalog} comparison={active.id}
        select={id => { setId(id); setSide('result') }} />
    </div>}
  </IllustrationModal>
}

export default function MediaVersions(props: Props) {
  const { group, active, catalog } = props
  const [compare, setCompare] = useState(false)
  const [error, setError] = useState('')
  const cover = !!catalog.labels.get(active.id)?.cover
  const compareStills = active.kind !== 'video' && group.filter(item => item.kind !== 'video').length > 1
  const parent = group.find(row => row.id === active.lineage?.parent)
  const action = active.lineage?.action
  const relation = action === 'animate' ? 'Animation' : action === 'area' ? 'Area edit' : 'Variation'
  if (group.length < 2) return null
  return <section className="version-tools">
    <Strip {...props} />
    <div>
      <small>{action ? relation + (parent ? ' of #' + (group.indexOf(parent) + 1) : ' · original unavailable') : 'Original'}</small>
      {compareStills && <>
        <Button variant="ghost" leadingIcon={<Columns2 />} onClick={() => setCompare(true)}>Compare</Button>
        <Button variant="ghost" aria-pressed={cover} leadingIcon={<Image />} onClick={() => {
          void organize(active.bookId, { action: 'cover', asset: active, group }).catch(e => setError(e.message))
        }}>{cover ? 'Cover' : 'Set cover'}</Button>
      </>}
    </div>
    {error && <small role="alert">{error}</small>}
    {compare && compareStills && <Compare group={group} active={active} catalog={catalog} close={() => setCompare(false)} />}
  </section>
}
