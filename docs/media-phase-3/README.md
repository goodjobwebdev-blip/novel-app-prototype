# Illustrating a Book

[Media roadmap #595](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/595) · [Media guide](../IMAGE_GENERATION.md) · [Codex and backups](../CODEX_ILLUSTRATIONS.md)

The examples use a disposable Book, *The Last Ferry*. Mira raises a lantern on the quay and Ren signals from the other side of the water. The writer wants a cooler palette for this moment and the usual copper light for the rest of the Book.

## [Set the visual style · #609](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/609)

In the Book's Create tab, tap **Art direction**. Save the default look with **Edit for this Book**. For this scene, use **Adjust this request** to change the lighting. **Skip this time** omits the style, framing preference and style pictures. Either choice resets when the request queues successfully.

| Book defaults | One generation | Combined request |
| --- | --- | --- |
| <img src="book-style.jpg" width="216" alt="Book style editor with a landscape ratio and a sunset still"> | <img src="override.jpg" width="216" alt="Adjusting the palette with Apply once"> | <img src="final-prompt.jpg" width="216" alt="Provider, model, ordered inputs, combined wording and cost estimate"> |

## [Illustrate a passage · #608](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/608)

Select the two paragraphs and tap **Illustrate selection**. The first draft uses the selected prose locally. Open **Scene context** to inspect the passage and suggested details. Choose descriptions and artwork separately. Prior work stays under **Other drafts** in the Book.

| Select across paragraphs | Edit the draft | Inspect suggestions |
| --- | --- | --- |
| <img src="selection.jpg" width="216" alt="Illustrate selection beside Rewrite and Ask Chat"> | <img src="illustrate.jpg" width="216" alt="Create with editable text, scene, draft and Book style"> | <img src="context.jpg" width="216" alt="Original excerpt and unchecked location and object descriptions"> |

| Choose Mira's sheet | Order the inputs | Review enhanced text |
| --- | --- | --- |
| <img src="codex.jpg" width="216" alt="Character sheet selected in the Codex picker"> | <img src="references.jpg" width="216" alt="Character and environment references with the style still last"> | <img src="enhance.jpg" width="216" alt="Editable suggestion before applying it"> |

**Enhance** is optional. Review **Final prompt** before tapping **Generate**. **Keep** saves the image and links it to this scene draft. Leaving Media restores the original position. When a concurrent edit moves the words, the editor explains the change and leaves the selection empty.

| Review the result | Passage changed | 320px with larger text |
| --- | --- | --- |
| <img src="review.jpg" width="216" alt="Review with Keep, Discard and Decide later"> | <img src="changed.jpg" width="216" alt="Original scene after a concurrent revision with a warning and no selection"> | <img src="narrow.jpg" width="190" alt="Create in the light theme with a horizontally scrollable reference strip"> |

## [See the story in order · #610](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/610)

Open **Gallery → Storyboard**. The chapter list follows Outline. **Missing art** counts only main manuscript drafts. Select a row to open the existing viewer, link a still or video, change the primary, or create artwork for the selected draft.

| Storyboard | Missing art | Manage the main draft |
| --- | --- | --- |
| <img src="storyboard.jpg" width="216" alt="Chapter headings, illustrated scenes, video poster and gaps"> | <img src="gaps.jpg" width="216" alt="Three scenes missing main draft artwork"> | <img src="manage.jpg" width="216" alt="Two linked images with primary and unlink controls"> |

| Alternate draft | Video poster | After unlinking |
| --- | --- | --- |
| <img src="alternative.jpg" width="216" alt="Low tide alternate draft with its own illustration"> | <img src="video.jpg" width="216" alt="A Gallery video linked to Salt on the stairs"> | <img src="unlink.jpg" width="216" alt="An empty scene confirms that the Gallery original remains"> |

| Check a variation | Visit the scene | Resume browsing |
| --- | --- | --- |
| <img src="compare.jpg" width="216" alt="Phone version comparison with A and B controls"> | <img src="manuscript.jpg" width="216" alt="Return to storyboard above the Open water manuscript"> | <img src="resume.jpg" width="216" alt="Storyboard scrolled back to the focused Open water row"> |

On larger screens, [Create shows recent results alongside the draft](wide.jpg) and [Compare shows both versions together](compare-wide.jpg).

## Data and privacy

- The editor captures the selection direction, offsets and scroll before focus changes. The local draft holds the editable prompt plus a bookmark with offsets and a text fingerprint. The return action checks the original Book, scene and draft. A similar phrase elsewhere never becomes the destination.
- Suggestions use the scene plan, Codex matches and timeline context. Selected descriptions have a fingerprint so changed wording needs approval. The optional Support model sees the editable wording, guidance and task information. Pictures, selected descriptions and Book style are combined separately for media generation.
- The final request orders explicit inputs before style stills and removes duplicate style IDs. Explicit framing takes precedence. The preview and queue use the same composition. Stored lengths and counts identify the base prompt and explicit sources on reuse. A saved provider prompt may contain the words the writer approved.
- Book catalog links contain scene, draft and saved asset IDs plus an optional primary flag. A link never copies the image or video. Keep validates the destination in the same transaction. If a target has disappeared, the kept result remains available in Gallery. Unlink and scene deletion preserve the asset.
- Backups and connected sync use the existing optional catalog. Independent copies remap scene and media IDs. Draft IDs stay local to each scene. A missing style source becomes a count requiring attention. Active drafts, bookmarks, parked work, credentials and queued requests stay local. The Visual Novel archive retains its own shot ownership and reveal rules.

## Verification notes

Chromium with touch emulation used two Books sharing one image profile. The main fixture had two chapters, ten manuscript scenes, a manuscript alternative, two character sheets, an environment reference, Gallery stills and a short video. A private playthrough contained an unrevealed shot. Artwork used local fixture material. The Support model was simulated and its suggestion was edited before approval. Image requests were intercepted locally. No paid generation ran.

- Cancelling and returning after Keep both restored the backward selection from 266 to 157 and the 200px scroll offset. A changed opening produced the warning above. The parked lighthouse prompt was recovered separately.
- The first submitted prompt matched the preview with the character sheet, environment and style still in that order. The override applied once. A variation used the Book style, skipping omitted it, and the next request restored it. The second Book retained no style.
- The writer compared versions, changed the primary, linked a video and filtered gaps. Linking and unlinking another copy of a reference changed the relationship count from eight to nine to eight. The Gallery held eight items throughout. Reordering updated the rows. Changing the main draft kept each version's own artwork. Removing a scene reduced the main count to nine without removing its saved media.
- An independent archive restore retained eight valid links, eight public items and a remapped style still. The private shot stayed unrevealed and outside Gallery. Restoring again after deleting a style still retained the style text and ratio with one missing image.
- Inspected Create, the final prompt and Storyboard at 320, 360, 390, 430, 768 and 1280px, plus 844 × 390 landscape. Also inspected the light and dark themes, 125% root text size and a simulated reduced visual viewport. The screenshots are browser simulations. Native selection handles, hardware Back, safe areas and keyboard resizing still need physical iOS and Android checks.

Run frontend tests through the guarded commands in [AGENTS.md](../../AGENTS.md). Regression coverage includes scene links, Book archive round trips and connected replacement, storyboard ordering, request composition and editor navigation.
