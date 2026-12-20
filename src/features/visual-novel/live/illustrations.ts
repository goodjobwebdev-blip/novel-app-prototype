import { referenceKey } from '../../interactive-story/participants.ts'
import type { ElementRecord, IllustrationMode, Situation, TurnCandidate } from '../../interactive-story/types.ts'

function localSpeaker(line: ElementRecord) {
  return line.speaker !== 'narrator' && !line.channel ? line.speaker : undefined
}

// Directions go to a different provider. Never fill gaps with dialogue,
// player input, the scene plan, or information from a later line.
function fallback(line: ElementRecord, situation: Situation): NonNullable<ElementRecord['shot']> {
  const speaker = localSpeaker(line)
  if (speaker) return { focus: speaker, direction: 'Frame the speaker in a medium close-up, with the surroundings visible.' }
  const focus = line.channel ? situation.present[0] ?? situation.location : situation.location ?? situation.present[0]
  return {
    ...(focus && { focus }),
    direction: line.channel
      ? 'Show the local side of the conversation. Keep the distant caller out of frame.'
      : 'Establish the scene in a wide view, showing the surroundings and atmosphere.',
  }
}

// Work only on freshly parsed elements. Backup validation repeats this pass
// with the saved mode, independently of the current profile and job results.
export function arrangeIllustrations(
  turn: TurnCandidate, mode: IllustrationMode, initial: Situation, first: number, opening: boolean,
) {
  const needsTurnShot = mode === 'turn' && !turn.elements.some(line => line.shot)
  let situation = initial
  let next = 0
  let speaking: string | undefined
  const portraits = new Map<string, number>()
  for (let index = first; index < turn.elements.length; index++) {
    const line = turn.elements[index]
    let moved = false
    while (turn.changes[next]?.atElement === index) {
      const { value } = turn.changes[next++]
      if (value.kind !== 'situation') continue
      const { location, time } = value.value
      if (time !== situation.time || (location && referenceKey(location)) !== (situation.location && referenceKey(situation.location))) {
        moved = true
        speaking = undefined
      }
      situation = value.value
      portraits.clear()
    }

    const required = index === first && (opening || needsTurnShot)
    if (mode === 'speaker') {
      const speaker = localSpeaker(line)
      if (!speaker) {
        if (required || moved) {
          line.shot ??= fallback(line, situation)
          speaking = undefined
        } else delete line.shot
        continue
      }

      const key = referenceKey(speaker)
      if (speaking === key) {
        delete line.shot
        continue
      }
      speaking = key
      // An explicit cutaway may have a conflicting direction as well as a
      // different focus. Retain the model's direction only for this speaker.
      if (!line.shot?.focus || referenceKey(line.shot.focus) !== key) line.shot = fallback(line, situation)
      const frame = JSON.stringify([key, line.expression, line.pose, line.shot.direction])
      const prior = portraits.get(frame)
      if (prior === undefined) portraits.set(frame, index)
      else line.shot.reuse = prior
    } else if (required || mode === 'line') {
      line.shot ??= fallback(line, situation)
    }
  }
}
