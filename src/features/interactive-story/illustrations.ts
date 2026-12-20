import type { ElementRecord, IllustrationMode, Situation, TurnRecord } from './types.ts'

export const illustrationModes: readonly IllustrationMode[] = ['cinematic', 'turn', 'speaker', 'line']

// A remote voice is never a default subject. With no listener or setting
// an automatic establishing shot can still show the local surroundings.
export function shotFocus(line: ElementRecord, location: Situation['location']) {
  return line.shot?.focus ?? (line.speaker === 'narrator' || line.channel ? location : line.speaker)
}

// Use the same cap on the full turn and on any revealed prefix. A skipped
// direction must never displace a pending picture or become a new job.
export function lastShotIndex(
  turn: Pick<TurnRecord, 'elements' | 'illustrationFrequency'>,
  fallback: TurnRecord['illustrationFrequency'] = 'all',
) {
  return (turn.illustrationFrequency ?? fallback) === 'first'
    ? turn.elements.findIndex(element => element.shot)
    : turn.elements.length - 1
}
