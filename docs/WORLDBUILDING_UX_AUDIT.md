# Worldbuilding UX audit

29 December 2026 · [Roadmap #674](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/674) · [Reviewed main at 11bdd2d](https://github.com/goodjobwebdev-blip/novel-app-prototype/commit/11bdd2d3ff05a629e81dc1c4555f74cee731a0e5)

**A writer can now start without scrolling at all three sizes.** At 320×568 it took five taps and two presses of Enter to get from Home to Iona’s first sentence, including naming The Salt Reach. The blank first line moved from y=1,301 to 230. Finding Bell Quay, checking it and returning with the same words selected worked across all three sizes.

**Fix the failed-save layout first.** On the same phone-sized screen, a failed write moved the focused line behind the generation controls and left Retry above the viewport. The save guard protected the draft. The small **Save failed** link led back to Retry. A second priority is keeping selected words visible when the keyboard opens. In both reduced-height simulations the editor could have focus while the selection was out of sight.

## What changed on screen

All distances are CSS pixels from the viewport top, rounded to the nearest pixel. Links open full viewport captures. “Blank” means a newly created Character. “Named” means after committing Iona Vale. The List comparison uses one matching row with no exclusion notice. The first line and first row use the tops of CodeMirror’s first `.cm-line` and the first `.codex-dashboard-entry` from `getBoundingClientRect()`.

| Viewport | Blank first line, before → now | Named first line, before → now | First List row, before → now | Space for prose now, blank / named |
| --- | --- | --- | --- | --- |
| 320×568 | [1,301](worldbuilding-674/320-before.png) → [230](worldbuilding-674/320-blank.png) | 1,352 → [190](worldbuilding-674/320-written.png) | [640](worldbuilding-674/320-before-match.png) → [226](worldbuilding-674/320-search.png) | 206 / 246 |
| 390×844 | [1,290](worldbuilding-674/390-before.png) → [230](worldbuilding-674/390-blank.png) | 1,341 → [190](worldbuilding-674/390-written.png) | [578](worldbuilding-674/390-before-match.png) → [226](worldbuilding-674/390-search.png) | 482 / 522 |
| 1,363×936 | [1,223](worldbuilding-674/1363-before.png) → [214](worldbuilding-674/1363-blank.png) | 1,274 → [190](worldbuilding-674/1363-written.png) | [558](worldbuilding-674/1363-before-match.png) → [226](worldbuilding-674/1363-search.png) | 590 / 614 |

The local [pre-roadmap build](https://github.com/goodjobwebdev-blip/novel-app-prototype/commit/cd6a0bdd3bf784dfa913ecd5eea9baf7327bec1f) reproduced #674’s desktop editor measurements exactly. Its first row was 8 px below the reported approximate 550. I closed the old workspace panel to reach **Create first article**, measured at scroll zero and searched by title in the old build. On main the search hits the prose. Offscreen elements are measurable even where they fall outside the screenshot.

Space for prose runs from the first line to the fixed generation area. It excludes everything below that boundary, even when text can scroll behind it. With a short name, 50 px of shell + 44 of type and owner + 44 of title + 52 of tools and spacing precede the text. The title hint adds 40 px on phones and 24 on desktop until Enter. The 132 px generation area consumes 23% of the 568 px screen even without a provider. At 320×568 that leaves about six 38 px lines after naming. A [blank Place](worldbuilding-674/320-place.png) opened at the same y as a blank Character at each size.

| Before the six changes at 320×568 | Same task on main | Failed write with Links open |
| --- | --- | --- |
| ![Old Character with no visible body](worldbuilding-674/320-before.png) | ![New Character with visible first line](worldbuilding-674/320-blank.png) | ![Draft beneath the generation controls](worldbuilding-674/320-failed.png) |

## Priorities and reproduction

P1 affects the ability to see or protect an edit. P2 adds repeated navigation or scrolling. P3 affects readability. These are priorities for follow-up, with no production changes in this review.

### P1 · Keep the draft and recovery action visible together

1. At 320×568, put a link to Bell Quay on a second line under Iona’s sentence. Keep Links expanded. Select “tide clock” at offsets 15–25, press Right and type ` test` with the write failure described below enabled.
2. Wait for autosave. At scrollY 328 the first line moved from y=291 to 442. The composer began at 436, the caret was at 446 and Retry was at −187. The [failed save](worldbuilding-674/320-failed.png) left the editor focused with the edit still in memory. IndexedDB still held the previous sentence.
3. Preview Bell Quay and choose **Open article**. Navigation stopped. The [error toast](worldbuilding-674/320-guard.png) covered the header link while visible. After it cleared, **Save failed** scrolled to the [recovery actions](worldbuilding-674/320-retry.png). Retry with writes still blocked kept the draft. Restore writes, press **Retry save**, reload and resume. The [edited sentence persisted](worldbuilding-674/320-after-reload.png).

At [390×480](worldbuilding-674/390-failed.png) appending “ Wind.” produced the same problem, with the caret at 463 and controls starting at 348. Retry and reopening in a new tab preserved “Wind.” On desktop the line moved to 692, still above the composer at 804. Keyboard Retry saved the edit and it survived reload.

**Recommendation.** Put Retry in the persistent warning and keep it clear of toasts. Recheck the caret whenever the warning mounts or changes height. Keep **Recover draft** available and retain the navigation guard. Repeat the sequence with Links open and closed. Require one visible route to Retry, a readable edited line and exactly one saved edit after reopening.

### P1 · Keep a restored selection visible when the viewport shrinks

1. At 390×844 open Iona, select “tide clock”, expand Links and preview the Place. Close at full height. With the editor focused, reduce height to 480. The [selection was intact](worldbuilding-674/390-renamed.png) but its top stayed at y=611, below both the [new viewport and the composer](worldbuilding-674/390-masked-selection.png). A user typing now can replace unseen text.
2. Press Right to collapse the selection. The page scrolled 299 px, bringing the [caret to y=312](worldbuilding-674/390-caret.png), above the composer at 348. With the editor already scrolled there, dismissing a preview at reduced height kept the text visible. On the long 320 px article below, reducing height to 300 also left the [selection at y=298](worldbuilding-674/320-short-selection.png), behind controls starting at 224.
3. At the top of Iona’s article, expand Links and select Bell Quay in the picker. At 320×300 with prose unfocused, the composer began at 168. The [44 px insert button](worldbuilding-674/320-covered.png) spanned y=255–299. Hit-testing its center (282, 277) landed on **Generate**. No generation action was taken. Scrolling was required to uncover the link tools.

**Recommendation.** On a viewport change, keep the selected range in view when it fits. Otherwise show its active end. Preserve its direction and avoid overriding deliberate scrolling. The [caret code](../src/features/codex/article-editing.ts) currently skips scrolling a nonempty selection. Collapse the idle composer while using article tools, especially without a provider. Measure the available space on every focus transition. Retest both orders of preview dismissal and keyboard opening on real phones.

### P2 · Reduce the distance from writing to reference tools

1. Open Iona with a saved link. At 320×568 expand [Links](worldbuilding-674/320-link82.png). With no linked Books the tool area grew from 44 to 473 px. The first line moved from 190 to 619, 183 px below the composer’s top. Details alone grew from 44 to 509 px. Closing Details and undoing a typed exclamation mark still restored the sentence.
2. Append 32 lines of the form “Day 1. The water rose at noon.” At 320×300, type “ Tides turn.” at the end of day 32, select the last 11 characters backwards and restore full height. At scrollY 1,678, Preview was at document y=360–404. Bringing its top below the header at y=40 requires scrolling back 1,358 px. Scroll to the top and tap Preview. The lookup costs two taps including Close, plus the scroll.
3. [Close](worldbuilding-674/320-longclose.png) restored scrollY 1,678 and the backward selection (anchor 43, focus 32) at y=260. Repeat with **Open article**, add “Oars rest.” to the Place and use **Back to Iona Vale**. [Back](worldbuilding-674/320-longback.png) restored the same scroll offset, focus and selection, but the selected text sat one line lower at y=298. The [Character filter and phrase](worldbuilding-674/320-filtered-after.png) survived.

**Recommendation.** Offer Preview from a rendered link and add a compact way to reach linked titles from the current paragraph. Keep relationship editing separate. Restore the selection’s position relative to the viewport after wrapping settles. Check both the document offset and the on-screen position of the selection.

### P2 · Move keyboard focus into the panel that just opened

On desktop, reload, resume Iona before inserting a link, Tab to **Open World workspace** and press Enter. Focus stayed on the opener. It took 21 forward Tabs to reach Search Codex, passing editor and generation controls before entering the panel. With Links expanded, another forward-only route from the editor to Preview took 23 Tabs. Opening the focused preview destination took one Enter. From Bell Quay’s editor it took nine reverse Tabs to reach Back. Shorter routes may exist. Escape from Preview correctly returned focus to the selected text.

**Recommendation.** On keyboard activation, focus Search for the Codex panel or its selected tab for other panels. Restore focus to the launcher on dismissal. Keep touch opening free of automatic keyboard activation. Provide a direct keyboard route from a prose link to Preview. Verify the first Tab after opening stays in the visible panel.

### P2 · Make later pages reachable without traversing every row

In a title-sorted List of 81 articles, keep Iona current on page two and start on [page one](worldbuilding-674/320-81.png). The 96-character title wrapped to five lines in a 129 px row. Its 44 px menu remained usable. With the current-article notice, 288 px remained for the list. Scrolling to the bottom took 2,101 px. Starting at the top of page two took another 1,985 px to reach its bottom. That is 4,086 px plus two **Next page** taps to reach the last entry. These distances use the bottom scroll offset of each page. Swipe counts depend on momentum.

**Show article** jumped straight to [Iona on page two](worldbuilding-674/320-page2.png). On desktop it also picked the right page for Bell Quay. With the list scrolled 1,234 px, closing and reopening the panel restored 1,234. Show followed by Back restored it again. Keep that behavior. Make the existing page count an accessible jump control for other destinations, with no extra permanent row on short screens.

### P3 · Show readable article names in Cards

Search for “tide clock” after inserting the link on the next line. Switch to [Cards](worldbuilding-674/320-cards.png). The highlight worked, but the excerpt included the Markdown destination and internal `arc-codex` ID. At 320×300 the [137 px card](worldbuilding-674/320-cards-short.png) exceeded the 132 px results area. Render just the link label in excerpts and preserve matching on readable words. After renaming the target, [Links showed West Bell Quay](worldbuilding-674/390-renamed.png) while the prose retained “Bell Quay”. The preview still resolved. Keep authored link text intact when making the destination easier to identify.

## Walkthrough and interaction cost

Counts start at the stated surface. A tap means a button, row or field activation. Text, keyboard keys, scrolling and waiting for autosave are separate. Native select choices used browser automation, so their physical tap cost is unmeasured.

| Task | Observed phone path | Cost |
| --- | --- | --- |
| Home → first sentence | Worlds → [New World](worldbuilding-674/320-library.png) → name field → Enter → Create first article → Character → type title → Enter | 5 taps + 2 Enter, no scrolling or setup |
| Reload → last article | Worlds → [World row](worldbuilding-674/320-resume.png) | 2 taps, no prompt or editor autofocus |
| Editor → prose hit | Top-right workspace button with Codex last used → Search Codex → type → row | 3 taps, add 1 if another tab was last used |
| Search → create a Place → find it → restore search | New → Place → title + Enter → write → workspace → [Show article](worldbuilding-674/320-outside.png) → Back to results | 5 taps + Enter |
| Insert a link from the current caret | Links → choose Bell Quay → plus | 2 button taps + native selection |
| Look up a linked place from collapsed Links | Links → Preview → Close, or Links → Preview → Open article → Back to Iona Vale | 3 or 4 taps, excluding editing and scroll |
| Recover a failed write with Retry offscreen | Save failed → Retry save | 2 taps once the toast clears and storage works |

### First use and resume · #676, #677, #679

The default sample Book remained in the Library. The World began with **zero linked Books**. The empty view offered archive import and cloud setup, explained that Books were optional and exposed Notes and Chat. The Home AI warning did not block writing. Creating Iona selected the suggested title, Enter focused the body and the exact sentence “Iona keeps the tide clock at Bell Quay.” survived reload on all three screens. Bell Quay was a World-owned Place on first creation. The stored trigger lists were empty.

At 390 px, canceling the type picker left 81 articles. Choosing the new Tide gauge type created one North Gauge. After archiving it, Show article switched to the archive. The [editor was read-only](worldbuilding-674/390-readonly.png) until Restore. At 320 px with 23 Books the Worlds tab stayed at y=73. Continue writing reopened Flint’s scene. Each World opened its own article after reload. A [77-character World and 96-character article](worldbuilding-674/320-long.png) fit the 320 px page using ellipses. The [owner dialog](worldbuilding-674/320-long-owner.png) exposed the full name.

### Lookup, editing and return · #680, #681

- Search “tide clock” in Iona’s body, create Bell Quay, write “Three ferries leave at dawn.” and reopen Codex. The query survived. The exclusion notice added 54 px, pushing the first result to 280. **Show article** and **Back to results** recovered both views. Adding a Place filter to Iona’s phrase produced [zero matching entries](worldbuilding-674/320-zero.png). One tap cleared both constraints.
- Repeat at 81 entries. At 320 px restrict to Character and add Azure Steps as a Place. Show article revealed it among 82 entries. [Back](worldbuilding-674/320-back82.png) restored the phrase and type. At 390 px the same phrase found Iona. Closing the app tab and opening a new one in the same browser context preserved the saved edit, resume target and [query](worldbuilding-674/390-newtab.png). Page and scroll restoration were checked within one tab.
- At [320×300](worldbuilding-674/320-search-short.png), search collapsed the toolbar and the first result began at 168. At [390×480](worldbuilding-674/390-search-short.png) it began at 226. Both first results and their 44 px menus fit. With the exclusion notice at 320×300, 88 px remained for results. The compact toolbar helps here.
- Insert a separate link beneath the original sentence. Select “tide clock” with Links open. [Preview on desktop](worldbuilding-674/1363-preview.png) sat beside the text. The [phone sheet](worldbuilding-674/390-preview.png) covered it, with Close and Open article still reachable [at 320×300](worldbuilding-674/320-short-preview.png). Close on phones and Escape on desktop returned focus without changing articles. Edit the Place and go Back. All three restored offsets 15–25 and the original scrollY in the two-article runs (328 at 320 px, 7 at 390 px and 0 on desktop). The Place showed an Iona backlink and zero dependencies. The separate Map action remained available.
- Ordinary typing followed the caret. At [320×300](worldbuilding-674/320-short.png) the composer shrank to 76 px and the page scrolled 40 px, putting the owner under the floating Saved label. With [longer prose](worldbuilding-674/320-longshort.png), the caret stayed at y=188 above the controls. At [390×480](worldbuilding-674/390-short.png) the composer still used 132 px, leaving 158 px below the named header for writing. Consider collapsing the empty generation prompt by default without a provider. The 30×30 workspace launcher is also substantially smaller than a 44×44 result menu. Enlarge its hit area without adding a taller bar.

### Ownership and shared lore · #678 and the remaining work in #682

1. In Codex → Filters → Manage lore types, the standalone owner read **World · The Salt Reach**. For an empty Place, the [World picker](worldbuilding-674/390-template-world.png) offered World chart. The [Book picker](worldbuilding-674/390-template-book.png) offered Flint chart and named the shared World destination. The cleared body was undone after inspection.
2. In World → Books, connect Reed and Flint. In Reed’s Codex choose **Hide in this Book** for Bell Quay. [Reed showed its local “Reed key” article and a hidden-entry disclosure](worldbuilding-674/390-hidden.png). In Flint, opening the [owner line](worldbuilding-674/320-owner.png) distinguished Flint’s access from Reed’s hiding. Bell Quay’s link picker offered Iona and excluded the private “Flint key” article in the two-article run.
3. Edit the Place through Flint. In the 390 px run use Book → **Open World Building**, then search for Bell Quay. The [World](worldbuilding-674/390-shared.png) showed “The blue light is lit.” Desktop showed the same edit. The 320 px run added “A bell rings.” Each run retained a single Bell Quay record.
4. From the second World try to connect Reed, cancel, then disconnect Reed from The Salt Reach. After excluding the hidden Place, the affected counts were 81 of 82 articles at 320 px, 1 of 2 at 390 px and 80 of 81 on desktop. Cancel preserved membership and hiding. After disconnect, the two scenes and both Book-only articles matched their original text. Reed retained local lore. Flint retained [the shared edit and updated count](worldbuilding-674/390-flint-after.png).

**Open sharing work.** The [Books panel](worldbuilding-674/320-linked.png) gives Disconnect a more obvious button than opening a Book. The move prompt counted lost access and removed dependencies but omitted the one article gained. Use [#682](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/682) for a consistent impact summary, named confirmation and a secondary menu for disconnecting. This is separate from the completed owner-label work.

## Reproduction notes and limits

| Environment | Walkthrough coverage | Additional checks |
| --- | --- | --- |
| 320×568 → 320×300 | First use, lookup, return, sharing, failure and retry | 81 → 82 articles, long selection, 23 Books, two Worlds |
| 390×844 → 390×480 | First use, lookup, return, sharing, failure and retry | Separate 81-entry run, new tab, rename, custom type, archive and restore |
| 1,363×936 | First use, lookup, return, sharing, failure and retry | Keyboard navigation, 81 articles, two Worlds |

- Built both revisions with Node 24 and `npm run build`, served locally on separate origins. Used headless Chromium 158.0.8127.0 via Playwright, default app appearance, DPR 1 and isolated disposable IndexedDB profiles. No AI provider, credentials or cloud sync were configured. Captures show fictional data only.
- Both phone widths used simulated touch and browser keyboard input. Reduced heights of 300 and 480 CSS px simulate lost space by resizing the viewport. Desktop used keyboard-only navigation on main, including Tab, Shift+Tab, arrows, Enter and Escape. The earlier build used pointer input. Automation selected native options on phones, set repeatable scroll distances, read layout and selection coordinates and answered browser confirmations. The automation supplied the key sequences and located controls by accessible name. First-time users may need help recognizing the icon-only top-right workspace button or finding the failure link under a toast.
- Created The Salt Reach, Iona and Bell Quay through the UI. For scale, added 79 fictional Place records directly to disposable IndexedDB with unique IDs using Bell Quay’s shape. Titles comprised one long A title, Beacon 02–41 and Isle 42–79. This gave 40 / 40 / 1 results before subsequent edits. Also seeded the test Books, private scenes and lore, compatible Notes, a second World and additional Library rows. Connections, hiding, shared edits, navigation and recovery used the UI.
- To simulate a failed save, temporarily made the page’s IndexedDB `put` throw `QuotaExceededError` only for Codex entries in the `entities` store. Compared in-memory text with the stored record, restored writes before successful Retry and reopened the app. No real disk exhaustion, crash or data reset was induced.
- **No physical device was verified.** Repeat on iOS Safari and Android Chrome with a real keyboard, including IME composition, selection handles, keyboard reopen after Back, browser panning and safe-area insets. Confirm the active line, selected text, Preview, Retry and the result menu clear both keyboard and composer. No claim is made about sync, AI output or image-loading performance.
- The production build passed with Vite chunk-size and mixed-import warnings. The prescribed `npm test -- tests/world-workspace-ui.test.mjs tests/world-service.test.mjs` stopped before tests ran because the local systemd user bus denied access. No unguarded fallback was used.

## Documentation check

The [README](../README.md) and [World guide](WORLD_BUILDING.md) already described direct editing, per-World resume and linked previews. The README now describes focus on resume without promising how a particular phone keyboard behaves. The [product spec](PRODUCT_SPEC.md) still described a read-only list, Book-only content management and no separate World archive. Its archive wording now follows the [sync contract](WORLD_SYNC_CONTRACT.md), a documentation check only. The [workspace spec](WORLD_WORKSPACE_SPEC.md) now identifies its first failing test and implementation plan as historical.
