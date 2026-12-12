/** Offsets use textarea UTF-16 positions. Only selected ranges carry a source ID. */
export type ChatMention = { entityId: string; label: string; from: number; to: number }

export function mentionQuery(value: string, caret: number) {
  const match = /(?:^|[\s(\[{“"'])@([^@\n\r]{0,100})$/u.exec(value.slice(0, caret))
  if (!match) return
  const query = match[1]
  return { from: caret - query.length - 1, to: caret, query }
}

export function validMentions(text: string, mentions: ChatMention[] = []) {
  let end = 0
  return Array.isArray(mentions) ? mentions.filter(item => {
    if (!item || typeof item.entityId !== 'string' || !item.entityId || typeof item.label !== 'string' ||
      !item.label.startsWith('@') || !Number.isSafeInteger(item.from) || !Number.isSafeInteger(item.to) ||
      item.from < end || item.to > text.length || text.slice(item.from, item.to) !== item.label) return false
    end = item.to
    return true
  }) : []
}

// A text edit moves untouched mentions on either side. Editing inside a label
// turns it back into plain text, without guessing which of two names was meant.
export function moveMentions(before: string, after: string, mentions?: ChatMention[]) {
  if (!mentions?.length) return []
  let from = 0, to = before.length
  const delta = after.length - to
  while (from < to && before[from] === after[from]) from++
  while (to > from && to + delta > from && before[to - 1] === after[to + delta - 1]) to--
  return validMentions(after, validMentions(before, mentions).flatMap(item =>
    item.to <= from ? [item] : item.from >= to ? [{ ...item, from: item.from + delta, to: item.to + delta }] : []))
}

export function trimMentions(value: string, mentions?: ChatMention[]) {
  const offset = value.length - value.trimStart().length
  return validMentions(value.trim(), validMentions(value, mentions).map(item =>
    ({ ...item, from: item.from - offset, to: item.to - offset })))
}

function replace(value: string, mentions: ChatMention[], range: { from: number; to: number }, insert: string) {
  const text = value.slice(0, range.from) + insert + value.slice(range.to)
  const delta = text.length - value.length
  return { text, caret: range.from + insert.length, mentions: validMentions(value, mentions).flatMap(item =>
    item.to <= range.from ? [item] : item.from >= range.to ? [{ ...item, from: item.from + delta, to: item.to + delta }] : []) }
}

export function insertMention(value: string, mentions: ChatMention[], range: { from: number; to: number }, source: { entityId: string; title: string }) {
  const label = '@' + source.title.replace(/\s+/g, ' ').trim()
  const trailing = range.to === value.length || /[\p{L}\p{N}]/u.test(value[range.to]) ? ' ' : ''
  const result = replace(value, mentions, range, label + trailing)
  result.mentions.push({ entityId: source.entityId, label, from: range.from, to: range.from + label.length })
  result.mentions.sort((a, b) => a.from - b.from)
  return result
}

export function removeMention(value: string, mentions: ChatMention[], mention: ChatMention) {
  return replace(value, mentions, { from: mention.from, to: mention.to + (value[mention.to] === ' ' ? 1 : 0) }, '')
}

export function mentionMarkdown(text: string, mentions: ChatMention[]) {
  let result = text
  for (let index = mentions.length - 1; index >= 0; index--) {
    const { from, to, label } = mentions[index]
    const safe = label.replace(/[\\[\]*_~<>]/g, '\\$&')
    result = result.slice(0, from) + '[' + safe + '](arc-mention:' + index + ')' + result.slice(to)
  }
  return result
}
