import { liveQuery } from 'dexie'
import { BookOpenText, ChevronRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { getLastWritingScene, type BookEntity } from '../data/persistence'

export default function ContinueWriting({ book, lastDocumentId, onContinue }: {
  book: BookEntity
  lastDocumentId?: string
  onContinue: (sceneId: string) => void
}) {
  const [scene, setScene] = useState<Awaited<ReturnType<typeof getLastWritingScene>>>()
  useEffect(() => {
    const subscription = liveQuery(() => getLastWritingScene(book.id, lastDocumentId)).subscribe({
      next: setScene,
      error: () => setScene(undefined),
    })
    return () => subscription.unsubscribe()
  }, [book.id, lastDocumentId])
  if (!scene) return null
  return <button type="button" className="continue-writing" onClick={() => onContinue(scene.id)}>
    <BookOpenText aria-hidden="true" /><span><strong>Continue writing</strong><small>{book.title} · {scene.title}</small></span><ChevronRight aria-hidden="true" />
  </button>
}
