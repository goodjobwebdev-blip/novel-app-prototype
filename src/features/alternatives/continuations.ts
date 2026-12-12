import type { GenerationResult } from '../editor/MarkdownEditor'

export type Continuation = { text: string; instruction: string }
export type Passage = {
  versions: readonly Continuation[]
  index: number
  result: GenerationResult
}

// Keep one editor snapshot for the active passage. Each inactive version costs
// just the generated text and the instructions used for that request.
export function recordContinuation(
  previous: Passage | undefined,
  mode: 'generate' | 'regenerate',
  result: GenerationResult,
  instruction: string,
): Passage | undefined {
  if (result.status !== 'complete' || !result.generatedText) return previous
  const versions = mode === 'regenerate' && previous &&
    previous.result.insertionPosition === result.insertionPosition &&
    previous.result.sceneText === result.sceneText ? previous.versions : []
  return {
    result,
    index: versions.length,
    versions: [...versions, { text: result.generatedText, instruction }],
  }
}

export function instructionAfterSwitch(passage: Passage, index: number, draft: string) {
  // A new unsent prompt belongs to the writer, even while comparing versions.
  return draft === passage.versions[passage.index].instruction ? passage.versions[index].instruction : draft
}
