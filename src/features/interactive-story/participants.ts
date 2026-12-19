import type { LoreRef, RemoteChannel, Situation } from './types.ts'

export const channelLabels: Record<RemoteChannel, string> = {
  phone: 'Phone', video: 'Video', radio: 'Radio', intercom: 'Intercom', telepathy: 'Telepathy',
}

export function isChannel(value: unknown): value is RemoteChannel {
  return typeof value === 'string' && Object.hasOwn(channelLabels, value)
}

export function referenceKey(ref: LoreRef) {
  return ref.kind === 'codex' ? 'codex:' + ref.entryId : 'local:' + ref.localId
}

export function remoteChannel(situation: Situation, target: LoreRef) {
  return situation.remote?.find(({ character }) => referenceKey(character) === referenceKey(target))?.channel
}
