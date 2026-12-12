import IllustrationGestures from './IllustrationGestures'
import type { GalleryImage } from './image-generation-types'
import type { ImageView } from './image-gestures'

export default function GeneratedMedia({ asset, url, view, onChange }: {
  asset: GalleryImage; url: string; view: ImageView; onChange: (view: ImageView) => void
}) {
  return asset.kind === 'video'
    ? <video className="image-video-player" src={url} controls playsInline preload="metadata" />
    : <IllustrationGestures src={url} alt={asset.prompt || 'Book illustration'} image={asset} value={view} onChange={onChange} />
}
