import { documentBlocks, encodeDocumentBlock, protectedRanges, rangeTouchesProtected, sceneLineSeparators, type LocatedBlock } from '../editor/document-projection.ts'

export type BeatPassage = { beat: LocatedBlock; from: number; to: number; startFrom: number; endTo: number }
export const sceneBeats = (source: string) => documentBlocks(source).filter((item) => item.block.type === 'beat')
export const passageMarker = (id: string, edge: 'start' | 'end') => `<!--arc:passage ${JSON.stringify({ beatId: id, edge })}-->`
export function passageMarkers(source: string) {
  const result: Array<{ from: number; to: number; beatId: string; edge: 'start' | 'end' }> = []
  for (const match of source.matchAll(/<!--arc:passage\s+([\s\S]*?)-->/g)) {
    try { const value = JSON.parse(match[1]); if (typeof value.beatId === 'string' && ['start', 'end'].includes(value.edge)) result.push({ from: match.index, to: match.index + match[0].length, beatId: value.beatId, edge: value.edge }) } catch { /* Invalid anchors require rebinding. */ }
  }
  return result
}
type PassageMarker = ReturnType<typeof passageMarkers>[number]
function resolvePassage(source: string, beats: LocatedBlock[], markers: PassageMarker[]): BeatPassage | null {
  const start = markers.find((marker) => marker.edge === 'start'), end = markers.find((marker) => marker.edge === 'end')
  if (beats.length !== 1 || markers.length !== 2 || !start || !end || start.to > end.from || beats[0].to > start.from) return null
  // Never guess through another block, image or an overlapping passage anchor.
  if (protectedRanges(source.slice(start.to, end.from)).length) return null
  return { beat: beats[0], from: start.to, to: end.from, startFrom: start.from, endTo: end.to }
}
export function beatPassage(source: string, beatId: string): BeatPassage | null {
  return resolvePassage(source, sceneBeats(source).filter((item) => item.block.id === beatId),
    passageMarkers(source).filter((marker) => marker.beatId === beatId))
}

export type BeatState = 'pending' | 'linked' | 'broken'

/** The editor rebuilds on every keystroke. Group its already parsed blocks and anchors once. */
export function beatStates(source: string, blocks: LocatedBlock[], markers: PassageMarker[]) {
  const groups = new Map<string, { beats: LocatedBlock[]; markers: PassageMarker[] }>()
  for (const item of blocks) {
    if (item.block.type !== 'beat') continue
    const id = item.block.id
    if (!groups.has(id)) groups.set(id, { beats: [], markers: [] })
    groups.get(id)!.beats.push(item)
  }
  for (const marker of markers) groups.get(marker.beatId)?.markers.push(marker)
  const states = new Map<string, BeatState>()
  for (const [id, group] of groups) {
    const passage = resolvePassage(source, group.beats, group.markers)
    // Automatic capture creates an empty pair before the first prose arrives.
    if (passage) states.set(id, source.slice(passage.from, passage.to).trim() ? 'linked' : 'pending')
    else states.set(id, group.markers.length || group.beats.length !== 1 ? 'broken' : 'pending')
  }
  return states
}

/** Drop only the planning block and its anchors. The prose stays exactly where it was. */
export function removeBeat(source: string, beatId: string) {
  const beats = sceneBeats(source).filter(item => item.block.id === beatId)
  if (beats.length !== 1) throw new Error('This beat cannot be identified safely.')
  const ranges = [...beats, ...passageMarkers(source).filter(marker => marker.beatId === beatId)]
  for (const range of ranges.sort((a, b) => b.from - a.from)) {
    source = source.slice(0, range.from) + source.slice(range.to)
  }
  return source
}
export function prepareAutomaticBeat(source: string, cursor: number, instruction: string, id: string) {
  if (!instruction.trim()) return null
  if (rangeTouchesProtected(source, cursor)) throw new Error('Place the cursor in prose outside existing blocks.')
  let position = cursor
  for (const item of sceneBeats(source)) {
    const passage = beatPassage(source, item.block.id)
    if (!passage || cursor < passage.from || cursor > passage.to) continue
    if (item.block.text?.trim() === instruction.trim()) return { source, position: cursor, beatId: item.block.id }
    if (source.slice(cursor, passage.to).trim()) throw new Error('Place the cursor after this beat’s passage before starting a new beat.')
    position = passage.endTo
  }
  const block = encodeDocumentBlock({ id, type: 'beat', text: instruction.trim() })
  // Keep the markers on the passage line. Hiding a marker on a line of
  // its own would leave an empty line in the editor and in projected prose.
  const { beforeSeparator, afterSeparator } = sceneLineSeparators(source, position)
  const prefix = beforeSeparator + block + passageMarker(id, 'start')
  const insert = prefix + passageMarker(id, 'end') + afterSeparator
  return { source: source.slice(0, position) + insert + source.slice(position), position: position + prefix.length, beatId: id }
}
export function bindBeatPassage(source: string, beatId: string, from: number, to: number) {
  const beats = sceneBeats(source).filter((item) => item.block.id === beatId)
  // A substring of a private comment or image can look like ordinary prose.
  // Check the whole document before inserting markers into the raw Markdown.
  if (beats.length !== 1 || from < beats[0].to || to <= from || to > source.length || !source.slice(from, to).trim()
    || rangeTouchesProtected(source, from, to) || protectedRanges(source.slice(from, to)).length) {
    throw new Error('Select a prose passage after this beat, outside other blocks.')
  }
  const otherPassages = sceneBeats(source).filter((item) => item.block.id !== beatId).map((item) => beatPassage(source, item.block.id))
  if (otherPassages.some((passage) => passage && passage.from < to && passage.to > from)) throw new Error('That selection overlaps another beat’s passage.')
  const edits = passageMarkers(source).filter((marker) => marker.beatId === beatId).map((marker) => ({ ...marker, insert: '' }))
  // Anchors are hidden inline. Line breaks here would change the manuscript on every relink.
  edits.push({ from: to, to, beatId, edge: 'end', insert: passageMarker(beatId, 'end') })
  edits.push({ from, to: from, beatId, edge: 'start', insert: passageMarker(beatId, 'start') })
  let result = source
  for (const edit of edits.sort((a, b) => b.from - a.from || b.to - a.to)) result = result.slice(0, edit.from) + edit.insert + result.slice(edit.to)
  return result
}
