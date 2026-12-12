import { clamp, type Point } from '../images/image-gestures.ts'

export type Viewport = Point & { zoom: number }
export const MIN_ZOOM = 0.18
export const MAX_ZOOM = 2.5

/** Keep the same point in the graph beneath the cursor or the midpoint of a pinch. */
export function zoomAt(view: Viewport, requested: number, anchor: Point): Viewport {
  const zoom = clamp(requested, MIN_ZOOM, MAX_ZOOM)
  const ratio = zoom / view.zoom
  return {
    x: anchor.x + (view.x - anchor.x) * ratio,
    y: anchor.y + (view.y - anchor.y) * ratio,
    zoom,
  }
}
