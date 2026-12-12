import { invertedEffects, isolateHistory, redo, undo } from '@codemirror/commands'
import { StateEffect, Transaction } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { PlaceholderPlan } from './placeholder-book'
import { findPlaceholders } from './placeholders.ts'

export type PlaceholderBatch = {
  plan: PlaceholderPlan
  sceneId: string
  origin: 'writer' | 'ai'
}
export type ReplayPlaceholderBatch = (
  batch: PlaceholderBatch, direction: 'undo' | 'redo', isCurrent: () => boolean, applyActive: () => boolean,
) => Promise<void>

const batchEffect = StateEffect.define<PlaceholderBatch>()
export const placeholderHistory = invertedEffects.of(transaction =>
  transaction.effects.filter(effect => effect.is(batchEffect)))

function normalized(text: string) { return text.replace(/\r\n?/g, '\n') }

/** One isolated history item, changing only marker ranges in the active scene. */
export function applyPlaceholderBatch(view: EditorView, batch: PlaceholderBatch) {
  const { plan, sceneId, origin } = batch
  const scene = plan.changes.find(change => change.sceneId === sceneId)
  const { state } = view
  const source = state.doc.toString()
  if (!scene || state.readOnly || !state.facet(EditorView.editable) || source !== normalized(scene.before)) return false
  const changes = state.changes(findPlaceholders(source)
    .filter(item => item.description === plan.description)
    .map(({ from, to }) => ({ from, to, insert: plan.replacement })))
  if (changes.empty || changes.apply(state.doc).toString() !== normalized(scene.after)) return false
  // The active editor emits LF on change, including for imported CRLF scenes.
  // Sibling scenes keep their exact stored line endings throughout replay.
  const replay = scene.before.includes('\r') ? {
    ...batch, plan: { ...plan, changes: plan.changes.map(change => change === scene
      ? { ...scene, before: source, after: normalized(scene.after) } : change) },
  } : batch
  view.dispatch({
    changes, effects: batchEffect.of(replay),
    annotations: [Transaction.userEvent.of(origin === 'ai' ? 'input.replace.ai' : 'input.replace'), isolateHistory.of('full')],
  })
  return true
}

/**
 * Defer popping a book-wide history item until the guarded save succeeds.
 * Keyboard, native beforeinput and the menu all dispatch the same transaction.
 * A failed save must leave both the active document and its undo stack intact.
 */
export function placeholderDispatch(replay: ReplayPlaceholderBatch, report: (message: string) => void) {
  let pending = false
  return (transactions: readonly Transaction[], view: EditorView) => {
    const tr = transactions[0]
    const direction = tr?.isUserEvent('undo') ? 'undo' : tr?.isUserEvent('redo') ? 'redo' : null
    const effect = direction && tr.effects.find(effect => effect.is(batchEffect))
    if (!direction || !effect) {
      view.update(transactions)
      return
    }
    if (pending) return
    const batch: PlaceholderBatch = effect.value
    const scene = batch.plan.changes.find(change => change.sceneId === batch.sceneId)
    if (!scene || transactions.length !== 1 || tr.newDoc.toString() !== normalized(direction === 'undo' ? scene.before : scene.after)) {
      report('The scene changed. Could not restore this book-wide replacement.')
      return
    }
    const current = () => view.dom.isConnected && view.state.doc === tr.startState.doc
      && !view.state.readOnly && view.state.facet(EditorView.editable)
    if (!current()) return
    pending = true
    const wasInert = view.dom.inert
    const hadFocus = view.hasFocus
    view.dom.inert = true
    void replay(batch, direction, current, () => {
      if (!current()) return false
      // A selection or view setting can change while storage is busy. Obtain
      // the same history item against the current state before applying it.
      const command = direction === 'undo' ? undo : redo
      return command({ state: view.state, dispatch: next => view.update([next]) })
    }).catch(reason => report(reason instanceof Error ? reason.message : 'Could not restore the book-wide replacement.'))
      .finally(() => {
        pending = false
        view.dom.inert = wasInert
        if (hadFocus && view.dom.isConnected && document.activeElement === document.body) view.focus()
      })
  }
}
