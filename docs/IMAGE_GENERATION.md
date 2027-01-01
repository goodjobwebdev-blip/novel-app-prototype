# Media workspace

In a Book, open [Character Studio](media-phase-6/README.md) with the people icon. Choose a character and a Look, then check the proposed inputs before opening Create. Tap **Characters** in Create to add or change a cast member without replacing the draft. After Review, use **Save to Look** on a kept still in this Book to link it to an appearance.

Open **Media** with the picture button in the Library, manuscript or Chat. On a phone, use **Gallery**, **Create** and **Review** along the bottom. **Activity** in the header opens the device queue from any tab. Back closes the top sheet, then the viewer. From a Gallery shortcut, Back returns to the selected tile. Leaving Media returns to your writing or unsent conversation.

| Find a portrait | Open the original | Animate it |
| --- | --- | --- |
| <img src="media-phase-1/gallery.jpg" width="216" alt="Gallery with saved stills and a five-second video"> | <img src="media-phase-1/viewer.jpg" width="216" alt="Full-screen portrait with variation and animation actions"> | <img src="media-phase-1/create.jpg" width="216" alt="Video draft with a first frame, motion prompt and five-second settings"> |

The editor and Chat open Gallery in **This book**. **All on device** lets you browse other books without changing the destination of your next generation. The Library has its own draft and starts with the device collection. The private Visual Novel gallery stays separate. Only explicitly saved copies appear in Media.

Each book remembers its prompt, enhancement guidance, ordered references and output choices in this browser. Profile settings return to the same draft. If a favorite disappears, choose another compatible model before submitting. If saving fails, keep the page open and edit again to retry. Deleting a book also deletes its local draft. An older draft with no book identity is recovered once in an empty Library draft.

If another tab saved a different draft, keep this page open. **Keep both** saves your edit and puts the other version under **Other drafts**, including its pictures. Unresolved changes live in this tab until saved. In the expanded prompt editor, choose **Apply** before reloading. Closing a changed expanded prompt asks before discarding your edits.

See the [mobile walkthrough and audit](media-phase-4/README.md) for updated layouts and recovery examples.

## NovelAI inpainting

Open a saved still in **Gallery → Edit area**. Choose a V4.5 Full, V4.5 Curated or V5 Full favorite, paint what should change and describe the result. Raise **Inpainting Strength** for a bigger change. Review the selection and estimated Anlas charge before approving. Hold the edited image to see the original. **Keep** saves a new version at the original dimensions. See the [illustrated walkthrough and provider evidence](media-phase-12b/README.md).

## Area edits and Book backups

**Keep**, Book export and import allow up to **20 MiB (20,971,520 bytes)** per still or thumbnail, including the exact limit. The 40-megapixel limit still applies. The size that matters for an area edit is the final PNG at the original dimensions, after restoring the pixels outside the brush. A small JPEG can expand past the limit.

Before a paid edit, Arc checks the full-size PNG of the original. OpenAI uses the normalized PNG prepared for submission. NovelAI checks the local full-resolution encoding, even though it sends a smaller fitted image. If this baseline is already too large, choose another image or prepare a separate smaller copy yourself. This is conservative because the new pixels can change compression in either direction. Arc also checks estimated free space for the full-resolution result when the browser reports it. Storage can still run out during a request.

If the finished PNG crosses the limit, choose **Download full PNG** in the editor, Queue or Review. This saves the exact local result without sending another request. The original stays untouched. Closing the editor or choosing **Decide later** leaves the result on this device. It cannot be kept in a Book or synced. Download and verify the file before discarding it, clearing the queue or deleting the Book.

An oversized picture saved by an older version blocks Book export and sync. In **Gallery**, look for **Over 20 MiB**. If versions are grouped, select the flagged version, then choose **More → Download image**. Verify your separate copy before deciding whether to remove it. Existing references can prevent deletion. Import also rejects an oversized backup before installing the Book. Retain the backup and use the original device to recover the artwork. Arc never shrinks or omits a saved picture to make a backup fit.

## NovelAI variations

Choose **Gallery → Make variation** or select one base image from **Gallery**, **Codex** or **Upload** in **Media → Create**. Use a V4.5 or V5 Full or Curated favorite. Tap the prepared PNG to inspect its framing. Higher **Strength** allows greater changes. Adjust **Noise** in **Advanced settings**. Every base image requires spending permission and approval, including on Opus. See the [illustrated walkthrough, pricing and provider evidence](media-phase-12a/README.md).

## NovelAI Vibe Transfer

Choose one still in **Media → Create → Vibe Transfer** with V4.5 Full or Curated. Encode explicitly for 2 Anlas, then reuse its style at different strengths. Save a Book Vibe locally or remove a cached variant in Advanced Vibe settings. See the [walkthrough and provider evidence](media-phase-11/README.md).

## NovelAI Character Reference

In **Media → Create**, select a NovelAI V4.5 or V5 Full or Curated favorite. **Character Reference** lets you choose one existing illustration while keeping the prompt editable. Inspect the prepared image and the additional 5 Anlas charge. **Remove** returns to text only. See the [walkthrough, screenshots and provider contract](media-phase-10/README.md).

## NovelAI character prompts

Select a NovelAI V4.5 or V5 favorite in Create. Put the scene in **Prompt**, then open **Character prompts** to add manual descriptions or choose text-only identities and Looks from Studio. Order the cards, edit what to include and avoid, and optionally position the cast. Check the [illustrated guide](media-phase-7a/README.md) for model limits, reference conflicts and the exact request preview.

For a style with saved pictures, choose **Use Book style text only**, **Skip Book style this time** or **Choose image-reference provider**. Choose just one image mode for NovelAI. A base image, Character Reference and Vibe Transfer are mutually exclusive. Check the [composition and Book styles walkthrough](media-phase-8c/README.md) for local length guidance, lettering, picture handling and the expandable review.

## Revisit a NovelAI illustration

Open a kept image in **Gallery → Recipe**. Expand the prompt, character, style or sampling sections to inspect and copy the recorded values. **Use saved recipe** opens the full text, editable character cards and original output choices in Create. **Reuse prompt with current settings** starts with the author's wording and current Book defaults. Base images, Character References and Vibes appear as history only. Select the artwork again to send it. Both choices leave generation to you. See the [saved recipes walkthrough and screenshots](media-phase-9/README.md).

## Create alternatives

In **Create**, tap **Presets** below the prompt. Search by task or browse the categories, favorites and recent choices. Choose **Character portrait**, pick a name from the Book’s Codex or type a subject, then adjust the lighting, composition and instructions. **Apply preset** returns to Create without sending anything. Add a character sheet separately under **Codex**. Tap the active preset to adjust, remove or replace it. Your own prompt stays editable.

**Save current setup** copies reusable instructions and output suggestions into a form. Check the visible text before saving. Supply instructions if you started without a preset. The form leaves out the author prompt, subject, passages, images, keys and number of outputs. Choose **This Book** to include the preset in Book backups and sync, or **All Books on this device** for a local shortcut. To duplicate a built-in, open it and use **Save as custom preset**. Use **Edit** beside a custom preset to rename or delete it. Existing drafts and results keep their own copies.

Choose 1, 2, 4 or 8 outputs. One is the default. Inspect **Final prompt** and the ordered pictures. Multiple outputs require confirmation of the model, settings, total estimate and separate requests. Video also requires checking the approval box. **Cost unavailable** means the app cannot estimate the charge. Supported models offer an optional seed under **Model and output**. Leave it empty for provider randomness. Alternatives step through different seeds. Repeating a seed does not guarantee identical results.

Open the group in **Activity** to follow each output or cancel queued work. Stopping local waiting can still incur provider charges. Check an existing ticket when available. Starting an individual retry without a ticket may charge again. In **Review**, choose one batch or use **Review across all books**. Select two previews for A/B comparison. **Keep selected** postpones the others. **Undo** changes that selection and **Finish review** applies the decisions. Reopen the group to see later arrivals.

In Gallery, open a saved alternative and tap **More → Show saved batch**. Select items to organize them together. **Compare outputs** compares alternatives independently of version groups. Use **Assign to scene** to link an individual result or make an already linked result primary. For a scene generation the first kept item fills an empty draft. Later keeps preserve its primary choice.

If a connected Book may lose media information from an older client, **Decide later** leaves both versions alone. **Import cloud recovery copy** allows comparison in a separate Book. Review the [sync safeguards](media-phase-4-1/README.md) and [Phase 5 walkthrough](media-phase-5/README.md).

## Illustrate a passage

Select manuscript prose and tap **Illustrate selection**. Create opens with the visible words in an editable prompt. The previous unsent prompt, guidance and references are available under **Other drafts** in this Book. Opening the draft makes no model request.

Open **Scene context** to check the Book, chapter, scene, draft and original excerpt. Edit or remove the excerpt in **Prompt**. Descriptions start unchecked. Choose a character or location's artwork independently with the Codex picker. **Unlink draft** removes the destination and suggested descriptions. Review the editable prompt and individual references separately.

**Enhance** sends the editable prompt, guidance and model information to the Support text model. The selected words will be sent if you leave them in the prompt. Descriptions, style instructions and image files are separate. **Final prompt** shows the combined text, provider, output settings, ordered pictures and available estimate. Only **Generate** submits the media job. The resulting saved prompt can contain the selected words.

Use the existing Review controls. **Keep** links the result to the original draft if it still exists. Back from Media returns to the passage. If the words moved or changed, the app explains why it opened the scene without selecting text. Missing drafts never redirect to another version.

## Set a Book style

In the Book's Create tab, tap **Art direction**. **Edit for this Book** saves optional instructions, preferred framing and up to four saved stills from this Book. **Adjust this request**, **Use Book style text only** and **Skip Book style this time** apply to one successful queue submission. To cancel either choice before generating, select **Use Book defaults**. Shared profiles, existing jobs, Chat proposals and private Visual Novel generation keep their own settings.

The final prompt uses your wording, preset instructions and inputs, approved descriptions, then the active style. NovelAI keeps character captions separate and places the entire `Text:` lettering block last. Explicit references come first. A style still already chosen by ID appears only once. Style images count toward the model limit and can change the generation task. A video model with one image input uses that picture as its first frame. Remove extra stills, change model or skip the style as needed. For unsupported ratios, choose a size under **Model and output** or use model framing this time. A missing style image needs removal or replacement before using that style.

For other providers, **Reuse prompt and settings** restores the base wording and available explicit pictures. Confirming replacement parks your unfinished draft. Reusing an item from the grid starts without a scene destination. To illustrate a specific scene, start from that Storyboard row. Choose descriptions for the current scene and check its current Book style before generating. This keeps previous styles out of the editable text.

## Browse the storyboard

Open a Book's **Gallery → Storyboard**. Expand chapters in Outline order, or tap **Missing art** for gaps on main manuscript drafts. Open a row to choose a draft, link a saved image or video, change the primary, or create artwork. Tap the picture to use the viewer and version tools. **Unlink** removes only this association. Deleting a scene leaves kept files in Gallery. Each draft has its own primary. A playable scene with manuscript alternatives shows only those alternatives and does not count toward main manuscript coverage.

**Open manuscript** takes you to the chosen draft without promoting it. **Return to storyboard** restores the chapter view and row. See the [illustrated walkthrough and verification notes](media-phase-3/README.md).

## Set up and generate

1. Open the gear to edit the active Image or Video profile under **Settings → AI → Models**. Check **Provider API keys**. An explicit visual-generation key takes priority. NanoGPT and OpenAI otherwise use the matching provider key in the originating book’s saved AI settings, then global AI defaults. Pruna uses the LiteLLM connection from AI settings; its optional image-specific LiteLLM key overrides the AI-settings LiteLLM key.
2. Expand **Add a favorite model**, then refresh models or load the curated Pruna catalog. Favorites record explicit T2I, I2I, T2V, and I2V capabilities, source limits, dimensions, video resolutions, and defaults. OpenAI GPT Image 2.5 favorites also support Low, Medium, High, Extra high, Maximum, and Auto quality.
3. In **Create**, choose **Image** or **Video**. Without references, the app uses text-to-image or text-to-video. Choose **Codex** from a Book, **Gallery** or **Upload** to use image-to-image or image-to-video. Use the arrows to reorder references. The first still is the starting frame for a single-frame model. Open the model row to choose an available model, size or video options. If the model accepts fewer references, remove extras or change model. Check the destination and estimated cost before pressing **Generate image** or **Generate video**.
4. Chat uses `propose_image_generation` with an optional `task`. Chat creates an editable proposal only; the user reviews the draft, selects source images if needed, and presses **Generate** to approve and queue it in one action. Approval and the queued request are saved together; a failed save leaves the proposal unapproved.
5. Each approved output has its own immutable request with the prompt, task, model, options, source bytes, and source chat/book. In Create, wait for the button to become available again after a successful save before requesting another result. Check **Final prompt** beside Generate for the effective request. Changing or deleting a Gallery source cannot replace the queued pixels. For NovelAI, a changed or deleted base image blocks dispatch.
6. **Keep image/video** saves a result to the shared gallery. The viewer zooms still images, plays videos with native controls, shows provider metadata, and downloads the original MIME type.

### Try a different prompt

Enter a **Prompt**. Expand **Guidance** to type an instruction or tap a shortcut such as **Portrait** for a still or **Improve motion** for video. Edit the inserted wording or tap again to remove the unchanged line. See [NovelAI enhancement](media-phase-7b/README.md) for model selection and examples. Only **Enhance** sends the current prompt, guidance and task/model description to the Support text model. The action sends no pictures and queues no generation. Use **Stop enhancement** to interrupt it.

Tap **Original** and **Suggested** to switch between full-width views. Edit the suggestion and choose **Apply**, or **Cancel** to keep your current draft. Generate uses the accepted prompt you can see. **Undo** brings back the previous wording. **History** holds up to ten earlier versions for this draft. **Restore** swaps wording without submitting. **Clear history** keeps the active prompt. Books, Library and individual Chat proposals have separate drafts. Older drafts continue to use their selected wording and custom instructions.

### Choose artwork in order

In a Book, tap **Codex** and search by entry name or category. Expand an entry to choose its cover or a specific variation in a reference slot. **Default** marks the entry’s existing choice. To combine a character sheet with an environment, select each still, then tap **Use selected**. The picker reads local artwork only. It never adds other images from that entry.

Check the numbered previews, source names, provider and capacity below the prompt. Use the arrows, **Replace** or × to change the selection. If a model accepts fewer inputs than shown, remove extras or change model. A missing, changed or newly hidden Codex image needs to be selected again. **Generate** freezes the approved bytes in the queue. For Codex sources the app renders a clean copy from the stored still, up to 1,600 pixels on the long side. The slot thumbnail is only for browsing.

See [Phase 2 screenshots and verification notes](media-phase-2/README.md).

In **Settings → AI → Models**, open the Image profile your book uses. Expand **Add a favorite model**, select **NanoGPT**, and click **Refresh models** to replace the cached list. Search for `Image to image` or a model ID such as `krea-v2-medium-turbo/text-to-image`. The task labels show whether a model accepts reference images, even when its ID ends in `text-to-image`. Click **Favorite** and save the profile. For an existing favorite, choose **Update capabilities** after refreshing to apply the new options.

Size tiles show pixel dimensions and their ratios when available. NanoGPT models without pixel dimensions use the provider's own ratios or resolution presets, such as `2.35:1`, `auto`, or `2K`. The selected value goes directly into the request's `size` field. The default is 1024×1024, then 1:1, then the first listed size. The gallery shows actual dimensions after generation. The app rejects disabled sizes, unsupported combinations, and unknown aliases.

## Provider adapters

| Provider | Discovery and initial scope | Generation |
| --- | --- | --- |
| NanoGPT | `/api/v1/image-models?detailed=true` and authenticated `/api/v1/video-models?detailed=true`; explicit capability metadata is retained | Images use `/v1/images/generations` with `imageDataUrl(s)` for references. Video uses `/api/generate-video`, persists `requestId`/`runId`/`id`, and polls `/api/video/status`. |
| OpenAI | Current documented models are `gpt-image-2.5-sunburst` and `gpt-image-2.5-flare`; `gpt-image-2` and earlier GPT Image models remain available for compatibility | T2I uses `/v1/images/generations`. I2I uses multipart `/v1/images/edits` with repeated `image[]` parts. OpenAI video is not enabled in this product. |
| Pruna | Curated T2I models plus `p-image-edit`, `qwen-image-edit-plus`, `wan-i2v`, `p-video`, and `wan-t2v` | Sources upload through `/v1/files`; `/v1/predictions` receives exact model-specific fields, and async jobs persist IDs for status polling and authenticated delivery. |

Pruna’s aspect-ratio models receive `prompt` and an allowed `aspect_ratio`. P-Image Edit accepts 1–5 ordered references in `images` and Qwen Image Edit Plus accepts 1–2 in `image`. The UI represents ratios with approximately one-megapixel presets: 1024×1024, 1344×768, 768×1344, 1536×672, 672×1536, 1216×832, 832×1216, 896×1120, 1120×896, 896×1152, and 1152×896, filtered to each model’s supported ratios. `z-image-turbo` instead receives the selected preset’s explicit `width` and `height`. Saved unknown Pruna model IDs and unsupported model/size combinations are rejected rather than submitted with a guessed schema.

The Pruna catalog displays a flat estimated USD cost per successful image: `$0.025` for `qwen-image`, `$0.0001` for `flux-2-klein-4b`, and `$0.005` for each other listed model. Pruna’s prediction response does not report actual per-request billing, so gallery cost metadata for Pruna is this static catalog estimate—not provider-reported billing.

Sources: [NanoGPT image models](https://docs.nano-gpt.com/api-reference/endpoint/image-models), [OpenAI image generation and editing](https://platform.openai.com/docs/guides/images/image-generation), and the checked/curated Pruna API contracts used by the product.

NanoGPT and OpenAI requests go directly from the browser to the selected provider. Pruna requests go through the configured LiteLLM gateway because Pruna does not allow this app’s browser origin through CORS. Provider CORS policy, account/model access, API changes, and balance still apply. Automated tests use provider fixtures; they do not make paid requests or prove live account access.

### Pruna browser connectivity

For the detailed frontend contract, gateway configuration, authentication pitfalls, CORS, deployment, and troubleshooting, see [Pruna AI through LiteLLM: standalone article (Russian)](PRUNA_LITELLM_INTEGRATION.md).

Pruna submissions use asynchronous mode (without `Try-Sync`) and save the prediction ID before polling. Upload, prediction, status, and authenticated delivery requests all use a LiteLLM pass-through route, while Pruna file URLs embedded in prediction bodies remain upstream Pruna URLs.

Open **Global Settings → AI → Connections**.

1. Select **LiteLLM** under **Connection provider**, without changing the active text provider.
2. Keep **LiteLLM base URL** set to your text endpoint, for example `https://ai.example.com/v1`.
3. Set **Pruna gateway URL** to the public HTTPS pass-through root, for example `https://ai.example.com/integrations/pruna`. Include any public proxy prefix and check the preview before saving.
4. Enter a restricted LiteLLM virtual key under **Pruna / LiteLLM media API key**, or leave that override empty to use **API key for LiteLLM**.
5. Click **Save connections**.

With the override blank, the app replaces a final `/v1` with `/pruna` or appends `/pruna` to the base path. A text endpoint at `/ai/v1/` gives `/ai/pruna`. Use the explicit field for the distinct pass-through below. The browser stores the connection locally.

If **Pruna source upload failed** shows HTTP 422 with both `body.purpose` and `body.file` missing, check whether LiteLLM selected the generic Files handler. Keep the multipart field `content` and follow the [upload-only check](PRUNA_LITELLM_INTEGRATION.md) before trying any generation.

The browser key authenticates to LiteLLM, not directly to Pruna. The actual Pruna provider key belongs only in the gateway's `PRUNA_API_KEY` environment variable.

A matching LiteLLM configuration is:

```yaml
general_settings:
  pass_through_endpoints:
    - path: "/integrations/pruna"
      target: "https://api.pruna.ai"
      include_subpath: true
      forward_headers: false
      auth: true
      headers:
        apikey: "os.environ/PRUNA_API_KEY"
```

Keep `forward_headers: false`: forwarding the browser's `Authorization: Bearer <LiteLLM virtual key>` makes Pruna use that token instead of the valid server-side `apikey`, returning `401 Unauthenticated`. Sending an empty Authorization header or replacing its bearer value with the Pruna API key also fails. `auth: true` still authenticates the incoming browser request before forwarding.

The app submits the model using `x-pass-model`. LiteLLM strips the `x-pass-` prefix and forwards it as `model` even with general header forwarding disabled. JSON content types are set by the gateway's HTTP client, and multipart uploads are rebuilt with their own boundaries. Upload, polling, and delivery requests need only the server-side `apikey` upstream. Deploy this client header change and the gateway configuration together; an older client sending only `Model` requires updating.

Set these variables only in the LiteLLM process environment on the VPS; do not expose them to Vite or this repository:

```dotenv
PRUNA_API_KEY=<Pruna provider secret>
LITELLM_CORS_ORIGINS=https://webdev.serveblog.net:9446,https://goodjobwebdev-blip.github.io
```

For local development, also allow `http://localhost:5173` and, if used, `http://127.0.0.1:5173`. CORS origins contain only scheme, hostname, and port—not the GitHub Pages `/novel-app-prototype/` path. The gateway must be available over HTTPS. Confirm that an unauthenticated request to the pass-through route returns `401`; custom pass-through authentication can depend on the installed LiteLLM version or edition. Never use the LiteLLM master key in the browser. Use restricted virtual keys with small budgets and rate limits.

A browser network error can still represent gateway CORS, connectivity, TLS, or a rejected redirect. Check Pruna's prediction history before starting a new generation to avoid duplicate charges; a recorded prediction ID can resume the existing job. Do not use a public CORS proxy or `no-cors`: source images are private and opaque responses cannot be read by the app.

## Review and comparison

**Review** shows a count of undecided results from all books on this device. Start a batch to freeze the list. Later completions wait for the next batch. Tap **Original** or **Starting frame** to inspect the first reference, then **Result** or **Video result**. Wide layouts show both together. A missing original does not prevent review.

| Check an interrupted job | Inspect the starting frame | Review the video |
| --- | --- | --- |
| <img src="media-phase-1/activity.jpg" width="216" alt="Activity with a recoverable provider request"> | <img src="media-phase-1/starting-frame.jpg" width="216" alt="Starting frame selected"> | <img src="media-phase-1/review.jpg" width="216" alt="Video result paused in Review"> |

**Keep**, **Decide later** and **Discard** target the result only. Swipe right, up or left respectively, or use the buttons. For video, swipe only on the strip below the player. **Undo** is available even on the summary. Back with staged choices offers **Resume review** or **Exit without saving**. Check the counts before **Finish review** permanently deletes discarded results. If the transaction fails, retry from the summary. Open kept results in Gallery to reuse them. Deferred results stay in Review.

## Queue, badges, and recovery

**Create** shows recent previews and pending work. Open **Activity** to expand a request, check progress or see earlier generations. **Manage queue** separates cleanup from recovery.


The Chat **Generation tool** popup contains a live queue for that proposal, including each queued prompt, progress, results, Keep/Discard, retry, and cancel controls. It stays open after Generate so you can edit the next draft, queue more generations, and review results without reopening the tool. Closing it preserves the draft and shows the same jobs below the chat proposal.

The queue lists the newest request first. Each card shows its device-local request number (starting at #0) and the beginning of its prompt. Status changes update the same card in place. **Open latest result** opens the most recently finished available image or video in the current queue, including results beyond the displayed page.

The Media buttons in the Library and book workspace show queue badges. An exclamation mark takes priority when failed or interrupted jobs need attention; otherwise the badge shows the number needing review, then the number active (counts above nine display as `9+`). Open Media and select **Activity** for the full queue and controls.

Workspace starts and owns the in-browser queue coordination while the app is open. Jobs and results are in IndexedDB, so moving between books, Chat, Media, and Settings does not move or lose them. Each provider runs up to three requests in parallel; providers can also run concurrently. New requests fill free slots while earlier ones are still running, and further jobs wait in queue order. The concurrency cap is enforced transactionally across tabs. Queue position and elapsed generation seconds are displayed. Browser Web Locks and transactional claims coordinate multiple tabs. Without Web Locks, transactional claims and stale heartbeat recovery prevent reusing an active claim.

**Clear saved from queue** hides only kept results from the standalone queue. Their gallery copies and chat attachments stay available. **Clear queue** removes all listed generations, including earlier history, from Activity. It cancels queued work, stops local waiting for running jobs, and discards unkept images (also from their chat results). Kept gallery images and their chat attachments remain available. You are asked to confirm if there is active work or an unkept result. **Remove from queue** clears one finished job; **Discard** also removes an unwanted result from this view. Clearing persists across reloads and does not affect new jobs added after you click.

Keep the app open while generating. Mobile OS suspension or closing the browser can interrupt network activity; there is no server worker or background completion promise. Queued jobs resume on return. With a saved provider ticket, **Check existing result** checks the same request. Interrupted synchronous requests are **not** automatically resubmitted: **Retry as new generation** is an explicit new request that may incur another charge. **Stop waiting** aborts local waiting; it cannot guarantee provider cancellation or a refund. Provider IDs, keys, and pending requests are not included in book backups.

Provider errors remain visible with explicit retry controls and key redaction. Storage headroom is checked before starting a request, and jobs/results commit with ownership checks so a late response cannot restore a cancelled/deleted job. PNG/JPEG/WebP provider downloads are bounded to 20 MiB and 40 megapixels. MP4/WebM outputs are bounded to 200 MiB and receive a locally generated poster thumbnail. Storage estimates cannot guarantee that a later write will succeed.

## Gallery, deletion, and backups

Search by display name, prompt, model or book. Combine the current scope with **All**, **Images**, **Videos** or **Codex**. The grid loads thumbnails and video posters in groups of 40. An older still without a thumbnail falls back to its original. Videos never play automatically.

Open **More** in the viewer to save a display name or mark a favorite. The prompt, Codex caption and slot defaults stay intact. Tap the heart to filter favorites. Open **Gallery options** (sliders) to choose a collection or **Unassigned**. Tap an active filter chip to clear it. A folder marks collection membership. In This book, **Primary** means the image is primary for at least one linked draft. Check Storyboard for the current main draft. The Gallery reference picker offers the same search and filters for stills.

Tap **Select**, mark individual images and videos, then tap **Organize**. Create a collection and choose **Add** beside each list you want. **Remove** only unlinks the selected items. Use **Gallery options → Manage collections** to rename or delete a collection. All media stays in Gallery. A selection from one Book can create a Book collection. Mixed selections create a device collection, accessible in **All on device**.

Turn on **Gallery options → Group versions** to collapse related stills. Tap a thumbnail below the preview to inspect another version or play a related animation. Choose **Compare** to switch between A and B on phones or see both on larger screens. Choose **Set cover** to change the representative tile. Each version keeps its own download, search results and actions. Deleting a version leaves the others intact. Animations also appear in **Videos**.

Open a still and choose **Make variation** or **Animate**. Your prompt stays editable and replacing existing references requires confirmation. Under **More**, **Add as reference** appends a still in order. For NovelAI, open **Recipe** to choose how to reuse the illustration. For other providers, **Reuse prompt and settings** restores the available recorded choices and flags missing inputs. Check the current model settings. Opening a shortcut never submits a generation. Variations, area edits and animations from a saved still in the same workspace record a parent when available. Choose **Make independent** before generating to start separate artwork. Ordinary references and shared prompt text do not create groups.

Use the arrows or swipe to browse. Pinch or use the zoom buttons for a still. **More** also contains details, original download, deletion and **Edit area** for stills. For a still in a Book, choose **Use in Codex → Visual reference** to add an independent copy to a slot, or **Primary illustration** to set the entry cover. Replacing an existing cover requires confirmation. Videos use an inline player and cannot be attached as Codex illustrations.

Removing a result from chat hides only that attachment. Deleting a chat/book removes its jobs and unkept outputs, but kept generated images remain in the gallery. Deleting a generated image from the gallery removes its chat attachments too. Uploaded Codex illustrations retain their existing entry ownership and undo behavior. Forked chats share visible kept images; they do not copy running requests or authorize new generation.

The existing IndexedDB meta store keeps draft fields, ordered source bytes and Gallery preferences in separate records. The workspace requires no database upgrade or reset. For comparison, a completed request may keep its first input until the result is kept, discarded or cleared. Masked edits release their payload on completion and look up the saved original.

Current Book backups and sync include an explicit catalog of Book-owned labels, favorites, collections, preferred covers, art direction, scene links and custom presets. Older backups can omit this catalog. Membership stores IDs only. Kept derivatives carry valid group and parent links. Importing an independent copy assigns fresh IDs and reconnects these links. Older backups open with empty organization and standalone items. Device collections stay local. Update all syncing clients before using these fields, as older writers can drop them. Kept media retain their original files and video posters. Local drafts, queued work, unkept results, comparison source bytes, provider request IDs and API keys stay out of book backups. Importing does not submit a generation.

## Leonardo.AI (experimental direct-browser transport)

Configure a separate **Leonardo.AI media API key** in **Global Settings > AI > Connections**, then **Save connections**. Leonardo is not a text provider and never falls back to another provider's key. In an Image profile, choose Leonardo.AI and favorite any of the six curated text-to-image models: Lucid Origin, Lucid Realism, FLUX Schnell, P-Image-Ideogram, Krea 2, and Krea 2 Turbo. Krea 2 and Turbo are distinct models, not aliases. Reference-image and video tasks are not enabled.

Each model has its own validated contract. Lucid exposes FAST/ULTRA; P-Image-Ideogram exposes VERY_LOW/LOW/MEDIUM/HIGH; Krea 2 exposes MEDIUM/HIGH. Schnell and Krea 2 Turbo have no quality/mode parameter. Seeds and style presets appear only on supporting models. Prompt enhancement defaults to OFF. Requests explicitly set private output and quantity 1, and snapshot model-specific options and contract version. Invalid options, prompt lengths and dimensions are rejected locally rather than rounded or silently replaced.

Lucid Origin offers exact-ratio presets: 1:1 (1024 × 1024, the default), 9:16 (720 × 1280), 16:9 (1280 × 720), 3:4 (768 × 1024), and 4:3 (1024 × 768). The selected dimensions are sent as `parameters.width` and `parameters.height`. For an existing favorite, click **Update capabilities**, enable the desired ratios, and save the profile; existing enabled sizes and the default are preserved. Other Leonardo models' presets are unchanged.

Without a key, the curated catalog remains usable for configuration. With a key, Refresh reads Leonardo's v2 models endpoint only. Discovery IDs are not guessed from names: an exact returned ID match is noted with its check time, otherwise account access/ID mapping remains unconfirmed. Discovery never expands the local parameter allowlists, replaces favorites automatically, or generates an image. Cached timestamps are historical checks, not proof of current availability.

Generate submits once to POST v2 generations, saves the returned ticket before polling the documented GET v1 reader, then downloads the image without the API Authorization header. Each poll allows at most five GET attempts (the initial attempt plus four retries) for network TypeErrors during fetch or response-body reading and HTTP 408/429/500/502/503/504. Retry delays use exponential backoff or Retry-After, bounded to 2–30 seconds with a 30-second cap; cancellation stops polling. Malformed JSON is not retried, and POST submissions are never automatically repeated. Saved tickets resume GET-only and require the original connection identity. API credits are not stored as USD cost. Kept images and model options survive portable book archives; keys, account fingerprints and provider tickets are excluded.

Live model access, v2-ticket/v1-reader compatibility and API/CDN CORS from the deployed app origin are **not verified** by fixture tests. Direct transport is experimental until those checks succeed. No Leonardo gateway or public CORS proxy is configured. If browser CORS blocks requests, a separately agreed private HTTPS gateway is required; do not use no-cors. No paid API calls have been made during implementation.

## Verification

`npm test` (the mandatory resource-limited runner) covers schema upgrades and book creation, provider key fallback, favorite validation, no generation before explicit action, concurrent claims, cancellation/late writes, interruption recovery, provider request fixtures, gallery ownership, backups, and the rendered proposal → queue → keep → viewer flow. Existing mobile gesture tests continue to exercise the shared zoom/modal components. `npm run build` runs TypeScript and the production Vite build.
