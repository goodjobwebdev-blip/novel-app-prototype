import { database } from '../../data/persistence'
import { arcPresets, type ArcPreset, type ArcScope } from './arc-presets'

const globalKey = 'arc-presets-global-v1'

// Book presets travel with existing snapshots of the book. Global instructions
// stay in the local database and never enter an individual book's archive.
async function read(bookId: string, scope: ArcScope, db: Awaited<ReturnType<typeof database>>) {
  if (scope === 'global') return arcPresets((await db.table('meta').get(globalKey))?.value)
  const book = await db.table('entities').get(bookId)
  if (book?.type !== 'book') throw new Error('This book is no longer available.')
  return arcPresets(book.arcPresets)
}

export async function listArcPresets(bookId: string, scope: ArcScope) {
  return read(bookId, scope, await database())
}

export async function updateArcPreset(bookId: string, scope: ArcScope, before: ArcPreset | null, after: ArcPreset | null) {
  const db = await database()
  return db.transaction('rw', db.table(scope === 'global' ? 'meta' : 'entities'), async () => {
    const items = await read(bookId, scope, db)
    const current = items.find(item => item.id === (before ?? after)?.id)
    if (before ? (!current || current.title !== before.title || current.instruction !== before.instruction
      || current.favorite !== before.favorite) : current) {
      throw new Error('This preset changed elsewhere. Reopen Arc presets to refresh it.')
    }
    const next = items.filter(item => item !== current)
    if (after) next.push({ ...after, title: after.title.trim() })
    arcPresets(next)
    if (scope === 'global') await db.table('meta').put({ key: globalKey, value: next })
    else await db.table('entities').update(bookId, { arcPresets: next, updatedAt: Date.now() })
    return next
  })
}
