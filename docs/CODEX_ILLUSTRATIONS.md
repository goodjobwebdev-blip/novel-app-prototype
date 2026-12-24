# Codex illustrations and book backups

## Character Studio

Open [Character Studio](media-phase-6/README.md) in a Book's Character entry to edit an optional visual description and named Looks. Shared World identities and reference slots follow the entry. Looks, defaults and story assignments belong to the current Book. Selecting a Look preview or reusing a reference in several Looks adds links only. **Use in Codex** still creates an independent copy.

## Scope

Each Codex entry can have one primary illustration. Images appear beside the entry title, in Codex list thumbnails, and in manuscript mention previews. Tapping the title thumbnail opens a full-screen viewer with pinch-to-zoom, panning, zoom buttons, and keyboard controls. Archived entries keep their illustrations but cannot change them until restored.

To use a saved image, open **Add image** (or the image actions menu on an illustrated entry), select **Choose from gallery**, pick a thumbnail, and choose **Use image** or **Replace image**. The picker shows saved still images from across the device. The entry gets its own copy, and **Undo** restores its previous illustration.

Image actions open in a bottom sheet on phones and a centered dialog on larger screens. Separate editors handle descriptions and thumbnail crops. Cropping supports drag, pinch zoom, zoom buttons, Reset, and Done. Empty entries show a compact Add image action. Uploads show Preparing image, Saving, and Saved on this device states. AI-generated still illustrations and the separate generated-media Gallery are implemented; optional per-book archive sync is described in [SYNC_BACKEND.md](SYNC_BACKEND.md). This document's profile/archive details were reconciled from working-tree source on 2026-10-04 without tests, builds, or browser checks; the settings redesign is not fully validated.

## Visual references

Open an entry and expand **Visual references**. Choose **Add reference**, select a slot, then upload an image or choose a saved still from the device Gallery. Give it a name, optionally add a description and comma-separated tags, and choose **Save reference**. A Character starts with **Character sheet** selected. For another variation use the picture-plus button beside the slot name.

| Lore type | Suggested slots |
| --- | --- |
| Character | Character sheet, Face, Full body, Expressions, Outfits, Accessories |
| Place | Exterior, Interior, Environment, Map, Floor plan, Architectural details |
| Object | Object sheet, Multiple angles, Close-up details, Scale reference, Active state |
| Group | Emblem, Uniform, Typical member, Headquarters, Equipment |
| Event | Key visual, Before, During, After |
| Other | Reference sheet, General references |

Use **Manage entry slots** for one entry. Use **Manage lore types → Reference slots** for reusable slots on any built-in or custom type. Edit inherited definitions in the World scope. Custom types start with no suggested slots. Changing a category or deleting a slot definition keeps occupied slots visible. Edit an image to move it to another slot.

Each occupied slot has one default. Select the star on another variation to change it. After removal or a move the oldest remaining image becomes the default if needed. Click a thumbnail to view the full image and description. The pencil opens metadata, replacement and removal controls. Reference removal is permanent. The separate primary illustration and its undo history stay intact.

References retain the supplied file, including embedded metadata, and a fitted preview up to 240 px. The input limits are 20 MiB and 40 megapixels per still. A Gallery selection copies the available resolution, which may already be optimized. Deleting the Gallery source leaves this copy intact. Original files increase storage and sync size. Reference descriptions and tags stay out of AI prompts. Reference artwork stays separate from read-aloud and story checkpoints.

IndexedDB v10 adds the visualReferences store without resetting data. Records follow the owning Book or World entry. Linked Books see shared changes, and independent copies receive independent image records. Archived entries are read-only. Permanent deletion releases the associated records.

In [Media → Create](IMAGE_GENERATION.md#choose-artwork-in-order), open **Codex** to select a cover, a default or an alternate variation from the current Book or a visible World entry. Only selected stills enter the draft. Gallery hearts and group covers do not affect reference defaults. **Use in Codex → Visual reference** copies a saved still into an existing slot. An empty slot adopts its first image as the default. **Primary illustration** changes the entry cover separately. Videos cannot be used for either action.

In a [Visual Novel](VISUAL_NOVEL_ILLUSTRATION_REFERENCES.md), enable **Prefer character sheets when available** or **Prefer location environment references when available** to send a copy of the starred image to the selected image provider. Both preferences start off. Changing the star affects future requests, including manual regeneration.

## Manuscript illustration and Book style

**Illustrate selection** opens a local draft in Create. Scene context suggests visible entries using Codex mentions and the scene plan. Read each proposed description before including it. Opening the existing artwork picker lets you choose individual pictures without including entry text or replacing the cover. The [walkthrough](media-phase-3/README.md) shows the difference between selecting a character sheet for a request and choosing a Book style still.

The Book's optional Media catalog stores style text, preferred ratio and still IDs. It also stores links from a scene and its local draft ID to saved Gallery assets, with one primary per draft. A live Book-owned Codex cover can be linked by its Gallery ID. Replacing the cover does not retarget an existing link to the new picture. Missing style stills are reported for repair. Private player shots, draft source bytes and pending generations stay outside this catalog.

Backup and sync use the same catalog projection. Only available manuscript targets and eligible assets in the Book survive export. Independent copies remap scene, asset and cover IDs and keep the draft ID within its new scene. Connected imports keep their identities. Earlier archives work without either field. Update syncing clients before editing these fields because older clients can discard them.

## Storage and image processing

- Database schema v4 adds an `illustrations` table with a unique entry ID index; v5 adds a per-entry `illustrationUndo` table. Existing books, text, chats, snapshots, and dependencies are preserved.
- An illustration contains a primary image Blob, a 160 × 160 thumbnail Blob, dimensions, caption, alt text, crop position and optional zoom (1–4, default 1 for older images), timestamps, book ID, and entry ID. The Codex entry stores `primaryImageId`.
- Uploads accept PNG, JPEG, and WebP with file-signature validation, a 20 MiB input limit, and a 40-megapixel decoded-image limit. Animated inputs are flattened to a still image.
- The primary image is resized without upscaling to at most 1600 pixels on its longest edge. WebP encoding targets 500 KB using progressively lower quality; complex images or browsers falling back to PNG may exceed this target. The UI shows actual saved size.
- Only the optimized image is retained. Writers should keep original files separately for print-quality use.
- Image changes run outside the text editor and patch only the primary-image link. They do not change lore text, title, category, text history, or summary freshness.
- Uploads, metadata edits, replacement, and removal retain one previous illustration state per entry for Undo. Undo survives reopening or reloading, and is cleared by the next image change or Dismiss. It restores images and metadata without changing lore text. Undo checks a unique change token as well as the current image, so a stale window cannot undo a newer operation.
- Replacement and removal use atomic database transactions and check the expected image ID. A storage failure retains the previous image. A competing edit or an archived/deleted target is rejected.
- Permanent entry/book deletion removes associated illustration and undo records. Archiving preserves them.
- Object URLs are temporary display handles and are revoked when components change or unmount. They are never saved as permanent image references.
- Dexie is bundled with the app rather than fetched at runtime. Offline availability still depends on the existing PWA shell/assets being cached.

## Mobile interaction details

- Title thumbnails are 64 pixels; icon-only illustration utilities use the shared 30-pixel visible/hit box on every device, while labeled actions retain their natural control size. Form inputs use 16-pixel text.
- Sheets and the viewer use native modal focus handling, explicit close buttons, Escape dismissal, and background scroll locking. Controls respect safe-area insets.
- Sheet height follows the visual viewport as the software keyboard opens. Headers and Save/Done footers stay outside the scrolling content.
- Description drafts are saved immediately in session storage, with an in-memory fallback. Dismissing a sheet preserves the draft. Saving clears it; cropping carries an unfinished description forward to the updated image record. Replacing the picture clears the old picture's draft.
- Gestures use pointer capture, handle pointer cancellation, clamp panning to image boundaries, and keep pinch anchors stable where bounds allow. Keyboard arrows pan, plus/minus zoom, and explicit Reset controls provide alternatives to touch.
- One undo state can retain an extra optimized image per entry. Storage usage includes this extra state; Dismiss releases it. Backups contain current illustrations, not local undo history or unsaved description drafts.

## Storage controls

The Book panel includes estimated total browser-origin usage and allowance through `navigator.storage.estimate()`. This includes all books and app caches, not just images. The allowance is not a guarantee of physically available disk space.

New uploads and imports check estimated headroom with a 10 MB reserve. The storage meter warns above 85% usage. Quota errors are handled even when the browser's estimate is missing or optimistic. A user-initiated protection action requests persistent storage; browsers can decline, and clearing site data can still erase protected storage.

## Book backup format

Book settings expose **Export book backup** and **Import book backup**. Import is also available on the home book list, including an empty list.

Exports flush the active editor and current Book metadata before reading one consistent database snapshot. Stop text generation before export. The `.arcbook` file includes:

- the book and its series metadata;
- outline, scenes, notes, Codex entries, summaries, chats and messages;
- book-local Context, profile selections, catalog metadata, and independent chat model/thinking/prompt/limits snapshots;
- sanitized definitions of the selected Text, TTS, STT, Image, Video, and UI profiles, Story/Codex/Summary presets, dependent Chat/Character presets, and UI custom themes;
- local text snapshots, Codex dependency edges, optimized illustrations/thumbnails/metadata, kept generated gallery images/videos, and their completed kept-job history.

The archive does **not** contain the whole global library, global default assignments, Connections, sync credentials/links/state, local legacy-credential recovery data, original pre-optimization uploads, active paid jobs, or local illustration undo/drafts. Connection configurations are excluded completely: **endpoints, accounts, credentials, local connection IDs, and credential/connection fingerprints**, including nested job/snapshot metadata. Provider/model identity can remain for resolving compatible local Connections. Character speaker tokens and story-boundary content fingerprints are not connection credentials and retain their independent meaning. Free text in documents/prompts is not scrubbed for secrets; do not write credentials there.

### Versions and binary layout

The header remains the eight ASCII bytes `ARCBK001`, followed by an unsigned big-endian 32-bit JSON manifest byte length. The UTF-8 manifest identifies `format: "arc-book"` and its version:

| Version | Content |
| --- | --- |
| 1 | Original text/settings/history/dependencies and Codex illustrations |
| 2 | Adds generated-image Gallery and completed kept-job metadata |
| 3 | Adds kept video media |
| 4 | Adds portable selected profile/preset definitions and their references, with image and video media |
| 5 | Adds playable Visual Novel drafts and their private media |
| 6 | Adds visual references or custom reference slots, with optional playable drafts |

Book archives with reference images or custom slots use **v6** and World archives with these features use **v2**. Reference image and thumbnail pairs follow the existing media section. Older formats remain readable and are still written for content without references or custom slots. Update all devices before syncing these new features.

The optional Book manifest field `mediaCatalog` carries display names, favorites, group covers and collection memberships for exported Gallery identities. The `lineage` field on a saved result identifies an explicit derivative. These fields add no binary sections or required version bump. Older archives without either field remain valid. Update older clients before editing a synced Book to avoid losing these optional fields.

Each illustration/gallery asset records MIME types and byte lengths. Primary and thumbnail binary data follow the manifest, first illustrations then gallery assets. Media is not base64-encoded; this is an app-specific binary archive, not ZIP. Current limits are 2,000,000,000 bytes per archive and 64 MiB of manifest metadata.

### Import, profile conflicts, and history

Import validates the format, record IDs, ownership/parent chains, media links/signatures/lengths, and profile selections/dependencies before writing. Ordinary backup import remaps book and profile IDs and creates a new book with an `(imported)` suffix, independent profile definitions, and no sync link. Text snapshots and media links are carried over; pending chat proposals become stale. Completed kept-job records are historical only: source payloads, provider tickets, leases, and connection fingerprints are removed, and importing never resumes paid jobs.

Archive sync uses the same sanitized format. Connected import/pull preserves book identity and carries definitions for local installation when selections are read. `importSettingsProfiles()` reuses a free ID or identical definition; a differing local definition with that ID produces a **conflict clone** and remapped references, never an overwrite of another book's shared configuration. Repeat installation can reuse an identical prior clone. Matching names alone do not merge profiles. Local defaults are not reassigned, and missing/incompatible local provider configuration requires setup rather than a connection imported from the archive.

IndexedDB book/history/media records commit transactionally, but profile installation writes a separate `localStorage` library. A failed import can leave unused installed profiles; **rollback is not atomic across both stores**. Older archives use the legacy-settings migration path, without restoring their stripped connections. These boundaries and migration/recovery acceptance remain under integration; see [SETTINGS_PROFILES_REDESIGN.md](SETTINGS_PROFILES_REDESIGN.md).

## Verification

For a separately authorized validation pass, frontend tests must use the resource-limited `npm test` runner described in [../AGENTS.md](../AGENTS.md), starting with targeted files such as `npm test -- tests/illustrations.test.mjs tests/mobile-illustrations.test.mjs`. Never execute test files directly or bypass isolation. No tests, builds, or manual checks were run for this documentation-only reconciliation.

`tests/illustrations.test.mjs` runs real Dexie operations with fake-indexeddb. It covers schema v3 migration, image sizing/cropping and zoom, upload validation, replacement without text loss, archive/delete behavior, book isolation, binary export/import round trips, credential exclusion, invalid archives, transaction rollback, and undo consistency.

`tests/mobile-illustrations.test.mjs` exercises React components in jsdom: pointer drag/pinch/cancel, keyboard zoom/reset, description draft recovery, removal/undo, focus return, and visual-viewport changes. These tests simulate the DOM and do not replace a real phone layout or browser image-encoding check.

Manual browser checks: upload a landscape and portrait; drag and pinch-crop both; check portrait/landscape orientation and software keyboard; enlarge and close with Escape; replace; navigate and reload; preview a Codex mention; archive/restore; export and import on another browser; inspect narrow mobile layout; try a full-storage failure. These checks require a reachable browser preview.
