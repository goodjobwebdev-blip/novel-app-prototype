import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { LocateFixed, Maximize, Minus, Plus } from 'lucide-react'
import { database, type CodexEntryEntity, type Illustration } from '../../data/persistence'
import { IconButton } from '../../shared/ui/Button'
import { IMAGE_CHANGED, useBlobUrl } from '../codex/CodexIllustration'
import { edgeColor, edgeLabel, type Graph, type VisibleGraph } from './graph'
import { frameGraph, layoutGraph, type Layout } from './layout'
import type { Frame } from './session'
import { useMapGestures } from './useMapGestures'
import { zoomAt, type Viewport } from './viewport'

type Props = {
  graph: Graph
  visible: VisibleGraph
  selected: string
  saved: RefObject<Frame | undefined>
  disabled: boolean
  fitAll: boolean
  onSelect: (id: string) => void
  onOpen: (id: string) => void
  onCreate: (id: string) => void
  onEdge: (id: string) => void
}

// Batch indexed reads, including for entries whose dashboard image ID predates
// an illustration edit. Retain thumbnails only, and release them on leaving the view.
function usePortraits(entries: CodexEntryEntity[]) {
  const [images, setImages] = useState(new Map<string, Blob | undefined>())
  const cache = useRef(new Map<string, Blob | undefined>())
  useEffect(() => {
    let current = true, request = 0
    const load = async (changed?: string) => {
      const ids = entries.map(entry => entry.id)
      if (changed && !ids.includes(changed)) return
      const version = ++request
      const next = new Map<string, Blob | undefined>()
      for (const id of ids) if (id !== changed && cache.current.has(id)) next.set(id, cache.current.get(id))
      const missing = ids.filter(id => !next.has(id))
      if (missing.length) {
        const db = await database()
        for (let i = 0; i < missing.length; i += 24) {
          if (!current || request !== version) return
          const batch = missing.slice(i, i + 24)
          const rows: Illustration[] = await db.table('illustrations').where('entryId').anyOf(batch).toArray()
          for (const id of batch) next.set(id, undefined)
          for (const row of rows) next.set(row.entryId, row.thumbnail)
        }
      }
      if (!current || request !== version) return
      cache.current = next
      // A blank portrait batch can update the negative cache without redrawing the graph.
      const hasImage = [...next.values()].some(Boolean)
      setImages(previous => !hasImage && !previous.size ? previous : hasImage ? next : new Map())
    }
    const refresh = (event?: Event) => { void load((event as CustomEvent | undefined)?.detail?.entryId).catch(() => {}) }
    refresh()
    window.addEventListener(IMAGE_CHANGED, refresh)
    return () => { current = false; window.removeEventListener(IMAGE_CHANGED, refresh) }
  }, [entries])
  return images
}

function Portrait({ entry, thumbnail }: { entry: CodexEntryEntity; thumbnail?: Blob }) {
  const url = useBlobUrl(thumbnail)
  const [broken, setBroken] = useState('')
  const initials = entry.title.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('').toLocaleUpperCase()
  return <span aria-hidden="true" className="map-portrait">
    {url && broken !== url ? <img src={url} alt="" draggable={false} decoding="async" onError={() => setBroken(url)} /> : initials || '?'}
  </span>
}

type SceneProps = Pick<Props, 'graph' | 'visible' | 'selected'> & {
  layout: Layout
  left: number; top: number; right: number; bottom: number
  overview: boolean
}

const noPortraits: CodexEntryEntity[] = []

// The parent transforms a single layer. Reconcile this subtree only when the
// graph or selection changes, or the viewport crosses an overscan boundary.
const Scene = memo(function Scene({ graph, visible, selected, layout, left, top, right, bottom, overview }: SceneProps) {
  const nodes = useMemo(() => visible.entries.filter(entry => {
    const { x, y } = layout.positions.get(entry.id)!
    return x >= left && x <= right && y >= top && y <= bottom
  }), [visible, layout, left, top, right, bottom])
  const images = usePortraits(overview ? noPortraits : nodes)
  const paths = useMemo(() => layout.paths.filter(({ start, end, control }) =>
    Math.min(start.x, end.x, control.x) <= right && Math.max(start.x, end.x, control.x) >= left
    && Math.min(start.y, end.y, control.y) <= bottom && Math.max(start.y, end.y, control.y) >= top),
  [layout, left, top, right, bottom])
  const neighbors = graph.neighbors.get(selected)!
  const connected = (id: string) => id === selected || neighbors.has(id)
  const lines = paths.map(path => {
    const { edge } = path
    const incident = edge.sourceId === selected || edge.targetId === selected
    const style = { '--map-color': edgeColor(edge) } as CSSProperties
    return { ...path, style, incident }
  })

  return <>
    <svg aria-hidden="true" className="map-lines" width="1" height="1">
      {lines.map(({ edge, d, end, angle, style, incident }) => <g key={edge.id} data-map-edge={edge.id} style={style} className={incident ? 'is-incident' : ''}>
        <path d={d} fill="none" stroke="transparent" strokeWidth={28} pointerEvents="stroke" />
        <path d={d} fill="none" stroke="currentColor" strokeWidth={incident ? 2.5 : 1.8} />
        <path d="M0 0 L-12 -6 L-10 0 L-12 6 Z" fill="currentColor" transform={`translate(${end.x} ${end.y}) rotate(${angle})`} />
      </g>)}
    </svg>
    {!overview && lines.map(({ edge, label, width, style, incident, crowded }) => {
      const text = edgeLabel(edge)
      const description = `${graph.byId.get(edge.sourceId)!.title} → ${text} → ${graph.byId.get(edge.targetId)!.title}`
      if (crowded && !incident) return null
      return <button key={edge.id} type="button" data-map-edge={edge.id}
        className={`arc-button map-line-label ${incident ? 'is-incident' : ''}`}
        style={{ ...style, left: label.x, top: label.y, width }}
        title={description} aria-label={`Edit relationship: ${description}`}><span>{text}</span></button>
    })}
    {nodes.map(entry => {
      const point = layout.positions.get(entry.id)!
      const active = selected === entry.id
      const count = graph.neighbors.get(entry.id)!.size
      const remaining = visible.remaining.get(entry.id)
      return <button key={entry.id} type="button" data-map-node={entry.id} aria-pressed={active}
        className={`arc-button map-node ${connected(entry.id) ? 'is-connected' : ''}`}
        title={`${entry.title} · ${entry.category}`} aria-label={`${entry.title}, ${entry.category}, ${count} connections`}
        style={{ left: point.x, top: point.y }}>
        <Portrait entry={entry} thumbnail={images.get(entry.id)} />
        {!overview && remaining && <span className="map-more" aria-hidden="true">+{remaining}</span>}
        {(!overview || active) && <strong>{entry.title}</strong>}
      </button>
    })}
  </>
})

export default function GraphStage({ graph, visible, selected, saved, disabled, fitAll, onSelect, onOpen, onCreate, onEdge }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const layout = useMemo(() => layoutGraph(graph, visible), [graph, visible])
  const [frame, setFrame] = useState(saved.current)
  const view = frame ?? { x: 0, y: 0, zoom: 1 }
  const onChange = (next: Viewport) => setFrame(previous => previous && { ...previous, ...next })

  useLayoutEffect(() => {
    const element = host.current!
    const resize = () => {
      const width = element.clientWidth, height = element.clientHeight
      if (!width || !height) return
      setFrame(old => {
        if (!old) return { width, height, ...frameGraph(layout.positions, { width, height }, fitAll ? undefined : selected) }
        if (width === old.width && height === old.height) return old
        return { width, height, zoom: old.zoom, x: old.x + (width - old.width) / 2, y: old.y + (height - old.height) / 2 }
      })
    }
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    resize()
    return () => observer.disconnect()
  }, [layout, selected, fitAll])
  useLayoutEffect(() => { saved.current = frame }, [frame, saved])
  useMapGestures({ host, viewport: view, onChange, disabled: disabled || !frame, onSelect, onOpen, onCreate, onEdge })
  const zoom = (by: number) => {
    if (frame) onChange(zoomAt(frame, frame.zoom * by, { x: frame.width / 2, y: frame.height / 2 }))
  }
  const center = () => {
    if (!frame) return
    const point = layout.positions.get(selected)!
    const zoom = Math.max(1, frame.zoom)
    onChange({ zoom, x: frame.width / 2 - point.x * zoom, y: frame.height / 2 - point.y * zoom })
  }
  const bound = (value: number) => Math.floor(value / view.zoom / 256) * 256
  const overview = view.zoom < 0.53
  return <div className="map-stage">
    <div ref={host} className="map-surface" tabIndex={0} role="group" onFocus={event => {
      // Tab navigation through the overscan buffer must pan via the transform,
      // never via a second, invisible scroll offset on the clipping element.
      if (!frame || event.target === host.current || !event.target.matches(':focus-visible')) return
      const rect = event.target.getBoundingClientRect(), stage = event.currentTarget.getBoundingClientRect()
      if (rect.left < stage.left || rect.top < stage.top || rect.right > stage.right || rect.bottom > stage.bottom) {
        onChange({ ...frame, x: frame.x + (stage.left + stage.right - rect.left - rect.right) / 2,
          y: frame.y + (stage.top + stage.bottom - rect.top - rect.bottom) / 2 })
      }
    }} aria-label="Relationship graph. Drag or use arrow keys to pan. Pinch or use plus and minus to zoom.">
      {frame && <div className={`map-layer${overview ? ' is-overview' : ''}`}
        style={{ transform: `translate(${frame.x}px, ${frame.y}px) scale(${frame.zoom})` }}>
        <Scene graph={graph} visible={visible} selected={selected} layout={layout} overview={overview}
          left={bound(-frame.x) - 128} top={bound(-frame.y) - 128}
          right={bound(frame.width - frame.x) + 384} bottom={bound(frame.height - frame.y) + 384} />
      </div>}
    </div>
    <div className="map-zoom">
      <IconButton aria-label="Zoom out" onClick={() => zoom(0.8)}><Minus /></IconButton>
      <IconButton aria-label="Zoom in" onClick={() => zoom(1.25)}><Plus /></IconButton>
      <IconButton aria-label="Fit graph" onClick={() => frame && onChange(frameGraph(layout.positions, frame))}><Maximize /></IconButton>
      <IconButton aria-label="Center selected entry" onClick={center}><LocateFixed /></IconButton>
    </div>
  </div>
}
