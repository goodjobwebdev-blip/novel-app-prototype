# Revisit a NovelAI illustration

1. In **Media → Gallery**, open a kept NovelAI still and tap **Recipe** in the header. You can also use **More → Generation details**. Expand a section and tap the copy icon beside the text or seed.
2. Choose **Use saved recipe** for a new, editable version. If you have unfinished work, confirm the move to **Other drafts** or cancel to leave it alone. For just your original wording, choose **Reuse prompt with current settings**. This starts with the current Book defaults and no saved character cards.
3. In **Create**, edit the full prompt directly. It already includes any applied preset, context, style and lettering. Book defaults stay off while you work on this version. Remove old style text before deliberately adding a new style.
4. Open **Character prompts** and expand a card. Change an expression, the negative prompt or a position. To use today's appearance, choose **Replace from Studio**, select a character and Look, then **Consistency & references → Apply to draft**. This keeps the card's position, order and negative prompt.
5. In **Model and output**, keep the original seed, type a new one (including zero), or tap **Random seed**. Review the size, steps, guidance, estimated cost and **Final prompt**. Only **Generate image** queues a new request.
6. Keep the result to compare it with the original. In the same workspace, the new image joins the original's version group. **Make independent** opts out. The original stays in Gallery and supplies no image input.

| Inspect the recipe | Copy the exact wording | Check order and positions |
| --- | --- | --- |
| <img src="details-390.png" width="234" alt="Generation details with two ways to open Create"> | <img src="prompt-320.png" width="192" alt="Copied multiline prompt with weighted tags and lettering on a narrow phone"> | <img src="characters-430.png" width="258" alt="Two historical character descriptions with separate negatives and precise coordinates"> |

| Edit in Create | Change one expression |
| --- | --- |
| <img src="create-430.png" width="258" alt="Restored text, renamed V5 favorite and Book defaults off"> | <img src="edit-430.png" width="258" alt="Manual character card with Curious expression and Replace from Studio"> |

<img src="seed-desktop.png" width="800" alt="Model and output on desktop with zero entered, original and random seed controls">

## What survives

The artwork holds the full prompt, requested size, actual dimensions, model and available preset. Short offsets identify the original wording, its lettering and newly recorded art direction. When a rewrite crosses the original boundaries, the revised prompt becomes the new editable wording.

New NovelAI results also keep the submitted seed, whether the provider returned a seed, the sampler, noise schedule, steps, guidance, negatives and ordered captions. This allows restoration even if the retained job disappears. The existing Gallery seed holds the returned value when available. Restoration prefers the seed actually sent. A repeated request cannot guarantee identical pixels.

Older images use matching kept requests, including those hidden by clearing Activity. **Not recorded** means the app lacks reliable history. Missing sampling values use labeled current defaults in Create. Missing seeds start random. If the requested model or size is unknown or unsupported, use the prompt-only option. A missing favorite or disabled size blocks generation until you enable it or explicitly change settings.

Book backups include recorded prompts and appearances. Keep backups private. Local drafts, spending permissions, account identifiers, credentials and provider tickets stay out of the recipe. The destination device checks its own connection and eligibility.

## Browser playtest

Chromium used a disposable Book, simulated subscription and image responses, and blocked all other external requests. The sunset is a test image. No paid requests were made.

- Generated V5 Full at 832 × 1216, 25 steps and guidance 6.4 with two positioned Winter Looks, individual negatives, weighted tags, multiline lettering and a gouache Book style. Kept the image, changed both Looks and the style, renamed the favorite, cleared Activity and reloaded.
- Cancelled restoration, checked the copied text, restored, then reloaded the draft before submitting. Compared the entire intercepted JSON body with the original, including the random seed. The requests matched. Changing Smiling to Curious changed only the first positive character caption.
- Checked original, random and zero seed controls. A simulated return of 73 for submitted seed 0 preserved both. Imported a Book copy, removed its retained jobs and repeated the same request from Gallery. Verified the new parent IDs and no attached image.
- Checked prompt-only reuse, replacement with a current Summer Look, parked drafts, missing history, a reassigned alias and a disabled size. Inspected 320 × 640, 390 × 844, 430 × 932 and 1366 × 900 layouts.

Live provider acceptance, image fidelity and physical phone keyboards remain unverified.
