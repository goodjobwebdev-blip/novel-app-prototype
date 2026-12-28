import { entityAvailableInWorkspace, type WorkspaceOwner } from '../../app/workspace-owner'
import { database, isCodexEntryArchived, saveOwnerWorkspaceState, type ArcEntity, type CodexEntryEntity } from '../../data/persistence'
import type { MarkdownEditorHandle, EditorSelectionSnapshot } from '../editor/MarkdownEditor'
import type { ReferencePreview } from '../editor/ReferencePanel'
import { readReference } from '../editor/reference-preview'

type Article = Pick<CodexEntryEntity, 'id' | 'createdAt' | 'bookId' | 'worldId'>

function articleIdentity({ id, createdAt, bookId, worldId }: Article): Article {
  return { id, createdAt, bookId, worldId }
}

export function sameArticle(entry: ArcEntity | undefined, expected: Article): entry is CodexEntryEntity {
  return entry?.type === 'codexEntry' && entry.id === expected.id && entry.createdAt === expected.createdAt
    && entry.bookId === expected.bookId && entry.worldId === expected.worldId
}

// Even in the combined Book Codex a World article can only link within its own World.
export function canLinkArticle(source: Article, target: CodexEntryEntity) {
  return target.id !== source.id && !isCodexEntryArchived(target)
    && (!source.worldId || (target.worldId === source.worldId && target.bookId === source.worldId))
}

export type ArticlePosition = { selection: EditorSelectionSnapshot | null; scrollTop: number; linksOpen: boolean }

export function captureArticlePosition(editor: MarkdownEditorHandle | null, manuscript: HTMLElement | null, pinned: boolean): ArticlePosition {
  const page = pinned ? manuscript : document.scrollingElement ?? document.documentElement
  const writing = editor?.articleViewport?.()
  return {
    selection: editor?.captureSelection?.() ?? null,
    scrollTop: Math.max(0, writing?.scrollTop ?? page?.scrollTop ?? 0),
    linksOpen: writing?.linksOpen ?? Boolean(manuscript?.querySelector('.codex-article-links[open]')),
  }
}

export function restoreArticlePosition(position: ArticlePosition, editor: MarkdownEditorHandle | null, manuscript: HTMLElement | null, pinned: boolean) {
  const links = manuscript?.querySelector<HTMLDetailsElement>('.codex-article-links')
  if (links) links.open = position.linksOpen
  const page = pinned ? manuscript : document.scrollingElement ?? document.documentElement
  if (position.selection && !editor?.restoreSelection(position.selection)) return false
  if (page) page.scrollTop = position.scrollTop
  return true
}

export type ArticleLinkRoute = {
  owner: Pick<WorkspaceOwner, 'id' | 'type' | 'createdAt'>
  source: Article
  target: Article
}

export function articleRoute(owner: WorkspaceOwner, source: CodexEntryEntity, target: CodexEntryEntity): ArticleLinkRoute {
  return {
    owner: { type: owner.type, id: owner.id, createdAt: owner.createdAt },
    source: articleIdentity(source), target: articleIdentity(target),
  }
}

export type ArticleTrip = { route: ArticleLinkRoute; position: ArticlePosition }
export type ArticleVisit = ArticleTrip & { type: 'articleLink'; returning: boolean; request: number }
type LinkedPreview = ArticleTrip & { previous?: ReferencePreview }
export type WorkspaceReference = ReferencePreview & { link?: LinkedPreview; placeholder?: boolean }

export function linkPlaceholder(link: LinkedPreview, loading = false): WorkspaceReference {
  const title = loading ? 'Loading article…' : 'Unavailable article'
  return { entryId: link.route.target.id, kind: 'codexEntry', title, category: '', content: title, summary: title, placeholder: true, link }
}

export function visibleReference(reference: WorkspaceReference | null, source: ArcEntity | null, entries: CodexEntryEntity[]) {
  const link = reference?.link
  if (!link || reference.placeholder) return reference
  const target = entries.find(entry => sameArticle(entry, link.route.target))
  return sameArticle(source ?? undefined, link.route.source) && target && canLinkArticle(link.route.source, target)
    ? { ...reference, title: target.title } : linkPlaceholder(link)
}

async function resolveRoute({ owner, source, target }: ArticleLinkRoute) {
  const db = await database()
  const [workspace, from, to] = await db.table('entities').bulkGet([owner.id, source.id, target.id]) as
    [WorkspaceOwner | undefined, ArcEntity | undefined, ArcEntity | undefined]
  if (workspace?.type !== owner.type || workspace.createdAt !== owner.createdAt ||
      !sameArticle(from, source) || !sameArticle(to, target) ||
      !entityAvailableInWorkspace(from, workspace) || !entityAvailableInWorkspace(to, workspace) ||
      !canLinkArticle(from, to)) return
  return { workspace, from, to }
}

export async function previewArticleLink(route: ArticleLinkRoute, sceneId: string | null) {
  const db = await database()
  return db.transaction('r', db.table('entities'), async () => {
    const link = await resolveRoute(route)
    if (link) return readReference(link.workspace, sceneId, link.to.id)
  })
}

// Check both ends after flushing the editor, in the same transaction as the
// last-opened preference. Reads for previews never enter this write path.
export async function visitArticleLink(visit: ArticleVisit, current: () => boolean) {
  const db = await database()
  return db.transaction('rw', db.table('entities'), async () => {
    // Back validates the original edge. A Book writer may return to their own
    // private source, but the World article cannot provide a private backlink.
    const link = await resolveRoute(visit.route)
    if (!link || !current()) return
    const destination = visit.returning ? link.from : link.to
    if (isCodexEntryArchived(destination)) return
    await saveOwnerWorkspaceState(link.workspace.id, { lastOpenedCodexEntryId: destination.id })
    if (!current()) {
      // Roll back the preference too if a newer navigation won the race.
      throw new Error('Article navigation superseded.')
    }
    return destination
  })
}
