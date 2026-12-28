# Visual Novel release playtest

[MVP checklist](VISUAL_NOVEL_MVP.md) · [Delivery plan](VISUAL_NOVEL_ARCHITECTURE.md#6-delivery-plan-and-verification) · [Issue #534](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/534) · [PR #548 and CI results](https://github.com/goodjobwebdev-blip/novel-app-prototype/pull/548)

**Release question.** Can the author switch between two meetings with identical summaries and get the correct facts in scene 3? Both meetings end with “John and Kate met for coffee at the station.” Only one gives Kate knowledge of John’s job and introduces Emily.

## Prepare a disposable Book

1. Use a fresh browser profile with no provider credentials or sync connection. Run `npm install --no-package-lock` and `npm run dev`. Open the printed app URL ending in `/novel-app-prototype/`. Wait for the Library.
2. In the browser console, create one sample Book using the [development fixture](../scripts/vn-playtest.mjs). The fixture supplies model replies to the live turn and finish services and saves two small private PNGs. It does not configure providers or connect to a server.

   ```js
   await (await import('./scripts/vn-playtest.mjs')).createPlaytestBook()
   location.reload()
   ```

3. Open **Station playtest**. Watch Network for external requests throughout. Use 390 × 844 with touch emulation and 1366 × 900 with a mouse. Use a second, empty profile for the desktop import. The exported backup works on the production build as well.
4. Leave **Illustrate new turns automatically** off. The saved playthroughs say **Live AI** because they passed through the normal turn parser. Use **Scripted demo** for new turns. Demo endings stay private.

## Walk through the Book on both layouts

- [ ] **Outline** shows one chapter and three scenes. Open **Scene 1** and read “John arrived on the morning train.” Check the Book Overview and first-person default. The **Café** scene overrides the POV to third person limited.
- [ ] Open **Café → Original**. John is locked as player. History includes his detective reply and Emily’s question. Tap **Playing as John** and expand **Scene summary** and check for one discovery and two progressions. Open **Quiet** as Kate. It has the same summary and zero discoveries or progressions. Opening it alone leaves Original main.
- [ ] From **Platform**, open **Scene drafts → Night watch**. Emily is locked. Stop on “The porter waved.” at line 3 of 4. History includes the promise to return the ticket. There is no reply action, future line, discarded departure or illustration yet. Reload the page and reopen the same Book. Check the same line and History.
- [ ] **Before advancing on the phone**, use **Book workspace → Book → Export book backup**. In the empty desktop Library, use **Import book backup**. Open the imported Book and select **Platform → Night watch**. Check line 3 again. Press **Next** on both layouts. The private test image appears with “The ticket changed hands.” The four actions should be visible. Check **Images → Gallery** and the generation queue. Neither should contain the private shots. With no model configured, **Continue** should report the missing model and send nothing.
- [ ] Return to **Platform → Original** and edit the prose. Switch away and back. Check the saved text. For each row below, use **Scene drafts → Make main** in Café, then return to Platform. Open **Casting → Play as**, search the Codex for Emily, and open **Chat → Character** with Platform selected. Cancel without starting a chat. The saved Emily article is available at every cutoff. The fact about the badge only applies after Café when Original is main.
- [ ] In **Night watch**, check History and open **Play controls → View changes** after switching the earlier ending. There should be no review banner. In **Book → Export manuscript**, check the middle section. Only the main draft belongs between the two prose scenes. Exclude private versions, model instructions and shot directions.
- [ ] With **Original** as the Café main draft, edit Kate’s Codex description and the Book overview. Confirm that Café still shows its word count in the Outline, its text in the manuscript and its consequences in Platform. No acknowledgement should be necessary.
- [ ] After restoring Original, open **Casting** and choose John in **Scripted demo**. Generate, advance twice and reload on line 3. Finish reading and respond with “I work as a detective.” Read to the end and regenerate with a one-time direction. The whistle replaces the answer. In History, delete from turn 2 after checking the count. The first turn remains and John stays locked. Return to the manuscript.

| Café main | Published text | Platform prose context | Emily in Play as, Codex and Character Chat | Night watch |
| --- | --- | --- | --- | --- |
| Original | Detective reply and two coffees | Kate knows his job. Emily saw the badge. | Once in each | Readable as Emily |
| Quiet | Talk about trains | Neither fact | Once in each | Optional comparison, same History |
| Letter | A letter replaces the meeting | Neither fact | Once in each | Optional comparison, same History |
| Original again | Original transcript | Each fact once | Once in each | Same player and position |

## Compact player and discoveries

Use a fresh disposable Book for this check. In the development console run the following and open **Discovery review → Platform → Last train**.

```js
const fixture = await import('./scripts/vn-playtest.mjs')
const bookId = await fixture.createPlaytestBook('Discovery review')
await fixture.addDiscoveryDraft(bookId)
location.reload()
```

1. On the first line the header shows **Playing as John** without a discovery count. Choose **Next** and check for two discoveries. All four turn actions should fit below the line.
2. Tap **Playing as John → Discoveries**. Change Ada’s name to Ada Lee and give her a red velvet cap. Apply changes. The speaker label updates. Clear **Save on finish** for Platform 9 and choose **Save now** for Ada Lee.
3. Under **Profiles & prompts**, edit the turn prompt to include `{{player}}`. Save it and reload. The prompt, current line and unchecked place should survive. **Open Codex** opens the draft with the corrected name and appearance. **Return to Visual Novel** returns to the same line.
4. To check a pre-upgrade Book use `fixture.createPlaytestBook('Legacy station', { legacy: true })`. Only this fixture should show Emily as a read-only discovery that follows the Café ending.

**Observed in Chromium, 19 December 2026.** The scene began 102 CSS pixels from the top at both 360 × 800 and 1366 × 900. On the phone the player occupied 686 pixels vertically. The two discoveries appeared on the second line. Saving the character, clearing the place, reloading and returning from the editable Codex article retained the current line. The offline provider completed the scene. The Codex contained one Ada Lee and no Platform 9. Deleting the introducing turn left Ada Lee in the Codex. External requests were blocked.

**Backup check.** In a second Book we selected the offline Visual Novel model profile, cleared Ada’s checkbox, renamed the location West Platform and finished with its checkbox selected. After exporting from desktop and importing into a fresh 390 × 844 browser context, the location was marked as saved to the Codex and Ada stayed in the scene. The selected model, custom turn prompt and first-shot setting survived the transfer. No image jobs were created.

## Mobile reading

Use a disposable Book and intercept provider calls. Check 360 × 640, 390 × 844 and desktop in Chromium.

1. With square as the default in **Images**, edit the **Visual Novel** profile. Set **Illustration aspect ratio** to an enabled portrait ratio. Confirm that the next image request uses the displayed dimensions. Disable the matching size and check that the player explains how to restore illustrations before another request can be sent.
2. In **UI → Typography → Visual Novel**, try a different font, size, weight and line height. Save and compare the preview with the passage and History. Check that the editor and reply controls keep their own fonts.
3. Advance from a short line to a long line with the same illustration. Scroll and use **More**. Compare the image bounds and crop at each step. Try keyboard navigation and text selection.
4. Reload, then export the Book and import it in a fresh browser session. Check the reading position, illustration, typography and ratio. No new generation should start. Reset Visual Novel typography to check automatic sizing.
5. Scroll partway through an illustrated turn. Tap the eye, tap the picture, then tap the eye again. Check the same line and scroll offset. Repeat with an unsent reply. Use **Enter** and **Escape** with the eye focused on desktop. Check that the icon disappears if the image fails.

### Observations · 19 December 2026

The eye hid the text, controls and shading. At 320 × 568 and 360 × 640 the reader kept the exact scroll offset. Tapping the picture left the line unchanged. An unsent reply survived toggling on phone and desktop. At 390 × 844 a simulated image error restored the text automatically. No extra requests were sent.

On the phone, **2:3** sent a single 1024 × 1536 image request to the local stub. The Images profile retained its 1024 × 1024 default. Disabling the matching size displayed **Art paused**, kept the current picture and sent no further request.

At 360 × 640 the picture stayed in the same 526 px high frame as the reader scrolled 386 px with **More**. At 390 × 844 it stayed fixed during manual scrolling. Reload preserved line 2 of 3, its illustration and the selected Literata style at 25 px. History used the same font. Reset restored automatic sizing.

A fresh 1366 × 900 session imported the phone backup with the same line, image, ratio and font and zero queued jobs. At 1024 × 535, **ArrowRight** scrolled the text 183 px while the picture stayed in place. Double-clicking selected a word without advancing. **Next** revealed the final line and reply controls.

## Scene gallery

1. In a disposable live draft, request shots on the first and third lines. Intercept the provider calls. Open **Scene gallery** before reading the third line. Only the first picture should appear.
2. Save the first picture to the Book’s Gallery. Open **Regenerate image**, add a direction and cancel. Confirm no request. Try again and approve. Fail one request and confirm the original stays. Return a different color on the next attempt.
3. Save the replacement, finish reading the turn, then switch between thumbnails. Check the reading position on close. Reopen after reload.
4. Export the Book and restore in a fresh session. Check the saved indicators, images and absence of new jobs. Delete the illustrated turn in the restored copy. Open **Images → Gallery** to check that both saved copies remain.

**Observed in Chromium.** The 360 × 640 layout showed only line 1 until line 3 was reached. The original survived an error, and a successful replacement updated the player without another story request. The gallery fit at 320 × 568. A backup from 390 × 844 opened on desktop at 1366 × 900 with two full-resolution Gallery copies, the private scene pictures and zero queued jobs. Deleting the turn removed its private images and left both 1024 × 1536 copies in Gallery. Provider responses were simulated.

## Full-screen illustration viewer

Open the large preview in [Scene gallery](vn-viewer/gallery-320.png) or a thumbnail in [History](vn-viewer/history-320.png). The arrows browse revealed pictures in reading order. At 100% the whole picture fits. Pinch or press **+** and **−** to zoom, then drag or use the arrow keys to pan. **Reset** or **0** returns to fit. **Escape** closes just the viewer.

| Chromium 158 | Whole picture | Generation details |
| --- | --- | --- |
| 320 × 640 | [Portrait](vn-viewer/viewer-320.png) · [Pinch and pan](vn-viewer/pan-320.png) | [Scroll below the artwork](vn-viewer/details-320.png) |
| 390 × 844 | [Portrait](vn-viewer/viewer-390.png) | [Landscape](vn-viewer/details-390.png) |
| 1366 × 900 | [Landscape](vn-viewer/viewer-desktop.png) | [Side panel](vn-viewer/details-desktop.png) |

### Walkthrough on 28 December 2026

I restored a backup of a disposable Book with two drafts, simulated turns, nine private PNGs and zero local image jobs. I used Chromium phone emulation and a desktop viewport. The lighthouse pictures are simulated fixtures. No physical phone or live provider was involved.

- At turn 2, line 1, only four of the nine pictures were available. Repeated Right presses stopped there. The two later lines and three pictures from the alternate draft stayed hidden. Opening, browsing, inspecting and closing produced zero network requests, zero jobs and zero Book Gallery copies.
- At 320 × 640, two touch points zoomed the portrait to 196%. Dragging panned it and Reset restored the full 832 × 1216 frame. After browsing, Gallery returned to the selected turn 1, line 2 preview at the same 60 px scroll offset.
- After reading to line 3, I typed “Leave the lantern on.” and opened History. Closing the viewer restored the thumbnail focus and both scroll positions, 412 px in History and 11 px in the reader. The reply and reading position survived. Repeated keyboard navigation also worked after focusing the artwork.
- Details showed the saved OpenAI prompt and provider revision, or the NovelAI prompt, character and negative prompts, seed and sampling settings. Downloaded portrait and landscape PNGs matched the saved originals byte for byte.
- In a second tab I replaced the open landscape with a portrait under the same asset ID and a newer timestamp. Zoom reset, the details changed and the download matched the new 832 × 1216 original. Deleting that binding and picture dismissed the viewer and focused **Close history**. The reader kept its unsent reply.
- In the production preview I opened a finished scene at 320 × 640. Both dialogs offered all six pictures from the active draft. A 3,200-character prompt wrapped without horizontal overflow. After I scrolled to the end and changed pictures, the new details started at the top.

## Illustration versions

**Decision for #572 and #642.** Keep the active picture and the one it displaced. Two versions let a writer undo a replacement after comparing the originals. Each successful generation moves Current to Previous and removes the older private picture. To keep a favorite longer, make it current and choose **Save to Gallery**. Switching back restores its saved indicator. A held picture on another line never counts as a previous version for this line.

| Chromium 158, simulated providers | Current · NovelAI | Previous · OpenAI |
| --- | --- | --- |
| Phone | [390 × 844](vn-viewer/versions-current-390.png) | [320 × 568](vn-viewer/versions-previous-320.png) |
| Desktop with details | [1366 × 900](vn-viewer/versions-current-desktop.png) | [1366 × 900](vn-viewer/versions-previous-desktop.png) |

1. In a disposable live scene, generate an OpenAI sunset, save a Gallery copy, then use **Illustrate this moment** for a NovelAI night view of the same harbor. The viewer offered comparison only after the second delivery.
2. Type an unsent reply and open History. Open Scene gallery in a second tab. Compare by touch or with the arrow keys on the selector. The prompts and dimensions followed the inspected picture. Both downloads matched the original PNGs byte for byte.
3. Choose **Use this version** on the sunset. The reader, History thumbnail, Gallery preview and second viewer all showed the sunset. The unsent reply and reading position stayed intact. The only provider traffic was the two approved generation POSTs and a NovelAI subscription check.
4. Reload, then export and import into a fresh browser profile. Both private pictures, the active choice and a single independent Gallery copy survived with zero device jobs. The screenshots use emulated viewports and simulated PNGs. No physical phone or paid provider was used.

**Storage impact.** With the same saved Gallery copy, the Book backup grew from 1,029,121 to 1,345,519 bytes. The extra 316,398 bytes comprised a 311,981-byte PNG, a 3,720-byte thumbnail and 697 bytes of metadata. Actual growth depends on the displaced image. A line adds at most one private original and thumbnail. The queue checks browser storage before submission. The 20 MiB limit per still or thumbnail, 20,000 Gallery records, 64 MiB manifest and 2 GB archive limits still apply. A write failure rolls back the rotation.

## Automated checks

Follow [AGENTS.md](../AGENTS.md). Run each command to completion in a supported environment. The full suite uses the same guard as the focused checks.

```sh
npm test -- tests/vn-*.test.mjs
npm test
npm run build
```

| Topics | Reproducible evidence |
| --- | --- |
| 01–04 | [Workspace](../tests/vn-workspace.test.mjs), [player](../tests/vn-player.test.mjs) and [setup](../tests/vn-setup.test.mjs) cover real controls, draft isolation, cursor recovery, the lock and missing setup. |
| 05–07 | [Live turns](../tests/vn-live-play.test.mjs), [provider](../tests/vn-provider.test.mjs), [shots](../tests/vn-shots.test.mjs) and [queue](../tests/vn-media-queue.test.mjs) cover exact prefixes, cache reports, malformed JSON, cancellation, delayed and failed images, retries and late results after regeneration. |
| 08–09 | [Finishing](../tests/vn-finish-play.test.mjs), [memory](../tests/vn-memory.test.mjs), [continuity](../tests/vn-continuity.test.mjs) and [release](../tests/vn-release.test.mjs) check the actual prose context, Character Chat and private later history. Repeat the matrix on the source, an independently remapped copy and a connected replacement. Compare the next compressed request and delete a two-turn suffix. |
| 10 | [Round-trip](../tests/vn-archive-roundtrip.test.mjs) checks stale endings, a detached World and rollback. [Sync](../tests/vn-archive-sync.test.mjs) races a local reveal against a pull, checks the separate recovery copy and preserves a running illustration until retry. [Reader](../tests/vn-reader.test.mjs) restores a v4 manuscript, follows remapped profiles, edits and exports the copy. [Discovery](../tests/vn-discovery.test.mjs) checks search and word counts. |

## Results on 19 December 2026

The original release and #550 observations below used the older read-only discoveries. For new playthroughs follow the [compact player checks](#compact-player-and-discoveries) above.

Chromium 158 on [98ea23c](https://github.com/goodjobwebdev-blip/novel-app-prototype/commit/98ea23ce8e3899d376f8cae3717acf3f8c6dd9cb), with a phone backup created using the same sample data on [3977469](https://github.com/goodjobwebdev-blip/novel-app-prototype/commit/3977469423ece5a01acaeaf443f6827ed6504c17). The [focused CI step](https://github.com/goodjobwebdev-blip/novel-app-prototype/actions/runs/50483938876/job/155771795680) passed and the production build succeeded. The local guarded test command stopped before execution because the systemd user bus was unavailable. The PR records the final full-suite result.

| Layout | Observations |
| --- | --- |
| Phone, 390 × 844 | Reload preserved line 3 and the revealed History. Next was 44 px tall. Line 4 displayed the image and four actions in two rows. With no Main model, Continue showed a retry message and made no request. The Outline had three rows and 30 chapter words. The exported Markdown contained the selected transcript between the two prose scenes. |
| Desktop, 1366 × 900 | Import preserved the player and third line. The image decoded on line 4 and stayed out of Gallery. The queue was empty. Before the fix, Next began at y=911. After the fix, Next and the final actions fit at y=824–868. The scripted turn resumed on line 3 after reload, regenerated, then returned to turn 1 after confirmed deletion. An edit to Platform survived switching drafts. |
| Both | No horizontal page overflow or unexpected provider requests. Switching to Quiet removed Emily from the picker and Codex. The dependent reader retained History and explained how to restore the earlier ending. Letter opened in the prose editor. Restoring Original returned one Emily. Character Chat respected the scene boundary. |

These observations cover browser viewports and synthetic media. The cloud transport and provider responses were simulated. Physical device gestures, real provider quality, billing and a deployed sync server were outside this run.

## Review follow-up · 19 December 2026

[Issue #549](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/549) · [PR #550](https://github.com/goodjobwebdev-blip/novel-app-prototype/pull/550) · [Focused checks](https://github.com/goodjobwebdev-blip/novel-app-prototype/actions/runs/50487296320/job/155782010081)

Repeat these checks on disposable Books. The following results were observed on [1fd971a](https://github.com/goodjobwebdev-blip/novel-app-prototype/commit/1fd971aca12ca5886d349708f2f86da1179e7ba5) in Chromium 158, using 1366 × 900 and 390 × 844 layouts. The checkpoint and second-tab edits used the app’s persistence services. No external provider requests were made.

| Action | Observed result |
| --- | --- |
| Give Kate a checkpoint at Platform with her original baseline body, then remove it. | Night watch showed **Needs review** until the reset was removed. |
| Back up while Quiet is main. Import and make Original main again. | Emily returned, the warning cleared and the player stayed on line 3 of 4. |
| Delete every Café turn and edit the Book Overview. | Setup warned about the saved opening before generation. Restoring the Overview cleared the warning and retained John. The [live service check](../tests/vn-live-play.test.mjs) verifies zero requests during a stale restart. |
| Delete Emily’s introduction, export and import. | Night watch offered recovery from a backup or a new draft. The broken Codex link was gone. |
| Archive and restore John in another tab. | The open reader offered the archived article, then displayed John again without a reload. |
| Open Casting on desktop and phone with Original main. | John ranked first with a Previous player badge. The selection remained empty. |

## Player replies in Live AI

Use a disposable Live AI draft and a controlled provider for the [envelope example](VISUAL_NOVEL_TURN_PROTOCOL.md#v2-example). Check both a narrow phone and a desktop. The scripted demo intentionally retains the original two-turn interaction.

1. Open the chevron beside **Say**. Confirm that the menu stays inside the viewport above a low trigger. Dismiss with an outside tap or Escape. Use arrow keys to select **Do** and confirm focus enters the field.
2. Enter *turn the envelope over*, add speech and enter *who else saw this*. Submit. Read Narrator → John · You → Narrator → Kate. Reopen midway, inspect **Original input** and verify that the previous artwork stays visible until a world shot. Check that the normal History and finished transcript show the accepted wording once.
3. Edit John’s reply at the first line. Fail the generation once. Confirm the prior turn remains selected and the draft survives. Retry, then use **Regenerate reaction** to change the consequence without changing John’s wording.
4. Save different Say and Guide drafts by switching modes. Apply Guide. Check that only this request contains the direction. Continue, finish and export. Verify that only the resulting events are carried forward.
5. Turn **AI-suggested responses** on in the Book’s Visual Novel profile. Check the request count before and after **Suggest replies**. Select, undo and edit a suggestion. Cancel a request and switch the setting off while another is pending. No unsubmitted text should reach the story.

The [reader tests](../tests/vn-player.test.mjs) exercise the interaction at 320 and 1366 CSS pixels with simulated DOM events. The [protocol tests](../tests/vn-protocol.test.mjs) verify the example’s four lines and event offsets. These checks do not measure real keyboard occlusion, physical target sizes or live model writing quality.
