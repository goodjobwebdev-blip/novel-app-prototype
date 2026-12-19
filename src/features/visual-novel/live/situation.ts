import type { LoreRef, Situation } from '../../interactive-story/types.ts'
import { isChannel, referenceKey, remoteChannel } from '../../interactive-story/participants.ts'
import { check } from '../../interactive-story/validation.ts'

// Preserve the old shape on disk for existing memory frames. The latest
// action always sends a remote array, even when no calls are active.
export function situationAliases(situation: Situation, alias: (ref: LoreRef) => string) {
  return {
    location: situation.location && alias(situation.location),
    present: situation.present.map(alias), time: situation.time,
    ...(situation.remote && { remote: situation.remote.map(({ character, channel }) => ({
      character: alias(character), channel,
    })) }),
  }
}

// Materialize each operation as an immutable situation change at its original
// line. Replay, illustrations and old archives all use this same timeline.
export function changeParticipation(
  situation: Situation, kind: 'enter' | 'leave' | 'connect' | 'disconnect',
  target: LoreRef, channel: unknown,
): Situation {
  const match = (ref: LoreRef) => referenceKey(ref) === referenceKey(target)
  const here = situation.present.some(match)
  const connected = remoteChannel(situation, target)
  switch (kind) {
    case 'enter':
      check(!connected, 'End the remote connection before bringing this character into the room.')
      return here ? situation : { ...situation, present: [...situation.present, target] }
    case 'leave':
      check(here, 'Only a character in the room can leave. End a call with disconnect.')
      return { ...situation, present: situation.present.filter(ref => !match(ref)) }
    case 'connect':
      check(isChannel(channel), 'Choose phone, video, radio, intercom or telepathy for the connection.')
      check(!here, 'A character in the room must leave before joining remotely.')
      check(!connected || connected === channel, 'End the previous connection before changing channels.')
      return connected ? situation : {
        ...situation, remote: [...(situation.remote ?? []), { character: target, channel }],
      }
    case 'disconnect': {
      check(connected, 'This character has no active connection to end.')
      const { remote, ...rest } = situation
      const remaining = (remote ?? []).filter(({ character }) => !match(character))
      return remaining.length ? { ...rest, remote: remaining } : rest
    }
  }
}
