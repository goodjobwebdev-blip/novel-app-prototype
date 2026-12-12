import { useId, useState } from 'react'
import type { CodexEntryEntity } from '../../data/persistence'
import Button from '../../shared/ui/Button'
import Checkbox from '../../shared/ui/Checkbox'
import Disclosure from '../../shared/ui/Disclosure'
import ExpandableTextInput from '../../shared/ui/ExpandableTextInput'
import { isPlannerCharacter } from '../book-plan/plan-character'
import { readVoiceProfile, voiceFields, voiceKeys, type VoiceProfile } from './voice-profile'
import { saveVoiceProfile } from './voice-profile-service'
import './voice-profile.css'

type VoiceFieldsProps = {
  value: VoiceProfile
  disabled?: boolean
  onChange: (value: VoiceProfile) => void
}

function VoiceFields({ value, disabled, onChange }: VoiceFieldsProps) {
  const prefix = useId()
  return <div className="voice-profile-fields">
    {voiceKeys.map(key => <div key={key}>
      <label htmlFor={prefix + key}>{voiceFields[key]}</label>
      <ExpandableTextInput
        id={prefix + key} aria-label={voiceFields[key]} dialogTitle={voiceFields[key]}
        disabled={disabled} rows={key === 'examples' ? 3 : 2}
        value={value[key] ?? ''} onChange={text => onChange({ ...value, [key]: text })}
      />
    </div>)}
  </div>
}

type ProfileProps = {
  ownerId: string
  entry: CodexEntryEntity
  disabled?: boolean
  hidden?: boolean
  onBeforeChange: () => Promise<void>
  onRefresh: () => Promise<void>
}

export default function CharacterVoiceProfile({ ownerId, entry, disabled, hidden, onBeforeChange, onRefresh }: ProfileProps) {
  const [draft, setDraft] = useState<{ before: CodexEntryEntity; value: VoiceProfile }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!isPlannerCharacter(entry)) return null

  async function finish(save: boolean) {
    if (!draft || busy || disabled) return
    setBusy(true)
    setError('')
    try {
      if (save) {
        await onBeforeChange()
        await saveVoiceProfile(ownerId, draft.before, draft.value)
      }
      await onRefresh()
      setDraft(undefined)
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return <Disclosure title="Voice & speech" className="voice-profile" hidden={hidden}
    description={draft ? 'Unsaved changes' : 'Optional · Baseline'}>
    <p>Describe how this character speaks at the start of the story. Use a story checkpoint to change their voice later.</p>
    <VoiceFields disabled={busy || disabled} value={draft?.value ?? readVoiceProfile(entry.voiceProfile)}
      onChange={value => setDraft({ before: draft?.before ?? entry, value })} />
    {error && <p role="alert">{error}</p>}
    <div className="voice-profile-actions">
      <Button variant="primary" loading={busy} disabled={disabled || !draft} onClick={() => void finish(true)}>Save voice</Button>
      {draft && <Button variant="ghost" disabled={busy || disabled} onClick={() => void finish(false)}>Discard draft</Button>}
    </div>
  </Disclosure>
}

export function CheckpointVoiceProfile({ value, onChange }: { value?: VoiceProfile; onChange: (value?: VoiceProfile) => void }) {
  return <Disclosure title="Voice & speech" className="voice-profile" description={value ? 'New voice' : 'Keep previous voice'}>
    <Checkbox label="Set a new voice from this scene" checked={value !== undefined}
      description="This replaces all earlier voice details until the next voice change. Leave every field blank to clear them."
      onChange={event => onChange(event.target.checked ? {} : undefined)} />
    {value && <VoiceFields value={value} onChange={onChange} />}
  </Disclosure>
}

export function VoiceProfilePreview({ value }: { value?: VoiceProfile }) {
  const profile = readVoiceProfile(value)
  if (!Object.keys(profile).length) return null
  return <Disclosure title="Voice & speech" className="voice-profile">
    <dl>{voiceKeys.map(key => profile[key] && <div key={key}><dt>{voiceFields[key]}</dt><dd>{profile[key]}</dd></div>)}</dl>
  </Disclosure>
}
