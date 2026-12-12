import type { ChatImageAttach } from './chat-image-types'
import type { GalleryImage, GenerationSource } from './image-generation-types'
import ChatImageActions from './ChatImageActions'
import { ImageAssetPreview } from './ImageResults'

export default function SentChatImages({ sources, bookId, createdAt, onAttach }: {
  sources: GenerationSource[]; bookId: string; createdAt: number; onAttach: ChatImageAttach
}) {
  if (!sources.length) return null
  return <div className="chat-sent-images">{sources.map(source => {
    const asset: GalleryImage = {
      id: source.id, bookId, createdAt, kind: 'image', prompt: source.name || 'Chat image',
      image: source.data, thumbnail: source.data, width: source.width, height: source.height, kept: false,
    }
    return <ImageAssetPreview key={source.id} asset={asset} renderViewerActions={close =>
      <ChatImageActions asset={asset} onAttach={onAttach} onClose={close} />} />
  })}</div>
}
