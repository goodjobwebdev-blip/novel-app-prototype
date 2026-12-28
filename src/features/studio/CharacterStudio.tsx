import { useState } from 'react'
import { ArrowLeft, ChevronRight, Copy, Pencil, Plus, Sparkles } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import Select from '../../shared/ui/Select'
import IllustrationModal from '../images/IllustrationModal'
import { useImageQuery } from '../images/image-hooks'
import { entryArtwork, type CodexStill } from '../images/codex-media'
import { loadBookCatalog } from '../images/scene-media'
import type { StandaloneDraft } from '../images/media-composer'
import type { SceneTarget } from '../images/media-catalog'
import type { GalleryImage } from '../images/image-generation-types'
import { builtins } from '../images/generation-presets'
import { database } from '../../data/persistence'
import CodexIllustration from '../codex/CodexIllustration'
import { ReferenceList } from '../codex/VisualReferences'
import { CharacterPicker, Inspector, Portrait } from './Artwork'
import { resolveLook, visualText, type Look } from './character'
import { IdentityEditor, LookEditor, newLook } from './Editors'
import { Prepare, type StudioAction } from './Prepare'
import { studioData } from './studio-service'
import './studio.css'

type Props = {
  bookId: string; initial?: string; draft: StandaloneDraft; attach?: boolean; suggested?: string[]
  close: () => void; apply: (draft: StandaloneDraft, park: boolean) => void
}
const shortcuts = builtins.filter(row => ['portrait','figure','turnaround','expression','outfit','scene','animate'].includes(row.id))

export default function CharacterStudio(props: Props) {
  const { bookId, initial, draft, close, suggested, attach } = props
  const [id, pick] = useState(initial)
  const back = () => initial || !id ? close() : pick(undefined)
  return <IllustrationModal title={id ? 'Character Studio' : 'Choose a character'} onClose={back}
    headerActions={id && !initial && <IconButton aria-label="All characters" onClick={back}><ArrowLeft /></IconButton>}>
    <div hidden={!!id}>{!initial && <CharacterPicker bookId={bookId} suggested={suggested ?? []}
      selected={attach ? draft.cast?.map(row => row.entryId) ?? [] : []} pick={pick} />}</div>
    {id && <Overview key={id} {...props} id={id} />}
  </IllustrationModal>
}

function Overview({ id, bookId, draft, apply, attach }: Props & { id: string }) {
  const [selection, select] = useState<string | undefined>(() => attach ? draft.cast?.find(item => item.entryId === id)?.lookId : undefined)
  const [destination, setDestination] = useState<SceneTarget | undefined>(attach ? draft.sceneTarget : undefined)
  const [identity, editIdentity] = useState(false)
  const [editor, edit] = useState<Look>()
  const [references, manage] = useState(false)
  const [actions, showActions] = useState(false)
  const [action, prepare] = useState<StudioAction>()
  const [inspect, view] = useState<CodexStill | GalleryImage>()
  const { data: record, error } = useImageQuery(async () => studioData(bookId, id, destination),
    [bookId, id, destination], undefined, true)
  const visible = record && resolveLook(record.wardrobe, record.scenes, destination, selection, record.limited)
  const entry = record?.entry
  const { data: art, error: artError } = useImageQuery(async () => entry && entryArtwork(bookId, entry),
    [bookId, entry?.id, entry?.bookId, entry?.primaryImageId], undefined, true)
  const assets = [...new Set(visible?.eligible.flatMap(item => item.artwork ?? []) ?? [])]
  const { data: stills } = useImageQuery(async () => {
    if (!assets.length) return []
    const rows: GalleryImage[] = await (await database()).table('galleryImages').bulkGet(assets)
    return rows.filter(item => item?.kept && item.kind !== 'video' && item.bookId === bookId)
  }, [bookId, JSON.stringify(assets)], [] as GalleryImage[], true)
  const catalog = useImageQuery(async () => loadBookCatalog(bookId), [bookId], undefined, true)
  if (error || artError) return <p role="alert">{error || artError}</p>
  if (!entry || !record || !visible || !art) return <p role="status">Loading character…</p>
  const { wardrobe, scenes } = record
  const { look, reason, eligible, issue } = visible
  const reserved = new Set(wardrobe.looks.flatMap(item => [item.preview, ...item.references]))
  const allowed = new Set(eligible.flatMap(item => [item.preview, ...item.references]))
  const available = art.filter(item => !reserved.has(item.id) || allowed.has(item.id))
  const base = available.find(item => !item.slot) ?? available.find(item => !reserved.has(item.id))
  const preview = (item?: Look) => art.find(row => row.id === item?.preview) ?? stills.find(row => row.id === item?.preview)
    ?? art.find(row => item?.references.includes(row.id)) ?? base
  const hero = preview(look)
  const lines = visualText(entry.visualIdentity, look)
  const scene = scenes.find(item => item.id === destination?.sceneId)
  // Pin even an automatic Look while reviewing. A deleted Look must require a new choice.
  function review(next: StudioAction) {
    select(look?.id ?? '')
    prepare(next)
  }
  function changeScene(next?: SceneTarget) {
    prepare(undefined)
    setDestination(next)
  }
  const styles = attach ? draft.direction : undefined
  return <div className="studio media-sheet-body">
    <div className="studio-heading"><h3>{entry.title}</h3><small>{entry.worldId ? 'World' : 'Book'}</small></div>
    {hero ? <Button className="studio-hero" aria-label="Inspect artwork" onClick={() => view(hero)}>
      <Portrait blob={hero.image} title={entry.title} />
    </Button> : <div className="studio-blank"><Portrait title="" />Ready for a first portrait</div>}
    {destination && <small>{scene?.title} · {scene?.drafts.find(row => row.id === destination.draftId)?.name}</small>}
    <div className="studio-heading"><strong>{look?.name ?? 'Base identity'}</strong>
      <small>{reason === 'Base identity' ? 'Looks' : reason}</small>
      <IconButton aria-label="New Look" onClick={() => edit(newLook())}><Plus /></IconButton>
    </div>
    <div className="studio-strip" aria-label="Looks">
      {[undefined, ...eligible].map(item => <Button className="studio-tile" key={item?.id ?? 'base'}
        aria-pressed={!issue && look?.id === item?.id} onClick={() => select(item?.id ?? '')}>
        <span className="studio-art"><Portrait blob={preview(item)?.thumbnail} title="" /></span>
        {item?.name ?? 'Base'}{item?.id && wardrobe.preferred === item.id && <small>Default</small>}
      </Button>)}

    </div>
    {issue && <small role="alert">{issue}</small>}
    {look?.anchor && <small>{scenes.find(item => item.id === look.anchor?.sceneId)?.title ?? 'Missing scene · Edit this Look'}</small>}
    {attach ? <Button variant="primary" disabled={!!issue} onClick={() => review({ target: destination })}>Consistency & references</Button>
      : <Button variant="primary" leadingIcon={<Sparkles />} onClick={() => showActions(true)}>Create artwork</Button>}
    {look && <div className="studio-actions">
      <Button leadingIcon={<Pencil />} onClick={() => edit(look)}>Edit Look</Button>
      <Button leadingIcon={<Copy />} onClick={() => edit(newLook(look))}>Duplicate</Button>
    </div>}
    <Button className="studio-row" trailingIcon={<ChevronRight />} onClick={() => editIdentity(true)}>
      <strong>Visual identity</strong><small>{lines.join(' · ') || 'Describe their appearance'}</small>
    </Button>
    {available.length === art.length ? <Button className="studio-row" trailingIcon={<ChevronRight />} onClick={() => manage(true)}>
      <strong>References · {available.length}</strong><small>Primary illustration, sheets and variations</small>
    </Button> : <small>Only references for this story position are shown in controls. Manage all images in Codex.</small>}
    {look?.artwork?.length ? <><strong>Saved artwork</strong><div className="studio-strip">
      {look.artwork.map(assetId => {
        const saved = stills.find(item => item.id === assetId)
        return saved ? <Button key={assetId} className="studio-tile" onClick={() => view(saved)}>
          <span className="studio-art"><Portrait blob={saved.thumbnail} title="Inspect saved still" /></span>
        </Button> : <small key={assetId}>Still unavailable</small>
      })}
    </div></> : null}
    {inspect && <Inspector item={inspect} close={() => view(undefined)} />}
    {identity && <IdentityEditor record={record} sceneId={destination?.sceneId} close={() => editIdentity(false)} />}
    {editor && <LookEditor record={record} scenes={scenes} art={available} initial={editor}
      close={() => edit(undefined)} done={next => { select(next); edit(undefined) }} />}
    {references && available.length === art.length && <IllustrationModal title="References" onClose={() => manage(false)}>
      <div className="studio media-sheet-body visual-references">
        {entry.worldId && <small>These images are shared with all Books in this World.</small>}
        <CodexIllustration entry={entry} workspaceId={bookId} readOnly={false}><strong>Primary illustration</strong></CodexIllustration>
        <ReferenceList entryId={entry.id} workspaceId={bookId} readOnly={false} onBeforeChange={async () => {
          if (entry.worldId && !window.confirm('Update shared references for every Book in this World?')) throw new Error('No changes saved.')
        }} />
      </div>
    </IllustrationModal>}
    {actions && (!action || issue) && <IllustrationModal title="Create artwork" onClose={() => { prepare(undefined); showActions(false) }}>
      <div className="studio media-sheet-body">
        <Select label="Scene context (optional)" value={destination?.sceneId ?? ''} onChange={e => {
          const next = scenes.find(item => item.id === e.target.value)
          changeScene(next && { sceneId: next.id, draftId: next.drafts[0].id })
        }}><option value="">No scene</option>{scenes.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}</Select>
        {scene && scene.drafts.length > 1 && <Select label="Draft" value={destination?.draftId} onChange={e => changeScene({ sceneId: scene.id, draftId: e.target.value })}>
          {scene.drafts.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </Select>}
        <Select label={'Look · ' + reason} value={issue ? 'choose' : look?.id ?? ''} onChange={e => { prepare(undefined); select(e.target.value) }}>
          {issue && <option disabled value="choose">Choose a Look</option>}
          <option value="">Base identity</option>
          {eligible.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </Select>
        {issue && <small role="alert">{issue}</small>}
        {shortcuts.map(preset => <Button key={preset.id} disabled={!!issue} trailingIcon={<ChevronRight />}
          onClick={() => review({ preset, target: destination })}>{preset.id === 'scene' ? 'Place in a scene' : preset.id === 'animate' ? 'Animate portrait' : preset.name}</Button>)}
      </div>
    </IllustrationModal>}
    {action && !issue && catalog.error && <p role="alert">{catalog.error}</p>}
    {action && !issue && catalog.data && <Prepare record={record} look={look} art={available} action={action} draft={draft}
      direction={styles === 'skip' ? undefined : styles ?? catalog.data.artDirection}
      close={() => prepare(undefined)} apply={apply} />}
  </div>
}
