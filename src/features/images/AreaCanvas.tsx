import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'
import { Eraser, Eye, Paintbrush, Redo2, Undo2 } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import { centeredImageView, moveImage, pinchChange, type Point } from './image-gestures'
import { areaFrame, drawSegment, hasSelection, replay, type AreaStep, type Stroke } from './area-strokes'
import './area-canvas.css'

type Props = {
  src: string; width: number; height: number; maskRef: RefObject<HTMLCanvasElement | null>
  disabled: boolean; onSelectionChange: (hasPaint: boolean) => void
}

export default function AreaCanvas({ src, width, height, maskRef, disabled, onSelectionChange }: Props) {
  const surface = useRef<HTMLDivElement>(null)
  const pointers = useRef(new Map<number, Point>())
  const draft = useRef<Stroke | null>(null)
  const [viewport, setViewport] = useState({ width: 1, height: 1 })
  const [view, setView] = useState(centeredImageView)
  const [erase, setErase] = useState(false)
  const [size, setSize] = useState(24)
  const [preview, setPreview] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [touching, setTouching] = useState(false)
  const [history, setHistory] = useState<AreaStep[]>([])
  const [cursor, setCursor] = useState(0)
  const selected = history[cursor - 1]?.selected ?? false
  const frame = areaFrame({ width, height }, viewport, view)
  const context = () => maskRef.current!.getContext('2d', { willReadFrequently: true })!

  useEffect(() => {
    const element = surface.current!
    const measure = () => setViewport({ width: Math.max(1, element.clientWidth), height: Math.max(1, element.clientHeight) })
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [])

  function cancelDraft() {
    if (draft.current) replay(context(), history, cursor)
    draft.current = null
  }
  useEffect(() => {
    if (!disabled) return
    cancelDraft()
    pointers.current.clear()
    setTouching(false)
    setPreview(false)
  }, [disabled])

  function commit(stroke: AreaStep['stroke']) {
    const painted = stroke !== 'clear' && (!stroke.erase || hasSelection(context()))
    if (stroke === 'clear') replay(context(), [], 0)
    setHistory([...history.slice(0, cursor), { stroke, selected: painted }])
    setCursor(cursor + 1)
    onSelectionChange(painted)
  }
  function seek(next: number) {
    replay(context(), history, next)
    setCursor(next)
    onSelectionChange(history[next - 1]?.selected ?? false)
  }
  function position(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }
  function down(event: PointerEvent<HTMLDivElement>) {
    if (disabled || preview || unavailable || event.button !== 0) return
    if (!context()) {
      setUnavailable(true)
      onSelectionChange(false)
      return
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    const p = position(event)
    pointers.current.set(event.pointerId, p)
    setTouching(true)
    // Roll back even a partially drawn stroke when a second finger joins.
    // After pinching, neither finger can start a stroke until both lift.
    if (pointers.current.size > 1) return cancelDraft()
    const point = frame.source(p)
    if (point.x < 0 || point.x >= width || point.y < 0 || point.y >= height || (erase && !selected)) return
    draft.current = { erase, diameter: Math.max(2, size / frame.scale), points: [point] }
    drawSegment(context(), draft.current, 0)
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const active = pointers.current
    if (disabled || !active.has(event.pointerId)) return
    const before = [...active.values()]
    const p = position(event)
    active.set(event.pointerId, p)
    if (active.size === 2) {
      const { delta, ratio, anchor } = pinchChange(before, [...active.values()])
      setView(last => moveImage({ width, height }, viewport, false, last, delta, last.zoom * ratio, anchor))
    } else if (draft.current) {
      const stroke = draft.current
      stroke.points.push(frame.source(p))
      drawSegment(context(), stroke, stroke.points.length - 1)
    }
  }
  function end(event: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.delete(event.pointerId)) return
    if (!pointers.current.size) setTouching(false)
    if (disabled || event.type !== 'pointerup') return cancelDraft()
    if (draft.current) commit(draft.current)
    draft.current = null
  }

  const locked = disabled || touching || preview || unavailable
  const stopPreview = () => setPreview(false)
  return <div className="area-canvas">
    <div className="area-canvas-stage" ref={surface} role="group" aria-label="Paint with one finger. Pinch or pan with two fingers."
      onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}>
      <div className="area-canvas-frame" style={frame.style}>
        <img src={src} alt="Original image" draggable={false} />
        <canvas ref={maskRef} width={width} height={height} hidden={preview} aria-label="Selected area" />
      </div>
    </div>
    {unavailable && <p role="alert">This browser could not open the selection canvas. Try a smaller image.</p>}
    <div className="area-canvas-tools" role="group" aria-label="Selection tools">
      <div>
        <Button disabled={locked} aria-pressed={!erase} onClick={() => setErase(false)} leadingIcon={<Paintbrush />}>Brush</Button>
        <Button disabled={locked} aria-pressed={erase} onClick={() => setErase(true)} leadingIcon={<Eraser />}>Eraser</Button>
        <label>Brush size · {size} px
          <input type="range" min={2} max={72} value={size} disabled={locked} aria-label="Brush size"
            onChange={event => setSize(event.target.valueAsNumber)} />
        </label>
      </div>
      <div>
        <IconButton aria-label="Undo" disabled={locked || !cursor} onClick={() => seek(cursor - 1)}><Undo2 /></IconButton>
        <IconButton aria-label="Redo" disabled={locked || cursor === history.length} onClick={() => seek(cursor + 1)}><Redo2 /></IconButton>
        <Button disabled={locked || !selected} onClick={() => commit('clear')}>Clear selection</Button>
        <Button className="area-preview" disabled={disabled || touching} leadingIcon={<Eye />} title="Hold to hide selection" aria-pressed={preview}
          onPointerDown={event => {
            if (event.button !== 0) return
            event.currentTarget.setPointerCapture(event.pointerId)
            setPreview(true)
          }}
          onPointerUp={stopPreview} onPointerCancel={stopPreview} onLostPointerCapture={stopPreview} onBlur={stopPreview}
          onContextMenu={event => event.preventDefault()}
          onKeyDown={event => { if (event.key === ' ' || event.key === 'Enter') setPreview(true) }}
          onKeyUp={stopPreview}>Preview</Button>
      </div>
    </div>
  </div>
}
