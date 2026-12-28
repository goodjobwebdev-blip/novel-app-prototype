# Illustrate this moment

[Phase 15A](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/653) adds a local preview to the live reader. Choose **Illustrate** beside **History**, edit the three fields and close with × or Escape. Clear the character field to omit it. Closing discards the preview. The reply box stays mounted.

## Walkthrough

On 28 December 2026 I used Chromium 158 with a disposable Book, *Signal at Dusk*. The live turn service received simulated replies. The first line had a private one-pixel placeholder. The blue background in the screenshots is that still. External requests were blocked. No physical phone or live provider was used.

| View | What I checked |
| --- | --- |
| [Desktop, 1366 × 900](desktop.png) | I typed a reply at turn 2, edited the prompts, changed the resolution and pressed Escape. The reply and saved position were unchanged. |
| [Reader, 390 × 844](reader-390.png) and [preview](preview-390.png) | I used Back to reach the illustrated opening. Its direction and dusk setting returned even though the saved turn was at night. |
| [Unillustrated line, 320 × 640](preview-320.png) | The reader still displayed the opening picture. The preview targeted line 3 and used its own expression and pose. |
| [Radio call, 320 × 640](radio-320.png) | Line 2 left the character blank. The remote porter's appearance, expression and pose were absent. |

I repeated the preview with automatic illustrations off and with OpenAI selected for automatic scenes. The browser recorded **zero requests** during preparation, editing and dismissal. The queue stayed empty. The original private shot, OpenAI selection, unsent reply and separately saved Media draft survived. The dialog fit each viewport without horizontal scrolling.

The fixture started Mara in a blue blouse, then applied a tan coat and red scarf in the Original draft of *Last train*. The Detour draft supplied a purple suit instead. With the Looks removed, the base white shirt returned. Two equally specific Looks left a manual field. The fixture seeded these timeline records directly. Studio's existing manuscript picker is unchanged.

## Example suggestions

| Turn and line | Scene tags | Character prompt |
| --- | --- | --- |
| 1 · 1 | `game cg, train station, dusk, medium shot, rain, warm lighting` | `green eyes, auburn hair, short hair, tan trench coat, red scarf, soft smile, holding ticket` |
| 1 · 2 | `game cg, train station, dusk` | Omitted |
| 1 · 3 | `game cg, train station, dusk` | `green eyes, auburn hair, short hair, tan trench coat, red scarf, surprised, looking up` |
| 2 · 1 | `game cg, train station, night` | `green eyes, auburn hair, short hair, tan trench coat, red scarf, smile, standing` |

The suggested negative prompt was `lowres, blurry, text, watermark`. NovelAI Diffusion V4.5 Full at 1216 × 832 showed an estimated 20 Anlas before allowances. The actual cost remained unknown because preparation never reads subscription status.

## Limits and handoff to #654

- Suggestions use structured visual phrases. They can be sparse and are not checked against a tag dictionary. During a remote connection the preview skips free-form camera directions to avoid describing a caller.
- Studio anchors apply to scenes and drafts. The preview cannot infer a mid-turn wardrobe change from narrative text. It uses the current eligible visual identity and Look, with the displayed speaker's expression and pose taking precedence.
- `prepareMoment` checks the saved playthrough against the reader. `reviewMoment` returns a line target, text-only spec and local estimate for valid edits. This preview carries no approval. [#654](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/654) should re-read the exact revealed target, current slot, model, enabled size, sampling, connection, spending permission and price before accepting a separate explicit confirmation. Any change requires review.
- Add a manual approval and private delivery path with atomic deduplication and stale-result checks. The automatic planner, active-shot checks, story validation and archive rules currently assume a planned shot. An empty line or reused still needs its own line identity. Preserve the old binding until success and keep Gallery copying explicit.
