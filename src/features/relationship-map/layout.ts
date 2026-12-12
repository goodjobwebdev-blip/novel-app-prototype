import type { Point } from '../images/image-gestures'
import { edgeLabel, type Graph, type VisibleGraph } from './graph.ts'
import { MIN_ZOOM, type Viewport } from './viewport.ts'

export type Size = { width: number; height: number }
const steps = [[-1, -1], [1, 1], [1, -1], [-1, 1], [-2, 0], [2, 0]]
const key = (x: number, y: number) => `${x},${y}`

/** Staggered rows leave space for portraits and captions. Try free slots beside
 * already placed relatives first. A shared spiral fills disconnected components
 * and crowded neighborhoods without scanning the whole graph for each node. */
function* spiral() {
  for (let r = 1; ; r++) {
    for (let i = -r; i < r; i++) {
      for (const [x, y] of [[i, -r], [r, i], [-i, r], [-r, -i]]) {
        if ((x + y) % 2 === 0) yield { x, y }
      }
    }
  }
}

function placeNodes(graph: Graph, visible: VisibleGraph) {
  const slots = new Map<string, Point>(), used = new Set<string>()
  const fallback = spiral()
  for (const entry of visible.entries) {
    const near: Point[] = []
    for (const id of graph.neighbors.get(entry.id)!) {
      const point = slots.get(id)
      if (point) near.push(point)
      if (near.length === 6) break
    }
    let choice: Point | undefined = slots.size ? undefined : { x: 0, y: 0 }
    let best = Infinity
    for (const parent of near) {
      for (const [dx, dy] of steps) {
        const x = parent.x + dx, y = parent.y + dy
        if (used.has(key(x, y))) continue
        const score = near.reduce((sum, p) => sum + (x - p.x) ** 2 + 3 * (y - p.y) ** 2, 0)
        // Prefer compact turns over lengthening a chain in one direction.
        if (score < best || (score === best && choice && x * x + 3 * y * y < choice.x ** 2 + 3 * choice.y ** 2)) {
          best = score
          choice = { x, y }
        }
      }
    }
    while (!choice) {
      const next = fallback.next().value!
      if (!used.has(key(next.x, next.y))) choice = next
    }
    used.add(key(choice.x, choice.y))
    slots.set(entry.id, choice)
  }
  for (const point of slots.values()) { point.x *= 108; point.y *= 174 }
  return slots
}

type Box = Point & { halfWidth: number; halfHeight: number }

// Only check the cells touched by a label. Avoid quadratic collision tests on Show all.
function reservations() {
  const cells = new Map<string, Box[]>()
  function cellKeys(box: Box) {
    const keys: string[] = []
    for (let x = Math.floor((box.x - box.halfWidth) / 140); x <= (box.x + box.halfWidth) / 140; x++) {
      for (let y = Math.floor((box.y - box.halfHeight) / 100); y <= (box.y + box.halfHeight) / 100; y++) keys.push(key(x, y))
    }
    return keys
  }
  return {
    add(box: Box) {
      for (const cell of cellKeys(box)) {
        const list = cells.get(cell) ?? []
        list.push(box)
        cells.set(cell, list)
      }
    },
    free(box: Box) {
      return !cellKeys(box).some(cell => cells.get(cell)?.some(other =>
        Math.abs(box.x - other.x) < box.halfWidth + other.halfWidth &&
        Math.abs(box.y - other.y) < box.halfHeight + other.halfHeight))
    },
  }
}

function endpoint(from: Point, toward: Point) {
  const dx = toward.x - from.x, dy = toward.y - from.y
  const factor = Math.min(0.8, (dy < 0 ? 50 : 39) / Math.hypot(dx, dy))
  // Connect below the name when the path exits downwards.
  if (dy > 0 && Math.abs(dx / dy) < 1.15) return { x: from.x + dx / dy * 54, y: from.y + 54 }
  return { x: from.x + dx * factor, y: from.y + dy * factor }
}

export function layoutGraph(graph: Graph, visible: VisibleGraph) {
  const positions = placeNodes(graph, visible)
  const space = reservations()
  for (const p of positions.values()) space.add({ ...p, halfWidth: 65, halfHeight: 52 })
  const paths = visible.edges.map(edge => {
    const a = positions.get(edge.sourceId)!, b = positions.get(edge.targetId)!
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy)
    const reciprocal = graph.outgoing.get(edge.targetId)!.has(edge.sourceId)
    const bend = reciprocal ? 110 : length > 270 ? 62 : 0
    const control = { x: (a.x + b.x) / 2 - dy / length * bend, y: (a.y + b.y) / 2 + dx / length * bend }
    const start = endpoint(a, control), end = endpoint(b, control)
    const angle = Math.atan2(end.y - control.y, end.x - control.x) * 180 / Math.PI
    const d = `M${start.x} ${start.y} Q${control.x} ${control.y} ${end.x} ${end.y}`
    const width = Math.min(114, Math.max(56, edgeLabel(edge).length * 7 + 20))
    const point = (t: number) => ({
      x: (1 - t) ** 2 * start.x + 2 * t * (1 - t) * control.x + t ** 2 * end.x,
      y: (1 - t) ** 2 * start.y + 2 * t * (1 - t) * control.y + t ** 2 * end.y,
      halfWidth: width / 2 + 3, halfHeight: 17,
    })
    const label = [0.5, 0.35, 0.65, 0.22, 0.78].map(point).find(space.free)
    if (label) space.add(label)
    return { edge, d, start, end, angle, control, label: label ?? point(0.5), width, crowded: !label }
  })
  return { positions, paths }
}

export type Layout = ReturnType<typeof layoutGraph>

export function frameGraph(positions: Map<string, Point>, size: Size, centerId?: string): Viewport {
  if (!positions.size) return { x: size.width / 2, y: size.height / 2, zoom: 1 }
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const { x, y } of positions.values()) {
    left = Math.min(left, x); right = Math.max(right, x)
    top = Math.min(top, y); bottom = Math.max(bottom, y)
  }
  const fit = Math.min(1.25, size.width / (right - left + 156), size.height / (bottom - top + 138))
  const center = centerId && fit < 0.53 ? positions.get(centerId) : undefined
  const zoom = Math.max(center ? 0.85 : MIN_ZOOM, fit)
  const x = center?.x ?? (left + right) / 2, y = center?.y ?? (top + bottom) / 2
  return { x: size.width / 2 - x * zoom, y: size.height / 2 - y * zoom, zoom }
}
