import type { EditOrigin } from './writing-session'
import { trimGeneratedProse, type GenerationTrim } from '../writing/generation-trim'
import { createEditorStateWithHistory } from './editor-history-bridge'
import { articleEditing, articleWritingViewport } from '../codex/article-editing'
import { scenePosition } from './scene-position'
import { locateDiscussionPassage, type DiscussionPassage } from '../chat/discussion-passage'
import { installTypewriterScroll } from './typewriter-scroll'
import type { TypewriterSettings } from '../settings/ui-settings'
import { installBlankSpaceFocus } from './editor-blank-space-focus'
import { editorBlockPreview, type BeatAction } from './EditorBlockPreview'
import { rangeTouchesProtected, protectedRanges, sceneLineSeparators, type LocatedBlock } from './document-projection.ts'
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { defaultKeymap, history, historyKeymap, invertedEffects, isolateHistory, redo, redoDepth, undo, undoDepth } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { markdownTablePreview } from './MarkdownTablePreview'
import { dialogueHighlight } from './DialogueHighlight'
import { markVoiceDialogue, voiceHighlights, type VoiceHighlight } from '../character-voice/highlights'
import { validReplacement, type PlaceholderOccurrence } from '../placeholders/placeholders'
import { placeholderPreview } from '../placeholders/placeholder-preview'
import {
  applyPlaceholderBatch, placeholderDispatch, placeholderHistory, type PlaceholderBatch, type ReplayPlaceholderBatch,
} from '../placeholders/placeholder-history'
import { autocompleteDecorationField, autocompletePositionBlocked, sameAutocompleteSnapshot, setAutocompleteDecoration } from './autocomplete-decoration'
import { markdownTableRanges } from './markdown-tables'
import { syntaxTree } from '@codemirror/language'
import { Annotation, Compartment, EditorState, Facet, Prec, StateEffect, StateField, Transaction, type Text } from '@codemirror/state'
import { findTriggerRanges, type CodexMentionTerm } from '../codex/codex-trigger-service'
import { normalizeTranscriptForInsertion } from '../speech/stt-service'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  keymap,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import './markdown-editor.css'
import '../codex/codex-mentions.css'

export type CodexMentionClick = {
  term: CodexMentionTerm
  rect: { left: number; top: number; right: number; bottom: number; width: number; height: number }
}

export type EditorSelectionSnapshot = { editorId: string; revision: number; document: string; from: number; to: number; text: string; backward?: boolean; autocompleteEpoch?: number }

export type EditorSelectionInfo = { snapshot: EditorSelectionSnapshot; rect: { left: number; top: number; bottom: number }; protected: boolean; backward: boolean }

type MarkdownEditorProps = {
  article?: boolean
  typewriterPosition?: TypewriterSettings['position']
  onTypingActivity?: (typedAt: number | null) => void
  onAutocompleteInput?: (snapshot: EditorSelectionSnapshot) => void
  onAutocompleteInvalidate?: () => void
  onAutocompleteAccept?: () => boolean
  onSelectionChange?: (selection: EditorSelectionInfo | null) => void
  bookId?: string
  showBeats?: boolean
  highlightDialogue?: boolean
  onBeatAction?: BeatAction
  onEditBlock?: (item: LocatedBlock) => void
  value: string
  onChange: (value: string, origin: EditOrigin) => void
  ariaLabel?: string
  className?: string
  historyKey?: string
  resumeSceneId?: string
  draftPositionId?: string
  readOnly?: boolean
  mentionTerms?: CodexMentionTerm[]
  onMentionClick?: (mention: CodexMentionClick) => void
  onPlaceholder?: (item: PlaceholderOccurrence) => void
  onPlaceholderReplay?: ReplayPlaceholderBatch
  onPlaceholderError?: (message: string) => void
  onArticleLink?: (articleId: string) => void
  onHistoryChange?: (state: { canUndo: boolean; canRedo: boolean }) => void
}

export type MarkdownEditorHandle = {
  focus: () => void
  captureAutocompleteSnapshot: () => EditorSelectionSnapshot | null
  isAutocompleteSnapshotCurrent: (snapshot: EditorSelectionSnapshot, requireFocus?: boolean) => boolean
  setAutocompleteSuggestion: (snapshot: EditorSelectionSnapshot, text: string) => boolean
  clearAutocompleteSuggestion: () => void
  acceptAutocompleteSuggestion: (snapshot: EditorSelectionSnapshot, text: string) => boolean
  placeCursor: (position: number) => boolean
  articleViewport: () => ReturnType<typeof articleWritingViewport>
  restoreSelection: (snapshot: EditorSelectionSnapshot) => boolean
  revealPassage: (from: number, to: number, quote: string) => boolean
  revealDiscussion: (passage: DiscussionPassage, restore?: { backward: boolean }) => boolean
  markVoiceDialogue: (snapshot: EditorSelectionSnapshot, ranges: VoiceHighlight[]) => void
  captureSelection: (from?: number, to?: number) => EditorSelectionSnapshot | null
  replaceRange: (snapshot: EditorSelectionSnapshot, insert: string, allowProtected?: boolean, origin?: 'writer' | 'ai') => boolean
  applyPlaceholderBatch: (snapshot: EditorSelectionSnapshot, batch: PlaceholderBatch) => boolean
  captureGenerationContext: () => GenerationContext | null
  beginGeneration: (mode?: 'generate' | 'regenerate', placement?: GenerationPlacement) => GenerationContext | null
  appendGenerationChunk: (text: string) => boolean
  finishGeneration: (status: GenerationStatus, trim?: GenerationTrim) => GenerationResult | null
  switchContinuation: (expected: GenerationResult, text: string) => GenerationResult | null
  beginDictation: () => string | null
  updateDictation: (sessionId: string, transcript: string) => boolean
  finishDictation: (sessionId: string, transcript: string) => boolean
  cancelDictation: (sessionId: string) => boolean
  undo: () => boolean
  redo: () => boolean
}

export type GenerationStatus = 'complete' | 'cancelled' | 'error'
type GenerationPlacement = 'append' | 'line' | 'inline' | 'replace'

export type GenerationContext = {
  sceneText: string
  insertionPosition: number
}

export type GenerationResult = GenerationContext & {
  resultDocument: string
  generatedText: string
  status: GenerationStatus
}

type GenerationRecord = GenerationResult & {
  preDocument: string
  placement: GenerationPlacement
}

type ActiveGeneration = {
  mode: 'generate' | 'regenerate'
  preDocument: string
  insertionPosition: number
  historyTime: number
  generatedText: string
  generatedFrom: number
  generatedTo: number
  resultDocument: string
  placement: GenerationPlacement
  trailingCarriageReturn: boolean
}

type ActiveDictation = { id: string; expected: Text; preDocument: string; from: number; to: number; provisionalEnd?: number }
const dictationProvisional = Annotation.define<boolean>()
const externalValueUpdate = Annotation.define<boolean>()

// Undo and redo carry their own user events. Keep the edit source with the
// isolated history item so undoing generated prose does not debit the writer.
const generatedHistory = StateEffect.define<true>()
function generatedEdit(tr: Transaction) {
  return tr.isUserEvent('input.type.generate') || tr.isUserEvent('input.autocomplete')
    || tr.isUserEvent('input.replace.ai') || tr.effects.some(effect => effect.is(generatedHistory))
}
const rememberGeneratedEdit = invertedEffects.of(tr => {
  // A stream is one undo item. Only its first chunk needs a marker.
  if (!tr.docChanged || !generatedEdit(tr)) return []
  if (tr.isUserEvent('input.type.generate') && !tr.annotation(isolateHistory)) return []
  return [generatedHistory.of(true)]
})

class ListMarkerWidget extends WidgetType {
  constructor(readonly label: string) { super() }

  eq(other: ListMarkerWidget) { return other.label === this.label }

  toDOM() {
    const span = document.createElement('span')
    span.className = 'cm-live-list-marker'
    span.textContent = `${this.label} `
    return span
  }
}

class RuleWidget extends WidgetType {
  eq() { return true }

  toDOM() {
    const span = document.createElement('span')
    span.className = 'cm-live-rule'
    return span
  }
}

class GenerationCaretWidget extends WidgetType {
  eq() { return true }

  toDOM() {
    const span = document.createElement('span')
    span.className = 'cm-generation-caret'
    span.setAttribute('aria-hidden', 'true')
    return span
  }
}

type MentionFieldValue = { terms: CodexMentionTerm[]; decorations: DecorationSet }
const setMentionTerms = StateEffect.define<CodexMentionTerm[]>()
// Reuse the scene's parsed ranges when checking for overlapping Codex triggers.
const placeholderRanges = Facet.define<DecorationSet>()

function intersects(from: number, to: number, blocked: Array<{ from: number; to: number }>) {
  return blocked.some((range) => range.from < to && range.to > from)
}

function mentionBlockedRanges(state: EditorState) {
  const blocked: Array<{ from: number; to: number }> = protectedRanges(state.doc.toString())
  state.facet(placeholderRanges)[0]?.between(0, state.doc.length, (from, to) => { blocked.push({ from, to }) })
  syntaxTree(state).iterate({
    enter(node) {
      if (/Code|URL|LinkMark/i.test(node.name)) blocked.push({ from: node.from, to: node.to })
    },
  })
  const text = state.doc.toString()
  for (const match of text.matchAll(/(?:https?:\/\/|www\.)[^\s<>()]+/giu)) {
    const from = match.index ?? -1
    if (from >= 0) blocked.push({ from, to: from + match[0].length })
  }
  return blocked
}

function buildMentionDecorations(state: EditorState, terms: CodexMentionTerm[]) {
  if (!terms.length || !state.doc.length) return Decoration.none
  const text = state.doc.toString()
  const blocked = mentionBlockedRanges(state)
  const candidates = terms.flatMap((term) => findTriggerRanges(text, term.text).map((range) => ({ ...range, term })))
    .filter((candidate) => !intersects(candidate.from, candidate.to, blocked))
    .sort((left, right) => left.from - right.from || (right.to - right.from) - (left.to - left.from) || left.term.key.localeCompare(right.term.key))
  const accepted: typeof candidates = []
  let occupiedTo = -1
  candidates.forEach((candidate) => {
    if (candidate.from < occupiedTo) return
    accepted.push(candidate)
    occupiedTo = candidate.to
  })
  return Decoration.set(accepted.map((candidate) => Decoration.mark({
    class: 'cm-codex-mention',
    attributes: { 'data-codex-term': candidate.term.key, 'aria-label': `Codex mention: ${candidate.term.text}` },
  }).range(candidate.from, candidate.to)), true)
}

const mentionField = StateField.define<MentionFieldValue>({
  create: () => ({ terms: [], decorations: Decoration.none }),
  update(value, transaction) {
    let terms = value.terms
    let shouldRebuild = transaction.docChanged
    for (const effect of transaction.effects) {
      if (!effect.is(setMentionTerms)) continue
      terms = effect.value
      shouldRebuild = true
    }
    return shouldRebuild
      ? { terms, decorations: buildMentionDecorations(transaction.state, terms) }
      : { terms, decorations: value.decorations.map(transaction.changes) }
  },
  provide: field => EditorView.decorations.from(field, value => value.decorations),
})

// Highlight disjoint prose without selecting the private blocks between spans.
const showDiscussion = StateEffect.define<DecorationSet>()
const discussionHighlights = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(previous, transaction) {
    for (const effect of transaction.effects) if (effect.is(showDiscussion)) return effect.value
    return transaction.docChanged || transaction.selection ? Decoration.none : previous
  },
  provide: field => EditorView.decorations.from(field),
})

type GenerationHighlight = { from: number; to: number; active: boolean } | null
const setGenerationHighlight = StateEffect.define<GenerationHighlight>()

const generationHighlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(highlights, transaction) {
    let next = highlights.map(transaction.changes)
    for (const effect of transaction.effects) {
      if (!effect.is(setGenerationHighlight)) continue
      if (!effect.value) return Decoration.none
      const { from, to, active } = effect.value
      const ranges: any[] = []
      if (to > from) {
        ranges.push(Decoration.mark({ class: active ? 'cm-generation-active' : 'cm-generation-complete' }).range(from, to))
      }
      if (active) ranges.push(Decoration.widget({ widget: new GenerationCaretWidget(), side: 1 }).range(to))
      next = Decoration.set(ranges, true)
    }
    return next
  },
  provide: field => EditorView.decorations.from(field),
})

function buildLivePreviewDecorations(state: EditorState): DecorationSet {
  // Read-only DOM selection follows keyboard focus onto preview links. Revealing
  // source on that line would remove the focused span during the next rebuild.
  const activeLine = state.readOnly ? -1 : state.doc.lineAt(state.selection.main.head).number
  const tables = [...markdownTableRanges(state), ...protectedRanges(state.doc.toString())]
  const ranges: any[] = []
  const hide = (from: number, to: number) => {
    if (to > from) ranges.push(Decoration.replace({}).range(from, to))
  }
  const mark = (from: number, to: number, className: string) => {
    if (to > from) ranges.push(Decoration.mark({ class: className }).range(from, to))
  }

  for (let lineNumber = 1; lineNumber <= state.doc.lines; lineNumber += 1) {
    if (lineNumber === activeLine) continue
    const line = state.doc.line(lineNumber)
    const text = line.text
    if (tables.some((table) => line.from >= table.from && line.from <= table.to)) continue

    const heading = text.match(/^(#{1,6})\s+/)
    if (heading) {
      hide(line.from, line.from + heading[0].length)
      mark(line.from + heading[0].length, line.to, `cm-live-heading cm-live-heading-${heading[1].length}`)
    }

    const quote = text.match(/^>\s?/)
    if (quote) {
      hide(line.from, line.from + quote[0].length)
      mark(line.from + quote[0].length, line.to, 'cm-live-quote')
    }

    const unordered = text.match(/^(\s*)[-+*]\s+/)
    if (unordered) {
      const markerStart = line.from + unordered[1].length
      hide(markerStart, line.from + unordered[0].length)
      ranges.push(Decoration.widget({ widget: new ListMarkerWidget('•'), side: 1 }).range(markerStart))
    }

    const ordered = text.match(/^(\s*)(\d+)[.)]\s+/)
    if (ordered) {
      const markerStart = line.from + ordered[1].length
      hide(markerStart, line.from + ordered[0].length)
      ranges.push(Decoration.widget({ widget: new ListMarkerWidget(`${ordered[2]}.`), side: 1 }).range(markerStart))
    }

    if (/^\s*((\*\s*){3,}|(-\s*){3,}|(_\s*){3,})\s*$/.test(text)) {
      hide(line.from, line.to)
      ranges.push(Decoration.widget({ widget: new RuleWidget() }).range(line.from))
      continue
    }

    for (const matchResult of text.matchAll(/~~([^~\n]+)~~/g)) {
      const start = line.from + (matchResult.index ?? 0)
      const end = start + matchResult[0].length
      hide(start, start + 2)
      hide(end - 2, end)
      mark(start + 2, end - 2, 'cm-live-strike')
    }
  }

  syntaxTree(state).iterate({
    enter(node) {
      if (node.name === 'Table' || tables.some((table) => node.from >= table.from && node.to <= table.to)) return false
      const line = state.doc.lineAt(node.from)
      if (line.number === activeLine || node.to > line.to) return

      if (node.name === 'StrongEmphasis') {
        mark(node.from, node.to, 'cm-live-bold')
        return
      }

      if (node.name === 'Emphasis') {
        mark(node.from, node.to, 'cm-live-italic')
        return
      }

      if (node.name === 'Link') {
        const raw = state.doc.sliceString(node.from, node.to)
        const matchResult = raw.match(/^\[((?:\\.|[^\]\\\n])+)\]\(([^)\n]+)\)$/)
        if (matchResult) {
          const labelFrom = node.from + 1
          const labelTo = labelFrom + matchResult[1].length
          hide(node.from, labelFrom)
          hide(labelTo, node.to)
          if (matchResult[2].startsWith('arc-codex:')) {
            ranges.push(Decoration.mark({ class: 'cm-live-link cm-article-link', attributes: { 'data-article-id': matchResult[2].slice('arc-codex:'.length), role: 'link', tabindex: '0', 'aria-label': `Open article ${matchResult[1]}` } }).range(labelFrom, labelTo))
          } else {
            ranges.push(Decoration.mark({ class: 'cm-live-link', attributes: { 'data-link-href': matchResult[2], role: 'link', tabindex: '0', 'aria-label': `Open link ${matchResult[1]}` } }).range(labelFrom, labelTo))
          }
          return false
        }
      }

      if (node.name === 'EmphasisMark') {
        hide(node.from, node.to)
      }
    },
  })

  return Decoration.set(ranges, true)
}

const livePreview = ViewPlugin.fromClass(class {
  decorations: DecorationSet

  constructor(view: EditorView) {
    this.decorations = buildLivePreviewDecorations(view.state)
  }

  update(update: ViewUpdate) {
    if (update.docChanged || update.selectionSet || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) {
      this.decorations = buildLivePreviewDecorations(update.state)
    }
  }
}, {
  decorations: plugin => plugin.decorations,
})

function formattingKeymap() {
  const wrapSelection = (marker: string) => (view: EditorView) => {
    if (view.state.readOnly || !view.state.facet(EditorView.editable)) return false
    const selection = view.state.selection.main
    if (selection.empty) return false
    const selected = view.state.sliceDoc(selection.from, selection.to)
    view.dispatch({
      changes: { from: selection.from, to: selection.to, insert: `${marker}${selected}${marker}` },
      selection: { anchor: selection.from + marker.length, head: selection.to + marker.length },
    })
    return true
  }

  return [
    { key: 'Mod-b', run: wrapSelection('**') },
    { key: 'Mod-i', run: wrapSelection('_') },
  ]
}

function dictationInsertion(session: ActiveDictation, transcript: string) {
  const before = session.preDocument.slice(0, session.from)
  const after = session.preDocument.slice(session.to)
  return normalizeTranscriptForInsertion(transcript, before, after).replace(/\r\n?/g, '\n')
}

function restoreDictationSelection(view: EditorView, session: ActiveDictation) {
  if (session.provisionalEnd === undefined) return
  view.dispatch({
    changes: { from: session.from, to: session.provisionalEnd, insert: session.preDocument.slice(session.from, session.to) },
    selection: { anchor: session.from, head: session.to },
    annotations: [Transaction.addToHistory.of(false), dictationProvisional.of(true)],
  })
}

function generationSeparators(document: string, position: number, placement: GenerationPlacement) {
  if (placement === 'inline') return { beforeSeparator: '', afterSeparator: '' }
  if (placement === 'line') return sceneLineSeparators(document, position)
  const before = document.slice(0, position)
  const after = document.slice(position)
  const beforeSeparator = !before ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
  const afterSeparator = !after ? '' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n'
  return { beforeSeparator, afterSeparator }
}

// Reconstruct the original insertion, including separators outside the editable
// passage. Searching for the generated words could select an identical paragraph.
function continuationRange(latest: GenerationRecord, current: string) {
  const { preDocument, insertionPosition, generatedText } = latest
  if (latest.placement === 'replace' || latest.status !== 'complete' || current !== latest.resultDocument) return null
  const { beforeSeparator, afterSeparator } = generationSeparators(preDocument, insertionPosition, latest.placement)
  const from = insertionPosition + beforeSeparator.length
  const to = from + generatedText.length
  if (current.slice(0, from) !== preDocument.slice(0, insertionPosition) + beforeSeparator
    || current.slice(from, to) !== generatedText
    || current.slice(to) !== afterSeparator + preDocument.slice(insertionPosition)
    || rangeTouchesProtected(current, from, to)) return null
  return { from, to }
}

function beginGeneration(
  view: EditorView,
  mode: 'generate' | 'regenerate',
  latest: GenerationRecord | null,
  placement: GenerationPlacement,
): ActiveGeneration | null {
  const current = view.state.doc.toString()
  if (mode === 'regenerate') {
    if (!latest || current !== latest.resultDocument || (placement === 'replace') !== (latest.placement === 'replace')) return null
    const target = placement === 'replace' ? { from: 0, to: current.length } : continuationRange(latest, current)
    if (!target) return null
    return {
      mode,
      preDocument: placement === 'replace' ? current : latest.preDocument,
      insertionPosition: latest.insertionPosition,
      historyTime: Date.now(),
      generatedText: '',
      generatedFrom: target.from,
      generatedTo: target.to,
      resultDocument: current,
      placement: latest.placement,
      trailingCarriageReturn: false,
    }
  }

  const position = view.state.selection.main.head
  return {
    mode,
    preDocument: current,
    insertionPosition: position,
    historyTime: Date.now(),
    generatedText: '',
    generatedFrom: position,
    generatedTo: position,
    resultDocument: current,
    placement,
    trailingCarriageReturn: false,
  }
}

function appendGenerationChunk(view: EditorView, session: ActiveGeneration, text: string) {
  if (!text) return true
  const current = view.state.doc.toString()
  if (current !== session.resultDocument) throw new Error('The scene changed while generation was in progress.')

  // CodeMirror stores LF line breaks. Track that same text and its positions,
  // including a CRLF split across two provider/word-renderer chunks.
  const continuedLineBreak = session.trailingCarriageReturn && text.startsWith('\n')
  session.trailingCarriageReturn = text.endsWith('\r')
  text = (continuedLineBreak ? text.slice(1) : text).replace(/\r\n?/g, '\n')
  // A provider may stream its own blank lines before the first word. Wait for
  // prose before inserting the editor's separator or replacing an alternative.
  if (!session.generatedText && (session.placement === 'line' || session.placement === 'inline')) {
    text = text.replace(/^(?:[ \t]*\n)+/, '')
    if (session.placement === 'line' && !text.trim()) return true
  }
  if (!text) return true

  const annotations = [
    Transaction.time.of(session.historyTime),
    Transaction.userEvent.of('input.type.generate'),
  ]

  if (!session.generatedText) {
    if (session.placement === 'replace') {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: text },
        effects: setGenerationHighlight.of({ from: 0, to: text.length, active: true }),
        annotations: [Transaction.addToHistory.of(false)],
      })
      session.generatedFrom = 0
      session.generatedTo = text.length
      session.generatedText = text
      session.resultDocument = view.state.doc.toString()
      return true
    }
    const { beforeSeparator, afterSeparator } = generationSeparators(session.preDocument, session.insertionPosition, session.placement)
    const insertion = `${beforeSeparator}${text}${afterSeparator}`
    const generatedFrom = session.insertionPosition + beforeSeparator.length
    const generatedTo = generatedFrom + text.length

    view.dispatch({
      changes: session.mode === 'regenerate'
        ? { from: session.generatedFrom, to: session.generatedTo, insert: text }
        : { from: session.insertionPosition, insert: insertion },
      effects: setGenerationHighlight.of({ from: generatedFrom, to: generatedTo, active: true }),
      annotations: [...annotations, isolateHistory.of('before')],
    })
    session.generatedFrom = generatedFrom
    session.generatedTo = generatedTo
    session.generatedText = text
    session.resultDocument = view.state.doc.toString()
    return true
  }

  const generatedTo = session.generatedTo + text.length
  view.dispatch({
    changes: { from: session.generatedTo, insert: text },
    effects: setGenerationHighlight.of({ from: session.generatedFrom, to: generatedTo, active: true }),
    annotations: session.placement === 'replace' ? [Transaction.addToHistory.of(false)] : annotations,
  })
  session.generatedText += text
  session.generatedTo = generatedTo
  session.resultDocument = view.state.doc.toString()
  return true
}

function runHistoryCommand(view: EditorView | null, command: (target: EditorView) => boolean) {
  if (!view) return false
  view.focus()
  return command(view)
}

const MarkdownEditor = forwardRef<MarkdownEditorHandle, MarkdownEditorProps>(function MarkdownEditor(
  { value, onChange, historyKey, article, resumeSceneId, draftPositionId, bookId = '', onEditBlock, showBeats = true, highlightDialogue = false, onBeatAction, onSelectionChange, ariaLabel = 'Markdown editor', className = '', readOnly = false, mentionTerms = [], onMentionClick, onArticleLink, onHistoryChange, onTypingActivity, typewriterPosition, onAutocompleteInput, onAutocompleteInvalidate, onAutocompleteAccept,
    onPlaceholder, onPlaceholderReplay, onPlaceholderError },
  ref,
) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const documentRevisionRef = useRef(0)
  const editorIdRef = useRef('')
  const onSelectionChangeRef = useRef(onSelectionChange)
  onSelectionChangeRef.current = onSelectionChange
  const onChangeRef = useRef(onChange)
  const onTypingActivityRef = useRef(onTypingActivity)
  onTypingActivityRef.current = onTypingActivity
  const typewriter = useRef<ReturnType<typeof installTypewriterScroll> | null>(null)
  useEffect(() => {
    if (!typewriterPosition || !resumeSceneId || readOnly) return
    const scroll = installTypewriterScroll(typewriterPosition)
    typewriter.current = scroll
    return () => {
      scroll.destroy()
      typewriter.current = null
    }
  }, [typewriterPosition, resumeSceneId, readOnly])
  const pendingLocalDocumentsRef = useRef<Text[]>([])
  const labelCompartmentRef = useRef(new Compartment())
  const blockCompartmentRef = useRef(new Compartment())
  const dialogueCompartmentRef = useRef(new Compartment())
  const onBeatActionRef = useRef(onBeatAction)
  onBeatActionRef.current = onBeatAction
  const onEditBlockRef = useRef(onEditBlock)
  onEditBlockRef.current = onEditBlock
  const onHistoryChangeRef = useRef(onHistoryChange)
  const mentionTermsRef = useRef(mentionTerms)
  const onMentionClickRef = useRef(onMentionClick)
  const placeholders = useRef({ bookId, resumeSceneId, onPlaceholder, onPlaceholderReplay, onPlaceholderError })
  placeholders.current = { bookId, resumeSceneId, onPlaceholder, onPlaceholderReplay, onPlaceholderError }
  const onArticleLinkRef = useRef(onArticleLink)
  onArticleLinkRef.current = onArticleLink
  const activeGenerationRef = useRef<ActiveGeneration | null>(null)
  const latestGenerationRef = useRef<GenerationRecord | null>(null)
  const activeDictationRef = useRef<ActiveDictation | null>(null)
  const editableCompartmentRef = useRef(new Compartment())
  const autocompleteCallbacksRef = useRef({ onAutocompleteInput, onAutocompleteInvalidate, onAutocompleteAccept })
  autocompleteCallbacksRef.current = { onAutocompleteInput, onAutocompleteInvalidate, onAutocompleteAccept }
  const updatingRef = useRef(false)
  const composingRef = useRef(false)
  const compositionInputRef = useRef(false)
  const compositionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const autocompleteEpochRef = useRef(0)

  function openPreviewLink(event: Event) {
    const link = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-article-id], [data-link-href]') : null
    if (!link) return false
    try {
      if (link.dataset.articleId !== undefined) {
        if (!onArticleLinkRef.current) return false
        const id = decodeURIComponent(link.dataset.articleId)
        if (!id) return false
        onArticleLinkRef.current(id)
      } else {
        const href = link.dataset.linkHref!
        if (!['https:', 'http:', 'mailto:', 'tel:'].includes(new URL(href, window.location.href).protocol)) return false
        window.open(href, '_blank', 'noopener,noreferrer')
      }
      event.preventDefault()
      return true
    } catch { return false }
  }

  function clearAutocompleteSuggestion() {
    const view = viewRef.current
    const suggestion = view?.state.field(autocompleteDecorationField)
    if (!view || !suggestion) return
    if (updatingRef.current) {
      // A parent invalidation callback can call this during a CM update. Never
      // dispatch recursively, and do not clear a newer suggestion afterwards.
      queueMicrotask(() => {
        if (viewRef.current === view && view.state.field(autocompleteDecorationField) === suggestion) {
          view.dispatch({ effects: setAutocompleteDecoration.of(null) })
        }
      })
    } else view.dispatch({ effects: setAutocompleteDecoration.of(null) })
  }

  function cancelCompositionInput() {
    if (compositionTimerRef.current !== null) clearTimeout(compositionTimerRef.current)
    compositionTimerRef.current = null
    compositionInputRef.current = false
  }

  function invalidateAutocomplete() {
    autocompleteEpochRef.current += 1
    clearAutocompleteSuggestion()
    autocompleteCallbacksRef.current.onAutocompleteInvalidate?.()
  }

  function autocompleteEligible(view: EditorView, requireFocus: boolean) {
    const selection = view.state.selection
    return (!requireFocus || view.hasFocus) && !view.state.readOnly && view.state.facet(EditorView.editable)
      && !activeGenerationRef.current && !activeDictationRef.current && !composingRef.current && !view.composing
      && selection.ranges.length === 1 && selection.main.empty && !view.state.sliceDoc(selection.main.head).trim()
      && !autocompletePositionBlocked(view.state)
  }

  function captureAutocompleteSnapshot(): EditorSelectionSnapshot | null {
    const view = viewRef.current
    if (!view || !autocompleteEligible(view, true)) return null
    const position = view.state.selection.main.head
    return { editorId: editorIdRef.current, revision: documentRevisionRef.current, document: view.state.doc.toString(), from: position, to: position, text: '', autocompleteEpoch: autocompleteEpochRef.current }
  }

  function isAutocompleteSnapshotCurrent(snapshot: EditorSelectionSnapshot, requireFocus = true) {
    const view = viewRef.current
    return Boolean(view && autocompleteEligible(view, requireFocus)
      && snapshot.autocompleteEpoch === autocompleteEpochRef.current
      && snapshot.editorId === editorIdRef.current && snapshot.revision === documentRevisionRef.current
      && snapshot.document === view.state.doc.toString() && snapshot.from === view.state.selection.main.head
      && snapshot.to === snapshot.from && snapshot.text === '')
  }

  function replacementView(snapshot: EditorSelectionSnapshot) {
    const view = viewRef.current
    if (!view || view.state.readOnly || activeGenerationRef.current || activeDictationRef.current
      || editorIdRef.current !== snapshot.editorId || documentRevisionRef.current !== snapshot.revision
      || view.state.doc.toString() !== snapshot.document) return null
    return view
  }

  function currentDictation(view: EditorView, sessionId: string) {
    const session = activeDictationRef.current
    if (!session || session.id !== sessionId) return null
    if (session.expected === view.state.doc) return session
    // An external update or history command superseded the provisional text.
    // Even cancellation must leave that newer document alone.
    activeDictationRef.current = null
    view.dispatch({ effects: editableCompartmentRef.current.reconfigure(EditorView.editable.of(!view.state.readOnly)) })
    return null
  }

  function reportSelection(view: EditorView) {
    view.requestMeasure({ key: onSelectionChangeRef, read: () => {
      const range = view.state.selection.main
      if (range.empty || view.state.readOnly || activeGenerationRef.current || activeDictationRef.current) return null
      // CodeMirror can virtualize one end of a long phone selection.
      const start = view.coordsAtPos(range.from), end = view.coordsAtPos(range.to)
      const from = start ?? end, to = end ?? start
      if (!from || !to) return null
      const document = view.state.doc.toString()
      return {
        snapshot: { editorId: editorIdRef.current, revision: documentRevisionRef.current,
          document, from: range.from, to: range.to, text: view.state.sliceDoc(range.from, range.to) },
        rect: { left: Math.min(from.left, to.left), top: Math.min(from.top, to.top), bottom: Math.max(from.bottom, to.bottom) },
        protected: rangeTouchesProtected(document, range.from, range.to), backward: range.head < range.anchor,
      }
    }, write: (selection) => onSelectionChangeRef.current?.(selection) })
  }

  useEffect(() => { onChangeRef.current = onChange }, [onChange])
  // A title edit changes the accessible label, while the draft, its current
  // generation range and any pending dictation still belong to this editor.
  useEffect(() => {
    viewRef.current?.dispatch({ effects: labelCompartmentRef.current.reconfigure(EditorView.contentAttributes.of({ 'aria-label': ariaLabel })) })
  }, [ariaLabel])
  useEffect(() => { viewRef.current?.dispatch({ effects: dialogueCompartmentRef.current.reconfigure(highlightDialogue ? dialogueHighlight : []) }) }, [highlightDialogue])
  useEffect(() => { onHistoryChangeRef.current = onHistoryChange }, [onHistoryChange])
  useEffect(() => { onMentionClickRef.current = onMentionClick }, [onMentionClick])
  useEffect(() => {
    const changed = JSON.stringify(mentionTermsRef.current) !== JSON.stringify(mentionTerms)
    mentionTermsRef.current = mentionTerms
    if (changed) viewRef.current?.dispatch({ effects: setMentionTerms.of(mentionTerms) })
  }, [mentionTerms])

  useEffect(() => { viewRef.current?.dispatch({ effects: blockCompartmentRef.current.reconfigure(editorBlockPreview(bookId, (item) => onEditBlockRef.current?.(item), readOnly, showBeats, (item, action) => onBeatActionRef.current?.(item, action))) }) }, [bookId, readOnly, showBeats])
  useImperativeHandle(ref, () => ({
    focus: () => viewRef.current?.focus(),
    captureAutocompleteSnapshot,
    isAutocompleteSnapshotCurrent,
    setAutocompleteSuggestion: (snapshot, text) => {
      const view = viewRef.current
      if (!view || updatingRef.current || !text || !isAutocompleteSnapshotCurrent(snapshot)) return false
      const suggestionSnapshot = { ...snapshot }
      view.dispatch({ effects: setAutocompleteDecoration.of({ snapshot: suggestionSnapshot, text }) })
      return true
    },
    clearAutocompleteSuggestion,
    acceptAutocompleteSuggestion: (snapshot, text) => {
      const view = viewRef.current
      const suggestion = view?.state.field(autocompleteDecorationField)
      if (!view || updatingRef.current || !text || !isAutocompleteSnapshotCurrent(snapshot, false)
        || !suggestion || suggestion.text !== text || !sameAutocompleteSnapshot(suggestion.snapshot, snapshot)) {
        clearAutocompleteSuggestion()
        return false
      }
      view.focus()
      if (!isAutocompleteSnapshotCurrent(snapshot) || view.state.field(autocompleteDecorationField) !== suggestion) return false
      view.dispatch({
        changes: { from: snapshot.from, insert: text },
        selection: { anchor: snapshot.from + view.state.toText(text).length },
        annotations: [Transaction.userEvent.of('input.autocomplete'), isolateHistory.of('full')],
      })
      return true
    },
    placeCursor: (position) => {
      const view = viewRef.current
      if (!view || activeGenerationRef.current || activeDictationRef.current || position < 0 || position > view.state.doc.length) return false
      view.dispatch({ selection: { anchor: position }, scrollIntoView: true }); view.focus(); return true
    },
    articleViewport: () => viewRef.current ? articleWritingViewport(viewRef.current) : undefined,
    restoreSelection: ({ document, from, to, backward }) => {
      const view = viewRef.current
      if (!view || activeGenerationRef.current || activeDictationRef.current || view.state.doc.toString() !== document) return false
      // Unlike placeCursor, the caller restores the viewport. Preserve the head
      // of backward selections and leave both undo and redo stacks alone.
      const anchor = backward ? to : from, head = backward ? from : to
      const current = view.state.selection.main
      if (current.anchor !== anchor || current.head !== head) {
        view.dispatch({ selection: { anchor, head }, annotations: Transaction.addToHistory.of(false) })
      }
      view.focus()
      return true
    },
    revealPassage: (from, to, quote) => {
      const view = viewRef.current
      if (!view || activeGenerationRef.current || activeDictationRef.current || from < 0 || to <= from ||
        to > view.state.doc.length || view.state.sliceDoc(from, to) !== quote || rangeTouchesProtected(view.state.doc.toString(), from, to)) return false
      view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) })
      view.focus()
      return true
    },
    revealDiscussion: (passage, restore) => {
      const view = viewRef.current
      if (!view || activeGenerationRef.current || activeDictationRef.current) return false
      const ranges = locateDiscussionPassage(view.state.doc.toString(), passage)
      const anchor = ranges[0]?.from ?? Math.min(view.state.doc.length, Math.max(0, Number.isSafeInteger(passage.from) ? passage.from : 0))
      // Returning from Media can restore the original selection, including
      // which end held the cursor. Never select a different occurrence.
      const selection = !restore ? { anchor, head: ranges.length === 1 ? ranges[0].to : anchor }
        : !ranges.length ? { anchor: 0 }
        : { anchor: restore.backward ? passage.to : passage.from, head: restore.backward ? passage.from : passage.to }
      const mark = Decoration.mark({ class: 'cm-discussion-passage' })
      view.dispatch({
        selection,
        effects: showDiscussion.of(Decoration.set(ranges.map(({ from, to }) => mark.range(from, to)))),
        annotations: Transaction.addToHistory.of(false),
      })
      if (ranges.length > 0) view.focus()
      const doc = view.dom.ownerDocument
      const page = doc.scrollingElement ?? doc.documentElement
      if (Number.isFinite(passage.scrollTop)) page.scrollTop = restore && !ranges.length ? 0 : Math.max(0, passage.scrollTop)
      return ranges.length > 0
    },
    markVoiceDialogue: (snapshot, ranges) => {
      const view = !ranges.length && snapshot.editorId === editorIdRef.current && snapshot.revision === documentRevisionRef.current
        ? viewRef.current : replacementView(snapshot)
      if (view) markVoiceDialogue(view, ranges)
    },
    captureSelection: (from, to) => {
      const view = viewRef.current
      if (!view) return null
      const selection = view.state.selection.main
      const start = from ?? selection.from, end = to ?? selection.to
      if (start < 0 || end < start || end > view.state.doc.length) return null
      return { editorId: editorIdRef.current, revision: documentRevisionRef.current, document: view.state.doc.toString(), from: start, to: end, text: view.state.sliceDoc(start, end),
        backward: from === undefined && to === undefined && selection.head < selection.anchor }
    },
    replaceRange: (snapshot, insert, allowProtected = false, origin = 'writer') => {
      const view = replacementView(snapshot)
      if (!view) return false
      if (!allowProtected && (rangeTouchesProtected(snapshot.document, snapshot.from, snapshot.to) || protectedRanges(insert).length)) return false
      const replacement = view.state.toText(insert)
      view.dispatch({ changes: { from: snapshot.from, to: snapshot.to, insert: replacement }, selection: { anchor: snapshot.from + replacement.length }, annotations: [Transaction.userEvent.of(origin === 'ai' ? 'input.replace.ai' : 'input.replace'), isolateHistory.of('full')] })
      view.focus()
      return true
    },
    applyPlaceholderBatch: (snapshot, batch) => {
      const view = replacementView(snapshot)
      const owner = placeholders.current
      if (!view || !owner.resumeSceneId || !owner.onPlaceholderReplay || owner.resumeSceneId !== batch.sceneId
        || owner.bookId !== batch.plan.bookId || rangeTouchesProtected(snapshot.document, snapshot.from, snapshot.to)
        || !validReplacement(batch.plan.replacement)) return false
      return applyPlaceholderBatch(view, batch)
    },
    captureGenerationContext: () => {
      const view = viewRef.current
      return view ? { sceneText: view.state.doc.toString(), insertionPosition: view.state.selection.main.head } : null
    },
    beginGeneration: (mode = 'generate', placement = 'append') => {
      cancelCompositionInput()
      invalidateAutocomplete()
      const view = viewRef.current
      if (!view || activeGenerationRef.current || activeDictationRef.current || view.state.readOnly || rangeTouchesProtected(view.state.doc.toString(), view.state.selection.main.head)) return null
      const session = beginGeneration(view, mode, latestGenerationRef.current, placement)
      if (!session) return null
      view.dispatch({ effects: setGenerationHighlight.of(null) })
      activeGenerationRef.current = session
      onSelectionChangeRef.current?.(null)
      return { sceneText: session.preDocument, insertionPosition: session.insertionPosition }
    },
    appendGenerationChunk: (text) => {
      const view = viewRef.current
      const session = activeGenerationRef.current
      return Boolean(view && session && appendGenerationChunk(view, session, text))
    },
    finishGeneration: (status, trim = 'off') => {
      const session = activeGenerationRef.current
      activeGenerationRef.current = null
      if (!session?.generatedText) return null
      const view = viewRef.current
      if (!view) return null
      const current = view.state.doc.toString()
      if (current !== session.resultDocument) {
        // An actual edit invalidates the saved range. Preserve that edit instead
        // of moving to an obsolete cursor or restoring over the new document.
        latestGenerationRef.current = null
        view.dispatch({ effects: setGenerationHighlight.of(null) })
        return { ...session, sceneText: session.preDocument, resultDocument: current, status: 'error' }
      }
      if (session.placement === 'replace') {
        const generated = session.resultDocument
        view.dispatch({ changes: { from: 0, to: current.length, insert: session.preDocument }, annotations: Transaction.addToHistory.of(false) })
        if (status === 'complete') {
          view.dispatch({
            changes: { from: 0, to: session.preDocument.length, insert: generated },
            effects: setGenerationHighlight.of({ from: 0, to: generated.length, active: false }),
            annotations: [Transaction.time.of(session.historyTime), Transaction.userEvent.of('input.type.generate'), isolateHistory.of('full')],
          })
          session.resultDocument = generated
        } else {
          view.dispatch({ effects: setGenerationHighlight.of(null), annotations: Transaction.addToHistory.of(false) })
          session.resultDocument = session.preDocument
        }
      }
      if (session.placement !== 'replace') {
        let kept = status === 'complete' ? trimGeneratedProse(session.generatedText, trim) : session.generatedText
        if (status === 'complete' && session.placement === 'line') kept = kept.replace(/\n\s*$/, '')
        if (kept !== session.generatedText) {
          // Join the cut to the streamed edit so Undo/Redo never expose its tail.
          const annotations = [Transaction.time.of(session.historyTime), Transaction.userEvent.of('input.type.generate')]
          if (!kept) {
            // Drop separators too, or restore the previous alternative in place.
            const previous = session.mode === 'regenerate' ? latestGenerationRef.current : null
            const from = previous ? session.generatedFrom : session.insertionPosition
            const to = previous ? session.generatedTo : from + current.length - session.preDocument.length
            const insert = previous?.generatedText ?? ''
            view.dispatch({
              changes: { from, to, insert },
              selection: { anchor: from + insert.length },
              effects: setGenerationHighlight.of(previous ? { from, to: from + insert.length, active: false } : null),
              annotations: [...annotations, isolateHistory.of('after')],
            })
            return null
          }
          const end = session.generatedFrom + kept.length
          view.dispatch({ changes: { from: end, to: session.generatedTo }, annotations })
          session.generatedText = kept
          session.generatedTo = end
          session.resultDocument = view.state.doc.toString()
        }
        view.dispatch({
          selection: { anchor: session.generatedTo },
          effects: setGenerationHighlight.of({ from: session.generatedFrom, to: session.generatedTo, active: false }),
          annotations: isolateHistory.of('before'),
        })
      }
      const result: GenerationRecord = {
        preDocument: session.preDocument,
        placement: session.placement,
        sceneText: session.preDocument,
        insertionPosition: session.insertionPosition,
        resultDocument: session.resultDocument,
        generatedText: session.generatedText,
        status,
      }
      if (status === 'complete') latestGenerationRef.current = result
      return result
    },
    switchContinuation: (expected, text) => {
      const view = viewRef.current
      const latest = latestGenerationRef.current
      if (!view || !latest || latest !== expected || updatingRef.current || activeGenerationRef.current
        || activeDictationRef.current || composingRef.current || view.composing || compositionTimerRef.current !== null
        || view.dom.inert || view.state.readOnly || !view.state.facet(EditorView.editable)) return null
      const range = continuationRange(latest, view.state.doc.toString())
      const generatedText = text.replace(/\r\n?/g, '\n')
      if (!range || !generatedText.trim() || protectedRanges(generatedText).length) return null
      if (generatedText === latest.generatedText) return latest
      const to = range.from + generatedText.length
      view.dispatch({
        changes: { ...range, insert: generatedText },
        selection: { anchor: to },
        effects: setGenerationHighlight.of({ from: range.from, to, active: false }),
        scrollIntoView: true,
        annotations: [Transaction.userEvent.of('input.replace.ai'), isolateHistory.of('full')],
      })
      const result = { ...latest, generatedText, resultDocument: view.state.doc.toString() }
      latestGenerationRef.current = result
      return result
    },
    beginDictation: () => {
      cancelCompositionInput()
      invalidateAutocomplete()
      const view = viewRef.current
      if (!view || activeGenerationRef.current || activeDictationRef.current || view.state.readOnly) return null
      const selection = view.state.selection.main
      const preDocument = view.state.doc.toString()
      if (rangeTouchesProtected(preDocument, selection.from, selection.to)) return null
      const session: ActiveDictation = {
        id: `dictation-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        expected: view.state.doc,
        preDocument,
        from: selection.from,
        to: selection.to,
      }
      activeDictationRef.current = session
      onSelectionChangeRef.current?.(null)
      view.dispatch({ effects: editableCompartmentRef.current.reconfigure(EditorView.editable.of(false)) })
      return session.id
    },
    updateDictation: (sessionId, transcript) => {
      const view = viewRef.current
      const session = view && currentDictation(view, sessionId)
      if (!view || !session) return false
      if (!transcript.trim()) return true
      const insertion = dictationInsertion(session, transcript)
      const end = session.from + insertion.length
      view.dispatch({
        changes: { from: session.from, to: session.provisionalEnd ?? session.to, insert: insertion },
        selection: { anchor: end },
        annotations: [Transaction.addToHistory.of(false), dictationProvisional.of(true)],
      })
      session.expected = view.state.doc
      session.provisionalEnd = end
      return true
    },
    finishDictation: (sessionId, transcript) => {
      const view = viewRef.current
      const session = view && currentDictation(view, sessionId)
      if (!view || !session) return false
      restoreDictationSelection(view, session)
      const insertion = dictationInsertion(session, transcript)
      view.dispatch({
        changes: { from: session.from, to: session.to, insert: insertion },
        selection: { anchor: session.from + insertion.length },
        annotations: [Transaction.userEvent.of('input.type.dictation'), isolateHistory.of('full')],
        effects: editableCompartmentRef.current.reconfigure(EditorView.editable.of(!view.state.readOnly)),
      })
      activeDictationRef.current = null
      view.focus()
      return true
    },
    cancelDictation: (sessionId) => {
      const view = viewRef.current
      const session = view && currentDictation(view, sessionId)
      if (!view || !session) return false
      restoreDictationSelection(view, session)
      view.dispatch({ effects: editableCompartmentRef.current.reconfigure(EditorView.editable.of(!view.state.readOnly)) })
      activeDictationRef.current = null
      return true
    },
    undo: () => runHistoryCommand(viewRef.current, undo),
    redo: () => runHistoryCommand(viewRef.current, redo),
  }), [])

  useEffect(() => {
    if (!hostRef.current) return
    pendingLocalDocumentsRef.current = []

    const position = resumeSceneId ? scenePosition(bookId, draftPositionId ?? resumeSceneId) : undefined
    const markers = resumeSceneId ? placeholderPreview(item => {
      if (!activeGenerationRef.current && !activeDictationRef.current) placeholders.current.onPlaceholder?.(item)
    }) : undefined
    const initialState = createEditorStateWithHistory({
      doc: value,
      extensions: [
        position?.extension ?? [],
        article && !readOnly ? articleEditing : [],
        markdown({ base: markdownLanguage }),
        markdownTablePreview,
        dialogueCompartmentRef.current.of(highlightDialogue ? dialogueHighlight : []),
        blockCompartmentRef.current.of(editorBlockPreview(bookId, (item) => onEditBlockRef.current?.(item), readOnly, showBeats, (item, action) => onBeatActionRef.current?.(item, action))),
        EditorState.readOnly.of(readOnly),
        editableCompartmentRef.current.of(EditorView.editable.of(!readOnly)),
        history(),
        markers ? [rememberGeneratedEdit, placeholderHistory, markers, placeholderRanges.from(markers)] : [],
        // Keymaps install their own DOM handler and consume Enter before lower
        // precedence handlers. A focused preview link must navigate, not edit.
        Prec.highest(EditorView.domEventHandlers({
          keydown: event => event.key === 'Enter' && !event.isComposing && openPreviewLink(event),
        })),
        keymap.of([
          { key: 'Tab', run: view => {
            const suggestion = view.state.field(autocompleteDecorationField)
            if (!suggestion || !view.hasFocus || !isAutocompleteSnapshotCurrent(suggestion.snapshot)) return false
            return autocompleteCallbacksRef.current.onAutocompleteAccept?.() ?? false
          } },

        ]),
        keymap.of([{ key: 'Shift-F10', run: (view) => { if (view.state.selection.main.empty) return false; reportSelection(view); requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.selection-tools button')?.focus()); return true } }, ...formattingKeymap(), ...defaultKeymap, ...historyKeymap]),
        livePreview,
        generationHighlightField,
        discussionHighlights,
        voiceHighlights,
        autocompleteDecorationField,
        mentionField,
        EditorView.domEventHandlers({
          // Navigate before CodeMirror moves the cursor onto the linked line and
          // removes its preview decoration. Physical clicks are handled here.
          pointerdown: (event, view) => {
            // Let the browser pan on a drag, but don't relocate the writing caret on a tap.
            return event.button === 0 && view.state.selection.main.empty && !!onMentionClickRef.current &&
              event.target instanceof Element && !!event.target.closest('.cm-codex-mention')
          },
          mousedown: (event, view) => event.button === 0 && (openPreviewLink(event) ||
            (view.state.selection.main.empty && !!onMentionClickRef.current && event.target instanceof Element && !!event.target.closest('.cm-codex-mention'))),
          compositionstart: () => {
            cancelCompositionInput()
            composingRef.current = true
            invalidateAutocomplete()
            return false
          },
          compositionend: (_event, view) => {
            composingRef.current = false
            // CM flushes the final DOM composition change asynchronously (and
            // batches it on Android). Emit once after that flush, not per chunk.
            if (compositionTimerRef.current !== null) clearTimeout(compositionTimerRef.current)
            compositionTimerRef.current = setTimeout(() => {
              compositionTimerRef.current = null
              const hadInput = compositionInputRef.current
              compositionInputRef.current = false
              if (viewRef.current !== view || !hadInput) return
              const snapshot = captureAutocompleteSnapshot()
              if (snapshot) autocompleteCallbacksRef.current.onAutocompleteInput?.(snapshot)
            }, 60)
            return false
          },
          blur: event => {
            if (event.relatedTarget instanceof Element && event.relatedTarget.closest('.autocomplete-accept')) return false
            cancelCompositionInput()
            invalidateAutocomplete()
            return false
          },
          click: (event, view) => {
            // Assistive/programmatic activation has no mousedown. Do not open a
            // physical mouse click twice after it was handled above.
            if (event.button === 0 && event.detail === 0 && openPreviewLink(event)) return true
            if (event.button !== 0 || !view.state.selection.main.empty) return false
            const element = event.target instanceof Element ? event.target.closest<HTMLElement>('.cm-codex-mention') : null
            const key = element?.dataset.codexTerm
            const term = key ? mentionTermsRef.current.find((candidate) => candidate.key === key) : undefined
            if (!element || !term || !onMentionClickRef.current) return false
            const bounds = element.getBoundingClientRect()
            onMentionClickRef.current({ term, rect: { left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom, width: bounds.width, height: bounds.height } })
            return true
          },
        }),
        EditorView.lineWrapping,
        labelCompartmentRef.current.of(EditorView.contentAttributes.of({ 'aria-label': ariaLabel })),
        EditorView.contentAttributes.of({ spellcheck: 'true' }),
        EditorView.updateListener.of(update => {
          updatingRef.current = true
          try {
            if (update.docChanged) documentRevisionRef.current += 1
            const userInput = update.docChanged && update.transactions.find(transaction => {
              if (!transaction.docChanged || transaction.annotation(dictationProvisional) || transaction.annotation(externalValueUpdate)) return false
              const event = transaction.annotation(Transaction.userEvent) ?? ''
              return event === 'input.type' || /^input\.type\.compose(?:\.start)?$/.test(event) || /^delete(?:\.|$)/.test(event)
            })
            // Invalidate before onChange/input: otherwise the newly scheduled
            // debounce could be cancelled by the previous edit's invalidation.
            if (update.docChanged || update.selectionSet) {
              const typing = userInput && update.view.hasFocus && !userInput.isUserEvent('delete.cut')
              onTypingActivityRef.current?.(typing ? userInput.annotation(Transaction.time) ?? Date.now() : null)
              if (typewriter.current) {
                // CodeMirror's Enter command uses plain "input", unlike soft wraps and IME typing.
                const newline = update.transactions.some(tr => tr.annotation(Transaction.userEvent) === 'input'
                  && tr.newDoc.lines > tr.startState.doc.lines)
                if (typing || newline) typewriter.current.follow(update.view)
                else typewriter.current.cancel()
              }
              if (!userInput) cancelCompositionInput()
              invalidateAutocomplete()
            }
            if (update.selectionSet || update.docChanged || update.viewportChanged) reportSelection(update.view)
            if (update.docChanged && !update.transactions.some((transaction) => transaction.annotation(dictationProvisional))) {
              const external = update.transactions.some(tr => tr.annotation(externalValueUpdate))
              if (!external) pendingLocalDocumentsRef.current.push(update.state.doc)
              onChangeRef.current(update.state.doc.toString(), external ? 'external' : update.transactions.some(generatedEdit) ? 'ai' : 'writer')
            }
            if (update.docChanged || update.transactions.length) {
              onHistoryChangeRef.current?.({ canUndo: undoDepth(update.state) > 0, canRedo: redoDepth(update.state) > 0 })
            }
            if (userInput) {
              if (composingRef.current || update.view.composing || compositionTimerRef.current !== null) compositionInputRef.current = true
              else {
                const snapshot = captureAutocompleteSnapshot()
                if (snapshot) autocompleteCallbacksRef.current.onAutocompleteInput?.(snapshot)
              }
            }
          } finally { updatingRef.current = false }
        }),
        EditorView.theme({
          '&': { backgroundColor: 'transparent', width: '100%', maxWidth: '100%' },
          '.cm-scroller': { fontFamily: 'inherit', maxWidth: '100%' },
          '.cm-content': { caretColor: 'var(--accent-bright)', minWidth: '0' },
          '.cm-cursor': { borderLeftColor: 'var(--accent-bright)' },
          '.cm-selectionBackground, ::selection': { backgroundColor: 'rgba(198,168,107,.18)' },
          '.cm-discussion-passage': { backgroundColor: 'color-mix(in srgb, var(--accent) 25%, transparent)' },
          '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,.018)' },
        }),
      ],
    }, historyKey)

    editorIdRef.current = crypto.randomUUID()
    const selection = position?.selectionForLength(initialState.doc.length)
    const state = selection ? initialState.update({ selection, annotations: Transaction.addToHistory.of(false) }).state : initialState
    const dispatchTransactions = resumeSceneId ? placeholderDispatch(
      async (batch, direction, current, applyActive) => {
        const replay = placeholders.current.onPlaceholderReplay
        if (!replay || batch.sceneId !== resumeSceneId || batch.plan.bookId !== bookId) {
          throw new Error('Open the original scene to restore this book-wide replacement.')
        }
        await replay(batch, direction, () => current() && !activeGenerationRef.current && !activeDictationRef.current, applyActive)
      },
      message => placeholders.current.onPlaceholderError?.(message),
    ) : undefined
    const view = new EditorView({ state, parent: hostRef.current, dispatchTransactions })
    viewRef.current = view
    const removeBlankSpaceFocus = installBlankSpaceFocus(view, hostRef.current)
    // CodeMirror skips keymaps during IME. Escape must still cancel pending
    // autocomplete, without preventing the IME/browser's own Escape behavior.
    const escapeAutocomplete = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { cancelCompositionInput(); invalidateAutocomplete() }
    }
    view.contentDOM.addEventListener('keydown', escapeAutocomplete, true)
    const repositionSelection = () => reportSelection(view)
    window.addEventListener('scroll', repositionSelection, true)
    onHistoryChangeRef.current?.({ canUndo: undoDepth(view.state) > 0, canRedo: redoDepth(view.state) > 0 })
    if (mentionTermsRef.current.length) view.dispatch({ effects: setMentionTerms.of(mentionTermsRef.current) })

    return () => {
      cancelCompositionInput()
      composingRef.current = false
      autocompleteEpochRef.current += 1
      autocompleteCallbacksRef.current.onAutocompleteInvalidate?.()
      window.removeEventListener('scroll', repositionSelection, true)
      view.contentDOM.removeEventListener('keydown', escapeAutocomplete, true)
      removeBlankSpaceFocus()
      onSelectionChangeRef.current?.(null)
      activeGenerationRef.current = null
      latestGenerationRef.current = null
      activeDictationRef.current = null
      view.destroy()
      if (viewRef.current === view) viewRef.current = null
    }
  }, [readOnly, historyKey, bookId, resumeSceneId, draftPositionId, article])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    // Imported documents can use CRLF. A normalized prop echo is the same text
    // and must not replace the whole document, which would remap its selection.
    const normalized = value.includes('\r') ? view.state.toText(value) : undefined
    const matchesValue = (doc: Text) => normalized ? doc.eq(normalized) : doc.toString() === value
    if (matchesValue(view.state.doc)) {
      pendingLocalDocumentsRef.current = []
      return
    }
    // A parent render can acknowledge an older onChange after more text has
    // streamed in. Consume that echo without replacing the newer editor state.
    const acknowledged = pendingLocalDocumentsRef.current.findIndex(matchesValue)
    if (acknowledged >= 0) {
      pendingLocalDocumentsRef.current.splice(0, acknowledged + 1)
      return
    }
    pendingLocalDocumentsRef.current = []
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: normalized ?? value },
      annotations: [Transaction.addToHistory.of(false), externalValueUpdate.of(true)],
    })
  }, [value])

  return <div ref={hostRef} className={`markdown-editor ${readOnly ? 'read-only' : ''} ${className}`.trim()} />
})

export default MarkdownEditor
