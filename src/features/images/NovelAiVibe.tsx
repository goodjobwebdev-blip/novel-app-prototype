import { useEffect, useRef, useState } from 'react'
import { ChevronRight, Palette } from 'lucide-react'
import { database } from '../../data/persistence'
import Button from '../../shared/ui/Button'
import GalleryPicker from './GalleryPicker'
import IllustrationModal from './IllustrationModal'
import type { GalleryImage } from './image-generation-types'
import { useImageQuery, useImageUrl } from './image-hooks'
import type { StandaloneDraft } from './media-composer'
import { mediaDraftKeys } from './media-draft-keys'
import { inspectStill } from './novelai-fit'
import { fitImage } from './illustration-image'
import { selectArtwork } from './novelai-artwork'
import { encodeVibe, verifyVibeSource } from './novelai-encode'
import { vibeEncodingCost } from './novelai-pricing'
import { cachedVibe, checkedVibe, supportsVibe, vibeKey, type VibeDraft } from './novelai-vibe'
import { Slider } from './NovelAiReference'

export function useVibe(bookId?: string, model?: string, vibe?: VibeDraft, fingerprint?: string): { issue: string; valid?: boolean; key?: string; ready?: boolean } {
  const query = useImageQuery(async () => {
    if (!model || !vibe || !fingerprint) return
    const db = await database()
    const key = vibeKey(model, vibe, fingerprint)
    let ready: boolean
    try { ready = !!await cachedVibe(db, key) }
    catch { return { key, ready: true, data: vibe.data, source: vibe.source, issue: 'Cannot read cached Vibe. Clear this encoding.' } }
    try {
      await verifyVibeSource(db, bookId, vibe)
      return { key, ready, valid: true, data: vibe.data, source: vibe.source, issue: '' }
    } catch {
      return { key, ready, data: vibe.data, source: vibe.source, issue: 'Vibe image missing or changed. Replace or remove it.' }
    }
  }, [model, fingerprint, bookId, vibe?.source, vibe?.data, vibe?.extraction], undefined, true)
  if (!model || !vibe) return { issue: '' }
  try {
    const key = vibeKey(model, vibe, fingerprint)
    const match = query.data?.key === key && query.data.data === vibe.data && query.data.source === vibe.source
    if (!match || !query.data || query.error) return { issue: query.error || 'Checking Vibe…' }
    return { ...query.data, issue: query.data.issue || (query.data.ready ? '' : 'Encode this Vibe or remove it.') }
  } catch (e) { return { issue: (e as Error).message } }
}

export function useBookVibe(bookId?: string) {
  return useImageQuery(async () => {
    if (!bookId) return
    const key = mediaDraftKeys(bookId)[4]
    const row = await (await database()).table('meta').get(key)
    return row && { key, vibe: row.value as VibeDraft }
  }, [bookId], undefined, true).data
}

function StyleChoice({ row, index, choose }: { row: GalleryImage; index: number; choose: (row: GalleryImage) => void }) {
  const url = useImageUrl(row.thumbnail ?? row.image)
  return <Button onClick={() => choose(row)}>
    {url && <img width={40} height={40} src={url} alt="" />} Book style still {index + 1}
  </Button>
}

type Props = {
  bookId?: string; model: string; draft: StandaloneDraft; styles: (GalleryImage | undefined)[]
  fingerprint?: string; allowed?: boolean; status: ReturnType<typeof useVibe>
  beforePick: () => boolean
  change: (vibe?: VibeDraft) => void
}

export default function NovelAiVibe({ bookId, draft, model, styles, beforePick, change, fingerprint, allowed, status }: Props) {
  const vibe = draft.novelaiVibe
  const saved = useBookVibe(bookId)
  const [sheet, open] = useState<'choose' | 'gallery'>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const upload = useRef<HTMLInputElement>(null)
  const url = useImageUrl(status.valid ? vibe?.data : undefined)
  const latest = useRef({ draft, model, bookId, fingerprint })
  useEffect(() => {
    latest.current = { draft, model, bookId, fingerprint }
    return () => { latest.current = { draft, model: '', bookId, fingerprint } }
  }, [draft, model, bookId, fingerprint])
  const current = () => latest.current.draft === draft && latest.current.model === model &&
    latest.current.bookId === bookId && latest.current.fingerprint === fingerprint
  function update(novelaiVibe?: VibeDraft) {
    setError('')
    change(novelaiVibe)
  }
  async function run(label: string, action: () => Promise<void>) {
    setBusy(label)
    setError('')
    try { await action() }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not update this Vibe.') }
    finally { setBusy('') }
  }
  async function select(next: VibeDraft) {
    checkedVibe(model, next)
    await verifyVibeSource(await database(), bookId, next)
    // Header checks alone accept a corrupt raster. Decode locally without
    // invoking the separately authorized Vibe encoder.
    const size = await inspectStill(next.data)
    fitImage(size.width, size.height)
    const bitmap = await createImageBitmap(next.data)
    bitmap.close()
    if (!current()) throw new Error('The draft changed. Choose again.')
    update(next)
    open(undefined)
  }
  function choose(item: File | GalleryImage) {
    void run('Reading…', async () => {
      const { source, original } = await selectArtwork({ item }, bookId, undefined, 'vibe')
      const history = draft.recipe?.vibe
      const previous = vibe ?? (history?.source.digest === source.digest ? history : undefined)
      await select({ source, data: original, strength: previous?.strength ?? 0.6, extraction: previous?.extraction ?? 1 })
    })
  }
  useEffect(() => open(undefined), [bookId, draft, model])
  useEffect(() => { if (status.ready) setError('') }, [status.ready])
  const supported = supportsVibe(model)
  if (!supported && !vibe) return <div className="nai-reference"><small>Vibe Transfer guides visual style on V4.5 only.</small></div>
  const chooseSheet = () => { setError(''); open('choose') }
  const { key, ready, issue } = status
  const encoding = busy === 'Encoding…'
  const valid = status.valid
  return <>
    {!vibe && <Button className="media-context-row" leadingIcon={<Palette />} trailingIcon={<ChevronRight />} onClick={() => { if (beforePick()) chooseSheet() }}>
      <strong>Vibe Transfer</strong><small>Guide visual style · {saved ? 'Book Vibe available' : vibeEncodingCost + ' Anlas to encode'}</small>
    </Button>}
    {vibe && <div className="nai-reference">
      <div className="novelai-billing-row"><strong>Vibe Transfer</strong><span role="status">{encoding ? busy : valid ? ready ? 'Ready' : 'Unencoded' : issue}</span></div>
      <div className="nai-ref-selection">
        {url && <img className="nai-vibe-thumb" alt="Vibe source" src={url} />}
        <div><strong>{vibe.source.name}</strong>
          <div className="nai-ref-buttons">
            {supported && <Button size="small" disabled={!!busy} onClick={chooseSheet}>Replace</Button>}
            <Button size="small" disabled={!!busy} variant="ghost" onClick={() => update()}>Remove</Button>
          </div>
        </div>
      </div>
      <Slider label="Strength" max={1} value={vibe.strength} change={strength => update({ ...vibe, strength })} />
      <details>
        <summary>Advanced Vibe settings</summary>
        <Slider label="Information Extracted" max={1} value={vibe.extraction} change={extraction => update({ ...vibe, extraction })} />
        <small>Each uncached value costs {vibeEncodingCost} Anlas to encode. Strength changes are free.</small>
        {ready && key && <Button disabled={!!busy} onClick={() => void run('Clearing…', async () => {
          if (window.confirm('Delete this encoding from the device? Re-encoding costs 2 Anlas.')) await (await database()).table('meta').delete(key)
        })}>Delete cached encoding</Button>}
      </details>
      {valid && (ready ? <small>Cached on this device · +0 Anlas per generation</small> : <>
        <small>{allowed ? 'Only Encode uploads this image to NovelAI.' : 'Prevent spending Anlas blocks encoding.'}</small>
        <Button variant="primary" loading={encoding} disabled={!allowed || !fingerprint || !!busy}
          onClick={() => void run('Encoding…', async () => encodeVibe(await database(), bookId, model, vibe, fingerprint!, current))}>
          Encode · {vibeEncodingCost} Anlas
        </Button>
      </>)}
      {bookId && valid && <Button disabled={!!busy} onClick={() => void run('Saving…', async () => {
        const db = await database()
        await db.transaction('rw', ['entities', 'meta'], async () => {
          if (!current() || !(await db.table('entities').get(bookId))) throw new Error('Book or draft changed.')
          await db.table('meta').put({ key: mediaDraftKeys(bookId)[4], value: vibe })
        })
      })}>{saved?.vibe.source.digest === vibe.source.digest && saved?.vibe.strength === vibe.strength && saved?.vibe.extraction === vibe.extraction
          ? 'Saved as Book style · This device' : saved ? 'Replace Book Vibe' : 'Save as Book style'}</Button>}
      {error && !sheet && <small role="alert">{error}</small>}
    </div>}
    {sheet === 'choose' && <IllustrationModal title="Vibe Transfer" onClose={() => { if (!busy) open(undefined) }}>
      <fieldset className="media-sheet-body" disabled={!!busy}>
        <small>Choose one still. Nothing is uploaded until you press Encode.</small>
        {saved && <Button onClick={() => void run('Reading…', () => select(saved.vibe))}>Use Book Vibe · {saved.vibe.source.name}</Button>}
        {styles.map((row, i) => row && <StyleChoice key={row.id} row={row} index={i} choose={choose} />)}
        <Button onClick={() => open('gallery')}>Gallery</Button>
        <Button onClick={() => upload.current?.click()}>Upload</Button>
        <input ref={upload} hidden type="file" aria-label="Upload Vibe" accept="image/png,image/jpeg,image/webp"
          onChange={e => { const file = e.target.files?.[0]; if (file) choose(file); e.target.value = '' }} />
        {error && <small role="alert">{error}</small>}
      </fieldset>
    </IllustrationModal>}
    {sheet === 'gallery' && <GalleryPicker generation={{ bookId }} capacity={1} busy={!!busy} error={error}
      confirmLabel="Use as Vibe" onConfirm={([item]) => choose(item)} onClose={() => { if (!busy) chooseSheet() }} />}
  </>
}
