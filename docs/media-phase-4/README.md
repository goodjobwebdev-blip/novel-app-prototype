# Media on a phone · Phase 4

Baseline from main `e8e45f2` (merge of #614). I reviewed #595, #596–610, #612–614, the Media and Codex guides and the 45 captures under media-phase-1 through media-phase-3. The audit used disposable Books, a Library draft, two character sheets, a cover, a playable scene, a mixed Gallery, known style and scene links and intercepted provider responses.

## Confirmed on main

| Severity | How to reproduce | Evidence and impact |
| ---|---|---|
| High | In a configured Book, tap Generate twice 110 ms apart. | Two NanoGPT image POSTs with the same prompt and three references. Both completed in the simulated queue. The original automated double-click check only clicked twice in the same JavaScript turn. |
| High | Open a two-picture Book draft in two windows. Save a new prompt and remove one picture in B. Edit only the prompt in A and reload. | A showed two references but storage combined A’s words with B’s single reference. B’s prompt disappeared. Independent metadata and byte writes had no version check. |
| High | Load a scene-linked draft, open an unrelated still in the grid, choose More → Reuse prompt and settings, confirm replacement. | The prompt changed to “Iona on watch” and the old target “The lantern keeper” stayed attached. Keeping the new result could associate it with the wrong draft. |
| Medium | Open Create with two explicit stills, Book style and scene context. | Prompt starts at y=581. The pinned action starts at y=419 on 320 × 568 and y=591 on 360 × 740. A writer can submit without seeing the prompt, model or preview. |
| Medium | Open a Book Gallery on 320 × 568 or 844 × 390. | Four permanent rows above artwork. Only one complete row of tiles at 320, no complete row in landscape. A collection member, primary scene still and Codex cover look like standalone images. |
| Medium | Read large indexed Book Galleries. | Median of five warm reads at 2,000 lightweight records was 141.6 ms. Search and grouping took 1.5 ms. Dexie's filter runs per record before array conversion. |
| Medium | Expand Prompt, edit it and dismiss the dialog with Back. | The original field reappeared without the new text or a discard warning. |
| Medium | Swipe right in Review from x=18 to x=138. | Touch emulation staged Keep on a gesture that can also start system Back. The decision was reversible until Finish. |
| Low | Throw QuotaExceededError during imageJobs.add. | The error included raw “Full QuotaExceededError” text. No job was saved, but the message did not explain whether to retry. |
| Low | At 320 px increase the rendered fonts by 25%. | “Search media” clipped after “Search m”. Both the header and destination can elide the Book name. |

## What changed

**Protect the request and its owner.** The synchronous lock still covers the queue transaction. The button now stays disabled for 800 ms after a successful save, covering a second tap that lands *after* the commit. This is a local tap guard. Deliberate later generations remain independent. Quota errors identify the failed enqueue. A late state callback from an earlier Book visit cannot replace the current one. Reuse starts from recorded inputs and parks the displaced draft after confirmation. Only an explicit Storyboard action supplies a new scene destination.

**Keep competing drafts intact.** A visit compares a revision on the draft row inside the same IndexedDB transaction as metadata, references and parked drafts. A conflict pauses writes. Keep both reads the latest version, parks it and saves the local prompt with its own sources. A third writer still triggers a conflict. Gallery-only changes do not churn draft versions. No database upgrade, migration of existing blobs or change to the Book archive format was required.

**Make the next action clear.** With a full scene draft the prompt now starts at y=152 on all four portrait phones. Model, provider and output sit below it. Context, direction and ordered pictures remain editable on the same page. Final prompt stays next to Generate and reveals the full destination even when the summary is abbreviated. Closing an edited expanded field asks before discarding it. Review leaves the outer 24 px to system gestures.

**Show more artwork.** Gallery starts at y=223 instead of 281 on 320 × 568. Search, scope, type, Favorites, Select and view switching stay directly accessible. Collection filters, management and grouping share Gallery options. Active chips can be cleared directly. Selecting reveals individual versions. Tile descriptions include membership, favorite, origin, variation or version count, Codex and primary status when applicable. Primary in Book scope can refer to an alternate draft. Storyboard identifies the current main draft.

The changes keep the existing Editor and Chat text controls, Codex imagery, Settings sheets and theme tokens. The Visual Novel player retains its own gallery. There is no new navigation level, paid action or automatic generation on entry.

## Rendered evidence

Matching disposable data on main and this branch. Tap a capture to inspect the original size.

| Screen | Main | Updated |
| --- | --- | --- |
| Gallery · 320 × 568 | <img src="before-grid320.jpg" width="270" alt="Four toolbar rows above one complete row of artwork"> | <img src="after-grid320.jpg" width="270" alt="Three toolbar rows, favorite and collection marks and more artwork"> |
| Create · 320 × 568 | <img src="before-create320.jpg" width="270" alt="References and Generate fill the screen above an unseen prompt"> | <img src="after-create320.jpg" width="270" alt="Prompt, model and final review visible with Generate"> |
| Create · 390 × 844 | <img src="before-create390.jpg" width="270" alt="Context and pictures precede the prompt"> | <img src="after-create390.jpg" width="270" alt="Prompt above the model, context and pictures"> |

| Enlarged Gallery | Gallery options | Concurrent edit |
| --- | --- | --- |
| <img src="fixed-search.jpg" width="225" alt="Warm paper theme with 125 percent text"> | <img src="paper-options.jpg" width="225" alt="Phone sheet for filtering, managing and grouping"> | <img src="conflict.jpg" width="225" alt="Keep both appears above the editable local prompt"> |

| Three pictures in order | Passage workflow | Landscape |
| --- | --- | --- |
| <img src="destination.jpg" width="225" alt="Full destination, provider, ordered sources, cost and prompt"> | <img src="scene-preview.jpg" width="225" alt="Passage, chosen character description and style in an earlier audit build"> | <img src="after-grid844.jpg" width="380" alt="Landscape Gallery with a complete row of artwork"> |

## Connected walkthroughs

These are observations from Chromium touch emulation with disposable data. Profiles, Codex sheets, archive operations and some structural changes were prepared through the application's own services. Provider routes returned local fixtures. Automated coverage is listed separately below.

| Scenario | What was exercised and observed |
| --- | --- |
| A · First use | Opened the empty Library Gallery, followed setup and returned from Settings. Installed a simulated favorite and approved a text-to-image job. Review → Keep → Gallery worked. A second fast tap originally duplicated the request. The same 110 ms pair produced one POST after the fix. |
| B · Character | Chose Iona’s Dusk sheet, edited an enhanced suggestion, applied, undid and restored from History. Generated a portrait, named it, marked it as a favorite and organized Pilots. Made a variation, compared A/B, changed the group cover and confirmed a separate Codex cover replacement. Checked the resulting caption, type and Favorites filters and multi-selection. A zoomed swipe stayed on the current image. Opened Edit area and backed out. |
| C · Passage | Selected “Iona lifted her lantern. A red sail appeared in the mist.” Added an approved character description, a character sheet and Book style. The intercepted prompt matched the preview. Keep returned to the same selection and 819 px scroll. In the separate three-picture case the two explicit inputs preceded the style still, with matching bytes. Unrelated Gallery reuse previously carried over the old scene. |
| D · Video | Animate required approval to replace sources. A style still exceeded the one-frame limit. Skip this time left the starting frame and allowed a five-second 720p 16∶9 request. Reloaded during processing and resumed with the saved ticket without a new POST. Played, sought, paused, compared the frame and kept the clip. |
| E · Storyboard | Changed primary and unlinked without deleting the still. Opened the manuscript and returned to the same row. Linked a still twice, reordered scenes and promoted Fog at dawn through manuscript services. The board showed 2 of 12 with artwork and separated current and alternate links. |
| F · Recovery | Encoded a 9,285,418-byte Book, decoded it and wrote an independent copy. Checked 89 kept generated assets, a Codex cover, two slot references, five scene links including three primaries, two collection members, two derivatives and one style reference against remapped identities. No device draft came along. Also read data without the optional catalog. |
| G · Interruption | Reproduced the two-window lost update and verified separate prompt and source sets after Keep both. Failed a draft write, retried and failed a queue insert with zero submissions. Intercepted a provider failure and approved one new retry. Staged decisions, undid, left and resumed a mixed batch. Finish kept one, deferred one and discarded one. An edge swipe no longer staged a decision. |

Also checked Library, Book, Codex, Chat, Settings and Visual Novel setup navigation. Chat retained unsent text. Modal background controls were inert in the checked flow. Returning from tile 43 restored focus and scroll at 4,483 px with 80 items loaded, including after switching tabs.

## Performance

Headless Chromium, disposable indexed scopes, one warm-up then the median of five reads per size. Each record shared a 512-byte fixture Blob as image and thumbnail, with five records per version family. Timed listGalleryImages separately from matching “quay 1”, grouping and collapsing. No video playback, pixel decoding or painting in these timings.

| Records | Main read (ms) | Updated read (ms) | Main search + grouping (ms) | Updated search + grouping (ms) |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 9.6 | 5.6 | 0.2 | 0.1 |
| 500 | 37.2 | 27.6 | 0.4 | 0.4 |
| 1,000 | 78.4 | 51.5 | 0.7 | 0.8 |
| 2,000 | 141.6 | 129.3 | 1.5 | 1.5 |

The query now reads the two indexed ranges concurrently and uses a bulk read followed by a strict kept check. Search cost did not justify virtualization or a new search index. The grid still adds 40 items per page. These are sample timings, not phone latency guarantees. Reading a scope still materializes its records including Blob handles and pending rows. An older item without a thumbnail can still require the original. Profile real devices and large video libraries before considering a separate thumbnail index.

## Acceptance review

“Fully satisfied” applies to the implementation with supported data and simulated providers. “Partially satisfied” flags a remaining verification or product gap. No issue is wholly outstanding. These assessments do not close issues.

| Issue | Status | Evidence and limits |
| --- | --- | --- |
| #596 · Workspace | Partially satisfied | Gallery entry, direct creation, empty Review, modal Back, settings return, focus and responsive tabs worked. Verify OS keyboard dismissal, rotation and home indicator in the field. |
| #597 · Drafts | Fully satisfied | Per-owner storage, legacy recovery, profile revalidation, failed writes, deletion guards and cross-window conflict handling. Keep both or retry before closing a tab with unsaved edits. |
| #598 · Gallery | Fully satisfied | Combined filters, distinct states, 40-item pages, thumbnails, poster-only clips, original actions and second-page restoration. Scope read still grows with library size. |
| #599 · Viewer | Partially satisfied | Filtered navigation, keyboard, zoom isolation, area editing, sheets and removal recovery covered. Native pinch, system Back and video scrub arbitration need phone verification. |
| #600 · Create | Fully satisfied | Four task paths in provider and UI fixtures. Input limits block submission, model and output remain editable. Preview, destination, estimated or unavailable cost and approval stay visible. |
| #601 · Source shortcuts | Fully satisfied | Separate Add, variation, Animate and reuse paths. Replacement is explicit. Restoring settings identifies missing inputs, parks existing work and does not inherit a stale scene. |
| #602 · Activity | Fully satisfied | Recent items, queue history, out-of-order results, retry warnings, saved-ticket recovery and durable jobs covered. The app must remain open to process work. |
| #603 · Review | Partially satisfied | Staging, A/B, Undo, Later, exit, retry, concurrent changes and explicit Finish covered. Recheck multi-touch and player gestures on hardware. |
| #604 · Prompt tools | Fully satisfied | Explicit text-only enhancement, editable comparison, Apply, cancel, undo, bounded history, stale responses, dictation guards and expanded dismissal covered. Apply before reloading. |
| #605 · Collections | Fully satisfied | Names, favorites, multi-selection, independent membership, filters, replacement handling, old archives and scoped ID remapping covered. |
| #606 · Versions | Fully satisfied | Explicit lineage, independent references, cover, compare, separate Videos, parent removal and copy boundaries covered. |
| #607 · Codex inputs | Fully satisfied | Visible entries, default and alternate stills, ordering, provider limits, stale-source checks, queue snapshots and separate illustration choices covered. |
| #608 · Passage | Partially satisfied | Editable excerpt, opt-in context, accurate request and exact selection return observed. Changed or missing targets have automated coverage. Confirm native selection handles across paragraphs. |
| #609 · Art direction | Fully satisfied | Scoped preferences, one-off controls, style order, deduplication, unsupported ratios, missing stills and archive restoration covered. |
| #610 · Storyboard | Fully satisfied | Ordered scenes, gaps, primary, shared still, alternate draft, jump and return, independent restore and player privacy covered. |

## Validation and release risks

- **Browser.** Inspected Grid and Create at 320 × 568, 360 × 740, 390 × 844, 430 × 932, 768 × 1024, 1280 × 800 and 844 × 390. Used dark and warm paper themes, 125% rendered text, a long prompt, simulated 350 px visual viewport, touch input, keyboard navigation, focus return and accessible names. The reduced viewport hid tabs and kept the prompt above the pinned controls. This does not simulate keyboard software, a physical notch or a screen reader.
- **Automated.** The focused npm test request for image-workspace-ui, media-phase-2, media-storyboard and scene-media stopped at the unavailable local systemd user bus. No guard was bypassed. The repository’s Guarded frontend tests workflow runs the whole suite, including those files. [First run](https://github.com/goodjobwebdev-blip/novel-app-prototype/actions/runs/51567146977) passed 1,948 of 1,949. The Visual Novel profile test read illustrationReferences before it was available. It now waits for the save status and retains the original field assertions. See [PR checks](https://github.com/goodjobwebdev-blip/novel-app-prototype/pull/615/checks) for the final revision.
- **Regressions.** Extended image-workspace-ui and media-review for cross-tab writes, late callbacks, isolated reuse, repeat taps after commit, quota messages, expanded dismissal, grouping with selection and system-edge gestures. Existing media-phase-2, scene-media, media-storyboard, media-prompt, image-generation, workspace-passage-navigation and Visual Novel suites cover the underlying service contracts.
- **Build.** npm run build passed locally, including TypeScript. Vite still warns about mixed static and dynamic imports and large chunks.
- **Network.** GitHub hosted the branch and checks. All generation and enhancement traffic was simulated. No live sync account, paid API, credentials, personal books or destructive resets were used.
- **Durability.** An unapplied expanded edit, a failed write or a conflict is still in memory. Apply, retry or Keep both before closing. A conflict check covers participating writers. Old clients cannot enforce it. Connected replacement with an older archive lacking optional metadata can clear Book organization, direction and links. Keep a current backup and avoid editing the same synced Book on mixed versions. A future sync change should warn before a metadata downgrade.
- **Privacy.** Reviewed the private player queue, kept-only Gallery query, explicit copy path and archive boundaries. Private jobs are excluded from shared Review. Existing tests exercise missing, foreign, stale and private references. No new player export path was added.
- **Follow-up.** Repeat on memory-constrained phones with a long queue, a large manuscript and real poster sizes. Record decode time and peak memory separately from database read time. Add a focused input to the guarded workflow if maintainers want targeted remote runs.

## Physical phone checklist

Run on both iOS Safari and Android Chrome using disposable Books and an intercepted provider. Record device, OS, browser, text size, orientation and any failed step.

- [ ] Open from Library, Editor, Chat and Codex. Check scope, one-handed reach, tab labels, home indicator and cutout. Rotate with a sheet open.
- [ ] Enlarge text and enable VoiceOver or TalkBack. Check tile descriptions, selected filters, sheet focus, keyboard order, errors and return to the launching control.
- [ ] Open the keyboard in Search, Prompt, expanded Prompt and enhancement. Try Back, swipe Back and keyboard dismissal. Confirm the top layer closes first and background controls stay inert.
- [ ] Open page two, pinch and pan, use the screen edges, scrub a clip, edit a still, open settings and return. Confirm the original item and scroll position. Repeat with a Storyboard row.
- [ ] Select across paragraphs using native handles. Include one description and a style still. Inspect Final prompt, tap Generate twice rapidly, verify one intercepted request, Keep and compare the selection and scroll on return.
- [ ] Change the main draft while a result is pending. Switch Books, lock the phone and resume. Verify the destination. Repeat with a saved video ticket and check there is no second POST.
- [ ] Stage, undo and defer Review decisions with both taps and swipes. Cancel Finish. Confirm the kept Gallery and private player are unchanged. Then finish intentionally.
- [ ] Edit the same Book in two tabs, resolve with Keep both, reopen each draft and check pictures. Try a simulated storage failure and retry. Import a disposable backup as a new Book and inspect its links and collection membership.
