import { liveQuery } from 'dexie'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ImageJob } from '../../images/image-generation-types'
import { replay } from '../../interactive-story/engine.ts'
import type { ShotBinding, Story } from '../../interactive-story/types.ts'
import type { PlayerImage, ReviewPosition } from '../player/index'
import { momentAttempt } from './moment-generation.ts'
import { readShotBindings, readShotMedia, type ImageRequest } from './queue.ts'
import { shotRequestId, visibleBindings, visibleShot } from './shots.ts'

type Picture = { requestId: string; assetId: string; createdAt: number; blob: Blob }
type Frame = { target: string; status?: PlayerImage['status']; picture?: Picture; request?: ImageRequest; attempt?: ImageJob }

async function readPicture(row: ShotBinding): Promise<Picture | undefined> {
  if (!row.assetId) return
  const { asset } = await readShotMedia(row)
  if (asset) return { requestId: row.requestId, assetId: row.assetId, createdAt: asset.createdAt, blob: asset.image }
}

/** Subscribe only to saved work. A render, resume or navigation cannot start an image job. */
export function useSceneArt(story: Story | null, showPrompt = false, review?: ReviewPosition) {
  const view = useMemo(() => story ? visibleShot(story, review) : undefined, [story, review])
  // The displayed line can have its own reservation while holding a different
  // shot (or no shot at all). Rereading does not move the saved cursor.
  const lineId = useMemo(() => {
    if (!story?.state.cursor) return
    const { turnId, elementIndex } = story.state.cursor
    return review ? shotRequestId(story.state, replay(story).history[review.turnIndex].id, review.elementIndex)
      : shotRequestId(story.state, turnId, elementIndex)
  }, [story, review])
  const [frame, setFrame] = useState<Frame>()
  const snapshot = useRef<typeof view>(undefined)

  useLayoutEffect(() => {
    if (!story || !lineId) {
      snapshot.current = undefined
      setFrame(undefined)
      return
    }

    // Pin which previous images were already ready when this shot began.
    // Advancing through narration must not admit a late, older result.
    if (snapshot.current?.target !== view?.target) snapshot.current = view
    const pinned = snapshot.current
    let disposed = false
    const query = liveQuery(async (): Promise<Frame | undefined> => {
      const bindings = await readShotBindings(story)
      // Another tab can remove this path, including a held previous still.
      if (!bindings.length) return
      const own = bindings.find(row => row.requestId === lineId)
      const attempt = own?.replacementJobId ? await momentAttempt(story.state, own.turnId, own.elementIndex) : undefined
      const { current, fallback } = pinned ? visibleBindings(story, pinned, bindings) : {}
      // A first manual delivery can introduce a picture without a shot direction.
      // Only the displayed line may introduce a new target after the snapshot.
      const shot = own?.manual && own.assetId ? own : current
      const target = shot?.requestId ?? pinned?.target ?? lineId
      const media = shot && await readShotMedia(shot, target === lineId ? { showPrompt } : undefined)
      const request = media?.request
      if (media?.status === 'ready') {
        const { id: assetId, image: blob, createdAt } = media.asset
        return { target, request, attempt, picture: { requestId: target, assetId, createdAt, blob } }
      }
      return {
        target, request, attempt,
        picture: fallback && await readPicture(fallback),
        status: !shot || (shot.manual && !shot.assetId) ? undefined : media?.status === 'pending' ? 'pending' : 'unavailable',
      }
    })
    function show(next: Frame | undefined) {
      if (disposed) return
      if (!next) { setFrame(undefined); return }
      setFrame(previous => {
        const prior = previous?.picture
        if (!prior || (prior.requestId !== lineId && !view?.visible.has(prior.requestId))) return next
        // Keep the displayed frame while the next shot is loading, including
        // when it completed just after the cursor transaction took its snapshot.
        const waiting = prior.requestId !== next.target && next.picture?.requestId !== next.target && next.picture?.requestId !== prior.requestId
        const unchanged = next.picture?.requestId === prior.requestId && next.picture.assetId === prior.assetId && next.picture.createdAt === prior.createdAt
        if (waiting || unchanged) return { ...next, picture: prior }
        return next
      })
    }
    const sub = query.subscribe({
      next: show,
      error: () => show({ target: lineId, status: 'unavailable' }),
    })
    return () => { disposed = true; sub.unsubscribe() }
  }, [story, view, lineId, showPrompt])

  // Filter on render, before effects run. A regenerated or deleted branch and
  // a different draft cannot display an old URL, even for one animation frame.
  const picture = frame?.picture && (frame.picture.requestId === lineId || view?.visible.has(frame.picture.requestId)) ? frame.picture : undefined
  const request = frame?.target === lineId ? frame?.request : undefined
  const attempt = frame?.attempt?.submissionId === lineId ? frame?.attempt : undefined
  const job = attempt ?? request
  const status: PlayerImage['status'] = job?.status === 'queued' || job?.status === 'running' ? 'pending'
    : attempt || request?.replacement ? undefined
    : frame?.target === lineId || frame?.target === view?.target ? frame?.status : undefined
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
    request, attempt,
    held: !!picture && picture.requestId !== lineId,
  }
}
