import { useImageUrl } from './image-hooks'
import { useLayoutEffect, useRef } from 'react'
import IllustrationGestures from './IllustrationGestures'
import type { GalleryImage } from './image-generation-types'
import type { ImageView } from './image-gestures'

export default function GeneratedMedia({ asset, url, view, onChange, onBrowse, alt }: {
  asset: GalleryImage; url: string; view: ImageView; onChange: (view: ImageView) => void
  onBrowse?: (delta: number) => void; alt?: string
}) {
  const poster = useImageUrl(asset.kind === 'video' && asset.thumbnail?.type.startsWith('image/') ? asset.thumbnail : undefined)
  const player = useRef<HTMLVideoElement>(null)
  useLayoutEffect(() => {
    const element = player.current
    return () => { if (element && !element.paused) element.pause() }
  }, [url])
  return asset.kind === 'video'
    ? <video poster={poster} ref={player} className="image-video-player" src={url} controls playsInline preload="metadata" />
    : <IllustrationGestures src={url} onBrowse={onBrowse} alt={alt || asset.prompt || 'Book illustration'} image={asset} value={view} onChange={onChange} />
}
