import { useLayoutEffect, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { GenerationResult, MarkdownEditorHandle } from '../editor/MarkdownEditor'
import { beatPassage } from '../writing/scene-beats'
import AlternativeControls from './AlternativeControls'
import { instructionAfterSwitch, recordContinuation, type Passage } from './continuations'

export function useContinuations({
  sceneId, revision, document, editor, busy, hidden, setInstruction, onSelect, onGenerate, report,
}: {
  sceneId?: string
  revision: number
  document: string
  editor: RefObject<MarkdownEditorHandle | null>
  busy: boolean
  hidden: boolean
  setInstruction: Dispatch<SetStateAction<string>>
  onSelect: (text: string) => void
  onGenerate: () => void
  report: (message: string) => void
}) {
  const [passage, setPassage] = useState<Passage>()
  const [open, setOpen] = useState(false)
  // The range and request are owned by this editor instance, not the book.
  useLayoutEffect(() => {
    setOpen(false)
    setPassage(undefined)
  }, [sceneId, revision])

  const current = Boolean(passage && passage.result.resultDocument === document)
  const disabled = !current || busy
  function select(index: number) {
    if (!passage || disabled || index === passage.index || !passage.versions[index]) return
    const text = passage.versions[index].text
    const result = editor.current?.switchContinuation(passage.result, text)
    if (!result) {
      report('The passage changed. Your edits have been kept.')
      return
    }
    setPassage({ ...passage, index, result })
    setInstruction(draft => instructionAfterSwitch(passage, index, draft))
    onSelect(text)
  }

  return {
    show: () => setOpen(true),
    record(mode: 'generate' | 'regenerate', result: GenerationResult, instruction: string) {
      setPassage(previous => recordContinuation(previous, mode, result, instruction))
    },
    belongsToBeat(id: string) {
      if (!passage) return false
      const { resultDocument, insertionPosition } = passage.result
      const range = beatPassage(resultDocument, id)
      return range && range.from <= insertionPosition && insertionPosition <= range.to
    },
    controls: sceneId && (open || passage) && <AlternativeControls
      versions={passage?.versions ?? []} index={passage?.index ?? 0}
      open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)}
      onSelect={select} onGenerate={() => { if (!disabled) { setOpen(false); onGenerate() } }}
      disabled={disabled} hidden={hidden || disabled} />,
  }
}
