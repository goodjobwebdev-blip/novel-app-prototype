import { useRef, useState } from 'react'
import { CornerUpLeft } from 'lucide-react'
import { getEntity, type EditableEntity, type StructuralEntity } from '../../data/persistence'
import Button from '../../shared/ui/Button'
import { isPlannerCharacter } from '../book-plan/plan-character'
import { matchesTimelineScene, type CharacterEvent, type TimelineRequest } from './character-timeline'
import CharacterTimeline, { type TimelinePosition } from './CharacterTimeline'

type Visit = { request: TimelineRequest; initial?: TimelinePosition; sceneCreatedAt?: number }
type Options = {
  bookId?: string
  document: EditableEntity | null
  sceneId: string | null
  disabled: boolean
  prepare: () => Promise<boolean>
  report: (message: string) => void
  openLocal: (scene: StructuralEntity) => Promise<boolean>
  openRelated: (event: CharacterEvent) => Promise<boolean | undefined>
}

// Retain navigation state only. Returning to the timeline always re-reads
// the manuscript, character visibility and story position in the open book.
export function useCharacterTimeline({ bookId, document, sceneId, disabled, prepare, report, openLocal, openRelated }: Options) {
  const [visit, setVisit] = useState<Visit>()
  const [resume, setResume] = useState<Visit>()
  const opening = useRef(false)

  async function show(next: Visit) {
    if (opening.current || disabled) return
    opening.current = true
    try {
      if (await prepare()) setVisit(next)
    } catch (reason) {
      report(reason instanceof Error ? reason.message : 'Save your changes before opening the timeline.')
    } finally { opening.current = false }
  }

  async function openScene(event: CharacterEvent, initial: TimelinePosition, limited: boolean) {
    if (!visit || disabled) throw new Error('Finish the current edit before switching scenes.')
    const scene = await getEntity<StructuralEntity>(event.sceneId)
    if (!scene || !matchesTimelineScene(scene, event)
      || !(await (bookId === scene.bookId ? openLocal(scene) : openRelated(event)))) {
      throw new Error('Could not open this scene. Check that it is still available and your changes are saved.')
    }
    setResume({
      request: { bookId: event.bookId, entryId: visit.request.entryId, currentSceneId: event.sceneId, asOf: limited },
      initial, sceneCreatedAt: event.sceneCreatedAt,
    })
    setVisit(undefined)
  }

  const returning = resume && resume.sceneCreatedAt === document?.createdAt && document?.type === 'scene' && bookId === resume.request.bookId && document.id === resume.request.currentSceneId
  return {
    disabled,
    open: bookId && document?.type === 'codexEntry' && isPlannerCharacter(document)
      ? (asOf: boolean) => { void show({ request: { bookId, entryId: document.id, currentSceneId: sceneId ?? undefined, asOf } }) }
      : undefined,
    dialog: visit && <CharacterTimeline {...visit} onClose={() => setVisit(undefined)} onOpenScene={openScene} />,
    returnAction: resume && returning && <Button aria-label="Return to character timeline" size="small" leadingIcon={<CornerUpLeft />}
      disabled={disabled} onClick={() => { void show(resume) }}>Timeline</Button>,
  }
}
