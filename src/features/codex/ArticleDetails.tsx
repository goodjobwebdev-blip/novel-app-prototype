import { useRef, type ReactNode } from 'react'
import { Archive } from 'lucide-react'
import type { CodexEntryEntity } from '../../data/persistence'
import Button from '../../shared/ui/Button'
import Disclosure from '../../shared/ui/Disclosure'
import ExpandableTextInput from '../../shared/ui/ExpandableTextInput'
import CodexTriggerSuggestions from './CodexTriggerSuggestions'
import './article-editor.css'

export default function ArticleDetails({ entry, archived, disabled, checkpoint, triggers, error, onChange, onSave, children }: {
  entry: CodexEntryEntity
  archived: boolean
  disabled: boolean
  checkpoint: boolean
  triggers: string
  error: string
  onChange: (value: string) => void
  onSave: (value: string) => void
  children: ReactNode
}) {
  const input = useRef<HTMLTextAreaElement>(null)
  function fixTriggers() {
    const field = input.current
    const details = field?.closest('details')
    if (!field || !details) return
    details.open = true
    field.focus({ preventScroll: true })
    field.scrollIntoView({ block: 'center' })
  }

  return <>
    {!archived && error && <div className="codex-trigger-error" role="alert" id="codex-trigger-validation">
      <span>{error}</span>
      <Button size="small" onClick={fixTriggers} disabled={disabled}>Fix triggers</Button>
    </div>}
    <Disclosure className="codex-article-details" title={checkpoint ? 'Details · Checkpoint' : 'Details'}>
      <p className="codex-owner-notice">
        {entry.worldId ? 'World entry · Changes are saved directly to World and shared with all linked Books.' : 'Book-only entry · Changes affect only this Book.'}
        {entry.codexStatus === 'draft' && ' Draft · Not automatically included in AI context.'}
      </p>
      {archived ? <p className="archived-document-note"><Archive aria-hidden="true" /><span>
        <strong>Archived lore</strong>
        <small>Readable here, but excluded from AI context, Chat discovery, and normal Codex search until restored.</small>
      </span></p> : <div className="codex-trigger-editor">
        <label htmlFor="codex-trigger-input">
          <span>Auto include when text contains</span>
          <ExpandableTextInput ref={input} id="codex-trigger-input" disabled={disabled} value={triggers}
            onChange={onChange} onBlur={() => onSave(triggers)} aria-invalid={Boolean(error)}
            aria-describedby={error ? 'codex-trigger-validation' : 'codex-trigger-help'}
            aria-label="Automatic Codex triggers" dialogTitle="Edit automatic Codex triggers" placeholder="One name or phrase per line" />
        </label>
        <CodexTriggerSuggestions title={entry.title} value={triggers} disabled={disabled} onAdd={trigger => {
          const next = [triggers.trimEnd(), trigger].filter(Boolean).join('\n')
          onChange(next)
          onSave(next)
        }} />
        <small id="codex-trigger-help">One name, alias, phrase, or #tag per line. Leave empty to disable text matching.</small>
      </div>}
      {children}
    </Disclosure>
  </>
}
