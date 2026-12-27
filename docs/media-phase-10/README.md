# A character illustration in Media → Create

Choose a NovelAI V4.5 or V5 favorite and describe the new scene. Tap **Character Reference** and choose one still. Gallery and Upload work from the Library or a Book. In a Book, **Codex artwork** also shows character covers and individual slot variations. **Character Studio Looks** lets you choose one picture linked to a specific Look. Adding a character prompt or a Look’s text never selects its artwork.

| Choose a source | Pick a slot variation |
| --- | --- |
| <img src="picker-390.png" width="234" alt="Character reference sheet offering Gallery, Codex artwork, Character Studio Looks and Upload"> | <img src="codex-430.png" width="258" alt="Mara’s Face slot selected while the cover stays unselected"> |

Tap the thumbnail to inspect the actual prepared PNG. Adjust **Strength** and open **Reference settings** for Fidelity or Prefer same outfit. Replace keeps compatible settings. Remove returns to the ordinary prompt. Switching families requires selecting artwork again because fitting and controls differ. You can also switch back. With other providers the NovelAI reference is inactive and stays local.

| V4.5 Full · 390 px | V5 Curated · 430 px |
| --- | --- |
| <img src="create-390.png" width="234" alt="Black padding in the prepared portrait with Strength and Fidelity sliders"> | <img src="v5-430.png" width="258" alt="Center-cropped portrait with Strength 2 and Prefer same outfit enabled"> |

The illustration guides the scene as a whole. There is no reliable link to a particular character prompt or position. You can still edit prompts, use presets and include Book style text. Book style pictures and regular image-to-image sources remain separate and must be resolved before generation. **Final prompt** shows the reference and independent captions. **Enhance** never receives the picture.

## Review the charge

One Character Reference adds **5 Anlas per generated image**, even with a free base or Strength zero. With **Prevent spending Anlas** on, use **Remove reference · Use text only** to continue without this surcharge. Disabling protection is a separate choice that affects this connection on the device. Generate opens a one-image confirmation showing the base, extra charge and estimated total. If the allowance is unknown, check the possible paid total. NovelAI determines actual charges.

| Spending protection · 320 px | Approval · 320 px |
| --- | --- |
| <img src="protected-320.png" width="208" alt="Zero base plus five Anlas, disabled Generate and a text-only alternative"> | <img src="approve-320.png" width="208" alt="Confirmation for a single upload with settings and the full five Anlas estimate"> |

Only a confirmed generation sends the prepared image. Activity retries require a fresh review. After an interruption check provider usage first, since a previous submission may already have cost Anlas. A missing, changed or newly hidden source requires a new selection in Create.

## Revisit the illustration

Open **Gallery → Recipe**. The saved source name and effective settings describe the old request, even when the picture has gone. **Use saved recipe** restores the editable text and version link with the image detached. Choose a still explicitly to reuse those settings. Review it and approve again. Book backups retain historical metadata and remap available links on import. They omit the prepared PNG, credentials, local approvals and temporary provider data. Existing Book-owned illustrations remain ordinary Book assets.

<img src="recipe-desktop.png" width="820" alt="Generation details with historical source and outfit setting, and a reminder that restoration starts text-only">

## Contract and evidence

The [Precise Reference guide](https://docs.novelai.net/en/image/precisereference/) and [V5 release](https://journal.novelai.net/precise-reference-v5/) confirm feature availability, cost, the V5 range and the control differences. The [image API](https://image.novelai.net/docs/) and [OpenAPI schema](https://image.novelai.net/docs/openapi.json) describe five director reference arrays. The generic schema still describes padded images, strength 0–1 and a subset of the caption values. It does not fully describe V5.

| Exact model IDs | Arc controls | Reference preparation |
| --- | --- | --- |
| `nai-diffusion-4-5-full`, `nai-diffusion-4-5-curated` | Strength 0–1, Fidelity 0–1 | Fit the entire image on 1024 × 1536, 1536 × 1024 or 1472 × 1472. Center on opaque black, choosing the least unused area. |
| `nai-diffusion-5-full`, `nai-diffusion-5-curated` | Strength 0–5, Prefer same outfit off by default | Select the closest of 97 aspect ratios by log distance. Proportionally fill, center crop and preserve alpha. |
| Other IDs, effort variants and edits | Disabled | No model substitution or fallback request. |

Arc defaults Strength and V4.5 Fidelity to 1. Sliders use 0.05 increments. Only nonnegative values are exposed. Input is a single still PNG, JPEG or WebP up to 20 MB and 40 megapixels. Browser decoding applies image orientation. Rendering from the stored original to a clean PNG strips metadata. Browser resampling can differ from NovelAI’s own client. V5 canvases have long sides from 1024 to 4096 in steps of 64, with the largest multiple of 64 on the short side that keeps area within 1024².

The implementation sends one JSON POST to `/ai/generate-image`, with the chosen model unchanged, `action: generate`, `n_samples: 1` and the usual prompt and negative caption structures. Only a confirmed reference adds these fields under `parameters`.

| Field | Single array element |
| --- | --- |
| `director_reference_images` | Bare base64 of the exact prepared PNG |
| `director_reference_descriptions` | `{"caption":{"base_caption":"character","char_captions":[]},"legacy_uc":false}` with `character_mainoutfit` for V5 when enabled |
| `director_reference_information_extracted` | 1 |
| `director_reference_strength_values` | Strength as displayed |
| `director_reference_secondary_strength_values` | 1 minus Fidelity on V4.5, zero on V5 |

The precise mappings, fit heuristics, V5 buckets and outfit caption rely on integration evidence. Compare novelai-bridge’s [wire projection](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/generation/wire/references.rs), [types](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/generation/references.rs), [padding](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/image/fit.rs) and [V5 fitting](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/image/reference_bucket.rs) with Aaalice NAI Launcher’s [request builder](https://github.com/Aaalice233/Aaalice_NAI_Launcher/blob/599f78642c42e3b16e33c5d84988efd459d4e25d/lib/core/network/request_builders/director_reference_payload_builder.dart), [outfit mapping](https://github.com/Aaalice233/Aaalice_NAI_Launcher/blob/599f78642c42e3b16e33c5d84988efd459d4e25d/lib/core/enums/precise_ref_type.dart) and [V5 fitting](https://github.com/Aaalice233/Aaalice_NAI_Launcher/blob/599f78642c42e3b16e33c5d84988efd459d4e25d/lib/core/utils/precise_reference_bucketer.dart). These are community implementations. Neither the exact V5 wire format nor its rasterization is guaranteed by the generic schema.

## Verification

Chromium walkthrough with disposable Book data, a drawn fixture and intercepted subscription and generation requests. All other external requests were blocked.

- At 390 and 430 px, chose a Studio Look, replaced it from a Codex slot, switched families, selected from Gallery and uploaded a local file. Inspected Final prompt and submitted simulated generations on all four models, including V4.5 Curated with adjusted Fidelity and V5 Full at Strength 5.
- At 320 px, inspected the protected state, cancellation and one-image approval. Removed a reference, re-enabled protection and inspected a text-only submission without director fields.
- Kept the images, inspected a recipe at 1366 × 900 and restored it without artwork. Explicitly chose the local file again. Reloaded the draft and confirmed that its next approved upload matched the previous PNG.
- Approved the same draft concurrently in two tabs and observed one intercepted POST. After a simulated 503 response, only explicit retry approval produced a second request with the same payload. Deleting the selected Gallery source during approval invalidated the preview and blocked submission.
- Exported and imported the disposable Book. The reference names survived without copying prepared PNGs or spending permissions into the recipes.

The guarded regressions cover model-specific settings, exact serialization, stale inputs, retries, duplicate claims, draft persistence and Book copy behavior. No authenticated or paid experiment was performed. Manual verification would still be needed for live acceptance of the four model payloads, browser CORS, actual billing, image quality, V5 cropping and outfit behavior. Physical phone file pickers and keyboards remain unverified.
