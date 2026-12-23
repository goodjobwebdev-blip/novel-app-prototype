import { useId, useState } from 'react'
import { updateDiscovery, type PlaySession } from '../../data/visual-novel'
import Button from '../../shared/ui/Button'
import Checkbox from '../../shared/ui/Checkbox'
import Disclosure from '../../shared/ui/Disclosure'
import ExpandableTextInput from '../../shared/ui/ExpandableTextInput'
import Input from '../../shared/ui/Input'
import { BUILTIN_LORE_TYPES } from '../codex/lore-types'
import type { DiscoveryChoice, listDiscoveries } from '../interactive-story/index'
import { useDiscoveryLinks, type Destination } from './useDiscoveryLinks'
import './discoveries.css'

type Props = {
  session: PlaySession
  discoveries: ReturnType<typeof listDiscoveries>
  disabled: boolean
  run: (command: () => Promise<PlaySession>) => Promise<boolean>
  onOpenCodex: (entryId: string) => void
}

type RowProps = Omit<Props, 'discoveries'> & { item: Props['discoveries'][number]; destination?: Destination }
type Edits = Pick<DiscoveryChoice, 'title' | 'description' | 'appearance'>

function DiscoveryRow({ item, session, disabled, run, onOpenCodex, destination }: RowProps) {
  const descriptionId = useId()
  const appearanceId = useId()
  const [edits, setEdits] = useState<Edits | null>(null)
  const { sourceTurnId, localId, title, description, appearance, entryId } = item
  const type = BUILTIN_LORE_TYPES.find(type => type.id === item.loreTypeId)?.name ?? 'Other'
  const editable = session.state.phase === 'playing' && !entryId
  const editing = editable && edits !== null
  const invalid = !(edits?.title ?? title).trim() || !(edits?.description ?? description).trim()
  const dirty = editing && ((edits.title ?? title) !== title || (edits.description ?? description) !== description ||
    (edits.appearance ?? appearance ?? '') !== (appearance ?? ''))

  function update(patch: Edits & Pick<DiscoveryChoice, 'saveOnFinish'>, saveNow = false) {
    return run(() => updateDiscovery(session.state, { sourceTurnId, localId, ...patch }, saveNow))
  }

  async function apply(saveNow: boolean) {
    if (disabled || invalid) return
    if (await update(edits ?? {}, saveNow)) setEdits(null)
  }

  return <article className="vn-discovery" aria-label={title}>
    {editing ? <form data-unsaved={dirty || undefined} onSubmit={event => {
      event.preventDefault()
      void apply(false)
    }}>
      <Input label="Name" autoFocus required value={edits.title ?? title} readOnly={disabled}
        onChange={event => setEdits({ ...edits, title: event.target.value })} />
      <div className="arc-field">
        <label className="arc-field__label" htmlFor={descriptionId}>Description</label>
        <ExpandableTextInput className="arc-input" id={descriptionId} aria-label="Description" dialogTitle="Description"
          rows={3} required value={edits.description ?? description} readOnly={disabled}
          onChange={description => setEdits({ ...edits, description })} />
      </div>
      <div className="arc-field">
        <label className="arc-field__label" htmlFor={appearanceId}>Appearance (optional)</label>
        <ExpandableTextInput className="arc-input" id={appearanceId} aria-label="Appearance" dialogTitle="Appearance"
          rows={2} value={edits.appearance ?? appearance ?? ''} readOnly={disabled}
          onChange={appearance => setEdits({ ...edits, appearance })} />
      </div>
      {invalid && <span role="alert">Enter a name and description.</span>}
      <div className="vn-discovery-actions">
        <Button size="small" variant="ghost" disabled={disabled} onClick={() => setEdits(null)}>Cancel</Button>
        <Button size="small" type="submit" variant="primary" disabled={disabled || invalid}>Apply changes</Button>
      </div>
    </form> : <div className="vn-discovery-actions">
      <details>
        <summary><strong>{title}</strong> · {type}</summary>
        <p>{description}</p>
        {appearance && appearance !== description && <p><strong>Appearance</strong> · {appearance}</p>}
      </details>
      {editable && <Button size="small" variant="ghost" aria-label={'Edit ' + title}
        disabled={disabled} onClick={() => setEdits({})}>Edit</Button>}
    </div>}
    {editable ? <div className="vn-discovery-actions">
      <Checkbox label="Save on finish" aria-label={'Save on finish · ' + title}
        checked={item.saveOnFinish} disabled={disabled}
        onChange={event => { void update({ saveOnFinish: event.target.checked }) }} />
      <Button size="small" aria-label={'Save now · ' + title} disabled={disabled || invalid}
        onClick={() => { void apply(true) }}>Save now</Button>
    </div> : entryId ? <div className="vn-discovery-actions">
      <span role="status">{destination === undefined ? 'Checking Codex…'
        : destination === null ? 'Codex entry unavailable'
        : <>{destination.archived ? 'Archived in Codex' : 'Saved to Codex'}
          {destination.title !== title && <> · <strong>{destination.title}</strong></>}</>}</span>
      {destination && <Button size="small" disabled={disabled} aria-label={'Open Codex · ' + destination.title}
        onClick={() => onOpenCodex(entryId)}>Open Codex</Button>}
    </div> : session.state.discoveryChoices && <span>Kept in this scene</span>}
  </article>
}

export function Discoveries({ discoveries, ...props }: Props) {
  const { links, open } = useDiscoveryLinks(props.session.state.bookId, discoveries, props.disabled, props.onOpenCodex)
  if (!discoveries.length) return null
  return <Disclosure className="vn-discoveries" title={'Discoveries · ' + discoveries.length}>
    {props.session.state.phase === 'playing' && discoveries.some(item => !item.entryId) &&
      <p>Checked discoveries become Codex drafts when you finish the scene. Saved entries stay in the Codex even if you delete a turn.</p>}
    {discoveries.map(item => <DiscoveryRow key={JSON.stringify([item.sourceTurnId, item.localId])}
      {...props} item={item} destination={item.entryId ? links?.get(item.entryId) : undefined} onOpenCodex={open} />)}
  </Disclosure>
}
