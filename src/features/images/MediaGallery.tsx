import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, FolderCog, Heart, Images, Layers, LayoutGrid, PanelsTopLeft, Search } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import { collapseVersions, emptyOrganization, matchMedia, organization, versionGroups, versionKey } from './gallery-organization'
import { Collections, OrganizationFilters } from './MediaOrganization'
import Input from '../../shared/ui/Input'
import SegmentedControl from '../../shared/ui/SegmentedControl'
import { useImageQuery } from './image-hooks'
import { listGalleryImages } from './image-store'
import type { GalleryImage } from './image-generation-types'
import type { ImageWorkspaceProps, ImageWorkspaceState } from './ImageWorkspace'
import GalleryViewer from './GalleryViewer'
import { parkDraft } from './scene-composer'
import Storyboard from './StoryboardGallery'
import { mediaCaption, MediaThumbnail } from './MediaThumbnail'
export { mediaCaption, MediaThumbnail } from './MediaThumbnail'
import './media-gallery.css'

type Browser = ImageWorkspaceState['gallery']

type GalleryProps = Pick<ImageWorkspaceProps, 'bookId' | 'state' | 'onStateChange' | 'onOpenScene' | 'onCreateScene'>

export function ImageGalleryView(props: GalleryProps) {
  const { bookId, state, onStateChange, onOpenScene, onCreateScene } = props
  const { gallery } = state
  const [selection, setSelection] = useState<string[]>()
  const previous = useRef<Browser['storyboard']>(undefined)
  if (!bookId || !onOpenScene || !onCreateScene) return <GalleryGrid {...props} selection={selection} setSelection={setSelection} />
  return <>
    <SegmentedControl fullWidth label="Gallery view" className="media-gallery-view" disabled={!!selection}
      value={gallery.storyboard ? 'storyboard' : 'grid'}
      options={[{ value: 'grid', label: 'Grid', icon: <LayoutGrid /> }, { value: 'storyboard', label: 'Storyboard', icon: <PanelsTopLeft /> }]}
      onChange={view => {
        if (gallery.storyboard) previous.current = gallery.storyboard
        onStateChange({ ...state, gallery: { ...gallery, storyboard: view === 'storyboard' ? previous.current ?? {} : undefined } })
      }} />
    {gallery.storyboard ? <Storyboard bookId={bookId} state={state} board={gallery.storyboard}
      onStateChange={onStateChange} onCreateScene={onCreateScene} onOpenScene={onOpenScene} />
      : <GalleryGrid {...props} selection={selection} setSelection={setSelection} />}
  </>
}

function GalleryGrid({ bookId, state, onStateChange, selection, setSelection }: GalleryProps & {
  selection?: string[]
  setSelection: (ids?: string[]) => void
}) {
  const { gallery } = state
  const { filter = 'all', query, limit } = gallery
  const scope = bookId && gallery.scope === 'book' ? 'book' : 'all'
  const [revision, retry] = useState(0)
  const { data: assets, error } = useImageQuery<GalleryImage[] | undefined>(() => listGalleryImages(scope === 'book' ? bookId : undefined), [scope, bookId, revision], undefined, true)
  const [selected, setSelected] = useState<string>()
  const [sheet, setSheet] = useState<'collections' | 'organize'>()
  const owner = scope === 'book' ? bookId : undefined
  const { data: catalog, error: catalogError } = useImageQuery(() => organization(owner), [owner], emptyOrganization, true)
  const [notice, setNotice] = useState('')
  const grid = useRef<HTMLDivElement>(null)
  const restored = useRef(false)
  const current = useRef({ state, onStateChange })
  current.current = { state, onStateChange }
  function update(patch: Partial<Browser>) {
    const { state, onStateChange } = current.current
    onStateChange({ ...state, gallery: { ...state.gallery, ...patch } })
  }
  const matches = useMemo(() => matchMedia(assets ?? [], catalog, query, gallery.collection, gallery.favorites).filter(asset => {
    if (scope === 'book' && asset.bookId !== bookId) return false
    if (filter === 'videos') return asset.kind === 'video'
    if (filter === 'images') return asset.kind !== 'video'
    return filter !== 'codex' || !!asset.illustrationId
  }), [assets, bookId, filter, scope, query, catalog, gallery.collection, gallery.favorites])
  const groups = useMemo(() => versionGroups(assets ?? []), [assets])
  const grouped = gallery.grouped && !selection
  const visible = useMemo(() => grouped ? collapseVersions(matches, catalog) : matches, [matches, catalog, grouped])
  const active = selected && assets?.find(row => row.id === selected)
  const related = active ? groups.get(versionKey(active)) ?? [] : []
  const representative = (id?: string) => {
    const row = assets?.find(item => item.id === id)
    if (!row || !grouped || row.kind === 'video') return id
    return visible.find(item => item.kind !== 'video' && versionKey(item) === versionKey(row))?.id ?? id
  }
  const anchorId = representative(gallery.anchor)
  const picked = useMemo(() => {
    const ids = new Set(selection)
    return assets?.filter(asset => ids.has(asset.id)) ?? []
  }, [selection, assets])
  const anchorIndex = visible.findIndex(asset => asset.id === anchorId)
  const loaded = Math.max(limit, Math.ceil((anchorIndex + 1) / 40) * 40)
  const tileId = representative(selected)
  const index = visible.findIndex(asset => asset.id === tileId)
  const tile = (id?: string) => Array.from(grid.current?.querySelectorAll<HTMLButtonElement>('[data-asset]') ?? []).find(button => button.dataset.asset === id)
  const container = () => grid.current?.closest<HTMLElement>('.image-workspace-content')
  useLayoutEffect(() => {
    if (!assets || restored.current) return
    restored.current = true
    const panel = container()
    if (panel) panel.scrollTop = gallery.scroll ?? 0
    const anchor = tile(anchorId)
    if (anchor) {
      anchor.scrollIntoView?.({ block: 'nearest' })
      anchor.focus({ preventScroll: true })
    }
  }, [assets])
  useEffect(() => {
    const panel = container()
    if (!panel) return
    let timer: ReturnType<typeof setTimeout>
    const saveScroll = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (!selected && current.current.state.gallery.scroll !== panel.scrollTop) {
          update({ scroll: panel.scrollTop, anchor: undefined })
        }
      }, 120)
    }
    panel.addEventListener('scroll', saveScroll)
    return () => { clearTimeout(timer); panel.removeEventListener('scroll', saveScroll) }
  }, [selected])
  useEffect(() => {
    if (selected && assets && index < 0) {
      setSelected(undefined)
      setNotice('This item is no longer available.')
      grid.current?.focus({ preventScroll: true })
    }
  }, [index, assets, selected])
  function choose(asset: GalleryImage, position: number) {
    setNotice('')
    setSelected(asset.id)
    update({ anchor: asset.id, limit: Math.max(limit, Math.ceil((position + 1) / 40) * 40), scroll: container()?.scrollTop })
  }
  function close() {
    setSelected(undefined)
    const target = tile(tileId)
    window.setTimeout(() => {
      if (!target?.isConnected) return
      target.scrollIntoView?.({ block: 'nearest' })
      target.focus({ preventScroll: true })
    }, 0)
  }
  function changeFilters(patch: Partial<Browser>) {
    setNotice('')
    update({ limit: 40, scroll: 0, anchor: undefined, ...patch })
  }
  const filtered = query.trim() || filter !== 'all' || gallery.collection || gallery.favorites
  return <section className="media-gallery" aria-label="Gallery">
    <div className="media-gallery-tools">
      <Input type="search" aria-label="Search gallery" placeholder="Search media" leadingIcon={<Search />} value={query} onChange={event => changeFilters({ query: event.target.value })} />
      {bookId && <select aria-label="Gallery scope" value={scope} onChange={event => {
        setSelection(undefined)
        changeFilters({ scope: event.target.value === 'all' ? 'all' : 'book', collection: undefined })
      }}>
        <option value="book">This book</option><option value="all">All on device</option>
      </select>}
    </div>
    <SegmentedControl fullWidth label="Media filter" value={filter} onChange={filter => changeFilters({ filter })} options={[
      { value: 'all', label: 'All' }, { value: 'images', label: 'Images' }, { value: 'videos', label: 'Videos' }, { value: 'codex', label: 'Codex' },
    ]} />
    <div className="media-organize-bar">
      <OrganizationFilters data={catalog} filter={gallery} change={changeFilters} scoped={!!owner} />
      {!selection && <IconButton aria-label="Group versions" title="Group versions" variant="ghost" aria-pressed={!!grouped}
        onClick={() => changeFilters({ grouped: !grouped })}><Layers /></IconButton>}
      <IconButton aria-label="Manage collections" title="Manage collections" variant="ghost" onClick={() => setSheet('collections')}><FolderCog /></IconButton>
      <Button variant="ghost" onClick={() => setSelection(selection ? undefined : [])}>{selection ? 'Cancel' : 'Select'}</Button>
    </div>
    {catalogError && <p role="alert">{catalogError}</p>}
    {sheet && <Collections data={catalog} assets={sheet === 'organize' ? picked : []} bookId={owner}
      onDeleted={id => { if (gallery.collection === id) changeFilters({ collection: undefined }) }}
      close={() => { if (sheet === 'organize') setSelection(undefined); setSheet(undefined) }} />}
    {notice && <p role="status">{notice}</p>}
    <div className="image-gallery-grid" ref={grid} tabIndex={-1}>
      {visible.slice(0, loaded).map((asset, position) => {
        const label = catalog.labels.get(asset.id)
        const name = label?.name || mediaCaption(asset)
        const checked = selection?.includes(asset.id)
        const total = grouped && asset.kind !== 'video' ? groups.get(versionKey(asset))?.filter(item => item.kind !== 'video').length ?? 0 : 0
        const origin = scope === 'all' ? asset.bookTitle || (asset.bookId ? 'Previous book' : 'Library') : ''
        return <article key={asset.id}>
          <button type="button" className="image-result-preview" data-asset={asset.id} aria-pressed={checked} onClick={() => {
              if (selection) setSelection(checked ? selection.filter(id => id !== asset.id) : [...selection, asset.id])
              else choose(asset, position)
            }}
            aria-label={`${selection ? 'Select' : 'View'} ${asset.kind ?? 'image'} · ${name}`} aria-description={origin || undefined}>
            <MediaThumbnail asset={asset} />
            {total > 1 && <span className="media-video-duration">{total} versions</span>}
            {label?.favorite && <span className="media-heart"><Heart fill="currentColor" /></span>}
            {selection && <span className="media-check">{checked && <Check />}</span>}
          </button>
          <p>{name}</p>
          {origin && <small>{origin}</small>}
        </article>
      })}
    </div>
    {error ? <div className="media-empty"><p role="alert">{error}</p><Button onClick={() => retry(revision + 1)}>Try again</Button></div>
      : !assets ? <p role="status">Loading gallery…</p>
      : !visible.length && <div className="media-empty">
        <Images size={32} />
        {filtered ? <><strong>No matching media</strong><Button size="large" onClick={() => changeFilters({ query: '', filter: 'all', collection: undefined, favorites: false })}>Clear filters</Button></>
          : <><strong>{scope === 'book' ? 'No saved media in this book' : 'No saved media yet'}</strong>
            <Button size="large" variant="primary" onClick={() => onStateChange({ ...state, tab: 'generate' })}>Create media</Button></>}
      </div>}
    {loaded < visible.length && <Button className="media-more" size="large" onClick={() => update({ limit: loaded + 40 })}>Show more media</Button>}
    {selection && <div className="media-bulk">
      <Button variant="primary" size="large" disabled={!picked.length} onClick={() => setSheet('organize')}>Organize ({picked.length})</Button>
    </div>}
    {index >= 0 && active && <GalleryViewer group={related} catalog={catalog} asset={active} position={index} count={visible.length} bookId={bookId}
      onMove={position => choose(visible[position], position)} onClose={close}
      draft={state.draft} onUse={(draft, park) => onStateChange({ ...state, draft, fromGallery: true, tab: 'generate',
        parked: park ? parkDraft(state.draft, state.parked) : state.parked })}
      onDone={message => { setNotice(message); setSelected(undefined) }} />}
  </section>
}
