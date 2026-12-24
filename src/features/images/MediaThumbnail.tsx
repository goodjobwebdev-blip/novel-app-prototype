import { useState } from 'react'
import { Image, Play } from 'lucide-react'
import type { GalleryImage } from './image-generation-types'
import { useImageUrl } from './image-hooks'

export function mediaCaption(asset: GalleryImage) {
  if (asset.batch) return (asset.preset?.definition.name ?? asset.prompt.slice(0, 40)) + ' · ' + asset.batch.position + '/' + asset.batch.count
  return asset.prompt.trim().replace(/\s+/g, ' ').slice(0, 80) ||
    (asset.entryId ? 'Codex illustration' : asset.kind === 'video' ? 'Saved video' : 'Saved image')
}

export function MediaThumbnail({ asset, previewOnly }: { asset: GalleryImage; previewOnly?: boolean }) {
  const video = asset.kind === 'video'
  const [failed, setFailed] = useState(false)
  const blob = !failed && asset.thumbnail?.size ? asset.thumbnail : video || previewOnly ? undefined : asset.image
  const url = useImageUrl(blob)
  const seconds = Math.round((asset.mediaDurationMs ?? 0) / 1000)
  return <>
    {url && <img loading="lazy" decoding="async" src={url} alt="" onError={() => setFailed(true)} />}
    {!blob && !video && <Image aria-hidden="true" />}
    {video && <span className="media-video-duration"><Play size={12} fill="currentColor" />
      {seconds ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') : 'Video'}
    </span>}
  </>
}
