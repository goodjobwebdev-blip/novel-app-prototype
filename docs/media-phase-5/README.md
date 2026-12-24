# Media presets and batch generation

[Writer’s guide](../IMAGE_GENERATION.md#create-alternatives) · [Phase 4 audit](../media-phase-4/README.md) · [Connected Book protection](../media-phase-4-1/README.md) · [Guarded checks](https://github.com/goodjobwebdev-blip/novel-app-prototype/pull/617/checks)

A writer can prepare a portrait once, change the subject, approve several alternatives and keep two without discarding the rest. The default is still one output. All new submission paths are confined to standalone Create. Chat approvals, area edits and private Visual Novel illustrations retain their own paths.

## Shipped for review

- [x] Twelve editable starting points, search, categories, favorites, recent choices and custom presets
- [x] Separate author text, optional enhancement, Codex names, reference choices, Book style and exact prompt preview
- [x] Explicit confirmation for two, four or eight outputs with total price when known and extra video consent
- [x] Transactional enqueue, shared reference snapshots, per-slot status, cancellation, recovery and retries
- [x] Grouped Activity, scoped Review, A/B comparison, multi-select, Undo, explicit Finish and Gallery links
- [x] Legacy reads, portable Book presets, independent ID remapping and connected metadata protection
- [x] Disposable browser exercises, screenshots, regression tests and production build
- [ ] Physical phones and live provider behavior remain unverified

## Create

| Prompt first | Choose a task | Set the subject |
| --- | --- | --- |
| <img src="create.jpg" width="220" alt="Prompt followed by preset and count"> | <img src="presets.jpg" width="220" alt="Searchable preset sheet with categories"> | <img src="fields.jpg" width="220" alt="Iona with lighting, composition and editable instructions"> |

| Adjust or remove | Save reusable defaults | Preview the request |
| --- | --- | --- |
| <img src="active.jpg" width="220" alt="Favorites and active preset actions"> | <img src="custom.jpg" width="220" alt="Save Ferry portraits in this Book"> | <img src="approved.jpg" width="220" alt="Final prompt with a Codex sheet and Book style"> |

**Ownership.** The application supplies the built-ins. An edited copy becomes a new custom definition. The existing IndexedDB media catalog stores definitions and favorite IDs by owner. Book presets and their stars travel with that Book. Built-in stars and device presets stay on this device. The last six IDs, selected preset snapshot, subject, optional inputs and count belong to the local draft. Editing or deleting a definition cannot rewrite that draft, an approved request or a saved result. No database reset or schema upgrade is needed.

**Privacy.** Save current setup projects the task, visible instructions, category, output, suggested ratio, optional lighting, composition or movement and reference policy into an editable form. It omits the prompt, subject, passage, enhancement history, selected pictures, credentials, count and provider profile. Check free text before saving. Text deliberately typed into those fields travels with the definition. A kept result retains its approved prompt and task snapshot in the Book, including any passage deliberately used to generate it.

**Composition.** The selected author wording, including any chosen passage or accepted enhancement, comes first. Next come the preset instructions and filled fields, then explicitly selected scene descriptions, then the active Book direction. The Support model receives the editable wording and enhancement inputs separately. Applying or adjusting a preset sends nothing. Reuse starts from the saved author-text boundary and the frozen preset inputs. Explicit pictures retain order, followed by any additional style stills. The same still ID is sent only once. A missing required reference blocks Generate.

**Precedence.** The writer’s framing override wins, followed by the request’s active art direction, a supported preset suggestion and model defaults. A missing model, incompatible reference count or unsatisfied Book framing requires a correction. Unavailable preset suggestions are skipped. The preview and submission use the same composed specification. Confirmation checks the current model, cost, destination and options again. The output count resets after enqueue and does not change other drafts.

## Execution and recovery

| Known price | Unknown video price | Partial failure |
| --- | --- | --- |
| <img src="confirm.jpg" width="220" alt="Four images at a total estimated 10 cents"> | <img src="video.jpg" width="220" alt="Extra approval for two videos with no cost estimate"> | <img src="issue.jpg" width="220" alt="Activity expanded to show three complete and one failed"> |

| Individual retry | Deleted reference | Native video controls |
| --- | --- | --- |
| <img src="failed.jpg" width="220" alt="Explanation of a potentially chargeable retry"> | <img src="deleted.jpg" width="220" alt="Deleted input blocks all submissions"> | <img src="play.jpg" width="220" alt="Video review with a separate decision strip"> |

Each approval gets a random ID. An IndexedDB transaction validates the Book and draft target, saved sources and approval, inserts all member records and assigns local request numbers. Slot IDs derive from the approval and position. A repeated callback returns the existing first slot. A write collision or storage failure rolls back the transaction. The button guard covers rapid taps. A new, deliberately confirmed request gets its own approval.

Each member carries the original count, one-based position, destination, optional scene target, preset snapshot, approved prompt, model and options. Individual status, ticket, error and result live on that job. Ordered source blobs are stored once in a Book-and-batch keyed meta row. Workers and source comparisons load them on demand. Clearing the last eligible slot or deciding the last result releases the shared row. Retryable and undecided members can still need it.

The existing browser lock and transactional claims allow at most three active jobs per provider. Workers read queued and running rows through the existing status index. A confirmed local batch does not guarantee every external request will succeed. Only a recorded ticket can resume polling automatically. An interrupted submission without a ticket requires an informed decision to submit again. The app cannot guarantee whether a provider charged before a connection failed. Cancelling queued work skips slots already claimed. Stopping local waiting can still incur charges. A late response cannot overwrite a stopped slot. No action retries successful siblings.

OpenAI, NanoGPT, Pruna and Leonardo retain their current adapters and capability limits. The app uses one independent request per slot. A known per-output price is multiplied by count. Missing estimates remain unavailable. Optional seeds are shown for supporting Leonardo contracts, the two seeded Pruna edit paths and Pruna video, and NanoGPT video models advertising seed support. A fixed starting seed advances per slot and wraps within the allowed range. Blank requests leave randomness to the provider. Returned seeds are recorded when available. Provider reproducibility, pricing and live endpoint behavior are unverified.

## Review and organize

| All or one batch | Overview | Choose alternatives |
| --- | --- | --- |
| <img src="review.jpg" width="220" alt="Pending groups with device-wide review"> | <img src="overview.jpg" width="220" alt="Two-column batch preview"> | <img src="picked.jpg" width="220" alt="Outputs two and four selected"> |

| Compare | Finish explicitly | Find saved alternatives |
| --- | --- | --- |
| <img src="compare.jpg" width="220" alt="A/B switch between selected outputs"> | <img src="finish.jpg" width="220" alt="Two kept, two postponed and an Undo control"> | <img src="gallery.jpg" width="220" alt="Same batch with two saved results, one favorite and one primary"> |

| Gallery actions | Scene destination |
| --- | --- |
| <img src="gallery-actions.jpg" width="220" alt="Compare, organize, reuse and save in Codex"> | <img src="scene.jpg" width="220" alt="Explicit link to a scene draft"> |

Review freezes ready identities from one Book and batch. Later results are available on reopening. Unselected items stay undecided. Finish rechecks job and result identity under the decision lock. The device-wide option remains available. Gallery uses a temporary batch filter and searches preset names. Only explicit derivations create version links. A favorite, collection, version cover, Codex slot and primary scene artwork remain distinct choices. The first kept image for an empty scene draft becomes primary. Further results stay linked without replacing it.

**Backups and sync.** Format 2 extends the Phase 4.1 marker with Book presets and saved batch information. An explicit current catalog can be empty. An older replacement that would lose supported local metadata pauses for recovery. No field-by-field merge occurs. Independent imports reassign Book, preset, collection, asset and batch IDs, retaining valid member positions and relationships. Gaps are normal when only some outputs are kept. Invalid or duplicate positions and mismatched job links are rejected. Local drafts, reference payloads, unreviewed output, active tickets and connection fingerprints stay local. Older jobs without batch fields still behave independently. Older clients themselves cannot enforce these safeguards.

## Verification

Disposable Chromium session, intercepted generation traffic, a fake Support model and local artwork. No personal Books, live cloud accounts or paid requests were used.

- From the manuscript of *The Lantern House*, selected Character portrait, a Codex character, a reference, lighting and composition. Inspected art direction and final text. Two taps 90 ms apart on confirmation produced four requests. Three started immediately, the last followed a completion. Compared outputs two and four, staged Keep selected, undid it, restaged and finished. The other two remained pending.
- Favorited one, placed both in Lantern portraits, saved Dusk to Iona’s character sheet slot, assigned scene artwork and reopened the saved pair for comparison. Requested a variation. Animated a preferred still with two video tickets. Reloaded while polling. Both videos finished with exactly two intercepted video POSTs. Played and sought the short WebM fixture in Review without triggering a decision.
- Selected the Dusk sheet and applied a fake enhancement. All four intercepted request prompts matched the preview exactly. Returned to writing while three were active and one was queued. Forced one failure, opened Review with two completed and one pending, then completed the last one. The selection held and reopening showed the third result.
- With two tabs open, eight outputs produced three active and five queued jobs. After one failure a fourth started. Cancelled the remaining four and retried only the failure. The group ended with four completed and four cancelled. Simulated insufficient space and a source deleted after opening confirmation both blocked the entire enqueue.
- Saved and favorited Ferry portraits, removed the active preset, searched for the saved one and selected Mira. Lighting and composition carried over. The final independent Book export and restore used a 669,569-byte archive including the two saved alternatives, Book presets, favorites, collection, art direction, scene link and Codex artwork. No pending work was submitted by restoring it.

### Timings

Headless Chromium in this workspace, medians of five reads using the application’s IndexedDB stores. These timings exclude network, decoding and painting. They are indicative desktop measurements.

| Operation | Fixture | Median |
| --- | --- | ---: |
| Read and order Gallery | 1,000 records sharing a 512-byte fixture as image and thumbnail | 94.1 ms |
| Search and collapse versions | Same rows, query “quay 1” | 0.4 ms |
| Read and sort job history | 1,039 local records | 79.9 ms |
| Group jobs by Book and batch | Same history | 0.8 ms |
| Read and filter preset shelf | 300 custom definitions | 2.5 ms |
| Read claim candidates by provider | Same history plus eight queued jobs | 66.1 ms |
| Read claim candidates by active status | Same queue | 1.7 ms |

One eight-slot enqueue with three padded PNG blobs took 94.1 ms. The shared source set contained 6,382,557 logical bytes. Zero member records contained inline sources. After cancellation and clearing, the shared row was absent. The worker lock was held for this storage measurement. Actual browser disk usage and peak phone memory vary.

### Layouts

![Create in both themes at portrait, tablet, desktop and landscape sizes](layouts.jpg)

| Viewport in CSS pixels | Prompt top | Submission bar top |
| --- | ---: | ---: |
| 320 × 568 | 152 | 419 |
| 360 × 740 | 152 | 591 |
| 390 × 844 | 152 | 695 |
| 430 × 932 | 152 | 783 |
| 768 × 1024 | 205 | 937 |
| 1280 × 800 | 209 | 713 |
| 844 × 390 | 195 | 311 |

No horizontal overflow in the Create scroller or submission bar at these sizes. Also checked long text with fonts enlarged by 25% at 320 px, the light and dark themes, and a simulated 385 px visual viewport while editing instructions. The black area represents space reserved for the keyboard. Browser Back dismissed nested sheets.

<img src="large-confirm.jpg" width="205" alt="Long confirmation with enlarged text and visible footer"> <img src="keyboard.jpg" width="205" alt="Reduced visual viewport and focused instructions">

### Automated checks

The focused local npm test requests stopped at the unavailable systemd user bus. All suite runs use the repository’s existing GitHub Actions workflow with the full guarded npm test command. [Phase 4.1](https://github.com/goodjobwebdev-blip/novel-app-prototype/actions/runs/51575742703) passed 1,954 tests. See [Phase 5 checks](https://github.com/goodjobwebdev-blip/novel-app-prototype/pull/617/checks) for the latest revision. The production TypeScript and Vite build passed locally with a large-chunk warning.

Regression files include media-phase-5, image-workspace-ui, media-review, book-sync-data-safety and scene-media. They cover composition boundaries, author precedence, invalid combinations, storage isolation, approval replay, atomic failure, shared references, seed sequences, provider tickets, interruption, cancellation, staged decisions, version independence, scene links and archive recovery.

### Manual phone checks still required

Use Safari on iOS and Chrome on Android, including installed mode where available. Record device, OS, browser and orientation. Use test fixtures only.

- [ ] #596 — Dismiss the keyboard and nested sheets with native Back. Check cutouts, home indicator, rotation, restored focus and manuscript scroll position.
- [ ] #599 — Pinch and pan a still, lift one finger, then test edge gestures. Play, seek and exit native fullscreen video without navigating.
- [ ] #603 — Try both edges, interrupted drags, two fingers and suspension mid-swipe. Verify no decision until a deliberate gesture and no permanent change before Finish.
- [ ] #608 — Move native selection handles between paragraphs, illustrate, then return to the same excerpt. Repeat after keyboard dismissal.
- [ ] Background and resume a mixed queue with and without tickets. Verify provider logs and storage warnings on a low-memory device. Test enlarged text, screen reader controls and one-handed reach.
