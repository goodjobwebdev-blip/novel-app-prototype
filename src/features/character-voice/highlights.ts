import { RangeSet, StateEffect, StateField, Transaction } from '@codemirror/state'
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view'
import { protectedRanges, type SourceRange } from '../editor/document-projection'

export type VoiceHighlight = SourceRange & { active: boolean; locating?: boolean }

const setHighlights = StateEffect.define<DecorationSet>()
const question = Decoration.mark({ class: 'cm-voice-question' })
const current = Decoration.mark({ class: 'cm-voice-question cm-voice-current' })
const location = Decoration.mark({ class: 'cm-voice-location' })

// These ranges belong to exactly one revision. The sheet supplies fresh
// positions after each accepted change, including edits to repeated dialogue.
export const voiceHighlights = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(previous, transaction) {
    if (transaction.docChanged) return Decoration.none
    for (const effect of transaction.effects) if (effect.is(setHighlights)) return effect.value
    return previous
  },
  provide: field => EditorView.decorations.from(field),
})

export function markVoiceDialogue(view: EditorView, ranges: VoiceHighlight[]) {
  const { doc } = view.state
  const hidden = ranges.length ? protectedRanges(doc.toString()) : []
  const visible = ranges.filter(({ from, to }) =>
    Number.isSafeInteger(from) && Number.isSafeInteger(to) && from >= 0 && to > from && to <= doc.length
    && !hidden.some(range => range.from < to && range.to > from))
  const marks = Decoration.set(visible.map(({ from, to, active, locating }) =>
    (locating ? location : active ? current : question).range(from, to)), true)
  if (RangeSet.eq([view.state.field(voiceHighlights)], [marks])) return
  const active = visible.find(range => range.active)
  // Keep the passage above the mobile sheet without moving the caret,
  // focusing the editor, or bringing up the software keyboard.
  view.dispatch({
    effects: [
      setHighlights.of(marks),
      ...(active ? [EditorView.scrollIntoView(active.from, { y: 'start', yMargin: 88 })] : []),
    ],
    annotations: Transaction.addToHistory.of(false),
  })
}
