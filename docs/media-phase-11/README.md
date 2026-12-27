# Reuse an illustration’s style

In **Media → Create**, choose NovelAI V4.5 Full or Curated and open **Vibe Transfer**. Select one Gallery still, Book style still or local PNG, JPEG or WebP. Book style text, character prompts and positions remain editable. If the Book has ordinary style stills, choose **Use Book style text only** or skip the style before generation. Choosing a Vibe never turns a still into an image-to-image input.

| Spending protected · 320 px | Encoding · 390 px | Ready · 430 px |
| --- | --- | --- |
| <img width="208" src="protected-320.png" alt="Unencoded Vibe with spending protection"> | <img width="234" src="encoding-390.png" alt="Encoding the selected still"> | <img width="258" src="ready-430.png" alt="Cached Vibe and extraction settings"> |

**Encode · 2 Anlas** sends a metadata-free copy of the selected image to NovelAI. This requires spending permission for the current connection. Check usage before trying again after an interrupted request. **Generate image** is a separate action with its own estimate. One encoded Vibe adds zero Anlas to that estimate. Strength changes reuse the encoding. Under **Advanced Vibe settings**, each uncached Information Extracted value requires a new purchase. Return to a cached value to reuse it. You can turn spending protection back on for eligible free generations.

**Save as Book style** remembers one Vibe on this device. Choose it again under **Vibe Transfer**. **Remove** detaches it from Create, **Art direction → Forget Book Vibe** clears the Book selection and **Delete cached encoding** removes the current variant across drafts. Encoding requires Web Locks so two tabs cannot buy the same encoding concurrently. Clearing browser storage loses local encodings. Missing or changed illustrations require an explicit replacement. Precise Reference and Vibe Transfer are mutually exclusive.

**Gallery → Recipe** records the original settings. Restoring a recipe leaves artwork detached. Select the same image to reuse those settings. Backups carry recipe history without local encodings, upload data, connection fingerprints or spending permissions.

<img src="recipe-desktop.png" width="820" alt="Historical Vibe settings in Gallery on desktop">

## Provider evidence

The [Vibe Transfer guide](https://docs.novelai.net/en/image/vibetransfer/) documents pricing and extraction. The [image API](https://image.novelai.net/docs/) and [schema](https://image.novelai.net/docs/openapi.json) describe POST /ai/encode-vibe, the binary response and the generation arrays. The encoded-only mapping follows novelai-bridge at 68dbfdb8aaf4f299c556cf3360409b7582ab0886, specifically its [encode body](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/vibe/wire.rs), [model keys](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/model/registry.rs) and [reference serialization](https://github.com/rhnu/novelai-bridge/blob/68dbfdb8aaf4f299c556cf3360409b7582ab0886/src/generation/wire/references.rs).

- Encode uses the exact model ID, bare base64 image and information_extracted. Arc uses its existing browser pixel preparation with a 1600 px longest edge limit. No mask or seed override.
- Generation sends bare base64 of the returned binary in reference_image_multiple, the chosen strength in reference_strength_multiple and normalize_reference_strength_multiple set to false. The raw-image extraction array is omitted. The generic schema does not fully document this distinction.
- IndexedDB isolates variants by original content digest, exact V4.5 model, connection fingerprint, extraction and format version. No provider bytes in queued jobs. No automatic retries or model substitutions.
- V5 is excluded pending confirmation of wire compatibility and pricing. Live acceptance, CORS, actual charges and visual fidelity remain unverified.

## Mocked Chromium walkthrough

A disposable Book and drawn fixture were used with intercepted subscription, encoding and generation responses. Checked protected encoding at 320 px, explicit encoding at 390 px, Strength reuse, changed and restored extraction and generation with protection on at 430 px. Reviewed the kept still at 1366 × 900 and restored its recipe without a POST. Reused the Book Vibe and identical Gallery content, reloaded, deleted the cached encoding, simulated a 503 and retried explicitly in two tabs. Only one additional encode POST was observed. No live generation or encoding was performed.
