export type ArcPreset = { id: string; title: string; instruction: string; favorite: boolean }
export type ArcScope = 'book' | 'global'

export function arcPresets(value: unknown): ArcPreset[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error('Invalid Arc preset list.')
  const ids = new Set<string>()
  for (const item of value) {
    if (!item || typeof item.id !== 'string' || !item.id || ids.has(item.id)
      || typeof item.title !== 'string' || !item.title.trim()
      || typeof item.instruction !== 'string' || !item.instruction.trim()
      || typeof item.favorite !== 'boolean') throw new Error('Invalid Arc preset.')
    ids.add(item.id)
  }
  return value
}

export function visiblePresets(items: ArcPreset[], query: string) {
  const term = query.trim().toLowerCase()
  return items.filter(item => item.title.toLowerCase().includes(term) || item.instruction.toLowerCase().includes(term))
    .sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.title.localeCompare(b.title))
}

export function appendInstruction(current: string, addition: string) {
  if (!current.trim()) return addition
  return current + (current.endsWith('\n') ? '' : '\n') + addition
}
