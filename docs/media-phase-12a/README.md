# Make a NovelAI variation

Open an illustration in **Gallery → Make variation**, or choose one **Gallery**, **Codex** or **Upload** still in **Media → Create**. Select a NovelAI V4.5 or V5 Full or Curated favorite. Existing favorites work with both tasks. You can edit the prompt, character descriptions and positions, negatives, preset and sampling settings.

| Create · 390 px | Inspect the base · 430 px | Spending protected · 320 px |
| --- | --- | --- |
| <img width="234" src="create-390.png" alt="Base image, Replace and Remove, Strength and advanced Noise"> | <img width="258" src="preview-430.png" alt="Prepared portrait PNG with black padding"> | <img width="192" src="protected-320.png" alt="Spending protection blocks a variation on Opus"> |

Tap the thumbnail to inspect the exact PNG. Changing the output size fits the original again. **Replace** selects another still. **Remove** returns to text generation. Higher **Strength** lets more of the picture change. Start at 0.50 and lower it to keep the composition closer. Under **Advanced settings**, **Noise** starts at zero. Increasing it can add detail and artifacts.

Use **Book style text only** or skip the style if it supplies pictures. Remove Character Reference or Vibe Transfer explicitly before using a base. **Enhance** receives text only.

## Check the charge and compare

Every base image is outside the usual free Opus benefit. Review the estimate after changing Strength. **Prevent spending Anlas** blocks generation. To proceed, allow spending for the selected connection and approve one image. A changed source, different connection or revoked permission can invalidate that approval. If a request is interrupted, check your usage before approving another charge. Retry is manual and keeps the same prepared image and seeds.

| Approval · 320 px | Retry after simulated failure · 430 px | Kept recipe · 430 px |
| --- | --- | --- |
| <img width="192" src="approval-320.png" alt="Approve one variation with its image and estimated cost"> | <img width="258" src="retry-430.png" alt="Manual retry warns that a previous request may have been charged"> | <img width="258" src="recipe-430.png" alt="Saved settings and base image provenance"> |

**Make variation** in the same workspace links the result to the original. Compare them in **Review** and keep the new version in Gallery. Choose **Make independent** before submitting to start a separate group. Selecting a picture directly in Create does not start a version group.

<img width="920" src="review-desktop.png" alt="Original lighthouse and simulated variation side by side in Review at 1366 × 900">

The local draft can retain your selected picture. **Gallery → Recipe → Use saved recipe** restores the settings with the base detached. Select a still again or choose **Switch to text only**. Portable Book history keeps source attribution, seeds and controls, excluding upload bytes, prepared PNGs and charge approvals. Kept Gallery pictures still travel with the Book.

## Contract and pricing evidence

The [control tools](https://docs.novelai.net/en/image/controltools/) and [Strength and Noise guide](https://docs.novelai.net/en/image/strengthnoise/) describe the controls. The [image API](https://image.novelai.net/docs/) and [schema](https://image.novelai.net/docs/openapi.json) cover the generation endpoint and fields. Model-specific details follow novelai-bridge at commit [68dbfdb](https://github.com/rhnu/novelai-bridge/tree/68dbfdb8aaf4f299c556cf3360409b7582ab0886).

- The [registry](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/model/registry.rs) and [profiles](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/model/profiles.rs) support Full and Curated for both families. Keep the selected model ID and use normal effort, one sample, the existing structured captions and negative prompts, Euler ancestral and Karras. Image2Image uses `params_version` 4 on both families and `legacy_uc: false` on V5.
- The [input checks](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/generation/input.rs), [action](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/generation/wire.rs) and [parameter builder](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/generation/wire/build.rs) inform the single POST to `/ai/generate-image`. Use `action: img2img` and flat parameters for `image` (bare PNG base64), `strength` (0.01–0.99), `noise` (0–0.99) and `extra_noise_seed` (same as the resolved seed, including zero). Enable `color_correct` and `add_original_image`. Omit masks and nested inpainting parameters.
- Follow the bridge's [preparation](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/image/preparation.rs) and [fit](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/image/fit.rs). Orient, scale proportionally and center on opaque black at the selected output size of 1024 × 1024, 832 × 1216 or 1216 × 832. Re-encode the pixels without source metadata. Browser resampling can differ from the bridge.
- Apply the paid [Anlas estimate](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/docs/anlas-pricing.md) and [rounding](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/pricing/formula.rs). First compute `B = ceil(width × height × (2.951823174884865e-6 + steps × 5.753298233447344e-7))`. Estimate `max(2, ceil(B × multiplier × strength))` Anlas. The multiplier is 1 for V4.5 and 1.5 for V5. A 1024 × 1024 V4.5 request at 28 steps and Strength 0.64 estimates 13 Anlas. The [official subscription terms](https://docs.novelai.net/en/subscription/) exclude base images, so the bridge's general Opus discount is inapplicable.

The public schema leaves some per-model fields and pricing unspecified. Live model acceptance, browser CORS, actual charges, rounding and visual fidelity remain unverified.

## Mocked Chromium walkthrough

Used a disposable Book, drawn lighthouse fixtures, simulated subscription and generation responses, and blocked external traffic. Checked all four models. At 390 px, started a Gallery variation and adjusted Strength and Noise. At 320 px, checked protection on Opus, changed the original during approval and saw submission disabled, then restored it and approved once. At 1366 × 900, compared and kept the result. At 430 px, restored its recipe without a request, selected an upload, changed framing, chose independent generation, inspected a simulated 503 and explicitly retried with the same payload. Replaced the base with a Codex cover, removed it for a text-only generation, reselected a Gallery still and reloaded the draft. Exported and imported the Book and checked that the copied recipe and version point to the copied parent. No live generation was performed.
