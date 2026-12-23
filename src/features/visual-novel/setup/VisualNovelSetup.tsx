import { useId, useState } from 'react'
import { BookOpen, Globe, Lock, MessageCircle, Plus, UserPlus } from 'lucide-react'
import Button from '../../../shared/ui/Button'
import ExpandableTextInput from '../../../shared/ui/ExpandableTextInput'
import SearchableSelect from '../../../shared/ui/SearchableSelect'
import { resolveVisualNovelSetup, type VisualNovelSetupInput } from './setup'
import './setup.css'

type DraftKey = ReturnType<typeof resolveVisualNovelSetup>['draft']
type DraftAction = (draft: DraftKey) => void

export type VisualNovelSetupProps = VisualNovelSetupInput & {
  live?: boolean
  generating?: boolean
  generationBlocked?: boolean
  generationError?: string
  onPlayerChange: (draft: DraftKey, entryId: string) => void
  onOpenBookSettings: DraftAction
  onCreateCharacter: DraftAction
  onOpenBookChat: DraftAction
  onOpenCodex: (draft: DraftKey, entryId: string) => void
  onNewDraft: DraftAction
  onGenerate: (draft: DraftKey, entryId: string, direction?: string) => void
}

export default function VisualNovelSetup(props: VisualNovelSetupProps) {
  const { book, playerEntryId, playerLocked, live, generating, generationError } = props
  const { draft, narration, options, selected, missingOverview, unavailable, recoveryHelp, canRestoreArticle, canGenerate } = resolveVisualNovelSetup(props)
  const titleId = useId()
  const statusId = useId()
  const directionId = useId()
  const [openingDirection, setOpeningDirection] = useState('')

  function generate() {
    if (!canGenerate || !selected || generating || props.generationBlocked) return
    const direction = live && openingDirection.trim()
    if (direction) props.onGenerate(draft, selected.value, direction)
    else props.onGenerate(draft, selected.value)
  }

  return <section className="vn-setup" aria-labelledby={titleId}>
    <header>
      <h2 id={titleId}>Visual Novel setup</h2>
      <Button size="small" variant="ghost" onClick={() => props.onOpenBookSettings(draft)}>Book settings</Button>
    </header>
    {!missingOverview && <details>
      <summary>Book Overview</summary>
      <p>{book.overview}</p>
    </details>}
    {narration && <p>Narration · <strong>{narration}</strong></p>}

    {playerLocked ? <div className="vn-setup-locked">
      <span><Lock size={15} aria-hidden="true" />Play as</span>
      <strong>{selected?.title ?? 'Character unavailable'}</strong>
      {selected && <span>{selected.subtitle}</span>}
      <p>Start a new draft to play as another character.</p>
    </div> : <div role="group" aria-label="Play as" aria-describedby={statusId}>
      <SearchableSelect
        key={JSON.stringify(draft)}
        label="Play as"
        value={playerEntryId ?? undefined}
        options={options.map(option => ({
          ...option, leadingIcon: option.origin === 'World' ? <Globe aria-hidden="true" /> : <BookOpen aria-hidden="true" />,
        }))}
        disabled={generating}
        onChange={id => { if (!generating) props.onPlayerChange(draft, id) }}
        placeholder={unavailable ? 'Character unavailable' : 'Choose a character'}
        searchPlaceholder="Search names, aliases or triggers"
        emptyText={options.length ? 'No matching characters' : 'No characters available in this scene'}
        description="You control this character’s decisions. Your choice locks when the first turn is saved."
      />
    </div>}

    <div id={statusId} role="status" className="vn-setup-status">
      {missingOverview && <p>Add a Book Overview in Book settings before generating.</p>}
      {unavailable ? <p>{recoveryHelp} You can still read this draft.</p>
        : !selected && <p>Choose a character before generating.</p>}
    </div>
    <div className="vn-setup-actions">
      {canRestoreArticle && playerEntryId && <Button size="small" onClick={() => props.onOpenCodex(draft, playerEntryId)}>Open Codex</Button>}
      {!playerLocked && <Button size="small" leadingIcon={<UserPlus />} onClick={() => props.onCreateCharacter(draft)}>Create character</Button>}
      <Button size="small" variant="ghost" leadingIcon={<MessageCircle />} onClick={() => props.onOpenBookChat(draft)}>Book Chat</Button>
    </div>
    {live && <div className="arc-field">
      <label className="arc-field__label" htmlFor={directionId}>Opening direction (optional)</label>
      <ExpandableTextInput className="arc-input" id={directionId} rows={3} disabled={generating}
        aria-label="Opening direction" dialogTitle="Opening direction"
        aria-describedby={directionId + '-hint'} placeholder="Open with a knock at the door. Keep the visitor unseen."
        value={openingDirection} onChange={setOpeningDirection} />
      <small className="arc-field__description" id={directionId + '-hint'}>
        Sent to the model for the first turn only. This instruction stays out of the story.
      </small>
    </div>}
    {generationError && <p role="alert">{generationError}</p>}
    <footer>
      <Button leadingIcon={<Plus />} onClick={() => props.onNewDraft(draft)}>New draft</Button>
      <Button variant="primary" loading={generating} disabled={!canGenerate || props.generationBlocked} aria-describedby={statusId}
        onClick={generate}>
        Generate
      </Button>
    </footer>
  </section>
}
