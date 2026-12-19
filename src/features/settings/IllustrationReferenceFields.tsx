import Checkbox from '../../shared/ui/Checkbox'
import { defaultReferences, type IllustrationReferences } from './illustration-references'

type Props = {
  value?: IllustrationReferences
  disabled?: boolean
  onChange: (value: IllustrationReferences) => void
}

export function IllustrationReferenceFields({ value = defaultReferences, disabled, onChange }: Props) {
  function option(key: keyof IllustrationReferences, label: string, description?: string, inactive = false) {
    return <Checkbox checked={value[key]} label={label} description={description} disabled={disabled || inactive}
      onChange={event => onChange({ ...value, [key]: event.target.checked })} />
  }
  return <div className="vn-profile-fields vn-reference-fields">
    <small>Selected pictures go to the image provider. Inputs fill in order until the model’s limit is reached.</small>
    {option('focus', 'Use focused entry references', 'First choice for the subject of the shot.')}
    {option('previous', 'Include previous illustration', 'Use the latest completed picture since the last location change.')}
    {option('location', 'Include current location reference', 'Use the Place as the setting when space remains.')}
    {option('characterSheet', 'Prefer character sheets when available',
      'Use the starred sheet instead of the cover for a focused character in the scene.', !value.focus)}
    {option('environment', 'Prefer location environment references when available',
      'Use the starred Environment instead of the Place cover for a subject or setting.', !value.focus && !value.location)}
  </div>
}
