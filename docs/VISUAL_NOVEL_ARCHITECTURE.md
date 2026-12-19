# Visual Novel scenes in a Book

Architecture and data model · [MVP checklist](VISUAL_NOVEL_MVP.md) · 19 December 2026

**A scene is a place in the outline. Its drafts decide how the author experiences it.** A manuscript draft opens the text editor. A Visual Novel draft opens a player and owns one playthrough. Both share the same Book, scene plan and optional World.

**Keep Book metadata unchanged. Store the player selection on each playable draft.** No new Book type, global player setting, special character category or third Codex is required.

## 1. Choosing the player

An author creates a playable draft immediately. The first generation checks the existing Book Overview and a new searchable **Play as** field. Missing setup never blocks creating, opening or reading a draft.

| What the author sees | Source | Example |
|---|---|---|
| Book description | Existing Book Overview | John returns after ten years. |
| Narration | Existing scene POV, falling back to Book POV | Third person limited |
| Play as | A character selected for this draft | John Mercer · Book |
| Other people in the scene | Scene plan at setup, then turn events | Kate and Emily |

POV answers “How is the story told?” The character answers “Whose decisions do I control?” With John selected, second person can say “You hear Kate call your name.” Third person can say “John hears Kate call his name.” Neither instruction gives the engine permission to decide John's response.

### Picker behavior

1. Reuse the current searchable select, including its mobile dialog. Give the author a shortcut to create a character manually or open Book Chat. Return to this draft after setup.
2. Resolve eligible Book and linked World characters at the start of this scene. Apply Book visibility, archive and timeline rules. Exclude characters introduced only in the future or in inactive alternatives.
3. Rank the previous playable scene’s main character and characters attached to this scene plan first. Then show the remaining matches alphabetically. Search names and existing explicit aliases or triggers. Show Book or World and a short identifying detail for duplicate names. A suggestion never silently changes identity.
4. An explicitly chosen draft-status character may be used for this role. Label its status and leave its automatic inclusion rules alone. A character merely named “Player Character” has no special behavior.
5. Store the entry ID. Validate again when generating. If a link breaks, preserve the saved story and offer a way to restore the entry. Never substitute someone with a matching name.

**Player identity is fixed after the first successful turn save.** Allow changes until that transaction commits. For another character, create a fresh sibling draft from the same scene setup. A failed first request does not lock the player. A reload, regeneration or deletion of all turns never unlocks an existing playthrough. A renamed entry keeps its identity. Previously displayed dialogue keeps its original speaker labels.

## 2. Component boundaries

| Component | Owns | Boundary |
|---|---|---|
| Book workspace and Outline | Draft selection, navigation, setup links, save before leaving | Dispatch to an editor or player by draft format. |
| Scene drafts | Names, format, stable identity, main selection, duplicate and delete operations | Preserve existing manuscript behavior. Opening an alternate never promotes it. |
| Visual Novel player | One visible element, history, input, image presentation | Sends commands and renders state. No direct storage, model or Codex writes. |
| Interactive story engine | Turn validation, state transitions, revision, replay and memory rules | Plain TypeScript with explicit inputs. Keep React, database and provider calls outside it. |
| Book integration | Initial context, scene text and summary views, effective lore, promotion and invalidation | Controls what the rest of the Book can see. |
| Storage and provider adapters | Transactions, model calls, media jobs, import and sync | Apply results only to the requesting draft and revision. |

Book Chat remains an authoring assistant. Gameplay has its own instructions, allowed actions and history. Reuse provider connections, profiles and the image queue through small adapters. Extract any provider transport currently tied to Chat when first needed. Do not construct artificial Chat records for gameplay.

**Suggested source layout.** Extend `src/features/scene-drafts/` with format-aware draft metadata. Put rules in `src/features/interactive-story/`, screens in `src/features/visual-novel/`, and Dexie persistence in `src/data/`. Keep the existing workspace responsible for mounting the selected surface. Avoid introducing a generic plugin framework.

## 3. Stored data

The existing draft implementation uses `original` for the default draft of many scenes. **A draft ID alone is not unique.** Use the compound identity `[bookId, sceneId, draftId]` throughout saves, generation, media and transfers.

Keep the current main manuscript text in `scene.content`. Add a format discriminator to the main and alternate draft descriptors. Missing format means manuscript. Main selection remains in the existing scene metadata. Move an outgoing main manuscript into its alternate record in the same transaction that changes the main descriptor. For a playable main, leave the legacy text slot empty and route text consumers through the scene reader in section 5. Reject stale manuscript autosaves against a playable main.

### Proposed TypeScript contracts

These proposed records describe the internal data required for the MVP. The model response uses a [separate proposed turn protocol](VISUAL_NOVEL_TURN_PROTOCOL.md). Scripted fixtures can use the internal records before any live provider is connected. The application assigns permanent IDs, validates references and records provenance.

```ts
type DraftKey = { bookId: string; sceneId: string; draftId: string }
type DraftHeader = { id: string; name: string } & (
  | { format?: 'manuscript' }
  | { format: 'visualNovel' }
)

type LoreRef =
  | { kind: 'codex'; entryId: string }
  | { kind: 'local'; localId: string }

type Situation = {
  location: LoreRef | null
  present: LoreRef[]
  time?: string
}

type PlayState = DraftKey & {
  schemaVersion: 1
  discoveryChoices?: {
    sourceTurnId: string
    localId: string
    title?: string
    description?: string
    appearance?: string
    saveOnFinish?: boolean
    entryId?: string
  }[]
  revision: number
  playerEntryId: string | null
  playerLocked: boolean
  phase: 'setup' | 'playing' | 'finished'
  contextId: string | null
  headTurnId: string | null
  cursor: { turnId: string; elementIndex: number } | null
}

type ElementRecord = {
  speaker: LoreRef | 'narrator'
  speakerLabel: string
  text: string
  expression?: string
  pose?: string
  shot?: { focus?: LoreRef; direction: string }
}

type TurnChange =
  | { kind: 'introduce'; localId: string; loreTypeId: string;
      title: string; description: string; appearance?: string }
  | { kind: 'progress'; target: LoreRef; change: string }
  | { kind: 'situation'; value: Situation }

type TurnRecord = DraftKey & {
  schemaVersion: 1
  id: string
  parentTurnId: string | null
  contextId: string
  action: { kind: 'start' | 'continue' } | { kind: 'respond'; text: string }
  direction?: string
  assistantJson: string
  elements: ElementRecord[]
  changes: { atElement: number; value: TurnChange }[]
}

type ContextFrame = DraftKey & {
  id: string
  throughTurnId: string | null
  continuityRevision?: string
  inputRevision: string
  orderedMessages: { role: 'system' | 'user' | 'assistant'; content: string }[]
  initialSituation: Situation
  referenceMap: Record<string, LoreRef>
}

type MemoryFrame = ContextFrame & {
  openingId: string
  throughTurnId: string
  summary: string
  unresolved: string[]
}

type SceneResult = DraftKey & {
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

type ShotBinding = DraftKey & {
  turnId: string
  elementIndex: number
  requestId: string
  jobId?: string
  assetId?: string
}
```

A locked draft always has a player entry ID. Store the lock explicitly so it survives an empty history. Check it on writes, including writes from another tab. A missing character leaves past turns readable and new generation blocked until the same entry is available again or the author starts a fresh draft.

Use the reference union for people, places and other lore. Validate the expected lore type at each use. The narrator is a presentation role. It can never enter the room, own a portrait or be selected as player.

### Storage and invariants

| Store | Key or index | Write rule |
|---|---|---|
| Existing scene metadata | Scene ID | One main descriptor. Preserve a surviving draft’s ID through promotion. |
| Play state | Compound draft key | One row per playable draft. Increment revision on structural changes. Cursor saves check the active turn and never invalidate a pending image. |
| Turns | Unique turn ID, indexed by compound draft key | Append immutable versions. Parent links stay within one draft and form an acyclic chain. |
| Context frames | Unique context ID, indexed by draft | Freeze exact message order, starting facts and stable prompt aliases. Retain frames needed for regeneration. |
| Scene results | Draft key plus selected final turn | Eligible only if finished, current and main. Store links to source turns. |
| Shot bindings | Draft key, turn ID, element index and request ID | Point at existing jobs and assets. Never embed binary images in the turn JSON. |

A turn’s original JSON uses stable, draft-local aliases. Resolve them through the frame and introductions on its active path. Keep application IDs and image job details out of the model-facing JSON.

The selected history is the chain from the head back to the start, read in chronological order. Element indexes are zero-based. The current situation is derived from the initial state plus changes in order. A cached view can always be rebuilt. Use separate tables for growing records so advancing a line never rewrites the full scene or Book.

## 4. Turn lifecycle

| Action | Engine behavior |
|---|---|
| **Generate** | Check Overview, the selected character, effective narration, model readiness and available context. Freeze the opening context. Allow an empty initial cast and unknown location. |
| **Receive** | Validate the complete turn, including ordered elements, speakers, references and changes. Reject empty turns, impossible references and commands outside the protocol. Save a valid turn, context and cursor together. A failed request preserves the previous state. |
| **Read** | Reveal one element at a time. Apply visible changes up to the cursor. History never reveals future dialogue. After the last element, enable Respond, Continue and Finish. |
| **Illustrate** | Queue an optional full-scene shot after validation. Prefer the speaker unless directed otherwise. The job may finish early, but display it only when its shot is current. Keep the prior image while waiting. A failed or outdated image cannot interrupt reading. |
| **Regenerate** | After the last element, replace the whole current turn. Reuse the same player action and the target turn’s parent state. Allow one-time instructions. Switch to a valid replacement atomically. Retain the former version outside the active history. |
| **Delete from here** | Confirm how many turns will be lost, remove the chosen turn and descendants, and move the head to its parent. Invalidate affected memory and results. Cancel pending jobs where possible and ignore late completions. |
| **Finish scene** | Validate the summary and consolidated changes against the selected history. Save them together. A failure leaves the scene playable and retryable. |

Save changes to the draft and its Book revision together so backup and sync notice them. Keep cursor updates separate from story revisions. Check the last saved position before allowing an older tab to move the cursor backwards. Use the draft key, expected head and revision to reject a stale text response after edits in another tab. Keep network calls outside database transactions. A late image must match its binding and the visible shot before display. Reopening only reads stored progress. It never submits a paid job.

### Short and long memory

Freeze stable instructions, model-facing character aliases, scene setup, effective lore and prior summaries. Append the original accepted assistant JSON, late lore lookups and each new action in order. Keep image completion status and UI position outside this history. A new character is usable immediately by its local ID. Reuse its first suitable image as a reference.

When space runs low, create a new frame covering an older complete sequence of turns. Keep recent exchanges verbatim and preserve the situation, discoveries, unresolved promises and progressions at the boundary. Reserve room for a response. Keep the original turns locally. Use a frame only if its covered history still belongs to the active path. Changing an old turn invalidates dependent frames.

The original opening remains the draft’s `contextId`. Each compacted frame records its `openingId`, the opening’s input revision and the last covered turn. Reconstruct the frozen prefix from validated changes and the saved recap before reuse. Prefer the newest matching prefix that fits. An older frame with more verbatim turns can be shorter than a newer recap. Commit a new frame only with the next accepted turn. A cancelled request leaves both the previous frame and the selected turn intact.

## 5. What the rest of the Book sees

**One rule governs publication.** A playable draft contributes consequences only while it is the finished, current main draft of its scene. An alternate can be played to completion privately. A new playable main may be unfinished. Mark that gap in the outline and warn before using it as prior story context.

### One scene reader for existing features

| Consumer | Manuscript main | Playable main |
|---|---|---|
| Subsequent scene generation | Existing text and summary behavior | Finished summary and effective lore. Supply the active transcript when full text is requested. |
| Manuscript export | Existing manuscript text | Proposed default is a labeled transcript of dialogue, player actions and narration. Warn about unfinished scenes before export. |
| Search and word count | Existing prose | Search the public transcript. Show dialogue and narration word count separately from manuscript words. |
| Backup and restoration | All existing drafts | All drafts, versions, context, results, cursor and retained media, including inactive material. |

Implement a shared scene reader before enabling playable main drafts. Audit consumers of raw `scene.content`, including summary generation, context fallback, export, search, word counts, empty-scene checks, Chat edits and snapshot restore. Public transcripts omit model directions, hidden changes, image prompts and JSON. Treat player responses as text. Never interpret them as commands or embedded editor markup.

### Progressions and discovered lore

During play, attach changes to their source turns. For the next turn, use all accepted prior changes. For a replacement, stop at its parent. Keep baseline entries intact.

On finish, prepare one Book-local result per selected history. Derive consequences from validated replay of the entire selected path, even if a model used a shorter memory frame. The only model-generated result field is the narrative summary. Save the first suitable illustration available on that path at commit time. A pending illustration never delays finishing. The result keeps its original replay identities for validation. A saved discovery links to an independent Codex article through its play state. Resolve changes in outline order, **after** the source scene. Existing authored Story Checkpoints become effective at the start of their named scene. Use that authored state as the new baseline for the entry at that point. A generated consequence from an earlier scene cannot silently override a later author decision.

A temporary discovery belongs to its introducing turn and local ID. Replay applies the author’s corrections to the visible path. Regeneration starts at the parent, so corrections from the rejected turn cannot follow a reused alias. Removing turns drops choices that lose their introduction. An earlier introduction remains available to every later turn that uses it.

**Save now** creates an ordinary Book Codex draft and records its ID in one transaction. **Save on finish** defaults to checked. Finishing a live draft, including an alternate, saves the checked discoveries alongside its result and skips those already saved. An unchecked item stays in the scene. The scripted demo never creates articles. Renaming, archiving or deleting the article is an independent Codex action. The link prevents another finish from recreating it.

When the main draft changes, exclude its predecessor’s results immediately. Invalidate dependent scene, chapter and act summaries. Mark affected downstream playthroughs for review using an input revision derived from source IDs, order and content revisions. Never rewrite their saved dialogue automatically. The same check applies after reordering scenes, changing World links or deleting turns.

### Book continuity implementation

`readBookContinuity` reads the main drafts in outline order. A live opening saves a versioned `continuityRevision` for the preceding scenes, selected endings, effective lore after checkpoint resets and generated progressions, World visibility and setup at this position. It ignores other drafts, later scenes, cursor movements and image jobs. Two endings with the same summary still have different heads. Restoring the original inputs makes its dependent ending eligible again.

New live openings record the earlier draft choices alongside the revision digest. The choices help an importer reconstruct an inactive branch in memory. Publication still requires a matching digest for the whole source context. Rebind the verified inputs in outline order, including private drafts and their compressed memory. Import keeps the original provider messages unchanged.

Older v5 archives store only a digest. For an inactive ending, import checks the original draft sequence and up to 16 single-draft changes, starting with the nearest scene. If verification fails or the source has already lost its revision, the saved history stays readable and private. Update syncing clients together so they understand the new revision format.

Deleting all turns keeps the player and opening locked. If the opening has become stale, setup warns the author and generation stops before contacting a provider. Restoring the original inputs enables a restart. A new draft uses current inputs.

An unfinished scene is a gap. A changed input or a live opening recorded before dependency tracking requires review. History stays readable. The Book reader withholds its transcript, summary and effects until the inputs match again or a new main draft replaces it. The player warns about gaps before a later scene.

`publishedResult` maps local discoveries to existing article IDs for eligible progressions and private shot references. `applyContinuity` never creates another article for these results. For legacy finished recordings without `discoveryChoices`, it continues to project read-only discoveries at the appropriate scene boundary. Earlier generated facts apply after their source scene and stop at the next authored checkpoint. A missing or no longer eligible image cannot become a reference for a new shot.

**Example.** In scene 2A John reveals his occupation to Kate. In 2B he stays silent. The author finishes both. With A main, scene 3 knows Kate learned his occupation. Opening B changes nothing outside B. Making B main removes that knowledge from scene 3’s next request, including summaries. Regenerating the disclosure in A starts before Kate learned it.

## 6. Delivery plan and verification

1. **Draft routing and setup.** Add a backward-compatible draft discriminator, the shared scene reader, guarded saves, the player picker and a scripted player. Verify old Books, duplicate names, hidden entries, empty setup and draft isolation before live requests.
2. **Turn persistence.** Add the new stores through an additive Dexie migration. Check two different `original` drafts, two tabs, a mid-turn reload, invalid responses, regeneration and deletion. Include Book, scene and draft deletion cleanup.
3. **Live generation.** Connect the chosen model through an adapter. Test unchanged request prefixes across ordinary turns, long-scene compression, image failures and out-of-order results. Confirm a setup error causes zero paid requests.
4. **Continuity.** Add result publication and invalidation. Test switching a main draft from playable to prose and back. Verify the same scene never consumes its own future progressions.
5. **Transfers.** Extend the Book archive format for interactive data. Read legacy archives unchanged. Validate graph ownership and remap Book, scene, character, turn, context, discovery and asset references on copy or import. Keep serialized model aliases stable through a reference map. Include detached World references, exclude credentials and local job tickets, and never resume paid requests after import. Block a transfer with a clear explanation if it would drop data.

**First milestone demonstration.** Create a prose scene with a Visual Novel alternative. Select John from the existing Codex. Read two scripted turns, reload midway through one, then switch to a second draft as Kate. The original manuscript, its POV and John's saved position must all survive.

## 7. Parallel implementation boundaries

The first four changes can be reviewed and tested independently. Use the existing test policy in [AGENTS.md](../AGENTS.md). Keep workspace routing and shared database changes in their integration tasks.

| Area | Owns | Handoff |
|---|---|---|
| Draft model | `src/features/scene-drafts/` | Format-aware draft descriptors, safe promotion and a read interface for scene text. |
| Engine | `src/features/interactive-story/` | Pure turn types, validation, replay and scripted fixtures. Reuse the draft identity structurally. |
| Player selection | `src/features/visual-novel/setup/` | Controlled component with eligible character options, selected entry ID, lock state and setup callbacks. |
| Reading interface | `src/features/visual-novel/player/` | Controlled component given the revealed element, history, image and available actions. Emit user intent through callbacks. |

Use local fixtures at each interface. The eventual workspace controller adapts the engine to the UI. Never introduce parallel persistent game models in UI components. Before enabling stored playable drafts, make unsupported archive and sync paths fail clearly instead of losing data.

## Repository reference points

Reviewed against [the source revision used for this proposal](https://github.com/goodjobwebdev-blip/novel-app-prototype/commit/ad97d8bdb610a090ae33eb885bb7a2e7f57e2e3c). These links identify existing behavior. The proposed gameplay records and rules remain design decisions.

- [Book metadata and persistence](https://github.com/goodjobwebdev-blip/novel-app-prototype/blob/ad97d8bdb610a090ae33eb885bb7a2e7f57e2e3c/src/data/persistence.ts) and [scene writing overrides](https://github.com/goodjobwebdev-blip/novel-app-prototype/blob/ad97d8bdb610a090ae33eb885bb7a2e7f57e2e3c/src/features/writing/scene-writing.ts)
- [Searchable select](https://github.com/goodjobwebdev-blip/novel-app-prototype/blob/ad97d8bdb610a090ae33eb885bb7a2e7f57e2e3c/src/shared/ui/SearchableSelect.tsx), [character filtering](https://github.com/goodjobwebdev-blip/novel-app-prototype/blob/ad97d8bdb610a090ae33eb885bb7a2e7f57e2e3c/src/features/book-plan/plan-character.ts) and [World visibility](https://github.com/goodjobwebdev-blip/novel-app-prototype/blob/ad97d8bdb610a090ae33eb885bb7a2e7f57e2e3c/src/features/worlds/world-service.ts)
- [Scene drafts](https://github.com/goodjobwebdev-blip/novel-app-prototype/blob/ad97d8bdb610a090ae33eb885bb7a2e7f57e2e3c/src/features/scene-drafts/drafts.ts), [Codex timeline](https://github.com/goodjobwebdev-blip/novel-app-prototype/blob/ad97d8bdb610a090ae33eb885bb7a2e7f57e2e3c/src/features/codex/codex-timeline.ts) and [AI context](https://github.com/goodjobwebdev-blip/novel-app-prototype/blob/ad97d8bdb610a090ae33eb885bb7a2e7f57e2e3c/src/shared/context/context-service.ts)
- [Manuscript export](https://github.com/goodjobwebdev-blip/novel-app-prototype/blob/ad97d8bdb610a090ae33eb885bb7a2e7f57e2e3c/src/data/manuscript-export.tsx) and [Book archives](https://github.com/goodjobwebdev-blip/novel-app-prototype/blob/ad97d8bdb610a090ae33eb885bb7a2e7f57e2e3c/src/data/book-archive.ts)
