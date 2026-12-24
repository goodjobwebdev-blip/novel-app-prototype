# Connected Books and interrupted gestures

Manual and automatic Book sync use the same guarded replacement. A current export writes mediaFormat 1 and an explicit catalog, even when empty. Without both, the incoming copy must preserve local labels, favorites, version covers, collection membership, art direction, scene links and primary choices. The comparison runs under the same write locks as the baseline, Book identity, Chat origin and pending job checks. No assets or links are merged. A legacy backup can still be imported independently. A matching pre-upgrade encoding counts as unchanged when comparing a saved baseline.

If sync stops, **Decide later** leaves both versions alone. **Import cloud recovery copy** opens a separate Book with remapped identities. Compare it before deciding whether to keep the local version and overwrite the cloud. The app cannot protect a different device running an older client. Back up the Book before switching clients.

## Browser checks

Chromium with touch emulation at 390 × 844, a disposable manuscript and local artwork. Opened Media from Scene 1, visited Create, opened a saved still at 125% zoom, and navigated Back to Gallery. No provider traffic. A suspended viewer or Review now clears its partial gestures on visibility change and page hide, even if the browser omits pointer cancellation.

<img src="viewer.jpg" width="230" alt="Zoomed still in the phone viewer">

The local guarded test request stopped at the unavailable systemd user bus. Use the Guarded frontend tests PR check for the suite. Coverage includes legacy and intentional empty catalogs, a partially populated older catalog, concurrent edits during download, and interrupted swipes.

## Phone checks still required

Use the [field checklist](../media-phase-4/README.md#physical-phone-checklist) on iOS Safari and Android Chrome. Record device and browser versions. Pay particular attention to edge Back and keyboard dismissal (#596), pinch and video scrubbing (#599), a second finger and suspension during Review (#603), and dragging native selection handles between paragraphs before Illustrate (#608). Rotate with a sheet open and check the home indicator and cutout.
