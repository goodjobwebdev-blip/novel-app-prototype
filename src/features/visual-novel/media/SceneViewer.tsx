import { Fragment, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Check, ChevronLeft, ChevronRight, Info } from 'lucide-react'
import SegmentedControl from '../../../shared/ui/SegmentedControl'
import Button, { IconButton } from '../../../shared/ui/Button'
import GeneratedMedia from '../../images/GeneratedMedia'
import IllustrationModal from '../../images/IllustrationModal'
import { MediaDownload } from '../../images/MediaDownload'
import type { GalleryImage } from '../../images/image-generation-types'
import { centeredImageView } from '../../images/image-gestures'
import { useImageUrl } from '../../images/image-hooks'
import { imageProviderNames } from '../../images/image-settings'
import { checkedRecipe } from '../../images/novelai-recipe'
import { imageStorageError } from '../../images/illustration-image'
import { restoreIllustration, type ScenePicture } from './gallery'
import '../../images/illustrations.css'
import './viewer.css'

function pictureRecipe(asset: GalleryImage) {
  try {
    return checkedRecipe(asset)
  } catch {
    // Missing or invalid optional metadata must not block the original image.
    return undefined
  }
}

function GenerationDetails({ asset, id }: { asset: GalleryImage; id: string }) {
  const recipe = pictureRecipe(asset)
  const requested = asset.requestedSize
  const differentSize = requested && requested !== `${asset.width}x${asset.height}`
  return <aside className="vn-viewer-details" id={id} aria-label="Generation details" tabIndex={0}>
    <h3>Generation details</h3>
    <dl>
      <dt>Prompt</dt><dd>{asset.prompt || 'Not recorded'}</dd>
      {asset.revisedPrompt && <><dt>Provider prompt</dt><dd>{asset.revisedPrompt}</dd></>}
      {recipe?.characters.map((character, i) => <Fragment key={i}>
        <dt>Character prompt{recipe.characters.length > 1 && ` ${i + 1}`}</dt><dd>{character.positive}</dd>
        {character.negative && <><dt>Character negative prompt</dt><dd>{character.negative}</dd></>}
      </Fragment>)}
      {recipe && <><dt>Negative prompt</dt><dd>{recipe.negative || 'None'}</dd></>}
      {asset.provider && <><dt>Provider</dt><dd>{imageProviderNames[asset.provider]}</dd></>}
      <dt>Model</dt><dd>{asset.modelAlias || asset.model || 'Not recorded'}
        {asset.modelAlias && asset.model && asset.model !== asset.modelAlias && ` (${asset.model})`}</dd>
      <dt>Dimensions</dt><dd>{asset.width} × {asset.height}{differentSize && ` (requested ${requested})`}</dd>
      {asset.seed !== undefined && <><dt>Seed</dt><dd>{asset.seed}</dd></>}
      {recipe && <>
        {recipe.submittedSeed !== asset.seed && <><dt>Submitted seed</dt><dd>{recipe.submittedSeed}</dd></>}
        <dt>Steps</dt><dd>{recipe.sampling.steps}</dd>
        <dt>Guidance</dt><dd>{recipe.sampling.scale}</dd>
        <dt>Sampler</dt><dd>{recipe.sampler}</dd>
        <dt>Noise schedule</dt><dd>{recipe.noiseSchedule}</dd>
      </>}
      <dt>Created</dt><dd>{new Date(asset.createdAt).toLocaleString()}</dd>
      {asset.durationMs !== undefined && <><dt>Generation time</dt><dd>{(asset.durationMs / 1000).toLocaleString()} s</dd></>}
      {asset.cost !== undefined && <><dt>Provider cost</dt><dd>${asset.cost.toFixed(4)}</dd></>}
    </dl>
  </aside>
}

function Artwork({ asset, url, alt, browse }: {
  asset: GalleryImage; url: string; alt: string; browse: (delta: number) => void
}) {
  const [view, setView] = useState(centeredImageView)
  return <GeneratedMedia asset={asset} url={url} alt={alt} view={view} onChange={setView} onBrowse={browse} />
}

function Versions({ picture, inspecting, select }: {
  picture: ScenePicture; inspecting: boolean; select: (id?: string) => void
}) {
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  async function restore() {
    setWorking(true)
    try {
      await restoreIllustration(picture.shot)
    } catch (reason) {
      setError(imageStorageError(reason))
    } finally {
      setWorking(false)
    }
  }
  return <>
    <div className="vn-viewer-versions">
      <SegmentedControl label="Illustration version" value={inspecting ? 'previous' : 'current'}
        options={[{ value: 'current', label: 'Current' }, { value: 'previous', label: 'Previous' }]}
        onChange={value => { setError(''); select(value === 'previous' ? picture.previous?.id : undefined) }} />
      {inspecting ? <Button variant="primary" size="small" disabled={picture.pending || working}
        onClick={() => void restore()}>Use this version</Button>
        : <span role="status"><Check size={16} aria-hidden="true" /> In use</span>}
    </div>
    {error && <span className="vn-viewer-error" role="alert">{error}</span>}
  </>
}

// Pin comparison to the exact displaced still. A new delivery or swap in any
// tab changes its ID, returning the viewer to the current picture.
export function useSceneViewer(rows: ScenePicture[] | undefined, parent: RefObject<HTMLDialogElement | null>) {
  const [request, setRequest] = useState<string>()
  const [inspected, setInspected] = useState<string>()
  const [details, setDetails] = useState(false)
  const detailsId = useId()
  const opener = useRef<HTMLButtonElement>(null)
  const pictures = request ? rows?.filter(row => row.asset) ?? [] : []
  const index = pictures.findIndex(row => row.shot.requestId === request)
  const picture = pictures[index]
  const inspecting = !!inspected && inspected === picture?.previous?.id
  const asset = inspecting ? picture.previous : picture?.asset
  const url = useImageUrl(asset?.image)
  const close = () => setRequest(undefined)
  const browse = (delta: number) => {
    const next = pictures[index + delta]
    if (next) {
      setInspected(undefined)
      setRequest(next.shot.requestId)
    }
  }
  function open(item: ScenePicture, button: HTMLButtonElement) {
    opener.current = button
    button.focus({ preventScroll: true })
    setDetails(false)
    setInspected(undefined)
    setRequest(item.shot.requestId)
  }

  useLayoutEffect(() => {
    if (request && !asset) close()
    if (!asset && opener.current) {
      const button = opener.current.isConnected ? opener.current : parent.current?.querySelector<HTMLButtonElement>('header button')
      button?.focus({ preventScroll: true })
      opener.current = null
    }
  }, [request, asset, parent])

  const viewer = asset && <IllustrationModal fullScreen title="Illustration" onClose={close}
    headerActions={<div className="vn-viewer-nav">
      <IconButton aria-label="Previous illustration" aria-disabled={!index} onClick={() => browse(-1)}><ChevronLeft /></IconButton>
      <span role="status">Turn {picture.turn} · Line {picture.line}</span>
      <IconButton aria-label="Next illustration" aria-disabled={index === pictures.length - 1}
        onClick={() => browse(1)}><ChevronRight /></IconButton>
      {url && <MediaDownload asset={asset} url={url} compact />}
      <IconButton aria-label="Generation details" aria-expanded={details} aria-controls={details ? detailsId : undefined}
        onClick={() => setDetails(!details)}><Info /></IconButton>
    </div>}>
    {picture.previous && <Versions key={picture.previous.id} picture={picture} inspecting={inspecting} select={setInspected} />}
    <div className="vn-viewer">
      {url && <Artwork key={url} asset={asset} url={url} browse={browse}
        alt={`Illustration for turn ${picture.turn}, line ${picture.line}`} />}
      {details && <GenerationDetails key={JSON.stringify([asset.id, asset.createdAt])} id={detailsId} asset={asset} />}
    </div>
  </IllustrationModal>
  return { open, viewer }
}
