import { useState, type ReactNode } from 'react'
import { ArrowRight, BookOpenText, ChevronDown, FileText, Move, Pencil, Pin, Plus, X } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { CodexEntryEntity, OutlinePlanFields } from '../../data/persistence'
import Button, { IconButton } from '../../shared/ui/Button'
import Select from '../../shared/ui/Select'
import type { SummaryState } from '../writing/summary-service'
import type { PlanScene } from './book-plan'

type Props = {
  row: PlanScene
  characters: CodexEntryEntity[]
  summary?: string
  summaryState: SummaryState
  busy: boolean
  descriptionEditor?: ReactNode
  threadEditor?: ReactNode
  onEdit: () => void
  onCharacters: (changes: OutlinePlanFields) => void
  onInsert: () => void
  onMove: () => void
  onOpen: () => void
}

export default function ScenePlanDetails({ row, characters, summary, summaryState, busy, descriptionEditor, threadEditor, onEdit, onCharacters, onInsert, onMove, onOpen }: Props) {
  const [reading, setReading] = useState(false)
  const { scene } = row
  const available = characters.filter(entry => !row.characters.some(link => link.entry.id === entry.id))
  const hasSummary = Boolean(summary?.trim()) && summaryState !== 'missing'

  function attach(id: string) {
    if (!id) return
    onCharacters({
      planCharacterIds: [...new Set([...(scene.planCharacterIds ?? []), id])],
      planDismissedCharacterIds: (scene.planDismissedCharacterIds ?? []).filter(item => item !== id),
    })
  }

  function remove(id: string) {
    onCharacters({
      planCharacterIds: (scene.planCharacterIds ?? []).filter(item => item !== id),
      planDismissedCharacterIds: [...new Set([...(scene.planDismissedCharacterIds ?? []), id])],
    })
  }

  return <div className="plan-details">
    {descriptionEditor ?? <Button className="plan-edit-link" variant="ghost" leadingIcon={<Pencil />} disabled={busy} onClick={onEdit}>
      {scene.planDescription ? 'Edit description' : 'Add description'}
    </Button>}
    <section className="plan-detail-section">
      <h3>Characters</h3>
      {row.characters.length > 0 && <ul className="plan-cast">{row.characters.map(({ entry, source, trigger }) => <li key={entry.id}>
        <span><strong>{entry.title}</strong><small>{source === 'manual' ? 'Attached manually' : `Matched “${trigger}” in the ${source === 'plan' ? 'description' : 'draft'}`}</small></span>
        {source !== 'manual' && <IconButton disabled={busy} aria-label={`Pin ${entry.title} to scene`} onClick={() => attach(entry.id)}><Pin /></IconButton>}
        <IconButton disabled={busy} aria-label={`Remove ${entry.title} from scene`} onClick={() => remove(entry.id)}><X /></IconButton>
      </li>)}</ul>}
      {available.length > 0 && <Select aria-label="Attach character" value="" disabled={busy} onChange={event => attach(event.target.value)}>
        <option value="">Attach character…</option>
        {available.map(entry => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
      </Select>}
      {!characters.length && <p className="plan-muted">Characters from this book’s Codex appear here.</p>}
    </section>
    {threadEditor}
    <section className="plan-detail-section">
      {hasSummary ? <>
        <button type="button" className="plan-summary-toggle" aria-expanded={reading} aria-label={reading ? 'Close summary' : 'Read summary'} onClick={() => setReading(!reading)}>
          <BookOpenText aria-hidden="true" /><strong>{reading ? 'Draft summary' : 'Read summary'}</strong>
          {summaryState === 'outdated' && <small>Outdated</small>}<ChevronDown aria-hidden="true" />
        </button>
        {reading && <div className="plan-summary-text"><ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml>{summary}</ReactMarkdown></div>}
      </> : <p className="plan-muted plan-no-summary"><FileText aria-hidden="true" />No draft summary yet</p>}
    </section>
    <div className="plan-actions">
      <Button size="small" disabled={busy} leadingIcon={<Plus />} onClick={onInsert}>Add scene after</Button>
      <Button size="small" variant="ghost" disabled={busy} leadingIcon={<Move />} onClick={onMove}>Move scene</Button>
      <Button size="small" variant="ghost" disabled={busy} trailingIcon={<ArrowRight />} onClick={onOpen}>Open draft</Button>
    </div>
  </div>
}
