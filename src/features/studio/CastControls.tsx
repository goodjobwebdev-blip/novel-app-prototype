import { useState } from 'react'
import { ChevronRight, Plus, UsersRound, X } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import { database } from '../../data/persistence'
import IllustrationModal from '../images/IllustrationModal'
import { useImageQuery } from '../images/image-hooks'
import type { StandaloneDraft } from '../images/media-composer'
import { changeInputs } from '../images/media-composer'
import { outputKind, type ImageSettings } from '../images/image-generation-types'
import CharacterStudio from './CharacterStudio'
import { readCast, type Cast } from './studio-service'
import { configurationName } from './character'

export function useCast(bookId: string | undefined, draft: StandaloneDraft) {
  const members = draft.cast
  const key = JSON.stringify([bookId, members, draft.sceneTarget])
  const result = useImageQuery(async () => {
    if (!bookId || !members?.length) return
    const db: import('dexie').default = await database()
    return db.transaction('r', ['entities', 'meta'], async () =>
      ({ key, cast: await readCast(db, bookId, members, draft.sceneTarget) }))
  }, [key], undefined, true)
  const cast = result.data?.key === key ? result.data.cast : undefined
  return { cast: cast ?? [], error: members?.length ? result.error || (!cast ? 'Reviewing characters…' : '') : '' }
}

export function CastControls({ bookId, draft, change, cast, suggested, settings }: {
  bookId: string; draft: StandaloneDraft; change: (draft: StandaloneDraft) => void; cast: Cast; suggested: string[]; settings: ImageSettings
}) {
  const [open, show] = useState(false)
  const [entryId, select] = useState<string>()
  const rows = draft.cast ?? []
  const summary = cast.map(item => item.entry?.title ?? 'Unavailable').join(', ')
  const first = cast[0]
  const labels = (index: number) => {
    const row = cast[index]
    if (!row) return 'Review character'
    const count = draft.sources?.filter(item => item.codex?.entryId === row.member.entryId).length ?? 0
    return row.issue || [row.look?.name ?? 'Base', configurationName(row.member.guidance), count + (count === 1 ? ' image' : ' images')].join(' · ')
  }
  function remove(index: number) {
    const member = rows[index]
    const rest = rows.filter(item => item !== member)
    const sources = (draft.sources ?? []).filter(item => !member.linked?.includes(item.id))
    const preset = draft.preset && draft.studioSubject === draft.preset.subject && index === 0
      ? { ...draft.preset, subject: cast[1]?.entry?.title ?? '' } : draft.preset
    change(changeInputs({ ...draft, cast: rest, preset, studioSubject: preset !== draft.preset ? preset?.subject : draft.studioSubject },
      settings, outputKind(draft), sources))
    if (!rest.length) show(false)
  }
  return <>
    <Button className="media-context-row studio-summary" leadingIcon={<UsersRound />} trailingIcon={<ChevronRight />}
      onClick={() => rows.length ? show(true) : select('')}>
      <strong>{summary || 'Characters'}</strong>
      {first && <small>{rows.length === 1 ? labels(0) : rows.length + ' characters · Manage Looks'}</small>}
    </Button>
    {open && entryId === undefined && <IllustrationModal title="Characters" onClose={() => show(false)}>
      <div className="media-sheet-body studio">
        {rows.map((member, index) => <div key={member.entryId} className="studio-choice">
          <Button className="studio-row" disabled={!cast[index]?.entry} onClick={() => select(member.entryId)}>
            <strong>{cast[index]?.entry?.title ?? 'Unavailable'}</strong><small>{labels(index)}</small>
          </Button>
          <IconButton aria-label={'Remove character ' + (index + 1)} onClick={() => remove(index)}><X /></IconButton>
        </div>)}
        <Button leadingIcon={<Plus />} onClick={() => select('')}>Add character</Button>
        <small>Each character has separate guidance. Models can mix details. Removing a character keeps manual inputs.</small>
      </div>
    </IllustrationModal>}
    {entryId !== undefined && <CharacterStudio initial={entryId || undefined} attach bookId={bookId}
      draft={draft} suggested={suggested} close={() => select(undefined)}
      apply={next => { change(next); select(undefined); show(false) }} />}
  </>
}
