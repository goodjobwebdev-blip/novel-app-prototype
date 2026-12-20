export function configuredContextLimit(value: string | undefined) {
  const input = String(value ?? '').trim().toLowerCase()
  if (!input) return { valid: true as const, tokens: undefined }
  const match = input.match(/^(\d+(?:\.\d+)?)\s*([km])?$/)
  if (!match) return { valid: false as const, error: 'Enter a token count such as 32000, 32k, or 1m.' }
  const multiplier = match[2] === 'm' ? 1_000_000 : match[2] === 'k' ? 1_000 : 1
  const tokens = Math.floor(Number(match[1]) * multiplier)
  if (!Number.isSafeInteger(tokens) || tokens < 4_096) return { valid: false as const, error: 'Context cap must be at least 4,096 tokens.' }
  return { valid: true as const, tokens }
}

export function contextLimitInputError(value: string | undefined) {
  const parsed = configuredContextLimit(value)
  return parsed.valid ? '' : parsed.error
}
