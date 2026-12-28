import { liveQuery } from 'dexie'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ShotBinding, Story } from '../../interactive-story/types.ts'
import type { PlayerImage, ReviewPosition } from '../player/index'
import { readShotBindings, readShotMedia, type ImageRequest } from './queue.ts'
import { visibleBindings, visibleShot } from './shots.ts'

type Picture = { requestId: string; assetId: string; createdAt: number; blob: Blob }
type Frame = { target: string; status?: PlayerImage['status']; picture?: Picture; request?: ImageRequest }

async function readPicture(row: ShotBinding): Promise<Picture | undefined> {
  if (!row.assetId) return
  const { asset } = await readShotMedia(row)
  if (asset) return { requestId: row.requestId, assetId: row.assetId, createdAt: asset.createdAt, blob: asset.image }
}

/** Subscribe only to saved work. A render, resume or navigation cannot start an image job. */
export function useSceneArt(story: Story | null, showPrompt = false, review?: ReviewPosition): { image?: PlayerImage; request?: ImageRequest } {
  // A manual delivery can introduce a target where there was no direction
  // at all. Observe it even when visibleShot initially returns nothing.
  const [manual, setManual] = useState<ShotBinding[]>([])
  useLayoutEffect(() => {
    if (!story) return
    const sub = liveQuery(async () => (await readShotBindings(story)).filter(row => row.manual && row.assetId))
      .subscribe({
        next: rows => setManual(old => JSON.stringify(old) === JSON.stringify(rows) ? old : rows),
        error: () => setManual([]),
      })
    return () => sub.unsubscribe()
  }, [story])
  const view = useMemo(() => {
    if (!story) return
    const shots = new Map(story.shots.map(row => [row.requestId, row]))
    for (const row of manual) {
      if (row.bookId === story.state.bookId && row.sceneId === story.state.sceneId && row.draftId === story.state.draftId
        && story.turns.some(turn => turn.id === row.turnId)) shots.set(row.requestId, row)
    }
    return visibleShot({ ...story, shots: [...shots.values()] }, review)
  }, [story, review, manual])
  const [frame, setFrame] = useState<Frame>()
  const snapshot = useRef<typeof view>(undefined)

  useLayoutEffect(() => {
    if (!story || !view) {
      snapshot.current = undefined
      setFrame(undefined)
      return
    }

    // Pin which previous images were already ready when this shot began.
    // Advancing through narration must not admit a late, older result.
    if (snapshot.current?.target !== view.target) snapshot.current = view
    const pinned = snapshot.current
    let disposed = false
    const query = liveQuery(async (): Promise<Frame | undefined> => {
      const bindings = await readShotBindings(story)
      // Another tab can remove this path, including a held previous still.
      if (!bindings.length) return
      const { current, fallback } = visibleBindings(story, pinned, bindings)
      const media = current && await readShotMedia(current, { showPrompt })
      if (current && media?.status === 'ready') {
        const { id: assetId, image: blob, createdAt } = media.asset
        return { target: view.target, request: media.request, picture: { requestId: current.requestId, assetId, createdAt, blob } }
      }
      return {
        target: view.target,
        request: media?.request,
        picture: fallback && await readPicture(fallback),
        status: !current ? undefined : media?.status === 'pending' ? 'pending' : 'unavailable',
      }
    })
    function show(next: Frame | undefined) {
      if (disposed || !view) return
      if (!next) { setFrame(undefined); return }
      setFrame(previous => {
        const prior = previous?.picture
        if (!prior || !view.visible.has(prior.requestId)) return next
        // Keep the displayed frame while the next shot is loading, including
        // when it completed just after the cursor transaction took its snapshot.
        const waiting = prior.requestId !== view.target && next.picture?.requestId !== view.target && next.picture?.requestId !== prior.requestId
        const unchanged = next.picture?.requestId === prior.requestId && next.picture.assetId === prior.assetId && next.picture.createdAt === prior.createdAt
        if (waiting || unchanged) return { ...next, picture: prior }
        return next
      })
    }
    const sub = query.subscribe({
      next: show,
      error: () => show({ target: view.target, status: 'unavailable' }),
    })
    return () => { disposed = true; sub.unsubscribe() }
  }, [story, view, showPrompt])

  // Filter on render, before effects run. A regenerated or deleted branch and
  // a different draft cannot display an old URL, even for one animation frame.
  const picture = frame?.picture && view?.visible.has(frame.picture.requestId) ? frame.picture : undefined
  const status = frame?.target === view?.target ? frame?.status : undefined
  const [source, setSource] = useState<{ picture: Picture; url: string }>()
  useLayoutEffect(() => {
    if (!picture) { setSource(undefined); return }
    const url = URL.createObjectURL(picture.blob)
    setSource({ picture, url })
    return () => URL.revokeObjectURL(url)
  }, [picture])
  const src = source?.picture === picture ? source?.url : undefined
  return {
    image: src || status ? { src, alt: 'Scene illustration', status } : undefined,
    request: frame?.target === view?.target ? frame?.request : undefined,
  }
}
