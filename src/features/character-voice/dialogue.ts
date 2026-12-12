import { codexTitleTriggerSuggestions, codexTriggerKey, normalizeCodexTriggerList } from '../codex/codex-trigger-service.ts'
import { findDialogueRanges, type DialogueRange } from '../editor/dialogue-highlighting.ts'

export type VoiceSpeaker = { id: string; title: string; autoIncludeTriggers?: string[] }
export type VoiceDialogue = DialogueRange & {
  text: string
  speakerId?: string
  attribution?: 'tag' | 'scene'
}

// Keep ambiguous first names in the index. Encounter order must never break ties.
function speakerIndex(speakers: VoiceSpeaker[]) {
  const index = new Map<string, string | undefined>()
  for (const speaker of speakers) {
    const aliases = Array.isArray(speaker.autoIncludeTriggers) ? speaker.autoIncludeTriggers : []
    for (const term of normalizeCodexTriggerList([speaker.title, ...codexTitleTriggerSuggestions(speaker.title), ...aliases])) {
      const key = codexTriggerKey(term)
      index.set(key, index.has(key) && index.get(key) !== speaker.id ? undefined : speaker.id)
    }
  }
  return index
}

const speechVerb = /(?<![\p{L}\p{N}_])(?:said|says?|asked|asks?|replied|replies|answered|whispered|murmured|muttered|shouted|yelled|cried|called|added|continued|(?:сказал|ответил|спросил|прошептал|добавил|крикнул|воскликнул|продолжил|заметил|проговорил)а?|произн[её]с(?:ла)?|говорит|спрашивает|отвечает)(?![\p{L}\p{N}_])/iu

// Only use a name next to a speech verb or an explicit "Name:" prefix.
// In particular, a name addressed *inside* the dialogue is not the speaker.
function speakerInTag(fragment: string, names: ReturnType<typeof speakerIndex>) {
  const tag = codexTriggerKey(fragment).replace(/^[^\p{L}\p{N}@#]+|[^\p{L}\p{N}:]+$/gu, '')
  const verb = speechVerb.exec(tag)
  if (!verb) return tag.endsWith(':') ? names.get(tag.slice(0, -1)) : undefined
  const subject = tag.slice(0, verb.index).trim() || tag.slice(verb.index + verb[0].length).trim()
  // Prefer a complete name over a partial match, e.g. "said John Smith softly".
  const words = subject.split(' ')
  while (words.length) {
    const name = words.join(' ').replace(/[,.:;]+$/, '')
    if (names.has(name)) return names.get(name)
    words.pop()
  }
}

function speechRanges(text: string): DialogueRange[] {
  const dashed: DialogueRange[] = []
  for (const line of text.matchAll(/^[ \t]*(?:>[ \t]*)?[—–][ \t]*([^\r\n]+)/gm)) {
    const to = line.index + line[0].length
    dashed.push({ from: to - line[1].length, to })
  }
  // A quotation inside dash-led speech belongs to the same turn.
  const quotes = findDialogueRanges(text, dashed)
  const speech: DialogueRange[] = []
  function addSpeech(from: number, to: number) {
    // Some writers use both markers: — “Hi,” said Alice. Preserve the tag.
    const body = text.slice(from, to).trimStart()
    if (/^["'“‘«‹„‚]/u.test(body)) {
      const nested = findDialogueRanges(body)
      if (nested[0]?.from === 1) {
        const offset = to - body.length
        for (const range of nested) speech.push({ from: offset + range.from, to: offset + range.to })
        return
      }
    }
    speech.push({ from, to })
  }
  for (const { from, to } of [...quotes, ...dashed].sort((a, b) => a.from - b.from)) {
    // “Да, — сказал Иван, — конечно.” The intervening narration stays outside
    // both ranges, including when there is no second half to the speech.
    let start: number | undefined = from
    for (const dash of text.slice(from, to).matchAll(/[—–]/g)) {
      const boundary = from + dash.index
      const previous = text.slice(Math.max(from, boundary - 12), boundary).trimEnd()
      const next = text.slice(boundary + 1, Math.min(to, boundary + 90)).split(/[—–\r\n]/, 1)[0]
      if (!/[.,!?…;:][»”’"']?$/u.test(previous) && !speechVerb.test(next)) continue
      if (start !== undefined) {
        addSpeech(start, boundary)
        start = undefined
      } else start = boundary + 1
    }
    if (start !== undefined) addSpeech(start, to)
  }
  return speech
}

/** UTF-16 offsets always point into the supplied text, even for identical lines. */
export function detectVoiceDialogue(
  text: string, speakers: VoiceSpeaker[], selection?: DialogueRange, sceneCharacterIds: string[] = [],
): VoiceDialogue[] {
  if (selection && (!Number.isInteger(selection.from) || !Number.isInteger(selection.to)
    || selection.from < 0 || selection.to > text.length || selection.from >= selection.to)) return []
  let ranges = speechRanges(text)
  // A writer may explicitly select dialogue without typographic markers. Never
  // turn a multi-paragraph selection (including narration) into one edit.
  if (selection && !/[\r\n]/.test(text.slice(selection.from, selection.to))) {
    const start = text.lastIndexOf('\n', selection.from - 1) + 1
    const end = text.indexOf('\n', selection.to)
    if (!ranges.some(range => range.to > start && (end < 0 || range.from < end))) ranges = [selection]
  }

  const names = speakerIndex(speakers)
  const associated = sceneCharacterIds.length ? speakers.filter(s => sceneCharacterIds.includes(s.id)) : speakers
  const fallback = associated.length === 1 ? associated[0].id : undefined
  const results: VoiceDialogue[] = []
  for (const [index, range] of ranges.entries()) {
    const from = Math.max(range.from, selection?.from ?? 0), to = Math.min(range.to, selection?.to ?? text.length)
    if (from >= to) continue
    const before = text.slice(Math.max(ranges[index - 1]?.to ?? 0, range.from - 120), range.from)
      .split(/[\r\n]/).at(-1)!.replace(/[\s“‘«‹"'„‚—–]+$/u, '')
    const after = text.slice(range.to, Math.min(ranges[index + 1]?.from ?? text.length, range.to + 120))
      .split(/[\r\n]/, 1)[0]
    const prefix = speakerInTag(before.split(/[.!?…]\s+/u).at(-1)!, names)
    // “Hi.” Bob replied, “Hello.” The leading tag belongs to the second line.
    const following = after.split(/[.!?…]\s+/u, 1)[0]
    const followingTag = /[,:]\s*[“‘«‹"'„‚]$/u.test(following) && !text.slice(range.from, range.to).trimEnd().endsWith(',')
    const suffix = followingTag ? undefined : speakerInTag(following, names)
    const actor = /[,:]$/.test(before) ? prefix ?? suffix : suffix ?? prefix
    // A soft line break must survive replacement just like a paragraph break.
    for (const line of text.slice(from, to).matchAll(/[^\r\n]+/g)) {
      let value = line[0].trim()
      if (!/[\p{L}\p{N}]/u.test(value)) continue
      let start = from + line.index + line[0].indexOf(value)
      const emphasis = /^(\*{1,3}|_{1,3})(\S(?:.*\S)?)\1[.,:;!?…]*$/u.exec(value)
      if (emphasis && !emphasis[2].includes(emphasis[1][0])) {
        start += emphasis[1].length
        value = emphasis[2]
      }
      results.push({
        from: start, to: start + value.length, text: value, speakerId: actor ?? fallback,
        attribution: actor ? 'tag' : fallback ? 'scene' : undefined,
      })
    }
  }
  return results
}
