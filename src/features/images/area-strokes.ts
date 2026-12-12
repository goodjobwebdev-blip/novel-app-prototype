import { imageFrame, type ImageView, type Point, type Size } from './image-gestures'

export type Stroke = { erase: boolean; diameter: number; points: Point[] }
export type AreaStep = { stroke: Stroke | 'clear'; selected: boolean }

// Keep strokes in original pixels so viewport changes never resample the mask.
export function areaFrame(image: Size, viewport: Size, view: ImageView) {
  const fit = imageFrame(image, viewport, false, view)
  const width = fit.width * view.zoom, height = fit.height * view.zoom
  const left = (viewport.width - width) / 2 + fit.panX
  const top = (viewport.height - height) / 2 + fit.panY
  const scale = width / image.width
  return {
    style: { left, top, width, height }, scale,
    source: (p: Point) => ({ x: (p.x - left) / scale, y: (p.y - top) / scale }),
  }
}

export function drawSegment(ctx: CanvasRenderingContext2D, stroke: Stroke, index: number) {
  const point = stroke.points[index], previous = stroke.points[index - 1]
  ctx.globalCompositeOperation = stroke.erase ? 'destination-out' : 'source-over'
  ctx.fillStyle = ctx.strokeStyle = '#22c3ff'
  ctx.beginPath()
  if (previous) {
    ctx.lineWidth = stroke.diameter
    ctx.lineCap = 'round'
    ctx.moveTo(previous.x, previous.y)
    ctx.lineTo(point.x, point.y)
    ctx.stroke()
  } else {
    ctx.arc(point.x, point.y, stroke.diameter / 2, 0, Math.PI * 2)
    ctx.fill()
  }
}

// Read bounded strips after erasing, ignoring faint antialiasing on the edge.
export function hasSelection(ctx: CanvasRenderingContext2D) {
  const { width, height } = ctx.canvas
  for (let y = 0; y < height; y += 64) {
    const { data } = ctx.getImageData(0, y, width, Math.min(64, height - y))
    for (let i = 3; i < data.length; i += 4) if (data[i] >= 128) return true
  }
  return false
}

export function replay(ctx: CanvasRenderingContext2D, history: AreaStep[], cursor: number) {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  let start = cursor
  while (start && history[start - 1].stroke !== 'clear') start--
  for (let i = start; i < cursor; i++) {
    const { stroke } = history[i]
    if (stroke !== 'clear') stroke.points.forEach((_, index) => drawSegment(ctx, stroke, index))
  }
}
