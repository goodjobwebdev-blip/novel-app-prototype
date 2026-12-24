import { database } from '../../data/persistence'
import { readCatalog, writeCatalog } from './media-catalog'
import { cleanPreset, portablePresets, type Preset, type PresetLibrary } from './generation-presets'

export async function presetShelf(owner?: string): Promise<PresetLibrary> {
  const catalog = await readCatalog(await database(), owner)
  return catalog.presets ?? { custom: [], favorites: [] }
}

type Change = { save: Preset; previous?: Preset } | { remove: Preset } | { favorite: string }

export async function changePresets(owner: string | undefined, action: Change) {
  const db = await database()
  await db.transaction('rw', db.table('meta'), db.table('entities'), async () => {
    const book = owner && await db.table('entities').get(owner)
    if (owner && book?.type !== 'book') throw new Error('This Book no longer exists.')
    const catalog = await readCatalog(db, owner)
    const shelf = catalog.presets ?? { custom: [], favorites: [] }
    if ('favorite' in action) {
      const id = action.favorite
      shelf.favorites = shelf.favorites.includes(id) ? shelf.favorites.filter(item => item !== id) : [...shelf.favorites, id]
    } else {
      const previous = 'remove' in action ? action.remove : action.previous
      const id = 'remove' in action ? action.remove.id : action.save.id
      const saved = shelf.custom.find(item => item.id === id)
      if (JSON.stringify(saved) !== JSON.stringify(previous)) throw new Error('This preset changed elsewhere. Reopen it before editing.')
      shelf.custom = shelf.custom.filter(item => item.id !== id)
      if ('save' in action) shelf.custom.unshift(cleanPreset(action.save))
    }
    catalog.presets = portablePresets(shelf)
    if (!catalog.presets.custom.length && !catalog.presets.favorites.length) delete catalog.presets
    await writeCatalog(db, owner, catalog)
    if (owner) await db.table('entities').update(owner, { updatedAt: Math.max(Date.now(), book.updatedAt + 1) })
  })
}
