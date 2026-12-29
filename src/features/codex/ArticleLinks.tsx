import { useState, type ReactNode } from 'react'
import { BookOpenText, Plus } from 'lucide-react'
import type { CodexEntryEntity } from '../../data/persistence'
import Button, { IconButton } from '../../shared/ui/Button'
import Disclosure from '../../shared/ui/Disclosure'
import Select from '../../shared/ui/Select'
import ArticleTool, { useArticleTool } from './ArticleTool'
import { articleLink, articleLinkIds } from './codex-article-links'
import { canLinkArticle } from './article-navigation'
import './article-links.css'

export default function ArticleLinks({ entry, content, entries, onInsert, onOpen, onPreview, disabled, children }: {
  children: ReactNode
  onPreview: (entry: CodexEntryEntity) => void
  entry: CodexEntryEntity
  content: string
  entries: CodexEntryEntity[]
  onInsert: (markdown: string) => void
  onOpen: (id: string) => void
  disabled: boolean
}) {
  const tool = useArticleTool()
  const [target, setTarget] = useState('')
  const available = entries.filter(item => canLinkArticle(entry, item))
  const byId = new Map(available.map(item => [item.id, item]))
  const outgoing = articleLinkIds(content)
  const backlinks = available.filter(item => articleLinkIds(item.content).includes(entry.id))
  function row(id: string) {
    const item = byId.get(id)
    return <li key={id}>
      <Button variant="ghost" size="small" disabled={!item} onClick={() => { tool.close(); onOpen(id) }}>{item?.title ?? 'Unavailable article'}</Button>
      {item && <Button variant="ghost" size="small" className="codex-article-links__preview" leadingIcon={<BookOpenText />}
        aria-label={`Preview ${item.title}`} aria-haspopup="dialog" onClick={() => { tool.close(); onPreview(item) }}>Preview</Button>}
    </li>
  }

  function insert() {
    const item = byId.get(target)
    if (!item) return
    tool.close()
    onInsert(articleLink(item.id, item.title))
  }

  const picker = <div className="codex-article-links__insert">
    <Select label={tool.mobile ? undefined : 'Link to article'} aria-label="Link to article"
      value={byId.has(target) ? target : ''} disabled={disabled} onChange={event => setTarget(event.target.value)}>
      <option value="">Choose article</option>
      {available.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
    </Select>
    {tool.mobile
      ? <Button variant="primary" leadingIcon={<Plus />} disabled={disabled || !byId.has(target)} onClick={insert}>Add link</Button>
      : <IconButton className="codex-article-links__add" variant="secondary" aria-label="Insert article link"
          disabled={disabled || !byId.has(target)} onClick={insert}><Plus /></IconButton>}
  </div>
  const help = <p className="codex-article-links__help">Links follow renames and don’t add AI dependencies.</p>
  return <ArticleTool name="links" title="Links" tool={tool} footer={picker}>
    {!tool.mobile && <>{picker}{help}</>}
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
    {tool.mobile
      ? <Disclosure title="AI dependencies" className="article-dependencies">{help}{children}</Disclosure>
      : children}
  </ArticleTool>
}
