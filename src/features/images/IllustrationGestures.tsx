import { useGestureInterruption } from './useGestureInterruption'
import { IconButton } from '../../shared/ui/Button'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Minus, Plus, RotateCcw } from 'lucide-react'
import { centeredImageView, imageFrame, moveImage, pinchChange, type ImageView, type Point, type Size } from './image-gestures'

export default function IllustrationGestures({ src, alt, image, value, onChange, onBrowse, crop = false, disabled = false }: {
  src: string; alt: string; image: Size; value: ImageView; onChange: (view: ImageView) => void; crop?: boolean; disabled?: boolean
  onBrowse?: (delta: number) => void
}) {
  const surface = useRef<HTMLDivElement>(null)
  const points = useRef(new Map<number, Point>())
  const latest = useRef(value)
  latest.current = value
  const [viewport, setViewport] = useState<Size>({ width: 1, height: 1 })
  useEffect(() => {
    const element = surface.current!
    const resize = () => setViewport({ width: Math.max(1, element.clientWidth), height: Math.max(1, element.clientHeight) })
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    resize()
    return () => { observer.disconnect(); points.current.clear() }
  }, [])
  useEffect(() => { if (disabled) points.current.clear() }, [disabled])
  const frame = imageFrame(image, viewport, crop, value)
  function update(next: ImageView) { latest.current = next; onChange(next) }
  function position(event: PointerEvent) {
    const rect = surface.current!.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }
  useGestureInterruption(() => points.current.clear())
  function down(event: PointerEvent<HTMLDivElement>) {
    if (disabled || event.button !== 0 || points.current.size >= 2) return
    points.current.set(event.pointerId, position(event))
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    if (disabled || !points.current.has(event.pointerId)) return
    const old = [...points.current.values()]
    const prior = points.current.get(event.pointerId)!
    const next = position(event)
    points.current.set(event.pointerId, next)
    if (points.current.size === 2) {
      const pinch = pinchChange(old, [...points.current.values()])
      update(moveImage(image, viewport, crop, latest.current, pinch.delta, latest.current.zoom * pinch.ratio, pinch.anchor))
    } else update(moveImage(image, viewport, crop, latest.current, { x: next.x - prior.x, y: next.y - prior.y }))
  }
  const end = (event: PointerEvent) => { points.current.delete(event.pointerId) }
  const zoom = (amount: number) => update(moveImage(image, viewport, crop, latest.current, { x: 0, y: 0 }, latest.current.zoom + amount))
  function key(event: KeyboardEvent) {
    if (disabled || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return
    // The version selector owns its arrows before React handles the event.
    if (event.key.startsWith('Arrow') && (event.target as Element).closest('[role="radiogroup"]')) return
    const steps: Record<string, Point> = {
      ArrowLeft: { x: -24, y: 0 }, ArrowRight: { x: 24, y: 0 },
      ArrowUp: { x: 0, y: -24 }, ArrowDown: { x: 0, y: 24 },
    }
    if (onBrowse && latest.current.zoom === 1 && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      onBrowse(event.key === 'ArrowLeft' ? -1 : 1)
    } else if (event.key === '+' || event.key === '=') zoom(.25)
    else if (event.key === '-') zoom(-.25)
    else if (event.key === '0' && onBrowse) update(centeredImageView)
    else if (steps[event.key]) {
      if (onBrowse && (latest.current.zoom === 1 || (event.target as Element).closest('aside'))) return
      update(moveImage(image, viewport, crop, latest.current, steps[event.key]))
    } else return
    event.preventDefault()
  }

  // Focus can leave the dialog when changing pictures or disabling a zoom
  // button at its limit. Keep the following keystrokes on the artwork.
  useEffect(() => {
    if (!onBrowse) return
    const element = surface.current!
    const dialog = element.closest('dialog')
    const focused = document.activeElement
    if (dialog?.open && (!dialog.contains(focused) || focused?.matches(':disabled'))) element.focus({ preventScroll: true })
  }, [onBrowse, value.zoom])

  // In a browsing dialog shortcuts also work from the toolbar.
  useEffect(() => {
    if (!onBrowse) return
    const dialog = surface.current!.closest('dialog')
    if (!dialog) return
    dialog.addEventListener('keydown', key)
    return () => dialog.removeEventListener('keydown', key)
  }, [disabled, onBrowse, image, viewport, crop, onChange])

  const label = crop ? 'Thumbnail crop. Drag to position; pinch or use zoom buttons. Arrow keys move the image.'
    : onBrowse ? 'Image viewer. Left and right browse pictures. Pinch or use plus and minus to zoom, then drag or use arrows to pan. Press 0 to reset.'
    : 'Image viewer. Pinch or use zoom buttons; drag to pan. Arrow keys move the image.'
  return <div className={`image-gesture ${crop ? 'image-gesture-crop' : 'image-gesture-view'}`}>
    <div ref={surface} className="image-gesture-surface" tabIndex={disabled ? -1 : 0} role="group" aria-label={label}
      onKeyDown={onBrowse ? undefined : event => key(event.nativeEvent)}
      onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}>
      <img src={src} alt={alt} draggable={false} style={{ width: frame.width, height: frame.height, transform: `translate(-50%, -50%) translate(${frame.panX}px, ${frame.panY}px) scale(${value.zoom})` }} />
      {crop && <span className="image-crop-grid" aria-hidden="true" />}
    </div>
    <div className="image-zoom-controls"><IconButton type="button" disabled={disabled || value.zoom <= 1} onClick={() => zoom(-.25)} aria-label="Zoom out"><Minus aria-hidden="true" /></IconButton><output aria-label="Zoom level">{Math.round(value.zoom * 100)}%</output><IconButton type="button" disabled={disabled || value.zoom >= 4} onClick={() => zoom(.25)} aria-label="Zoom in"><Plus aria-hidden="true" /></IconButton><button type="button" disabled={disabled} onClick={() => update({ ...centeredImageView })}><RotateCcw aria-hidden="true" />Reset</button></div>
  </div>
}
