import type { GalleryImage } from './image-generation-types'

export type ChatImageMode = 'discuss' | 'reference' | 'modify'
export type ChatImageAttach = (asset: GalleryImage, mode: ChatImageMode) => void | Promise<void>
