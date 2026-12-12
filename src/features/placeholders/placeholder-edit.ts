import type { MarkdownEditorHandle, EditorSelectionSnapshot } from '../editor/MarkdownEditor'
import { rangeTouchesProtected } from '../editor/document-projection.ts'
import { findPlaceholders, placeholderMarkup, type PlaceholderOccurrence } from './placeholders.ts'

type Editor = Pick<MarkdownEditorHandle, 'captureSelection' | 'replaceRange'>

export function capturePlaceholder(editor: Editor, item?: PlaceholderOccurrence) {
  const snapshot = editor.captureSelection(item?.from, item?.to)
  if (!snapshot) return null
  if (item) return item.raw === snapshot.text ? snapshot : null
  // The Insert command should never consume prose that happens to be selected.
  return { ...snapshot, from: snapshot.to, text: '' }
}

export function createPlaceholder(editor: Editor, snapshot: EditorSelectionSnapshot, description = snapshot.text) {
  const { document, from, to, text } = snapshot
  if (document.slice(from, to) !== text || rangeTouchesProtected(document, from, to)) return false
  if (findPlaceholders(document).some(item => item.from < to && item.to > from
    && (item.from !== from || item.to !== to))) return false
  const markup = placeholderMarkup(description)
  const leading = text.match(/^\s*/)?.[0] ?? ''
  const trailing = text.match(/\s*$/)?.[0] ?? ''
  const insert = leading + markup + trailing
  const next = document.slice(0, from) + insert + document.slice(to)
  // Escapes, nested delimiters and inline code can turn a valid token into literal text.
  if (!findPlaceholders(next).some(item => item.from === from + leading.length && item.raw === markup)) return false
  return editor.replaceRange(snapshot, insert, false, 'writer')
}
