// Offsets into the immutable JS string (UTF-16), never another copy of a
// manuscript excerpt. Older requests only record the continuous prefix.
export type PromptBoundaries = {
  basePromptLength?: number
  basePromptTail?: { offset: number; length: number }
}

export function validPromptBoundaries({ prompt, basePromptLength: prefix, basePromptTail: tail }: PromptBoundaries & { prompt: string }) {
  if (prefix === undefined) return tail === undefined
  return Number.isSafeInteger(prefix) && prefix >= 0 && prefix <= prompt.length &&
    (tail === undefined || !!tail && Number.isSafeInteger(tail.offset) && tail.offset >= prefix &&
      Number.isSafeInteger(tail.length) && tail.length > 0 && tail.offset + tail.length <= prompt.length)
}

export function editablePrompt({ prompt, basePromptLength, basePromptTail: tail }: PromptBoundaries & { prompt: string }) {
  return prompt.slice(0, basePromptLength) + (tail ? prompt.slice(tail.offset, tail.offset + tail.length) : '')
}
