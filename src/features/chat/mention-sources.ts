import { recentMentionKey } from './chat-mentions'
import { getOwner, isCodexEntryArchived } from '../../data/persistence'
import { buildContextValues, tokenEstimate, type PreparedContextValues } from '../../shared/context/context-service'
import { isPlayableMain, playableStatus, projectBookScenes } from '../scene-drafts/scene-reader'
import { chatLoreRows, checkCapturedLore } from './chat-lore'
import { chatEntityText } from './chat-search'
import { entityAvailableInOwner } from '../worlds/world-service'
import { captureCharacterFrame, opaqueCharacterId, type CharacterFrame } from './character-chat'
import type { ChatEntity } from './chat-service'

export type MentionSource = {
  entityId: string
  sourceId?: string
  kind: 'codexEntry' | 'scene' | 'note'
  title: string
  subtitle: string
  literal?: boolean
  content: string
  tokens: number
}

function recentMentions(bookId: string): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem(recentMentionKey(bookId)) ?? '[]')
    return Array.isArray(ids) ? ids.filter(id => typeof id === 'string').slice(0, 32) : []
  } catch { return [] }
}

export function rememberMention(bookId: string, entityId: string): void {
  try {
    const ids = [entityId, ...recentMentions(bookId).filter(id => id !== entityId)]
    localStorage.setItem(recentMentionKey(bookId), JSON.stringify(ids.slice(0, 32)))
  } catch { /* Recency is optional when storage is disabled. */ }
}

async function availableSources(chat: ChatEntity, currentSceneId?: string | null, frame?: CharacterFrame, context?: PreparedContextValues, selected?: Set<string>): Promise<MentionSource[]> {
  const owner = await getOwner(chat.bookId)
  if (!owner || !entityAvailableInOwner(chat, owner)) throw new Error('This chat workspace is unavailable.')
  if (chat.character) {
    frame ??= await captureCharacterFrame(chat, [])
    const { cutoff, sessionId } = frame.boundary
    if (sessionId !== chat.character.sessionId || cutoff.bookId !== chat.bookId ||
      cutoff.sceneId !== chat.character.cutoff.sceneId || cutoff.position !== chat.character.cutoff.position) {
      throw new Error('The character chat position changed. Review your mentions.')
    }
  } else if (owner.type === 'book' && chat.contextProfile.loreAtCurrentScene) {
    context ??= await buildContextValues({ type: 'chat', bookId: chat.bookId, currentSceneId, profile: chat.contextProfile })
  }
  // Membership must still be valid at send time, even if a preview or snapshot exists.
  const anchor = frame?.boundary.cutoff.sceneId ?? context?.currentSceneId ?? currentSceneId
  if (context?.temporalCodex) await checkCapturedLore(chat.bookId, anchor || undefined, context.temporalCodex)
  const { rows: entities, snapshot } = await chatLoreRows(chat.bookId, anchor || undefined)
  const chapters = new Map(entities.filter(item => item.type === 'chapter').map(item => [item.id, item.title]))
  const temporal = context?.temporalCodex && new Map(context.temporalCodex.map(entry => [entry.id, entry]))
  const captured = frame && new Map(frame.sources.map((source, index) => [source.id, { source, index }]))
  const recent = recentMentions(chat.bookId)
  const rank = new Map(recent.map((id, index) => [id, index]))
  const candidates = entities.filter(item => (!selected || selected.has(item.id)) &&
    (item.type === 'scene' || item.type === 'note' || item.type === 'codexEntry') &&
    !item.hiddenInBook && !isCodexEntryArchived(item))
  if (!selected) candidates.sort((a, b) => (rank.get(a.id) ?? recent.length) - (rank.get(b.id) ?? recent.length)
    || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))

  const result: MentionSource[] = []
  for (const entity of captured ? candidates : await projectBookScenes(candidates, snapshot)) {
    const kind = entity.type as MentionSource['kind']
    const chapter = kind === 'scene' && chapters.get(entity.parentId ?? '')
    let title = (chapter ? chapter + ' — ' : '') + (entity.title?.trim() || 'Untitled')
    let subtitle = kind === 'scene' ? 'Scene' : kind === 'note' ? 'Note' : 'Codex'
    let content: string
    let sourceId: string | undefined
    if (captured) {
      // Raw titles and bodies can reveal future events. Use only captured material,
      // preferring the cutoff excerpt over any supplementary full-scene selection.
      sourceId = await opaqueCharacterId(entity.id)
      const match = captured.get(sourceId)
      if (!match || match.source.kind !== (kind === 'codexEntry' ? 'codex' : kind)) continue
      title = chat.character?.participants.find(person => person.entryId === entity.id)?.label
        ?? match.source.title ?? subtitle + ' ' + (match.index + 1)
      content = match.source.content
    } else {
      const current = kind === 'codexEntry' && temporal ? temporal.get(entity.id) : entity
      if (!current) continue
      if (isPlayableMain(entity)) {
        if (playableStatus(entity) !== 'ready') continue
        subtitle = 'Playable scene transcript'
      }
      content = chatEntityText(current)
      if (kind === 'codexEntry' && current.category) subtitle += ' · ' + current.category
    }
    result.push({ entityId: entity.id, sourceId, kind, title, subtitle, content, tokens: tokenEstimate(content),
      ...(isPlayableMain(entity) ? { literal: true } : {}) })
  }
  return result
}

export function listMentionSources(chat: ChatEntity, currentSceneId?: string | null, frame?: CharacterFrame, context?: PreparedContextValues): Promise<MentionSource[]> {
  return availableSources(chat, currentSceneId, frame, context)
}

export async function resolveMentionSources(chat: ChatEntity, ids: string[], currentSceneId?: string | null, frame?: CharacterFrame, context?: PreparedContextValues): Promise<MentionSource[]> {
  if (!ids.length) return []
  const selected = new Set(ids)
  const sources = await availableSources(chat, currentSceneId, frame, context, selected)
  const byId = new Map(sources.map(source => [source.entityId, source]))
  return Array.from(selected, id => {
    const source = byId.get(id)
    if (!source) throw new Error('A mentioned source is no longer available. Remove or replace the mention before sending.')
    return source
  })
}
