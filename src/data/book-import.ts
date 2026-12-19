import { prepareBookCopy, decodeBookArchive } from './book-archive'
import { writeBookArchive } from './persistence'
import { checkStorageHeadroom } from '../features/images/illustration-image'

export async function importBookArchiveBlob(file: Blob, expectedBookId?: string): Promise<string> {
  const archive = await decodeBookArchive(file)
  if (expectedBookId && archive.entities.find(row => row.type === 'book')?.id !== expectedBookId) {
    throw new Error('The cloud archive belongs to a different book. Nothing was imported.')
  }
  await checkStorageHeadroom(file.size)
  const copy = await prepareBookCopy(archive)
  await writeBookArchive(copy.data)
  return copy.bookId
}
