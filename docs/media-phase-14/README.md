# Choose a picture in Media → Create

For a new image, a prompt is enough. Character prompts stay editable whether or not a picture is selected. To use a picture, choose one purpose.

| Base image | Character Reference | Vibe Transfer |
| --- | --- | --- |
| Make a variation of the picture. Adjust Strength to control how much changes. | Guide appearance across the scene. The reference costs an extra 5 Anlas per image. | Guide visual style on V4.5. Encoding a new Vibe costs 2 Anlas and requires a separate action. |

Switching asks for confirmation before opening the picker. The previous picture stays in place until the new one is ready. **Remove** returns to text only. If a preset such as **Outfit variation** requires a base, change or remove the preset to use the other choices.

| Optional picture · 320 px | Gallery base · 390 px | Codex reference · 390 px | Final prompt · 390 px |
| --- | --- | --- | --- |
| ![Three picture uses and separate character prompts](choose-320.png) | ![Variation at 0.37 Strength with generation blocked by spending protection](base-390.png) | ![Character Reference with the extra cost shown](codex-390.png) | ![Only the selected reference appears in Final prompt](preview-390.png) |

![A cached Vibe selected in Create on desktop](vibe-desktop.png)

## Browser walkthrough

Chromium 158, simulated viewports of 320 × 700, 390 × 844 and 1366 × 900. The disposable sample Book used the same local sailboat illustration for Gallery, Codex, uploads and simulated results. All six directed switches were exercised on V4.5 at each width. No switch posted to a provider. Invalid uploads, a failed canvas conversion, cancelling a switch or picker, reloading a saved draft, switching to V5 and back, a required base preset and spending protection were also checked. Revoking spending permission invalidated the open approval.

Four explicit generation actions produced the following intercepted requests. All retained the character prompt. The local Vibe cache contained simulated bytes. No real encoding or generation service was contacted.

| Selected input | Action | Picture data in the request |
| --- | --- | --- |
| Base image | `img2img` | One prepared PNG in `image` |
| Character Reference | `generate` | Only `director_reference_*` fields |
| Vibe Transfer | `generate` | Cached bytes in `reference_image_multiple` with strength and normalization |
| None | `generate` | None |
