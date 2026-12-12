import { StateField, type EditorState } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import { findPlaceholders, type PlaceholderOccurrence } from './placeholders.ts'
import './placeholder-preview.css'

type OpenPlaceholder = (item: PlaceholderOccurrence) => void

function editable(state: EditorState) {
  return !state.readOnly && state.facet(EditorView.editable)
}

class PlaceholderWidget extends WidgetType {
  constructor(readonly item: PlaceholderOccurrence, readonly open?: OpenPlaceholder) { super() }

  eq(other: PlaceholderWidget) {
    // Identical descriptions can occur many times on a line. Each activation
    // must use the current source offsets, including after an edit or undo.
    return this.item.from === other.item.from && this.item.raw === other.item.raw && this.open === other.open
  }

  toDOM(view: EditorView) {
    const span = document.createElement('span')
    span.className = 'cm-manuscript-placeholder'
    span.textContent = this.item.description
    const open = this.open
    if (!open) return span

    span.tabIndex = 0
    span.setAttribute('role', 'button')
    span.setAttribute('aria-haspopup', 'dialog')
    span.setAttribute('aria-label', `Resolve placeholder ${this.item.description}`)
    const activate = (event: Event) => {
      event.preventDefault()
      if (view.contentDOM.contains(span) && editable(view.state) && !view.composing) open(this.item)
    }
    span.addEventListener('click', event => {
      if (event.button === 0) activate(event)
    })
    span.addEventListener('keydown', event => {
      if (!event.isComposing && !event.repeat && (event.key === 'Enter' || event.key === ' ')) activate(event)
    })
    return span
  }

  ignoreEvent() { return true }
}

/** Leave the manuscript source intact and let the cursor skip each complete token. */
export function placeholderPreview(open: OpenPlaceholder) {
  function build(state: EditorState) {
    const activate = editable(state) ? open : undefined
    return Decoration.set(findPlaceholders(state.doc.toString()).map(item =>
      Decoration.replace({ widget: new PlaceholderWidget(item, activate) }).range(item.from, item.to)))
  }
  return StateField.define<DecorationSet>({
    create: build,
    update: (previous, tr) => tr.docChanged || editable(tr.startState) !== editable(tr.state)
      ? build(tr.state) : previous,
    provide: field => [
      EditorView.decorations.from(field),
      EditorView.atomicRanges.of(view => view.state.field(field)),
    ],
  })
}
