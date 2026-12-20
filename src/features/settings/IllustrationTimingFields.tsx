import Select from '../../shared/ui/Select'
import { illustrationModes } from '../interactive-story/illustrations'
import type { IllustrationMode } from '../interactive-story/types'
import type { IllustrationTiming } from './visual-novel-profile-schema'

const choices = {
  cinematic: ['Cinematic', 'After the opening, the story model decides when to change the picture.'],
  turn: ['Every turn', 'Request at least one picture per turn. Keep any extra shots the model suggests.'],
  speaker: ['Speaker focused', 'Follow each speaker in the room. Matching portraits can be reused within a turn.'],
  line: ['Every line', 'Illustrate dialogue and narration as soon as the turn is saved. Your reply is skipped. Up to three images can run at once.'],
}

type Props = {
  value: IllustrationTiming
  disabled?: boolean
  onChange: (value: IllustrationTiming) => void
}

export function IllustrationTimingFields({ value, disabled, onChange }: Props) {
  const { illustrationMode = 'cinematic', illustrationFrequency } = value
  return <>
    <Select label="Illustration mode" value={illustrationMode} disabled={disabled}
      description={choices[illustrationMode][1]}
      onChange={event => onChange({ illustrationMode: event.target.value as IllustrationMode, illustrationFrequency })}>
      {illustrationModes.map(mode => <option key={mode} value={mode}>{choices[mode][0]}</option>)}
    </Select>
    <Select label="Illustration frequency" value={illustrationFrequency} disabled={disabled}
      description={illustrationFrequency === 'first'
        ? 'Only the first shot is generated. Choose All requested shots to switch pictures within a turn.'
        : 'Each new image can cost credits. Use First shot per turn to limit spending.'}
      onChange={event => onChange({ illustrationMode, illustrationFrequency: event.target.value as IllustrationTiming['illustrationFrequency'] })}>
      <option value="all">All requested shots</option><option value="first">First shot per turn</option>
    </Select>
  </>
}
