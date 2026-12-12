import { markdownLanguage } from '@codemirror/lang-markdown'
import type { EditorSelectionSnapshot, MarkdownEditorHandle } from '../editor/MarkdownEditor'
import { protectedRanges } from '../editor/document-projection.ts'
import { findPlaceholders } from '../placeholders/placeholders.ts'
import type { VoiceResult } from './analysis'
import { detectVoiceDialogue, type VoiceDialogue, type VoiceSpeaker } from './dialogue.ts'

export type VoiceScope = 'selection' | 'scene'
export type VoiceLine = VoiceDialogue & {
  id: string
  selection: boolean
  scene: boolean
  result?: VoiceResult
}

export type VoiceReview = { snapshot: EditorSelectionSnapshot; lines: VoiceLine[] }

// Mask private blocks and non-prose Markdown without changing UTF-16 offsets.
// A quote spanning a masked region cannot be replaced as one contiguous edit.
export function voiceSource(source: string) {
  const hidden = protectedRanges(source)
  hidden.push(...findPlaceholders(source, hidden))
  markdownLanguage.parser.parse(source).iterate({ enter(node) {
    if (/Code|HTML|URL|Link|Image|Table|Autolink/.test(node.name)) {
      hidden.push({ from: node.from, to: node.to })
      return false
    }
  } })
  let text = '', cursor = 0
  for (const { from, to } of hidden.sort((a, b) => a.from - b.from)) {
    if (to <= cursor) continue
    text += source.slice(cursor, Math.max(cursor, from)) + source.slice(Math.max(cursor, from), to).replace(/[^\r\n]/g, ' ')
    cursor = to
  }
  return text + source.slice(cursor)
}

export function startReview(snapshot: EditorSelectionSnapshot, speakers: VoiceSpeaker[], sceneCharacterIds: string[]): VoiceReview {
  const source = voiceSource(snapshot.document)
  const lines = new Map<string, VoiceLine>()
  function collect(scope: VoiceScope) {
    const selection = scope === 'selection' ? snapshot : undefined
    for (const line of detectVoiceDialogue(source, speakers, selection, sceneCharacterIds)) {
      if (line.text !== snapshot.document.slice(line.from, line.to)) continue
      if (selection && (line.from < selection.from || line.to > selection.to)) continue
      const id = line.from + '-' + line.to
      const existing = lines.get(id)
      if (existing) existing[scope] = true
      else lines.set(id, { ...line, id, selection: scope === 'selection', scene: scope === 'scene' })
    }
  }
  collect('scene')
  collect('selection')
  return { snapshot, lines: [...lines.values()].sort((a, b) => a.from - b.from) }
}

export function sameRevision(snapshot: EditorSelectionSnapshot, current?: EditorSelectionSnapshot | null) {
  return current?.editorId === snapshot.editorId && current.revision === snapshot.revision && current.document === snapshot.document
}

const endPunctuation = /[.,;:!?…]+$/u
// Keep dialogue delimiters, too. A response must not close and reopen a
// quotation to introduce new narration. Apostrophes within words are fine.
const formatting = (text: string) => text.replace(/(?<=\p{L})['’](?=\p{L})/gu, '')
  .match(/[*_~\x60\\[\]<>|"“”‘’'«»‹›„‚]/g)?.join('') ?? ''

// Keep the preview identical to what Replace will insert. In particular a
// comma introducing a speech tag must not become a full stop.
export function voiceAlternative(original: string, proposal: string) {
  const text = proposal.trim()
  const ending = original.match(endPunctuation)?.[0] ?? ''
  const suggested = text.match(endPunctuation)?.[0]
  const insert = text.replace(endPunctuation, '').trimEnd() +
    (ending === '.' && suggested && /^[!?]+$/.test(suggested) ? suggested : ending)
  if (insert === original || !/[\p{L}\p{N}]/u.test(insert) || /[\p{Cc}\u2028\u2029]/u.test(insert)
    || /^["“‘«„—–]|["”»]$|[.,;:!?…]\s*[—–]/u.test(text) || formatting(insert) !== formatting(original)
    || protectedRanges(insert).length) return undefined
  return insert
}

type VoiceEditor = Pick<MarkdownEditorHandle, 'captureSelection' | 'replaceRange'>

export function replaceVoiceLine(editor: VoiceEditor, review: VoiceReview, line: VoiceLine): VoiceReview {
  const { snapshot, lines } = review
  const { from, to, text } = line
  const insert = line.result?.alternative && voiceAlternative(text, line.result.alternative)
  const target = editor.captureSelection(from, to)
  if (!target || !sameRevision(snapshot, target) || target.from !== from || target.to !== to || target.text !== text
    || !lines.includes(line) || voiceSource(snapshot.document).slice(from, to) !== text) {
    throw new Error('The dialogue changed. Open the checker again.')
  }
  if (!insert) throw new Error('This alternative cannot safely replace the dialogue. Try again.')
  const expected = snapshot.document.slice(0, from) + insert + snapshot.document.slice(to)
  // Catch syntax formed at a boundary, e.g. a list marker or a reference
  // formed by joining the proposed words to adjacent Markdown.
  const parser = markdownLanguage.parser
  if (parser.parse(expected).toString() !== parser.parse(snapshot.document).toString()) {
    throw new Error('This alternative would change the Markdown structure. Try again.')
  }
  if (!editor.replaceRange(target, insert, false, 'ai')) throw new Error('The editor is busy or has changed. Open the checker again.')
  const next = editor.captureSelection()
  if (!next || next.editorId !== snapshot.editorId || next.document !== expected || next.revision !== snapshot.revision + 1) {
    throw new Error('The scene changed during replacement. Reopen the checker before making another edit.')
  }
  const delta = insert.length - text.length
  // Never search by string. A partial selection may overlap a longer scene
  // target, which must also be retired when its original text changes.
  return { snapshot: next, lines: lines.flatMap(item => {
    if (item.to <= from) return [item]
    if (item.from >= to) return [{ ...item, from: item.from + delta, to: item.to + delta }]
    return []
  }) }
}
