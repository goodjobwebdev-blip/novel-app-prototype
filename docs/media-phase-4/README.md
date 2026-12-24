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
