import { useRef, useState, type ReactNode } from 'react'
import { Archive, ChevronDown } from 'lucide-react'
import type { CodexEntryEntity } from '../../data/persistence'
import Button from '../../shared/ui/Button'
import Disclosure from '../../shared/ui/Disclosure'
import ExpandableTextInput from '../../shared/ui/ExpandableTextInput'
import ArticleTool, { useArticleTool } from './ArticleTool'
import CodexTriggerSuggestions from './CodexTriggerSuggestions'
import IllustrationModal from '../images/IllustrationModal'
import { linkedBookCount, type WorldSharing } from './codex-ownership'
import './article-editor.css'

type OwnershipProps = {
  entry: CodexEntryEntity
  sharing?: WorldSharing | null
  archived: boolean
}

export function ArticleOwner({ entry, sharing, archived }: OwnershipProps) {
  const [open, setOpen] = useState(false)
  if (!entry.worldId) return <span className="codex-article-owner">Book-only</span>
  if (!sharing) return <span className="codex-article-owner">{sharing === null ? 'World · Sharing unavailable' : 'World'}</span>

  const count = linkedBookCount(sharing.books.length)
  return <>
    <Button className="codex-article-owner" variant="ghost" trailingIcon={<ChevronDown />}
      aria-label={`World “${sharing.title}” · ${count} · Article sharing`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <span className="codex-owner-name">{sharing.title}</span>
      <span className="codex-owner-count"><span className="codex-owner-divider"> · </span>{count}</span>
    </Button>
    {open && <IllustrationModal title="Article sharing" onClose={() => setOpen(false)}>
      <div className="codex-sharing-details">
        <strong>World · {sharing.title}</strong>
        <p>{count}{sharing.books.length > 0 && '. Edits update one shared article. Hiding it in a Book only affects that Book.'}</p>
        {sharing.books.length > 0 && <ul>{sharing.books.map(book =>
          <li key={book.id}><span>{book.title}</span><small>{book.hiddenWorldEntryIds?.includes(entry.id)
            ? 'Hidden in this Book' : archived ? 'In archive' : 'In Codex'}</small></li>)}</ul>}
      </div>
    </IllustrationModal>}
  </>
}

export default function ArticleDetails({ entry, sharing, archived, disabled, checkpoint, triggers, error, onChange, onSave, children }: OwnershipProps & {
  disabled: boolean
  checkpoint: boolean
  triggers: string
  error: string
  onChange: (value: string) => void
  onSave: (value: string) => void
  children: ReactNode
}) {
  const tool = useArticleTool()
  const input = useRef<HTMLTextAreaElement>(null)
  function fixTriggers() {
    const field = input.current
    const details = field?.closest('details')
    if (!field || !details) return
    if (tool.mobile) tool.show()
    details.open = true
    field.focus({ preventScroll: true })
    field.scrollIntoView({ block: 'center' })
  }

  const triggerEditor = <div className="codex-trigger-editor">
    {tool.open && error && <div role="alert" className="codex-trigger-error" id="codex-trigger-error">{error}</div>}
    <label htmlFor="codex-trigger-input">
      <span>Auto include when text contains</span>
      <ExpandableTextInput ref={input} id="codex-trigger-input" disabled={disabled} value={triggers}
        onChange={onChange} onBlur={() => onSave(triggers)} aria-invalid={Boolean(error)}
        aria-describedby={error ? tool.open ? 'codex-trigger-error' : 'codex-trigger-validation' : 'codex-trigger-help'}
        aria-label="Automatic Codex triggers" dialogTitle="Edit automatic Codex triggers" placeholder="One name or phrase per line" />
    </label>
    <CodexTriggerSuggestions title={entry.title} value={triggers} disabled={disabled} onAdd={trigger => {
      const next = [triggers.trimEnd(), trigger].filter(Boolean).join('\n')
      onChange(next)
      onSave(next)
    }} />
    <small id="codex-trigger-help">One name, alias, phrase, or #tag per line. Leave empty to disable text matching.</small>
  </div>
  return <>
    {!archived && error && <div className="codex-trigger-error" role="alert" id="codex-trigger-validation">
      <span>{error}</span>
      <Button size="small" onClick={fixTriggers} disabled={disabled}>Fix triggers</Button>
    </div>}
    <ArticleTool tool={tool} name="details" title={checkpoint ? 'Details · Checkpoint' : 'Details'}>
      <p className="codex-owner-notice">
        {!entry.worldId ? 'Book-only entry · Changes affect only this Book.' : sharing
          ? <>World “{sharing.title}” · {linkedBookCount(sharing.books.length)}{sharing.books.length > 0 && !archived && '. Edits update one shared article.'}</>
          : sharing === null ? 'World sharing information is unavailable.' : 'Checking World ownership…'}
        {!archived && entry.codexStatus === 'draft' && <><br />Draft · Not automatically included in AI context.</>}
      </p>
      {archived ? <p className="archived-document-note"><Archive aria-hidden="true" /><span>
        <strong>Archived lore</strong>
        <small>Readable here, but excluded from AI context, Chat discovery, and normal Codex search until restored.</small>
      </span></p> : tool.mobile
        ? <Disclosure className="article-triggers" title="Automatic triggers"
            description={error ? 'Needs attention' : triggers.trim() ? 'Match names and phrases' : 'Off'}>
            {triggerEditor}
          </Disclosure>
        : triggerEditor}
      {children}
    </ArticleTool>
  </>
}
