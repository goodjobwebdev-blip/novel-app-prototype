import { Download } from 'lucide-react'
import type { GalleryImage } from './image-generation-types'

export function MediaDownload({ asset, url, compact }: { asset: GalleryImage; url: string; compact?: boolean }) {
  const kind = asset.kind ?? 'image'
  const extension = asset.image.type === 'image/jpeg' ? 'jpg' : asset.image.type === 'image/webp' ? 'webp' : asset.image.type === 'video/webm' ? 'webm' : kind === 'video' ? 'mp4' : 'png'
  const label = compact ? 'Download original image' : `Download ${kind}`
  return <a className="image-download" href={url} download={`arc-${kind}-${asset.id}.${extension}`}
    aria-label={label} title={label}><Download aria-hidden="true" size={18} />{!compact && label}</a>
}
