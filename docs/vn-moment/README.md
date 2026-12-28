# Illustrate this moment

## Generate a private picture · Phase 15B

In a live scene, choose **Illustrate** beside History. Check the turn and line, edit the scene tags, optionally describe one character and review the negative prompt. Choose a NovelAI favorite and an enabled size from the Book’s Images profile. **Generate 1 image** approves those fields and settings once. Automatic illustrations can stay off.

The estimate shows paid Anlas before allowances. With **Prevent spending Anlas** on, the adapter checks the current subscription after confirmation and blocks generation unless it expects zero cost. With spending allowed, the request may cost Anlas. A price estimate cannot guarantee what the provider will charge.

Keep reading while **Illustrating…** is visible. Open it to stop the attempt. A submitted request may still cost Anlas even if the result never arrives. After a failure, choose **Review** on the same line. Check usage before confirming another request. Failed attempts retain the edited prompts on this device. Closing an unsent preview discards its edits.

A successful picture belongs to this line in this draft. A held or repeated portrait from another line stays intact. To keep an independent copy before replacing a picture, use **Scene gallery → Save to Gallery**. History and the scene gallery show revealed pictures only.

### Reading while an illustration is pending

The **Illustrating…** button belongs to the line on screen. Use **Back** to revisit an earlier request or **Return to latest** to resume a reply. The previous picture can stay on screen while a different line is being illustrated.

| Chromium viewport | Review a replacement | While the provider waits |
| --- | --- | --- |
| 320 × 640 | [Approval](approval-320.png) · [Review after interruption](retry-320.png) | [Reader](pending-320.png) |
| 390 × 844 | [Approval](approval-390.png) | [Reader](pending-390.png) |
| 1366 × 900 | [Approval](approval-desktop.png) | [Reader](pending-desktop.png) |

The walkthrough used a disposable Book with automatic illustrations off, simulated provider responses and phone emulation. At 320 × 640 the full **Generate 1 image** button was visible without scrolling, even with the warning about a possible charge. Longer form content can scroll above the estimate and confirmation.

- Delaying the first picture and its replacement showed one progress label. Interrupting the replacement kept the same picture. A fresh review and successful retry replaced it.
- Reading ahead and typing a reply left the earlier request on its own line. When a late replacement changed the picture used for a queued review, the new line required fresh approval before submission. Stopping after submission kept the picture, reply and charge warning.
- With keyboard focus in the desktop reader, Right moved to the next line and Left returned to the pending request.

### Original Phase 15B walkthrough

I used Chromium 158 with two tabs and a disposable, two-draft Book. All provider responses were intercepted. The solid colors are simulated PNG results. The phone views use browser emulation.

| View | Observation |
| --- | --- |
| [Desktop](confirm-desktop.png) · [320 × 640](confirm-320.png) · [390 × 844](confirm-390.png) | With automatic art off and an unsent reply on line 2, I went back to line 1 and edited the tags. There was no network activity for preview. This earlier 320 px sheet required vertical scrolling. |
| [Generating](progress-320.png) · [Reader](delivered-390.png) · [History](history-390.png) | Two simultaneous approvals produced one subscription GET and one image POST. The response appeared on the earlier line. Return to latest preserved the reply. |
| [Independent copy](saved-390.png) · [Interrupted replacement](retry-390.png) | I saved the blue picture, interrupted a replacement after submission, then checked the edited tags and charge warning. Double-clicking the explicit retry sent one POST. The purple result replaced the private still and the blue copy survived. |
| [Restored scene gallery](import-390.png) | A permission change invalidated a pending review. After a fresh review I illustrated the held line in green. Importing the backup in a separate, empty Library restored two line bindings, three pictures with recipes and zero jobs. |

The intercepted first request used NovelAI Diffusion V4.5 Full at 1216 × 832, 28 steps, guidance 5, one sample and one character. The scene tags were `game cg, train station, dusk, rain, warm lighting`. The later green picture had empty character captions. Neither request sent image input.

### Storage and approval

- The reviewed target includes the saved cursor and the displayed line. A write transaction checks the active path and reserves the line’s own request ID, even when there was no planned shot. A replacement leaves the previous job and asset intact until successful delivery.
- The approving document keeps a one-use request snapshot in memory. The worker checks it against the persistent job and revalidates under the submission lock. A reload cannot replay it. Automatic NovelAI jobs remain blocked. A saved cursor change before dispatch requires a new review. After submission the reader may move on, but a deleted or replaced branch cannot receive the result.
- Backups and sync carry the manual line marker and the validated picture recipe. Device jobs and approvals stay local. Both previous-picture and discovery lookups exclude private NovelAI assets from automatic references.

## Local preview · Phase 15A

[Phase 15A](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/653) adds a local preview to the live reader. Choose **Illustrate** beside **History**, edit the three fields and close with × or Escape. Clear the character field to omit it. Closing discards the preview. The reply box stays mounted.

### Original walkthrough

On 28 December 2026 I used Chromium 158 with a disposable Book, *Signal at Dusk*. The live turn service received simulated replies. The first line had a private one-pixel placeholder. The blue background in the screenshots is that still. External requests were blocked. No physical phone or live provider was used.

| View | What I checked |
| --- | --- |
| [Desktop, 1366 × 900](desktop.png) | I typed a reply at turn 2, edited the prompts, changed the resolution and pressed Escape. The reply and saved position were unchanged. |
| [Reader, 390 × 844](reader-390.png) and [preview](preview-390.png) | I used Back to reach the illustrated opening. Its direction and dusk setting returned even though the saved turn was at night. |
| [Unillustrated line, 320 × 640](preview-320.png) | The reader still displayed the opening picture. The preview targeted line 3 and used its own expression and pose. |
| [Radio call, 320 × 640](radio-320.png) | Line 2 left the character blank. The remote porter's appearance, expression and pose were absent. |

I repeated the preview with automatic illustrations off and with OpenAI selected for automatic scenes. The browser recorded **zero requests** during preparation, editing and dismissal. The queue stayed empty. The original private shot, OpenAI selection, unsent reply and separately saved Media draft survived. The dialog fit each viewport without horizontal scrolling.

The fixture started Mara in a blue blouse, then applied a tan coat and red scarf in the Original draft of *Last train*. The Detour draft supplied a purple suit instead. With the Looks removed, the base white shirt returned. Two equally specific Looks left a manual field. The fixture seeded these timeline records directly. Studio's existing manuscript picker is unchanged.

### Example suggestions

| Turn and line | Scene tags | Character prompt |
| --- | --- | --- |
| 1 · 1 | `game cg, train station, dusk, medium shot, rain, warm lighting` | `green eyes, auburn hair, short hair, tan trench coat, red scarf, soft smile, holding ticket` |
| 1 · 2 | `game cg, train station, dusk` | Omitted |
| 1 · 3 | `game cg, train station, dusk` | `green eyes, auburn hair, short hair, tan trench coat, red scarf, surprised, looking up` |
| 2 · 1 | `game cg, train station, night` | `green eyes, auburn hair, short hair, tan trench coat, red scarf, smile, standing` |

The suggested negative prompt was `lowres, blurry, text, watermark`. NovelAI Diffusion V4.5 Full at 1216 × 832 showed an estimated 20 Anlas before allowances. The actual cost remained unknown because preparation never reads subscription status.

### Suggestion limits

- With automatic art off and an eligible NovelAI favorite in the Book, the story request asks for optional visual directions on meaningful actions and appearance changes when space permits. A line without these details can still have sparse tags. Preparing a preview makes no AI request.
- A scene-wide Studio Look supplies suggested appearance across the scene or draft. Check clothing after a change and edit the tags as needed. The preview does not track outfits from prose. A focused speaker's pose and expression take precedence, as do a narrator's when the shot explicitly focuses on a physically present character.
- During a remote connection the preview skips free-form camera directions. A caller's pose and expression never transfer to a local listener.
