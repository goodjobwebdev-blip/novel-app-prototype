import { useState } from 'react'
import { BookOpen, ChevronRight, History, X } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import Checkbox from '../../shared/ui/Checkbox'
import type { CodexEntryEntity } from '../../data/persistence'
import IllustrationModal from './IllustrationModal'
import type { StandaloneDraft } from './media-composer'
import { selectedMediaPrompt } from './media-prompt'
import { parkDraft, type SceneInfo } from './scene-composer'
import type { ImageWorkspaceProps } from './ImageWorkspace'

export function DraftSwitcher({ state, onStateChange, bookId }: Pick<ImageWorkspaceProps, 'state' | 'onStateChange' | 'bookId'>) {
  const [open, setOpen] = useState(false)
  const others = state.parked
  if (!others?.length) return null
  return <>
    <Button variant="ghost" leadingIcon={<History />} onClick={() => setOpen(true)}>Other drafts ({others.length})</Button>
    {open && <IllustrationModal title="Other drafts" onClose={() => setOpen(false)}>
      <div className="media-sheet-body">
        <small>Stored on this device for {bookId ? 'this Book' : 'the Library'}. Switching keeps your current draft here.</small>
        {others.map((draft, index) => {
          const rest = others.filter(item => item !== draft)
          const count = (draft.sources?.length ?? 0) + (draft.novelaiReference ? 1 : 0)
          return <div className="media-draft-choice" key={index}>
            <p>{selectedMediaPrompt(draft) || 'Untitled draft'}</p>
            <small>{[draft.alias, count + (count === 1 ? ' reference' : ' references')].filter(Boolean).join(' · ')}</small>
            <Button onClick={() => {
              onStateChange({ ...state, draft, parked: parkDraft(state.draft, rest) })
              setOpen(false)
            }}>Resume draft</Button>
            <IconButton aria-label={'Delete draft ' + (index + 1)} onClick={() => {
              if (window.confirm('Delete this saved draft and its prompt history? Gallery media stays.')) {
                onStateChange({ ...state, parked: rest })
                if (!rest.length) setOpen(false)
              }
            }}><X /></IconButton>
          </div>
        })}
      </div>
    </IllustrationModal>}
  </>
}

type Props = {
  title: string; info?: SceneInfo; error: string; draft: StandaloneDraft
  change: (draft: StandaloneDraft) => void; pick: (entry: CodexEntryEntity) => void; capacity: number
}

export function SceneContext({ title, info, error, draft, change, pick, capacity }: Props) {
  const [open, setOpen] = useState(false)
  const selected = draft.sceneContext?.included ?? []
  const include = (included: typeof selected) => change({ ...draft, sceneContext: { ...draft.sceneContext, included } })
  const stale = selected.some(row => !info?.items.some(item => item.id === row.id && row.fingerprint === item.fingerprint))
  return <>
    <Button className="media-context-row" leadingIcon={<BookOpen />} trailingIcon={<ChevronRight />} onClick={() => setOpen(true)}>
      <strong>Scene context{selected.length ? ' · ' + selected.length + ' included' : ''}</strong>
      <small>{info ? info.title + ' · ' + info.draftName : error || 'Loading scene…'}</small>
    </Button>
    {open && <IllustrationModal title="Scene context" onClose={() => setOpen(false)} footer={<>
      <Button onClick={() => { change({ ...draft, sceneTarget: undefined, sceneContext: undefined }); setOpen(false) }}>Unlink draft</Button>
      <Button variant="primary" onClick={() => setOpen(false)}>Done</Button>
    </>}>
      <div className="media-sheet-body">
        <small>{[title, info?.chapterTitle].filter(Boolean).join(' · ')}</small>
        {error && <p role="alert">{error}</p>}
        {info && <>
          <strong>{info.title} · {info.draftName}</strong>
          {info.changed && <p role="alert">This passage changed. Review the existing prompt or select the passage again.</p>}
          {info.excerpt && <details open><summary>Selected passage</summary><blockquote>{info.excerpt}</blockquote>
            <small>Edit or remove this text in Prompt. Only the editable prompt goes to Enhance with your guidance.</small>
          </details>}
          <small>Kept results link to this draft. Add descriptions and pictures separately. Only Generate sends them.</small>
          {stale && <Button onClick={() => include([])}>Clear changed descriptions</Button>}
          {info.items.map(({ id, name, label, description, fingerprint, artwork }) => {
            const checked = selected.some(row => row.id === id && row.fingerprint === fingerprint)
            const count = draft.sources?.filter(item => item.codex?.entryId === id).length
            return <article className="scene-suggestion" key={id}>
              <small>{label}</small>
              <strong>{name}</strong>
              {draft.cast?.some(member => member.entryId === id) ? <small>Visual identity included through Characters.</small> : description && <><p>{description}</p><Checkbox label="Include description" checked={checked}
                onChange={() => include([...selected.filter(row => row.id !== id), ...(!checked ? [{ id, fingerprint }] : [])])} /></>}
              {artwork && <Button disabled={!capacity} onClick={() => { setOpen(false); pick(artwork) }}>
                {count ? count + ' selected · ' : ''}Choose {name} artwork
              </Button>}
            </article>
          })}
          {!info.items.length && <small>No matches yet. Choose artwork directly from Codex in Create.</small>}
        </>}
      </div>
    </IllustrationModal>}
  </>
}
