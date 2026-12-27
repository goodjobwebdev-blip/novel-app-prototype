# NovelAI composition and Book styles

Open **Media → Create** in a Book, or select a passage and choose **Illustrate selection**. With a NovelAI favorite and Book stills, choose how to handle the style before generating.

| Before · 390 px | After · 390 px |
| --- | --- |
| <img src="before-conflict.png" width="260" alt="Generation blocked by two style stills"> | <img src="after-conflict.png" width="260" alt="Three actions to resolve the conflict in Create"> |
| <img src="before-style.png" width="260" alt="Book defaults with two stills"> | <img src="after-style.png" width="260" alt="Art direction sheet with text only, skip and provider choices"> |
| <img src="before-review.png" width="260" alt="Preset and Book style follow the lettering in the old preview"> | <img src="after-review.png" width="260" alt="Expandable prompt sections, character counts and lettering guidance"> |

- **Use Book style text only** applies the wording for one request. The Book's preferred framing and pictures stay out. You can still choose a size. This action needs saved style wording.
- **Skip Book style this time** excludes all three. Neither choice removes an explicit reference, even when it is also a Book still.
- **Choose image-reference provider** lists favorites with room for the selected pictures. Confirm the provider, review the model settings and check Final prompt. Choosing a provider sends no images. NovelAI card edits stay with the draft. Other providers use the usual Studio descriptions.
- Use **Art direction → Use Book defaults** to cancel an override. The next successful submission also restores defaults. A missing still can stay in the Book when you choose text only or skip.

| Explicit conflict · 320 px | Compatible favorite · 320 px | Local stills and final text · 390 px |
| --- | --- | --- |
| <img src="conflict320.png" width="220" alt="Explicit Harbor reference and both Book stills stay local"> | <img src="included320.png" width="220" alt="Only the explicit Harbor image will go to the selected provider"> | <img src="after-images.png" width="220" alt="Two excluded Book pictures above a prompt ending with multiline lettering"> |

## Check wording before submitting

**Enhance** still sends only the editable prompt, guidance and task/model information to Support on request. Check the suggestion before applying it. Add individual Looks through **Character prompts → From Studio**. To check the result, open **Final prompt**.

The base prompt combines your wording, the applied creative preset, approved scene descriptions and the active style. Studio captions and manual cards have separate positive and negative slots. A cast member's Codex description stays out of the scene text. The composer skips exact repeated instructions and matching plain tags across fields. It leaves intentional repetition in the author's text, weighted spans and the wording of individual captions alone. Review paraphrases and conflicting directions yourself.

Start lettering with `Text:` at the end of the editable scene. Use one newline within a sign and a blank line between signs. The composer places all instructions before the block, including when a preset contributes another inscription. **Advanced details** shows the exact positive and negative caption JSON. A random seed is chosen later by the provider adapter.

**Reuse prompt and settings** reconstructs the author's original text, including whitespace and lettering. New records can store a second range of offsets into the saved prompt. Older continuous prefixes still work. No second copy of the manuscript passage is needed. Recheck the current style, cast and scene context before generating again.

## Local length guidance

| Model | Approximate prompt budget | Lettering, including spaces and newlines |
| --- | --- | --- |
| V4.5 Full and Curated | 512 T5 tokens across the base and characters | 118 characters, English only |
| V5 Curated | 703 effective tokens in the base | 374 characters |
| V5 Full | 1,471 effective tokens in the base | 750 characters |

The [model guide](https://docs.novelai.net/en/image/models/) provides the prompt budgets. For lettering the UI follows the dedicated [text rendering guide](https://docs.novelai.net/en/image/textrendering/), which specifies characters. See also [character placement](https://docs.novelai.net/en/image/multiplecharacters/). Counts use Unicode code points locally. Neither token usage nor glyph rendering can be predicted from these counts. Overlong lettering gets a warning. The app's separate 32,000 UTF-16 unit field validation can block submission. Text stays editable.

## Browser playtest

| Ordered captions · 430 px | Back to manuscript · 390 px |
| --- | --- |
| <img src="cast-review.png" width="245" alt="Two characters with positions, individual lengths and negative prompts"> | <img src="passage.png" width="245" alt="Russian passage selected again in the original scene"> |

Chromium used disposable local data and intercepted responses for Support, subscription checks and image generation. All other external requests were blocked. The Book had two recurring characters with Winter and Summer Looks, two style stills and an already illustrated scene.

- Checked 320 × 640, 390 × 844, 430 × 932, 844 × 390 landscape and 1366 × 900 desktop. Inspected the review sheet, controls and wrapped text.
- Selected Russian prose, approved scene context, applied and undid a simulated English enhancement, added Looks, edited positive and negative captions, applied a cinematic preset and snapped V5 positions to the V4.5 grid.
- Compared intercepted V5 Full and V4.5 Curated requests with the preview. Checked both copies of the base prompt, the base negative and both full caption objects including order and positions. No images accompanied the NovelAI requests.
- Checked skip, text only, restoration of defaults, explicit reference conflicts, cancelled and accepted provider changes, parked drafts, Gallery reuse and overlong text. Kept an illustration, checked the Storyboard and returned to the original selected passage.

This playtest covers browser behavior with simulated responses. Live image quality, provider acceptance, Cyrillic rendering and physical phone keyboards remain unverified.
