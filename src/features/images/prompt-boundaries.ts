// Offsets into the immutable JS string (UTF-16), never another copy of a
// manuscript excerpt. Older requests only record the continuous prefix.
export type PromptBoundaries = {
  novelaiStyle?: { offset: number; length: number }
  basePromptLength?: number
  basePromptTail?: { offset: number; length: number }
}

export function validPromptBoundaries({ prompt, basePromptLength: prefix, basePromptTail: tail, novelaiStyle: style }: PromptBoundaries & { prompt: string }) {
  if (style !== undefined && (!style || prefix === undefined || !Number.isSafeInteger(style.offset) ||
    !Number.isSafeInteger(style.length) || style.length <= 0 || style.offset < prefix ||
    style.offset + style.length > (tail?.offset ?? prompt.length))) return false
  if (prefix === undefined) return tail === undefined
  return Number.isSafeInteger(prefix) && prefix >= 0 && prefix <= prompt.length &&
    (tail === undefined || !!tail && Number.isSafeInteger(tail.offset) && tail.offset >= prefix &&
      Number.isSafeInteger(tail.length) && tail.length > 0 && tail.offset + tail.length <= prompt.length)
}

export function editablePrompt({ prompt, basePromptLength, basePromptTail: tail }: PromptBoundaries & { prompt: string }) {
  return prompt.slice(0, basePromptLength) + (tail ? prompt.slice(tail.offset, tail.offset + tail.length) : '')
}

// Preserve the split when a writer edits the original wording or lettering
// inside the full recipe. A rewrite crossing sections has no reliable split.
export function editedBoundaries(before: string, after: string, parts?: PromptBoundaries): PromptBoundaries | undefined {
  if (parts?.basePromptLength === undefined || before === after) return parts
  const { basePromptLength: prefix, basePromptTail: tail, novelaiStyle: style } = parts
  const delta = after.length - before.length
  if (prefix + delta >= 0 && after.endsWith(before.slice(prefix))) {
    return { basePromptLength: prefix + delta,
      basePromptTail: tail && { ...tail, offset: tail.offset + delta },
      novelaiStyle: style && { ...style, offset: style.offset + delta } }
  }
  if (tail && tail.length + delta > 0 && after.startsWith(before.slice(0, tail.offset)) &&
      after.endsWith(before.slice(tail.offset + tail.length))) {
    return { ...parts, basePromptTail: { offset: tail.offset, length: tail.length + delta } }
  }
}
