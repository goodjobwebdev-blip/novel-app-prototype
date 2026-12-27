import { useState } from 'react'
import { ChevronRight, Plus, UsersRound, X } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import { database } from '../../data/persistence'
import IllustrationModal from '../images/IllustrationModal'
import { checkSelectedSources } from '../images/codex-media'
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
  const sources = draft.sources ?? []
  const sourceKey = JSON.stringify([bookId, !!members?.length, sources.map(({ id, codex, gallery }) => [id, codex, gallery])])
  const review = useImageQuery(async () => {
    if (!members?.length || !bookId || !sources.length) return
    const db: import('dexie').default = await database()
    return db.transaction('r', ['entities', 'visualReferences', 'illustrations', 'galleryImages'], async () => {
      const unavailable = new Set<string>()
      for (const source of sources) {
        try { await checkSelectedSources(db, bookId, [source]) }
        catch { unavailable.add(source.id) }
      }
      return { key: sourceKey, unavailable }
    })
  }, [sourceKey], undefined, true)
  const pending = !!members?.length && sources.length && review.data?.key !== sourceKey
  const unavailable = pending || review.error ? new Set(sources.map(item => item.id)) : review.data?.unavailable ?? new Set<string>()
  const error = result.error || review.error || (pending || !cast ? 'Reviewing characters…'
    : unavailable.size ? 'Some references changed or are unavailable. Replace or remove the marked images.' : '')
  return { cast: cast ?? [], unavailable, error: members?.length ? error : '' }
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
    const prompts = draft.novelaiCharacters
    const novelaiCharacters = prompts && { ...prompts, cards: prompts.cards.filter(card => card.entryId !== member.entryId) }
    change(changeInputs({ ...draft, novelaiCharacters, cast: rest, preset, studioSubject: preset !== draft.preset ? preset?.subject : draft.studioSubject },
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
