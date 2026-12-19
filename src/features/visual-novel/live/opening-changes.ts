import { timelineScenes } from '../../codex/codex-timeline.ts'
import type { Story } from '../../interactive-story/types.ts'
import { revisionDrafts } from '../../scene-drafts/continuity-revision.ts'
import { readDrafts } from '../../scene-drafts/drafts.ts'
import { openingMarker, readOpeningData } from './prompt.ts'

type Opening = Awaited<ReturnType<typeof readOpeningData>>['opening']
export type OpeningChange = { label: string; before: string; now: string }

function savedData(story: Story): Opening | undefined {
  const content = story.opening.orderedMessages[0]?.content ?? ''
  const start = content.indexOf(openingMarker)
  if (start < 0) return
  try {
    return JSON.parse(content.slice(start + openingMarker.length))
  } catch { return }
}

function summaries(rows: Opening['priorSummaries']) {
  if (!Array.isArray(rows) || !rows.every(row => typeof row?.title === 'string' && typeof row.content === 'string')) return
  return rows.map(row => [row.title, row.content].filter(Boolean).join('\n')).join('\n\n')
}

// Compare only the story data in the opening. Aliases can move when another
// entry is added or an archive is imported, so match by the bound Codex ID.
export async function readOpeningChanges(story: Story): Promise<OpeningChange[]> {
  const saved = savedData(story)
  const { opening: current, lore, continuity } = await readOpeningData(story.state, 'review')
  const changes: OpeningChange[] = []
  function compare(label: string, before: unknown, now: unknown) {
    if (typeof before === 'string' && typeof now === 'string' && before !== now) changes.push({ label, before, now })
  }

  if (Array.isArray(saved?.lore)) {
    const remaining = new Map(lore.map(item => [item.snapshot.entryId, item.visible]))
    const present = new Set(current.situation.present)
    const previous = new Set(story.opening.initialSituation.present.flatMap(ref => ref.kind === 'codex' ? [ref.entryId] : []))
    let complete = saved.lore.length === story.entries.length
    for (const row of saved.lore) {
      const ref = story.opening.referenceMap[row?.alias]
      if (ref?.kind !== 'codex' || typeof row?.title !== 'string' || typeof row.description !== 'string') {
        complete = false
        continue
      }
      const entry = remaining.get(ref.entryId)
      const label = 'Codex · ' + row.title
      if (!entry) {
        changes.push({ label: label + ' · No longer included', before: row.description || row.title, now: 'Outside this scene’s context' })
        continue
      }
      remaining.delete(ref.entryId)
      compare(label + ' · Name', row.title, entry.title)
      compare(label + ' · Description', row.description, entry.description)
      compare(label + ' · Type', row.loreType, entry.loreType)
      if (previous.has(ref.entryId) !== present.has(entry.alias)) {
        const status = (included: boolean) => included ? 'Present' : 'Absent'
        compare('Starting cast · ' + row.title, status(previous.has(ref.entryId)), status(present.has(entry.alias)))
      }
    }
    if (complete) for (const entry of remaining.values()) {
      changes.push({ label: 'Codex · ' + entry.title + ' · Now included', before: 'Outside this scene’s context', now: entry.description || entry.title })
    }
  }

  compare('Book title', saved?.book?.title, current.book.title)
  compare('Genre', saved?.book?.genre, current.book.genre)
  compare('Book overview', saved?.book?.overview, current.book.overview)
  compare('Scene title', saved?.scene?.title, current.scene.title)
  compare('Scene plan', saved?.scene?.plan, current.scene.plan)
  compare('Point of view', saved?.narration?.pov, current.narration.pov)
  compare('Tense', saved?.narration?.tense, current.narration.tense)
  compare('Writing style', saved?.narration?.style, current.narration.style)
  compare('Language', saved?.narration?.language, current.narration.language)
  if (saved) compare('Earlier summaries', summaries(saved.priorSummaries), summaries(current.priorSummaries))

  const drafts = revisionDrafts(story.opening.continuityRevision ?? '')
  if (drafts) {
    const scenes = timelineScenes(continuity.world, story.state.bookId)
    const earlier = scenes.slice(0, scenes.findIndex(scene => scene.id === story.state.sceneId))
    if (drafts.length !== earlier.length) {
      compare('Number of earlier scenes', String(drafts.length), String(earlier.length))
    } else if (earlier.some((scene, i) => (readDrafts(scene)?.[0].id ?? '') !== drafts[i])) {
      compare('Earlier scenes', 'Original draft sequence', 'Different scene order or main draft selection')
    }
  }
  return changes
}
