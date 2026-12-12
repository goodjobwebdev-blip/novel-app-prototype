import { useLayoutEffect, useRef, type RefObject } from 'react'
import { pinchChange, type Point } from '../images/image-gestures.ts'
import { zoomAt, type Viewport } from './viewport.ts'

type Options = {
  host: RefObject<HTMLDivElement | null>
  viewport: Viewport
  disabled?: boolean
  onChange: (view: Viewport) => void
  onSelect: (id: string) => void
  onOpen: (id: string) => void
  onCreate: (id: string) => void
  onEdge: (id: string) => void
}

function hit(event: Event) {
  const target = (event.target as Element | null)?.closest('[data-map-node], [data-map-edge]')
  return { node: target?.getAttribute('data-map-node'), edge: target?.getAttribute('data-map-edge') }
}

const arrows: Record<string, Point> = {
  ArrowLeft: { x: -40, y: 0 }, ArrowRight: { x: 40, y: 0 },
  ArrowUp: { x: 0, y: -40 }, ArrowDown: { x: 0, y: 40 },
}

export function useMapGestures(options: Options) {
  const { host, viewport, disabled } = options
  const actions = useRef(options)
  const view = useRef(viewport)
  useLayoutEffect(() => { actions.current = options })
  useLayoutEffect(() => { view.current = viewport }, [viewport])

  useLayoutEffect(() => {
    const surface = host.current
    if (!surface || disabled) return
    const controller = new window.AbortController()
    const { signal } = controller
    const pointers = new Map<number, Point>()
    let bounds: DOMRect | undefined
    let press: ReturnType<typeof hit> | undefined
    let lastTap: { node: string; time: number } | undefined
    let hold: number | undefined
    let frame: number | undefined

    // Accumulate all deltas, but only publish the latest transform each frame.
    function publish() {
      frame = undefined
      actions.current.onChange(view.current)
    }
    function change(next: Viewport, delta: Point = { x: 0, y: 0 }) {
      view.current = { ...next, x: next.x + delta.x, y: next.y + delta.y }
      frame ??= window.requestAnimationFrame(publish)
    }
    const position = (event: MouseEvent, rect = surface.getBoundingClientRect()) => {
      return { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }
    function clearPress() {
      if (hold !== undefined) window.clearTimeout(hold)
      hold = undefined
      press = undefined
    }
    const cancel = () => {
      clearPress()
      lastTap = undefined
      for (const id of pointers.keys()) {
        if (surface.hasPointerCapture?.(id)) surface.releasePointerCapture(id)
      }
      pointers.clear()
    }

    surface.addEventListener('pointerdown', event => {
      if (event.button !== 0) return
      // The surface stays fixed while its contents move. Avoid layout reads on drag.
      if (!pointers.size) bounds = surface.getBoundingClientRect()
      if (event.isTrusted) surface.setPointerCapture?.(event.pointerId)
      pointers.set(event.pointerId, position(event, bounds))
      if (pointers.size > 1) {
        clearPress()
        lastTap = undefined
        return
      }
      press = hit(event)
      const { node } = press
      if (node) hold = window.setTimeout(() => {
        cancel()
        actions.current.onCreate(node)
      }, 500)
    }, { signal })

    const move = (event: PointerEvent) => {
      const previous = pointers.get(event.pointerId)
      if (!previous) return
      const next = position(event, bounds)
      const delta = { x: next.x - previous.x, y: next.y - previous.y }
      if (!delta.x && !delta.y) return
      // Until the threshold is crossed, measure from the initial contact.
      if (press && Math.hypot(delta.x, delta.y) <= 8) return
      clearPress()
      lastTap = undefined
      const before = pointers.size === 2 ? [...pointers.values()] : null
      pointers.set(event.pointerId, next)
      if (before) {
        const pinch = pinchChange(before, [...pointers.values()])
        change(zoomAt(view.current, view.current.zoom * pinch.ratio, pinch.anchor), pinch.delta)
      } else if (pointers.size === 1) change(view.current, delta)
    }
    surface.addEventListener('pointermove', move, { signal })
    surface.addEventListener('pointerup', event => {
      if (!pointers.has(event.pointerId)) return
      move(event)
      pointers.delete(event.pointerId)
      if (!pointers.size && frame !== undefined) {
        window.cancelAnimationFrame(frame)
        publish()
      }
      const target = press
      clearPress()
      if (target?.node) {
        const time = window.performance.now()
        if (lastTap?.node === target.node && time - lastTap.time <= 320) {
          lastTap = undefined
          actions.current.onOpen(target.node)
        } else {
          lastTap = { node: target.node, time }
          actions.current.onSelect(target.node)
        }
      } else {
        lastTap = undefined
        if (target?.edge) actions.current.onEdge(target.edge)
      }
    }, { signal })
    for (const type of ['pointercancel', 'lostpointercapture'] as const) {
      surface.addEventListener(type, event => {
        // Normal capture loss follows pointerup and must not interrupt a double tap.
        if (pointers.has(event.pointerId)) cancel()
      }, { signal })
    }
    window.addEventListener('blur', cancel, { signal })
    document.addEventListener('visibilitychange', cancel, { signal })
    surface.addEventListener('contextmenu', event => event.preventDefault(), { signal })
    surface.addEventListener('dragstart', event => event.preventDefault(), { signal })

    // Pointer activation is handled on release. Keep native button activation
    // from keyboards and assistive technology without replaying compatibility clicks.
    surface.addEventListener('click', event => {
      if (event.detail !== 0) return
      const { node, edge } = hit(event)
      if (node) actions.current.onSelect(node)
      if (edge) actions.current.onEdge(edge)
    }, { signal })
    surface.addEventListener('wheel', event => {
      event.preventDefault()
      cancel()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? surface.clientHeight : 1
      const zoom = view.current.zoom * Math.exp(-event.deltaY * unit * 0.002)
      change(zoomAt(view.current, zoom, position(event)))
    }, { signal, passive: false })
    surface.addEventListener('keydown', event => {
      if (event.altKey || event.metaKey || event.ctrlKey) return
      if (arrows[event.key]) change(view.current, arrows[event.key])
      else if (['+', '=', '-'].includes(event.key)) {
        const center = { x: surface.clientWidth / 2, y: surface.clientHeight / 2 }
        change(zoomAt(view.current, view.current.zoom * (event.key === '-' ? 0.8 : 1.25), center))
      } else return
      event.preventDefault()
      cancel()
    }, { signal })

    return () => {
      controller.abort()
      cancel()
      if (frame !== undefined) window.cancelAnimationFrame(frame)
    }
  }, [host, disabled])
}
