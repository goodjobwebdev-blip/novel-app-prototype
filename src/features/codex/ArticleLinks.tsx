import { useState, type ReactNode } from 'react'
import { BookOpenText, Plus } from 'lucide-react'
import type { CodexEntryEntity } from '../../data/persistence'
import Button, { IconButton } from '../../shared/ui/Button'
import Disclosure from '../../shared/ui/Disclosure'
import Select from '../../shared/ui/Select'
import { articleLink, articleLinkIds } from './codex-article-links'
import { canLinkArticle } from './article-navigation'
import './article-links.css'

export default function ArticleLinks({ entry, content, entries, onInsert, onOpen, onPreview, disabled, children }: {
  children: ReactNode
  onPreview: (entry: CodexEntryEntity) => void
  entry: CodexEntryEntity; content: string; entries: CodexEntryEntity[]; onInsert: (markdown: string) => void; onOpen: (id: string) => void; disabled: boolean
}) {
  const [target, setTarget] = useState('')
  const available = entries.filter(item => canLinkArticle(entry, item))
  const byId = new Map(available.map(item => [item.id, item]))
  const outgoing = articleLinkIds(content)
  const backlinks = available.filter(item => articleLinkIds(item.content).includes(entry.id))
  function row(id: string) {
    const item = byId.get(id)
    return <li key={id}>
      <Button variant="ghost" size="small" disabled={!item} onClick={() => onOpen(id)}>{item?.title ?? 'Unavailable article'}</Button>
      {item && <Button variant="ghost" size="small" className="codex-article-links__preview" leadingIcon={<BookOpenText />}
        aria-label={`Preview ${item.title}`} onClick={() => onPreview(item)}>Preview</Button>}
    </li>
  }

  return <Disclosure className="codex-article-links" title="Links" aria-label="Article links, backlinks and dependencies" bodyClassName="codex-article-links__body">
    <div className="codex-article-links__insert">
      <Select label="Link to article" aria-label="Link to article" value={target} disabled={disabled} onChange={event => setTarget(event.target.value)}><option value="">Choose article</option>{available.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</Select>
      <IconButton className="codex-article-links__add" variant="secondary" aria-label="Insert article link" title="Insert article link" disabled={disabled || !available.some(item => item.id === target)} onClick={() => { const item = available.find(item => item.id === target); if (item) onInsert(articleLink(item.id, item.title)) }}><Plus /></IconButton>
    </div>
    <p className="codex-article-links__help">Links follow renames and don’t add AI dependencies.</p>
    <div className="codex-article-links__groups">
      <section className="codex-article-links__group" aria-label="Linked articles">
        <h3>Linked articles</h3>
        {outgoing.length ? <ul className="codex-article-links__list">{outgoing.map(row)}</ul> : <p className="codex-article-links__empty">No article links.</p>}
      </section>
      <section className="codex-article-links__group" aria-label="Article backlinks">
        <h3>Backlinks</h3>
        {backlinks.length ? <ul className="codex-article-links__list">{backlinks.map(item => row(item.id))}</ul> : <p className="codex-article-links__empty">No backlinks.</p>}
      </section>
    </div>
    {children}
  </Disclosure>
}
