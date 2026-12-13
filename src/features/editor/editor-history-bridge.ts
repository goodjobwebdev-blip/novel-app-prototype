import { historyField } from '@codemirror/commands'
import { EditorState, type EditorSelection, type EditorStateConfig } from '@codemirror/state'
import { EditorView } from '@codemirror/view'

type SavedHistory = { document: EditorState['doc']; selection: EditorSelection; history: unknown }
const savedStates = new Map<string, SavedHistory>()

function remember(key: string, state: EditorState) {
  // Text is immutable. Keep its shared tree across selection and viewport
  // changes, and compare the prose only when reopening the editor.
  savedStates.set(key, { document: state.doc, selection: state.selection, history: state.field(historyField) })
}

/** Restore history into fresh extensions so callbacks belong to this editor. */
export function createEditorStateWithHistory(config: EditorStateConfig, key?: string) {
  if (!key) return EditorState.create(config)
  const saved = savedStates.get(key)
  const source = config.doc ?? ''
  const matching = saved && (typeof source === 'string'
    ? saved.document.length === source.length && saved.document.toString() === source
    : saved.document.eq(source)) ? saved : undefined
  if (saved && !matching) savedStates.delete(key)

  const state = EditorState.create({
    ...config,
    selection: config.selection ?? matching?.selection,
    extensions: [
      config.extensions ?? [],
      matching ? historyField.init(() => matching.history) : [],
      EditorView.updateListener.of(update => remember(key, update.state)),
    ],
  })
  remember(key, state)
  return state
}
