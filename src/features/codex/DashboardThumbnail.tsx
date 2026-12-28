import { useEffect, useRef, useState } from 'react'
import { BookOpen, Box, CalendarDays, MapPin, Tag, UserRound, UsersRound } from 'lucide-react'
import { getIllustration, type CodexEntryEntity } from '../../data/persistence'
import { IMAGE_CHANGED, useBlobUrl } from './CodexIllustration'

const icons = { Character: UserRound, Place: MapPin, Object: Box, Event: CalendarDays, Group: UsersRound, Other: BookOpen }

// The illustration record contains both blobs. Only look it up once the row
// enters the viewport, then keep just the thumbnail for the life of this row.
export default function DashboardThumbnail({ entry }: { entry: CodexEntryEntity }) {
  const element = useRef<HTMLSpanElement>(null)
  const [thumbnail, setThumbnail] = useState<Blob>()
  const [failed, setFailed] = useState('')
  const url = useBlobUrl(thumbnail)
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    let version = 0
    const load = async () => {
      const request = ++version
      const image = await getIllustration(entry.id).catch(() => undefined)
      if (request === version) setThumbnail(image?.thumbnail instanceof Blob ? image.thumbnail : undefined)
    }
    const changed = (event: Event) => {
      if ((event as CustomEvent).detail?.entryId === entry.id) void load()
    }
    const observer = new IntersectionObserver(records => {
      if (!records.some(record => record.isIntersecting)) return
      observer.disconnect()
      window.addEventListener(IMAGE_CHANGED, changed)
      void load()
    })
    observer.observe(element.current!)
    return () => { version++; observer.disconnect(); window.removeEventListener(IMAGE_CHANGED, changed) }
  }, [entry.id])

  const Icon = Object.hasOwn(icons, entry.category) ? icons[entry.category as keyof typeof icons] : Tag
  return <span className="codex-dashboard-thumbnail" ref={element} aria-hidden="true">
    {url && failed !== url
      ? <img src={url} alt="" loading="lazy" decoding="async" onError={() => setFailed(url)} />
      : <Icon />}
  </span>
}
