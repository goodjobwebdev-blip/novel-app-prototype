# Edit part of a NovelAI illustration

Open a saved still in **Gallery → Edit area** and select a compatible favorite. Brush over the part to redraw. Zoom in to refine the edges with the eraser, undo or redo a stroke and preview your selection. Describe what should appear there. Use the negative prompt for things to avoid.

**Inpainting Strength** starts at 0.75. Lower it to preserve more of the detail inside the selection or move it to 1 for a fresh redraw. **Advanced settings** contains steps, guidance and an optional seed. Leave the seed blank for a random one.

| Protection on · 320 px | Painting · 390 px | Review · 390 px |
| --- | --- | --- |
| <img width="192" src="protected-320.png" alt="Prevent spending Anlas blocks generation"> | <img width="234" src="painting-390.png" alt="A blue selection over the moon and an editable prompt"> | <img width="234" src="approval-390.png" alt="Approval shows the selection, model, settings and estimated charge"> |

## Approve and compare

NovelAI receives the full fitted image and mask. Treat every edit as potentially paid, even on Opus. **Prevent spending Anlas** blocks these requests. If you allow spending, review the estimate and approve one edit. The queue checks the saved source again before sending. A different picture, selection, prompt, negative prompt, model, settings, connection or charge invalidates approval.

Hold the result to see the original. **Discard** returns to the painted selection. **Regenerate** requires another approval. **Keep** adds a version linked to the original. If the provider fails, check your usage before approving **Retry** in Activity. There is no automatic retry.

| Hold for original · 430 px | Release for edit · 430 px | Retry after simulated 503 · 430 px |
| --- | --- | --- |
| <img width="232" src="before-430.png" alt="Original golden moon above the sailboat"> | <img width="232" src="after-430.png" alt="Edited crescent over the unchanged lake"> | <img width="232" src="retry-430.png" alt="Manual retry warns that the previous edit may have been charged"> |

<img width="920" src="comparison-desktop.png" alt="Gallery comparison of the saved original and edited version at 1366 × 900">

The [saved recipe](recipe-390.png) records the source, effective inpainting model, seed, prompts, Strength and sampling. A portable Book keeps the finished pictures and history with remapped source links. It excludes temporary selections, request images, credentials and spending approvals. To make a new area edit, select the area again.

## Model and request evidence

The [inpainting guide](https://docs.novelai.net/en/image/inpaint/) describes painted regions and Strength. The [image API](https://image.novelai.net/docs/) and [schema](https://image.novelai.net/docs/openapi.json) describe the image, mask and nested conditioning. The table follows the pinned bridge [registry](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/model/registry.rs), [model rules](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/model/rules.rs) and [profiles](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/model/profiles.rs).

| Favorite | Effective model | Default steps / guidance | Paid multiplier |
| --- | --- | --- | --- |
| V4.5 Full | `nai-diffusion-4-5-full-inpainting` | 28 / 5 | 1 |
| V4.5 Curated | `nai-diffusion-4-5-curated-inpainting` | 28 / 5 | 1 |
| V5 Full | `nai-diffusion-5-full-inpainting` | 23 / 7 | 1.5 |
| V5 Curated | Disabled. The [launch announcement](https://journal.novelai.net/image-generation-novelai-diffusion-v5-is-here-c2df7c6b8d2d/) and bridge route edits to V4.5 Curated. Choose that favorite explicitly. | — | — |

Follow the [generation input](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/generation/input.rs), [action](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/generation/wire.rs) and [wire builder](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/generation/wire/build.rs). Send one POST to `/ai/generate-image` with `action: infill`, one sample, `params_version: 4`, `request_type: NativeInfillingRequest`, `add_original_image: true` and bare PNG base64 for both image and mask. Nest `strength` (0.01–1), `noise: 0`, `color_correct: true` and `extra_noise_seed` under `img2img`. Use the resolved seed for both seeds, including zero. Keep structured positive and negative captions, Euler ancestral, Karras and V5's `legacy_uc: false`. Ordinary variations use their own flat parameters. Vibe Transfer and Precise Reference stay separate.

## Pixel handling

1. Use the oriented source dimensions from the painting surface. Convert brush alpha of at least 128 to white and the rest to black. Save this original-resolution binary selection locally. OpenAI keeps its own alpha-mask path.
2. Choose the closest enabled aspect ratio among 1024 × 1024, 832 × 1216 and 1216 × 832. Use the same integer rectangle for both inputs, following bridge [preparation](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/image/preparation.rs) and [fit](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/image/fit.rs). Scale proportionally, center and pad black. Sample the mask at pixel centers with nearest neighbor. Reject malformed, misaligned and empty selections, including marks that disappear during fitting.
3. Send an opaque 8-bit grayscale mask at the fitted image dimensions. White marks the edit and black protects the rest. This matches the [independent integration guide](https://xinvxueyuan.github.io/NovelAI-Image-MCP/tools/generate.html). The public schema does not specify polarity or server-side resampling.
4. Check the returned dimensions, undo padding and scaling, and copy only selected samples into the original at its original dimensions. Use straight PNG samples to preserve hidden RGB and partial alpha. For EXIF-oriented pictures and browser-decoded formats, use the oriented browser pixels. Save a PNG.

## Price and verification limits

The bridge [price notes](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/docs/anlas-pricing.md) and [rounding formula](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/pricing/formula.rs) give the single-image paid estimate at normal effort. Compute `B = ceil(width × height × (2.951823174884865e-6 + steps × 5.753298233447344e-7))` using the full provider canvas. Then estimate `max(2, ceil(B × multiplier × strength))` Anlas. At 832 × 1216, V4.5 with 28 steps and Strength 0.75 gives 15 Anlas. V5 Full with 23 steps and Strength 1 gives 26. The [subscription terms](https://docs.novelai.net/en/subscription/) exclude base images from the usual free benefit. The estimate assumes no allowance.

**Mocked Chromium walkthrough.** With external requests blocked, used a disposable Gallery still and simulated subscription and generation endpoints at 320, 390, 430 and 1366 px. Exercised all three models, brush, eraser, zoom, undo, redo, preview, protection, changed source during approval, cancellation, regeneration, Discard, Keep, comparison and manual retry with an identical body after a 503. The mock repainted the entire provider image. In the 900 × 1100 result, 19,298 pixels changed inside the 30,290-pixel selection. All 959,710 unselected pixels matched the original.

No authenticated or paid NovelAI calls were made. Live acceptance of these model IDs and fields, mask interpretation, browser CORS, visual quality, actual billing, rounding and Opus coverage remain unverified.
