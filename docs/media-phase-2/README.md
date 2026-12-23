# Media Phase 2 · Organization and reuse

[Media guide](../IMAGE_GENERATION.md) · [Codex illustrations](../CODEX_ILLUSTRATIONS.md) · [Workspace plan](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/595)

These captures use a disposable manuscript and simulated responses in Chromium. They show 390 × 844 CSS pixels unless noted. The sample art uses the Phase 1 fixtures. The model names, costs and output are illustrative.

## Choose a character and place · #607

| Search and expand an entry | Choose an alternate | Check order and model limit |
| --- | --- | --- |
| <img src="codex.jpg" width="230" alt="Mira’s default character sheet selected"> | <img src="alternative.jpg" width="230" alt="Night watch selected instead of the default"> | <img src="ordered.jpg" width="230" alt="Character sheet first, environment second, two of four inputs"> |

## Review the suggestion · #604

| Edit a suggestion | Restore earlier wording |
| --- | --- |
| <img src="prompt.jpg" width="230" alt="Full-width Original and Suggested toggle with Apply and Cancel"> | <img src="history.jpg" width="230" alt="Prompt history with Restore and Clear history"> |

## Organize saved results · #605

| Name and favorite | Filter favorites | Select a video and a still |
| --- | --- | --- |
| <img src="favorite.jpg" width="230" alt="Display name and heart in Media actions"> | <img src="favorites.jpg" width="230" alt="A five-second clip and a saved favorite portrait"> | <img src="multiple.jpg" width="230" alt="Two selected tiles and Organize"> |

| Manage collections | Change membership |
| --- | --- |
| <img src="collections.jpg" width="230" alt="Collection create, rename and delete controls"> | <img src="bulk.jpg" width="230" alt="Remove from Chapter 4 costumes or add to Harbor studies"> |

## Compare and reuse · #606 and #607

| Browse groups | Pick a version | Compare on a phone | Save into Outfits |
| --- | --- | --- | --- |
| <img src="groups.jpg" width="220" alt="Four versions under one portrait with a separate clip tile"> | <img src="versions.jpg" width="220" alt="Full-size variation with version strip and Set cover"> | <img src="phone.jpg" width="220" alt="Tap A or B and choose the other portrait"> | <img src="slot.jpg" width="220" alt="Add a visual reference separately from the primary illustration"> |

![Side-by-side comparison at 1280 × 800](wide.jpg)

## Storage and compatibility

- The existing IndexedDB meta store holds a small catalog per owner plus a device catalog. Labels, preferred covers and memberships refer to immutable asset IDs. A live Codex illustration uses its own ID with a Codex prefix, so replacing it leaves the new cover unlabeled. Adding to several collections writes no media files.
- The current draft holds up to ten unique earlier prompts. Sources remain in the separate draft byte record. Enhancement responses require a matching active request and draft. Book archives exclude local drafts, queued source bytes and Chat revision lists.
- The queue records a same-owner parent, root and action for explicit derivations. The kept result retains that relationship. A shared prompt, name or input alone cannot group independent scenes. Clips keep their own tiles. Private Visual Novel shots remain separate.
- Book backup and connected sync reuse the existing archive transaction. The optional catalog and derivative fields use the existing manifest and binary layout. The exporter restricts links to public assets in the snapshot. A missing root is replaced by the oldest surviving still when possible. A copy remaps media, collections, membership, parents and preferred covers. A connected pull retains identity and clears obsolete metadata when the incoming catalog is absent.
- Existing databases need no reset or upgrade. Missing fields mean empty organization and independent items. Older clients may discard optional fields on save. Device lists, unrelated Books, private shot history and provider credentials are excluded from Gallery metadata.
- Search, grouping and membership are local. Gallery uses the Book index where applicable, builds lookup maps and renders in batches of 40. Large device-wide searches still read the matching scope into memory.

## Verification notes

The connected browser walkthrough opened Media from a manuscript, chose a Character sheet and Environment, edited the suggestion, applied it, undid and restored it. A one-input model blocked submission until the model was changed. The simulated image endpoint received the accepted prompt and two images. Review kept the original, then three variations. The walkthrough exercised naming, favorites, multi-select, two collections, comparison, a preferred cover, saving a variation to Outfits and animating another. Videos showed the five-second clip. Back returned to the original writing position.

A binary Book export and independent import through the app’s archive services preserved eight saved Gallery assets, a primary illustration, five slot images, two favorites, the remaining collection, the selected cover and four derivative links. IDs changed. Removing a selected reference before Generate blocked submission without a new media request.

Viewport checks included 320, 360, 390, 430, 768 and 1280 CSS pixels, 844 × 390 landscape, light and dark themes, enlarged root text and a reduced visual viewport to simulate keyboard space. These checks do not establish native keyboard, safe-area, suspension or gesture behavior on physical iOS and Android devices. No live provider requests were made.

Automated coverage includes the guarded Media, queue, archive, sync, Codex and Visual Novel tests. The new cases are in [media-phase-2.test.mjs](../../tests/media-phase-2.test.mjs) and [image-generation-ui.test.mjs](../../tests/image-generation-ui.test.mjs). See the [resource policy](../../AGENTS.md) before running tests.
