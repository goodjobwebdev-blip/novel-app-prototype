# Visual Novel MVP

Implementation checklist · [Architecture and data model](VISUAL_NOVEL_ARCHITECTURE.md)

[Roadmap and status #520](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/520) · [Release playtest and observations](VISUAL_NOVEL_PLAYTEST.md) · [Verification PR #548](https://github.com/goodjobwebdev-blip/novel-app-prototype/pull/548)

**19 December 2026.** Issues #521–#533 are on main. The checks below track implemented behavior and its coverage. See #548 for the latest guarded suite and build results for #534. The playtest uses scripted responses and private sample images. Live provider quality and physical devices remain unverified.

**Post-MVP review.** [Issue #549](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/549) tracks six regressions and the cost of computing deletion counts. [PR #550](https://github.com/goodjobwebdev-blip/novel-app-prototype/pull/550) includes fixes and regression coverage. See the [follow-up playtest](VISUAL_NOVEL_PLAYTEST.md#review-follow-up--19-december-2026) for the observed results.

**The release test is one Book with three scenes.** Write a prose introduction, play a meeting with Kate, then write the next prose scene. The AI should remember exactly what happened in the chosen version of the meeting. Switching versions should change what the AI knows.

## Post-MVP · Player space and discoveries

[PR #551](https://github.com/goodjobwebdev-blip/novel-app-prototype/pull/551) · [Playtest steps](VISUAL_NOVEL_PLAYTEST.md#compact-player-and-discoveries)

- [x] Put **Scene drafts** in the toolbar. Tap **Playing as …** to open controls. Keep the active task, elapsed time and discovery count on the collapsed row.
- [x] Choose a shared **Visual Novel** model profile and separate **Visual Novel turn prompt** and **Visual Novel image prompt** profiles. Switch profiles or edit prompts during play.
- [x] Show only revealed discoveries. Allow edits to names, descriptions and appearances. Apply corrections to subsequent turns and illustrations without rewriting the original responses.
- [x] Create ordinary Book Codex drafts immediately with **Save now** or automatically on successful scene completion for items with **Save on finish** checked. Leave unchecked items in the scene.
- [x] Keep saved articles across changes to the draft, its turns and the main ending. Keep the original read-only projection for older completed playthroughs.
- [x] Check phone and desktop layouts in Chromium with the disposable Book. Physical devices and paid provider quality remain unverified.

## Post-MVP · Mobile reading

[Issue #564](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/564) · [PR #565](https://github.com/goodjobwebdev-blip/novel-app-prototype/pull/565) · [Playtest steps](VISUAL_NOVEL_PLAYTEST.md#mobile-reading)

- [x] Under **Book settings → Profiles → Visual Novel**, choose an illustration aspect ratio for new shots. Portrait options depend on the enabled sizes in **Images**. The default keeps the model’s preferred size.
- [x] Anchor the artwork to the player while a passage scrolls or advances with **More**. Preserve the crop when switching between short and long lines.
- [x] Tap the eye in the top-right of an illustration to hide the text and controls. Tap it again to return to the same place with any unsent reply intact. [Issue #566](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/566) · [PR #567](https://github.com/goodjobwebdev-blip/novel-app-prototype/pull/567)
- [x] Under **UI → Typography → Visual Novel**, preview the font, size, weight and line height for story text and History. Reset to restore automatic sizing. The editor and reply fields keep their own styles.

## Post-MVP · Scene illustrations

[Issue #572](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/572) · [PR #573](https://github.com/goodjobwebdev-blip/novel-app-prototype/pull/573) · [Playtest steps](VISUAL_NOVEL_PLAYTEST.md#scene-gallery)

- [x] Open **Scene gallery** beside **Playing as** in a live draft to see revealed pictures in reading order. Selecting a picture leaves the player at the current line.
- [x] Use **Save to Gallery** to keep an independent copy of the full image in the Book’s Gallery. A saved favorite survives further replacements and turn deletion.
- [x] Choose **Regenerate image**, optionally add instructions, review the model and size, then choose **Generate image**. A successful request replaces only that picture. The old one stays visible while waiting and survives failure.
- [x] Select a thumbnail in **History** or the large preview in **Scene gallery** to [open the full-screen viewer](VISUAL_NOVEL_PLAYTEST.md#full-screen-illustration-viewer). Browse revealed illustrations, zoom, inspect generation details or download the original. Closing returns to the same selection and reading position.
- [x] Compare **Current** and **Previous** for the same line. **Use this version** makes the previous picture current. Both versions survive a Book backup.

See the [two-version walkthrough and storage measurements](VISUAL_NOVEL_PLAYTEST.md#illustration-versions).

See [Illustration references](VISUAL_NOVEL_ILLUSTRATION_REFERENCES.md) for optional Character sheets, Place environments and continuity between shots in both new turns and Scene gallery regeneration.

## How the parts fit together

The app already supports [alternate scene drafts](../src/features/scene-drafts/drafts.ts), [scene summaries](../src/features/writing/summary-service.ts), [Story Checkpoints](../src/features/codex/codex-timeline.ts) and an [image queue](../src/features/images/image-queue.ts). A playable draft stores its own history. Only a finished main draft with current story context can contribute consequences to later scenes.

Keep the existing Book and optional World as the only Codex owners. Keep existing Book metadata, including Overview and point of view. Each playable draft owns its player selection, turns, position, media references and changes. Book Chat helps the author prepare. A separate engine runs the game.

## Milestone 1 · Play one scene without a provider

### 01 · Add a format to each draft

- [x] Offer **Manuscript** and **Visual Novel** under both **New scene** and **New draft**. Show the main draft’s format in Outline.
- [x] Treat existing drafts as Manuscript. Keep the existing scene ID and one outline row. Store gameplay separately from manuscript text, keyed by Book, scene and draft.
- [x] Open the appropriate editor or player. Make **Open** and **Make main** separate actions.

**Pass when** opening a playable alternate and returning to prose leaves the text, cursor, outline and main selection intact.

### 02 · Build the turn engine with scripted responses

- [x] Define a versioned turn format with ordered elements, stable speaker IDs, narration, text, optional expression, pose and visual direction. Allow location and cast changes, new lore and progressions.
- [x] Give each turn version a permanent ID. Validate the entire response before applying changes. Keep the accepted JSON and the player action that produced it.
- [x] Supply two scripted turns, a replacement turn and a malformed response. Drive the same engine that live models will use.

**Pass when** replaying accepted turns restores the same location, cast and knowledge. Invalid output leaves the last good state untouched.

### 03 · Make the player usable on phone and desktop

- [x] Show the illustration, speaker, one element and **Next**. Tapping the scene also advances one element. History shows only revealed text.
- [x] At the final element offer **Respond**, **Continue** and **Regenerate** with optional one-time direction. Keep the player’s words separate from instructions to the model.
- [x] Save the reading position, including the element within a turn. Resume without another generation request.

**Pass when** four elements take one turn. The player cannot skip unread elements to submit an action. Reopening on the third element restores that element.

## Milestone 2 · Play a live illustrated scene

### 04 · Choose who to play

- [x] Allow immediate draft creation. Link to existing Book settings, Book Chat and Codex for setup, with a way back to the draft.
- [x] Check the existing Book Overview and a searchable **Play as** character selection before generating. Save a visible Codex entry ID per draft. Keep narrative POV independent. Lock the character on the first successful turn save. Changing character requires a fresh draft.
- [x] Reuse profile settings for user-selected text and image models. Let the author opt into automatic image requests. Support text-only play.

**Pass when** the author can start with one character and an Overview. Failed generation leaves the player editable. Regeneration, deletion of all turns and resume preserve the locked identity.

### 05 · Generate live turns and preserve request order

- [x] Freeze the starting instructions, schema, Book context, relevant lore and previous summaries. Append accepted JSON, new context and player actions in order. Never insert new discoveries into earlier messages.
- [x] Handle cancellation, invalid JSON and provider failures with a visible retry. Keep the previous version until a valid replacement is selected.
- [x] Check that successive ordinary requests keep the previous messages unchanged. Measure cached tokens when the provider reports them.

**Pass when** reading uses no additional text requests, and a new NPC can appear without changing the existing prompt prefix.

### 06 · Generate full-scene artwork in parallel

- [x] Default to speaker focus. Let narration retain the current shot. Resolve available character references, the previous image and location reference within the model’s input limits.
- [x] Keep the existing image visible while reading. Replace it only if the result still belongs to the active draft, turn version and shot.
- [x] Provide a fallback for the first image, slow requests and failures. Reopening a scene must never resubmit a paid job automatically.

**Pass when** a late illustration from a discarded turn cannot replace the current one. Reading continues if an image fails.

### 07 · Track changes and support revision

- [x] Track location, present characters and visual focus separately from lasting changes to Codex entries. Give dynamic NPCs and locations stable local IDs. Keep their first suitable reference images.
- [x] Attach discoveries and progressions to the originating turn. Keep them available immediately within the draft. Preserve the authored baseline.
- [x] Regenerate the whole current turn from its parent state with optional one-time direction. For the MVP, offer **Delete from here** with confirmation showing how many turns will be removed. Exclude discarded events, images and instructions from future requests.

**Pass when** regenerating the turn where John reveals his occupation lets Kate remain unaware. Deleting the waitress’s introduction removes her temporary discovery. A previously saved Codex draft remains editable.

## Milestone 3 · Carry consequences into the Book

### 08 · Finish scenes and manage long sessions

- [x] Provide **Finish scene**. Create a summary, consolidate progressions and prepare draft Codex entries for discovered lore. Save the result together, with source turn IDs. Keep the original turns available.
- [x] When an active scene approaches the selected model’s budget, compress older complete exchanges and retain recent turns, current state and unresolved facts. Reserve space for the next response. A long conversation can stay in the same scene.
- [x] Invalidate any summary that covers replaced or deleted turns. A failed consolidation must be retryable without duplicate changes.

**Pass when** a deliberately small context budget triggers compression without losing the player’s location, the cast or a promise made earlier.

### 09 · Make only the main draft count

- [x] Apply a completed main draft’s changes **after** its scene. Keep generated changes linked to their source draft, including changes concerning World characters. Leave shared World entries untouched.
- [x] On promotion, switch the selected outcome and refresh affected aggregate summaries. Preserve later completed scenes and offer an optional comparison in play controls.
- [x] Give later prose and playable scenes a consistent text representation. Use summaries for continuity and a readable transcript when full scene text is requested. Exclude raw JSON, internal instructions and image prompts.

**Pass when** Kate knows John’s secret in one draft and does not in another. Making either draft main changes the next scene’s AI context correctly, including when a prose draft becomes main.

### 10 · Protect existing Books and saved work

- [x] Verify old Books, prose editing, search, word counts and manuscript export. Export a finished playable main draft as a labeled transcript of dialogue and narration.
- [x] Round-trip drafts, turns, selected versions, checkpoints and retained art through Book backup and restore. Verify ID remapping, deletion and existing sync behavior. Block unsupported transfers with an explanation if fidelity cannot be guaranteed.
- [x] Run focused regression checks, then the full guarded test suite and build. Exercise the three-scene release test on both phone and desktop.

**Pass when** reopening a restored mixed Book preserves its active story without missing art, duplicate NPCs or repeated paid requests.

## Scope decisions to revisit after the first playtest

Start with free-text replies and Continue, speaker-focused artwork, complete JSON validation, manual scene completion and deletion from a chosen turn onward. Test the reading rhythm and frequency of image changes before adding camera settings or streamed partial responses.

**First follow-up**

Give Book Chat an action to adapt a completed playthrough into an editable manuscript alternative. Preserve the original and let the author review which story consequences carry over.

**Later work**

Defer Text Adventures, branching timelines across multiple scenes, autonomous simulation, voice, music, animation and a standalone scenario editor.
