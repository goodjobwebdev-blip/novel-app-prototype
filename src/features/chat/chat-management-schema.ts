import type { AuthorPlanOperation } from '../author-planning/author-planning'
import type { SceneWritingOverrides } from '../writing/scene-writing'
import type { BookEntity, BookMetadata, CodexDependencyEdge } from '../../data/persistence'
import { protectedRanges } from '../editor/document-projection.ts'

export const bookMetadataFields = ['title', 'seriesId', 'seriesOrder', 'overview', 'genre', 'writingStyle', 'pointOfView', 'tense', 'language'] as const
export const bookMetadataLabels: Record<keyof BookMetadata, string> = { title: 'Title', seriesId: 'Series', seriesOrder: 'Book in series', overview: 'Overview', genre: 'Genre', writingStyle: 'Writing style', pointOfView: 'Point of view', tense: 'Tense', language: 'Language' }
export type MetadataPatch = Partial<BookMetadata>
export type CheckpointOperation = {
  kind: 'checkpoint'
  sceneId: string
  cutoffSceneId?: string
  before: {
    worldId?: string
    entryTitle: string
    sceneTitle: string
    sourceId: string
    checkpointId: string | null
    label: string
    content: string
    revision?: number
  }
  label: string
  content: string
}
export function validateCheckpointText(label: unknown, content: unknown) {
  if (typeof label !== 'string' || !label.trim() || typeof content !== 'string') {
    throw new Error('Provide a checkpoint label and a full state as text.')
  }
  if (protectedRanges(label).length || protectedRanges(content).length) {
    throw new Error('Use plain text or Markdown prose for the checkpoint label and state.')
  }
  return { label: label.trim(), content }
}
export function checkpointChanges(operation: CheckpointOperation) {
  return [
    { field: 'Effective from scene', before: operation.before.checkpointId ? operation.before.sceneTitle : '', after: operation.before.sceneTitle },
    { field: 'Checkpoint label', before: operation.before.label, after: operation.label },
    { field: 'Full state', before: operation.before.content, after: operation.content },
  ]
}
export type ChatManagementOperation =
  | AuthorPlanOperation
  | CheckpointOperation
  | { kind: 'beat'; action: 'create' | 'edit'; beatId: string; text: string; before?: string }
  | { kind: 'scene_metadata'; patch: SceneWritingOverrides; before: SceneWritingOverrides }
  | { kind: 'metadata'; patch: MetadataPatch; before: MetadataPatch }
  | { kind: 'triggers'; triggers: string[]; before: string[] }
  | { kind: 'dependency'; action: 'create' | 'update' | 'remove'; targetId: string; relationLabel: string; includeWithSource: boolean; before: CodexDependencyEdge | null }
  | { kind: 'summary' }

export function metadataValues(book: BookEntity): BookMetadata {
  return Object.fromEntries(bookMetadataFields.map((field) => [field, typeof book[field] === 'string' ? book[field] : ''])) as BookMetadata
}

export function validateMetadataPatch(value: unknown): MetadataPatch {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Provide a metadata changes object.')
  const entries = Object.entries(value)
  if (!entries.length || entries.some(([key, val]) => !bookMetadataFields.includes(key as keyof BookMetadata) || typeof val !== 'string')) throw new Error('Provide supported metadata fields with string values.')
  const patch = Object.fromEntries(entries.map(([key, val]) => [key, String(val).trim()])) as MetadataPatch
  if (patch.title !== undefined && !patch.title) throw new Error('The book title cannot be empty.')
  if (patch.seriesId === '') patch.seriesOrder = ''
  return patch
}
