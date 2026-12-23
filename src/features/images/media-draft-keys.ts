export function mediaDraftKeys(bookId?: string) {
  const owner = bookId ? 'book:' + bookId : 'library'
  return ['media-draft-v2:' + owner, 'media-sources-v2:' + owner, 'media-browser-v2:' + owner] as const
}
