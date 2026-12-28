import { useEffect, useRef, useState } from 'react'
import { Paintbrush } from 'lucide-react'
import Button from '../../shared/ui/Button'
import type { ImageGenerationSpec } from './image-generation-types'
import { modelTasks } from './image-generation-types'
import { useImageQuery, useImageSettings, useImageUrl } from './image-hooks'
import { decideImageJob, enqueueImageJob, getGalleryImage, getImageJob } from './image-store'
import OversizedEdit from './OversizedEdit'
import { assertImageFile, MAX_IMAGE_PIXELS, MAX_UPLOAD_BYTES } from './illustration-image'
import { resolveImageSpec } from './image-settings'
import { areaInputs, supportsInpainting, type AreaSource } from './area-pixels'
import { InpaintControls, InpaintReview, validEditSeed, type EditSettings } from './NovelAiArea'
import { useNovelAiBilling } from './NovelAiBilling'
import { captureSelection } from './novelai-inpaint'
import { inpaintSignature } from './novelai-pricing'
import { referenceDigest } from './novelai-fit'
import AreaCanvas from './AreaCanvas'
import AreaInstructions from './AreaInstructions'
import IllustrationModal from './IllustrationModal'
import './area-editor.css'

type Props = { source: AreaSource; bookId?: string; initialAlias?: string; initialPrompt?: string }

export default function AreaEditButton({ disabled, ...props }: Props & { disabled?: boolean }) {
  // A Gallery refresh returns a fresh Blob even for the same asset. Keep the
  // opening snapshot so the URL and canvas stay mounted throughout the edit.
  const [opened, setOpened] = useState<Props>()
  const close = () => setOpened(undefined)
  const { width, height } = props.source
  const valid = width > 0 && height > 0 && width * height <= MAX_IMAGE_PIXELS
  return <>
    <Button leadingIcon={<Paintbrush />} disabled={disabled} onClick={() => setOpened(props)}>Edit area</Button>
    {opened && opened.source.id === props.source.id && (valid ? <AreaEditor {...opened} onClose={close} />
      : <IllustrationModal title="Edit area" onClose={close}>
        <p role="alert">Choose an image up to 40 megapixels for area editing.</p>
      </IllustrationModal>)}
  </>
}

async function readResult(id: string): Promise<{ image?: Blob; status?: string; error?: string }> {
  const job = await getImageJob(id)
  if (!job) return { error: 'The edit is no longer in the queue.' }
  if (job.decision) return { error: 'This image was already ' + job.decision + '.' }
  if (job.status === 'running' || job.status === 'queued') return { status: job.status }
  if (job.status !== 'completed' || !job.assetId) {
    const warning = job.novelaiInpaint && job.novelAiSubmitted
      ? ' This edit may have been charged. Check usage before approving another request.' : ''
    return { error: (job.error || 'The edit was ' + job.status + '.') + warning }
  }
  const asset = await getGalleryImage(job.assetId)
  return asset ? { image: asset.image } : { error: 'The edited image is no longer available.' }
}

function Compare({ original, edited }: { original: string; edited: string }) {
  const [held, setHeld] = useState(false)
  const release = () => setHeld(false)
  return <Button className="area-compare" aria-label="Hold to view original" aria-pressed={held}
    onPointerDown={event => {
      if (event.button !== 0) return
      event.currentTarget.setPointerCapture(event.pointerId)
      setHeld(true)
    }}
    onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release} onBlur={release}
    onKeyDown={event => { if (event.key === ' ' || event.key === 'Enter') setHeld(true) }}
    onKeyUp={release} onContextMenu={event => event.preventDefault()}>
    <img alt={held ? 'Original' : 'Edited image'} src={held ? original : edited} draggable={false} />
    <span>{held ? 'Original' : 'Hold to view original'}</span>
  </Button>
}

function AreaEditor({ source, bookId, initialAlias, initialPrompt, onClose }: Props & { onClose: () => void }) {
  const settings = useImageSettings(bookId)
  const models = settings.favorites.filter(item => supportsInpainting(item.provider, item.id)
    && modelTasks(item).includes('image-to-image') && (item.maxSourceImages ?? 0) >= 1)
  const curated = settings.favorites.filter(item => item.provider === 'novelai' && item.id === 'nai-diffusion-5-curated')
  const [choice, setChoice] = useState<string>()
  const alias = choice ?? initialAlias ?? (settings.defaultAliases?.['image-to-image'] || settings.defaultAlias)
  const model = models.find(item => item.alias === alias)
  const distance = (size: { width: number; height: number }) => Math.abs(Math.log(size.width / size.height / (source.width / source.height)))
  const size = model?.sizes.filter(item => !item.kind).filter(item => model.enabledSizes.includes(item.value))
    .sort((a, b) => distance(a) - distance(b))[0]
  const [options, setOptions] = useState<EditSettings>({ negative: '', strength: 0.75, seed: '' })
  const [approval, setApproval] = useState<{ spec: ImageGenerationSpec; fingerprint: string; signature: string }>()
  const billing = useNovelAiBilling(model, size?.value ?? '', true, options.sampling, undefined, undefined, options.strength)
  const original = useImageUrl(source.data)
  const mask = useRef<HTMLCanvasElement>(null)
  const [selected, setSelected] = useState(false)
  const [prompt, setPrompt] = useState(initialPrompt ?? '')
  const [request, setRequest] = useState<{ id: string; spec: ImageGenerationSpec }>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const locked = useRef(false)
  const id = request?.id
  const result = useImageQuery(async () => id ? { id, ...await readResult(id) } : undefined, [id], undefined)
  const current = result.data?.id === id ? result.data : undefined
  const edited = useImageUrl(current?.image)
  const failure = result.error || current?.error
  const pending = Boolean(id && !failure && !edited)

  async function act(work: () => Promise<void>) {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    try { await work() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not edit this image.') }
    finally { locked.current = false; setBusy(false) }
  }

  const ready = !billing || (!!source.gallery && !billing.blocked && validEditSeed(options.seed))
  const valid = !!approval && !!billing && ready && approval.fingerprint === billing.fingerprint &&
    approval.spec.modelAlias === model?.alias && approval.spec.model === model?.id && approval.spec.size.value === size?.value &&
    approval.spec.prompt === prompt.trim() && approval.spec.novelaiNegativePrompt === options.negative &&
    approval.spec.novelaiInpaint?.strength === options.strength &&
    approval.spec.imageSeed === (options.seed ? Number(options.seed) : undefined) &&
    approval.spec.novelaiSampling?.steps === billing.steps && approval.spec.novelaiSampling?.scale === billing.scale
  useEffect(() => {
    if (approval && !valid && !busy) {
      setApproval(undefined)
      setError('Settings or permission changed. Review the edit again.')
    }
  }, [approval, valid, busy])

  async function generate(repeat = false) {
    let spec = repeat ? request?.spec : undefined
    if (!spec) {
      if (!model || !selected || !mask.current || !prompt.trim() || !ready) return
      if (billing) {
        if (!size) throw new Error('Enable a supported NovelAI image size.')
        const selection = captureSelection(source, mask.current)
        const { data, id, name, width, height, gallery } = source
        const input = { data, id, width, height, gallery, name: name?.trim().slice(0, 160) || 'Gallery still',
          mime: await assertImageFile(data) }
        const edit = { strength: options.strength, mask: selection, maskDigest: await referenceDigest(selection),
          originalDigest: await referenceDigest(data) }
        spec = resolveImageSpec(prompt.trim(), model.alias, size.value, undefined, settings, 'image-to-image',
          [input], {}, options.sampling, undefined, edit)
        spec.novelaiNegativePrompt = options.negative
        if (options.seed) spec.imageSeed = Number(options.seed)
      } else {
        const { input, editMask } = await areaInputs(source, mask.current)
        spec = { ...resolveImageSpec(prompt.trim(), model.alias, size?.value, undefined, settings, 'image-to-image', [input]), editMask }
      }
    }
    if (spec.novelaiInpaint) {
      if (!billing?.fingerprint || billing.blocked) throw new Error('Check your NovelAI connection and spending protection.')
      setApproval({ spec, fingerprint: billing.fingerprint, signature: inpaintSignature(spec) })
      return
    }
    const job = await enqueueImageJob(spec, { bookId })
    setRequest({ id: job.id, spec })
  }

  async function approve() {
    if (!approval || !valid) return
    const { spec, fingerprint, signature } = approval
    const job = await enqueueImageJob(spec, { bookId, novelAiReview: { fingerprint, allowed: true, inpaint: signature } })
    setApproval(undefined)
    setRequest({ id: job.id, spec })
  }

  async function decide(keep: boolean) {
    if (!id || !edited) return
    await decideImageJob(id, keep)
    if ((await getImageJob(id))?.decision !== (keep ? 'kept' : 'discarded')) throw new Error('Review this result in the Queue.')
    if (keep) onClose()
    else setRequest(undefined)
  }

  const reviewing = Boolean(edited && original)
  const oversized = current?.image && current.image.size > MAX_UPLOAD_BYTES
  return <IllustrationModal fullScreen title={reviewing ? 'Review edit' : 'Edit area'} onClose={() => { if (!locked.current) onClose() }}>
    <section className="area-editor">
      <div className="area-editor-work" hidden={reviewing}>
        {original && <AreaCanvas src={original} width={source.width} height={source.height} maskRef={mask}
          disabled={busy || pending || reviewing || !!approval} onSelectionChange={setSelected} />}
        {pending ? <p role="status">{current?.status === 'queued' ? 'Queued' : 'Generating edit'}… You can close the editor and review it in the Queue.</p> : <>
          <label className="area-model">Model
            <select aria-label="Inpainting model" value={model?.alias ?? ''} disabled={busy || !!approval || !models.length}
              onChange={event => {
                setChoice(event.target.value)
                setOptions({ ...options, sampling: undefined })
                setError('')
              }}>
              {!model && <option value="" disabled>{settings.loading ? 'Loading…' : 'Choose a model'}</option>}
              {models.map(item => <option key={item.alias} value={item.alias}>{item.alias} · {item.provider === 'novelai' ? 'NovelAI' : 'OpenAI'}</option>)}
              {curated.map(item => <option disabled key={item.alias} value={item.alias}>{item.alias} · No native inpainting</option>)}
            </select>
          </label>
          {!!curated.length && !model && <p>Native V5 Curated inpainting is unverified. Choose V4.5 Curated explicitly to use its inpainting model.</p>}
          {!settings.loading && !model && <p role="alert">{settings.error || <>
            {alias && <>{alias} does not support inpainting. </>}
            {models.length ? 'Select a compatible model.' : 'Add a GPT Image, NovelAI V4.5 or V5 Full model to your image profile in Settings.'}
          </>}</p>}
          {billing && (source.gallery
            ? <InpaintControls billing={billing} value={options} change={setOptions} disabled={busy || !!approval} />
            : <p role="alert">Keep this illustration in Gallery before using NovelAI inpainting.</p>)}
          <AreaInstructions bookId={bookId} value={prompt} onChange={setPrompt} disabled={busy || !!approval}
            canGenerate={Boolean(selected && model && ready)} onGenerate={() => void act(() => generate())} />
        </>}
      </div>
      {original && edited && <>
        <Compare original={original} edited={edited} />
        {oversized ? <OversizedEdit url={edited} />
          : <p>Keep saves a new image. Regenerate leaves this version in the Queue.</p>}
        <div className="area-decisions">
          <Button variant="danger" disabled={busy} onClick={() => void act(() => decide(false))}>Discard</Button>
          {!oversized && <>
            <Button disabled={busy} onClick={() => void act(() => generate(true))}>Regenerate</Button>
            <Button variant="primary" disabled={busy} onClick={() => void act(() => decide(true))}>Keep</Button>
          </>}
        </div>
      </>}
      {approval && <InpaintReview spec={approval.spec} valid={valid} busy={busy} error={error}
        approve={() => void act(approve)} cancel={() => { if (!locked.current) { setApproval(undefined); setError('') } }} />}
      {!approval && (error || failure) && <p role="alert">{error || failure}</p>}
    </section>
  </IllustrationModal>
}
