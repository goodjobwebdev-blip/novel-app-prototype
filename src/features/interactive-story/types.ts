export type DraftKey = { bookId: string; sceneId: string; draftId: string }

export type LoreRef =
  | { kind: 'codex'; entryId: string }
  | { kind: 'local'; localId: string }

export type RemoteChannel = 'phone' | 'video' | 'radio' | 'intercom' | 'telepathy'

export type Situation = {
  location: LoreRef | null
  present: LoreRef[]
  remote?: { character: LoreRef; channel: RemoteChannel }[]
  time?: string
}

// Keep corrections outside immutable assistant turns. A saved entryId is a
// receipt, even if the user later removes that article from the Book.
export type DiscoveryChoice = {
  sourceTurnId: string
  localId: string
  title?: string
  description?: string
  appearance?: string
  saveOnFinish?: boolean
  entryId?: string
}

export type PlayState = DraftKey & {
  schemaVersion: 1
  revision: number
  playerEntryId: string | null
  playerLocked: boolean
  phase: 'setup' | 'playing' | 'finished'
  contextId: string | null
  headTurnId: string | null
  cursor: { turnId: string; elementIndex: number } | null
  discoveryChoices?: DiscoveryChoice[]
}

export type ElementRecord = {
  speaker: LoreRef | 'narrator'
  speakerLabel: string
  /** Derived from the connection at this line, never taken from the speaker's name. */
  channel?: RemoteChannel
  text: string
  expression?: string
  pose?: string
  // Only the app can point back to an earlier portrait within this turn.
  shot?: { focus?: LoreRef; direction: string; reuse?: number }
}

type Introduction = {
  kind: 'introduce'
  localId: string
  loreTypeId: string
  title: string
  description: string
  appearance?: string
}
type Progression = { kind: 'progress'; target: LoreRef; change: string }

export type TurnChange = Introduction | Progression | { kind: 'situation'; value: Situation }
export type ReplyPart = { kind: 'say' | 'do'; text: string }
export type ReplyAction = { kind: 'respond'; parts: ReplyPart[] }
export type PlayerAction = { kind: 'start' | 'continue' } | { kind: 'respond'; text: string } | ReplyAction
export type ReplyLine = { speaker: 'player' | 'narrator'; text: string }

// The adapter resolves aliases before handing over the candidate. Keep the
// original JSON separately so future prompts can reuse it byte for byte.
export type TurnCandidate = {
  schemaVersion: 1 | 2
  assistantJson: string
  elements: ElementRecord[]
  changes: { atElement: number; value: TurnChange }[]
}

export type IllustrationMode = 'cinematic' | 'turn' | 'speaker' | 'line'

export type TurnRecord = DraftKey & TurnCandidate & {
  id: string
  parentTurnId: string | null
  contextId: string
  action: PlayerAction
  direction?: string
  // Snapshot of the live request, independent of the model's raw directions.
  illustrationFrequency?: 'first' | 'all'
  // Absent for legacy turns and when automatic art was off.
  illustrationMode?: IllustrationMode
}

export type ContextFrame = DraftKey & {
  id: string
  throughTurnId: string | null
  continuityRevision?: string
  inputRevision: string
  orderedMessages: { role: 'system' | 'user' | 'assistant'; content: string }[]
  initialSituation: Situation
  referenceMap: Record<string, LoreRef>
}

export type SceneResult = DraftKey & {
  /** Explicit approval is scoped to this ending, never to its original opening or another take. */
  reviewedRevision?: string
  headTurnId: string
  inputRevision: string
  summary: string
  closingSituation: Situation
  progressions: { target: LoreRef; change: string; sourceTurnIds: string[] }[]
  discoveries: {
    localId: string; entryId: string; sourceTurnId: string
    loreTypeId: string; title: string; description: string
    appearance?: string; assetId?: string
  }[]
}

export type ShotBinding = DraftKey & {
  turnId: string
  elementIndex: number
  requestId: string
  /** A private image for this exact line, independent of automatic directions. */
  manual?: true
  jobId?: string
  /** Local work only. The current image/job pair remains valid until delivery. */
  replacementJobId?: string
  assetId?: string
  /** The displaced private still. A fresh ID on each rotation also versions jobless bindings. */
  previousAssetId?: string
}

// A snapshot of eligible entry identities and types, independent of later
// renames, archival or removal. Live generation checks belong to the caller.
export type StoryEntry = { entryId: string; loreTypeId: string; title?: string }
export type Story = {
  state: PlayState
  opening: ContextFrame
  entries: StoryEntry[]
  turns: TurnRecord[]
  shots: ShotBinding[]
}

type Source = { sourceTurnId: string; atElement: number }
export type StoryFacts = {
  situation: Situation
  discoveries: (Introduction & Source)[]
  progressions: (Progression & Source)[]
  shots: ShotBinding[]
}

export type Replay = StoryFacts & {
  history: Pick<TurnRecord, 'id' | 'action' | 'elements' | 'illustrationFrequency'>[]
  currentElement: ElementRecord | null
  elementCount: number
  canReveal: boolean
  canRespond: boolean
  canContinue: boolean
  canRegenerate: boolean
  canFinish: boolean
}

export type StoryVersion = DraftKey & {
  expectedRevision: number
  expectedHeadTurnId: string | null
}

export type TurnRequest = StoryVersion & {
  mode: 'append' | 'replace' | 'edit'
  fixedResponse?: ReplyLine[]
  playerEntryId: string
  contextId: string
  parentTurnId: string | null
  action: PlayerAction
  direction?: string
  memory: StoryFacts & { turns: Omit<TurnRecord, 'direction' | 'illustrationFrequency' | 'illustrationMode'>[] }
}

export type DeletionPreview = StoryVersion & { turnId: string; count: number }
