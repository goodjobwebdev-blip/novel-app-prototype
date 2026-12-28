import { useId } from 'react'
import type { SettingsProfileUsage } from '../../data/persistence'
import Select from '../../shared/ui/Select'
import type { ImageProvider } from '../images/image-generation-types'
import { imageProviderNames } from '../images/image-settings'
import { illustrationChoice, type IllustrationChoice } from '../visual-novel/media/illustrationSizes'
import { profileMedia, type BookProfileSelections, type SettingsProfileLibrary } from './settings-profiles'
import type { VisualNovelModels } from './visual-novel-profile-schema'

type Group = { id: string; profile: string; books: string[]; choice: IllustrationChoice }

export function bookIllustrationChoice(library: SettingsProfileLibrary, selections: Pick<BookProfileSelections, 'image' | 'video'>,
  alias: string, ratio?: string): IllustrationChoice {
  try {
    return illustrationChoice(profileMedia(library, selections), alias, ratio)
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Check this Book’s Images and Video profiles.' }
  }
}

export function illustrationPreview(library: SettingsProfileLibrary, usage: SettingsProfileUsage[], alias: string, ratio?: string) {
  const books = usage.flatMap(book => book.media ? [{ ...book.media, title: book.title }] : [])
  const linked = new Set(books.map(book => book.image))
  const images = library.profiles.filter(profile => profile.kind === 'image' && (!books.length || linked.has(profile.id)))
  const aliases = new Map<string, Set<ImageProvider>>()
  for (const image of images) {
    for (const model of image.media!.favorites) {
      const providers = aliases.get(model.alias) ?? new Set<ImageProvider>()
      providers.add(model.provider)
      aliases.set(model.alias, providers)
    }
  }

  // Resolve each pair once. The Video assignment can contribute a video-only
  // alias or conflict with an Images favorite, just as it can in play.
  const groups = new Map<string, Group>()
  for (const book of books) {
    const id = JSON.stringify([book.image, book.video])
    const existing = groups.get(id)
    if (existing) {
      existing.books.push(book.title)
      continue
    }
    const profile = images.find(image => image.id === book.image)?.name ?? 'Missing Images profile'
    groups.set(id, { id, profile, books: [book.title], choice: bookIllustrationChoice(library, book, alias, ratio) })
  }

  // A new, unassigned profile can be configured before a Book uses it.
  if (!books.length) {
    const matches = aliases.has(alias)
      ? images.filter(image => image.media!.favorites.some(model => model.alias === alias))
      : images.filter(image => image.id === library.defaults.image)
    for (const { id, name, media } of matches) {
      groups.set(id, { id, profile: name, books: [], choice: illustrationChoice(media!, alias, ratio) })
    }
  }
  const results = [...groups.values()]
  const blocked = results.filter(group => group.choice.error)
  return { groups: [...blocked, ...results.filter(group => !group.choice.error)], aliases, count: books.length,
    affected: blocked.reduce((total, group) => total + group.books.length, 0) }
}

export function IllustrationModelFields({ preview, value, onChange }: {
  preview?: ReturnType<typeof illustrationPreview>
  value: VisualNovelModels
  onChange: (value: VisualNovelModels) => void
}) {
  const status = useId()
  const { imageAlias, illustrationRatio: selected } = value
  const { groups = [], aliases = new Map<string, Set<ImageProvider>>(), count = 0, affected = 0 } = preview ?? {}
  const choices = new Map<string, Set<string>>()
  for (const { choice } of groups) {
    for (const [ratio, size] of choice.sizes ?? []) {
      const sizes = choices.get(ratio) ?? new Set<string>()
      if (!size.kind) sizes.add(`${size.width} × ${size.height}`)
      choices.set(ratio, sizes)
    }
  }
  const rows = groups.map(({ id, books, profile, choice }) => {
    const { model, size, error, needsReference } = choice
    return <div key={id} className="vn-illustration-result">
      <div><strong>{books.join(', ') || profile}</strong>{books.length > 0 && ' · Images / ' + profile}</div>
      {model && <div>{!imageAlias && model.alias + ' · '}{imageProviderNames[model.provider]} · {model.id}{size && ' · ' + size}</div>}
      {error ? <span className="vn-illustration-warning">{error}</span>
        : needsReference ? 'Each shot needs a reference image. Choose a text-to-image model to illustrate without one.'
        : 'Ready for automatic illustrations'}
    </div>
  })
  return <>
    <Select label="Illustration model" value={imageAlias} disabled={!preview} aria-describedby={status}
      onChange={event => onChange({ ...value, imageAlias: event.target.value })}>
      <option value="">Use the Book’s default image model</option>
      {imageAlias && !aliases.has(imageAlias) && <option value={imageAlias}>{imageAlias}{preview && ' · Unavailable'}</option>}
      {Array.from(aliases, ([alias, providers]) =>
        <option key={alias} value={alias}>{alias} · {[...providers].map(provider => imageProviderNames[provider]).join(' / ')}
          {providers.size === 1 && providers.has('novelai') && ' (manual only)'}</option>)}
    </Select>
    <Select label="Illustration aspect ratio" value={selected ?? ''} disabled={!preview || (!choices.size && !selected)}
      aria-describedby={status} onChange={event => onChange({ ...value, illustrationRatio: event.target.value || undefined })}>
      <option value="">Model default</option>
      {selected && !choices.has(selected) && <option value={selected}>{selected}{preview && ' · Unavailable'}</option>}
      {Array.from(choices, ([ratio, sizes]) => {
        const [width, height] = ratio.split(':').map(Number)
        const shape = width < height ? 'Portrait' : width > height ? 'Landscape' : 'Square'
        return <option key={ratio} value={ratio}>{shape} · {ratio}{sizes.size === 1 && ' · ' + [...sizes][0]}</option>
      })}
    </Select>
    <div className="vn-illustration-check" role="status" id={status}>
      {!preview ? 'Check linked Books above for availability.' : <>
        {!count && <strong>No linked Books · Images profile preview</strong>}
        {count > 2 && affected > 0 && <strong>Automatic illustrations unavailable for {affected} of {count} Books</strong>}
        {rows.slice(0, 2)}
        {rows.length > 2 && <details className="vn-quick-profiles">
          <summary>Show {rows.length - 2} more</summary>{rows.slice(2)}
        </details>}
        {affected > 0 && count > 1 && <div className="vn-illustration-help">For one Book, change its Images profile in Book settings → Profiles.</div>}
      </>}
    </div>
  </>
}
