# AI image and video generation

Open the standalone **Images** workspace with the image button in the Library, editor, or Chat. Its workspace tabs are **Generate** and **Gallery**. The gear opens the main **Settings > Images** screen, where provider keys, favorite models, sizes, and generation defaults remain configured. Returning from Settings restores the Images tab, generation draft, and Gallery search, scope, and pagination state held by Workspace.

Images opened from the Library have no book context. Opening from the editor or Chat carries the current book into Images: its title is shown, new direct generations are attributed to it, and Gallery offers **This book** filtering and **Use in Codex** for that book. The queue, the **All** Gallery scope, and image settings are device-global for this browser origin; they are not cross-device or cloud data.

## Set up and generate

1. Open the Images gear, then in **Settings > Images** expand **Provider API keys**. An explicit visual-generation key takes priority. NanoGPT and OpenAI otherwise use the matching provider key in the originating book’s saved AI settings, then global AI defaults. Pruna uses the LiteLLM connection from AI settings; its optional image-specific LiteLLM key overrides the AI-settings LiteLLM key.
2. Expand **Add a favorite model**, then refresh models or load the curated Pruna catalog. Favorites record explicit T2I, I2I, T2V, and I2V capabilities, source limits, dimensions, video resolutions, and defaults. OpenAI GPT Image 2.5 favorites also support Low, Medium, High, Extra high, Maximum, and Auto quality.
3. Choose a generation mode using the **Text → Image**, **Image → Image**, **Text → Video**, or **Image → Video** icons. Each icon has a tooltip and an accessible name. For **Image → Image** or **Image → Video**, use **Upload image** or **Choose from gallery**. Select thumbnails in reference order and press **Add to sources**. **Show more images** lets you browse older stills. You can also open a still in the Gallery and press **Use as source** to add it to an image-to-image draft. Press **Generate** when you’re ready to submit the prompt and references.
4. Chat uses `propose_image_generation` with an optional `task`. Chat creates an editable proposal only; the user reviews the draft, selects source images if needed, and presses **Generate** to approve and queue it in one action. Approval and the queued request are saved together; a failed save leaves the proposal unapproved.
5. Each **Generate** tap saves an independent immutable request with the prompt, task, model, options, source bytes, and source chat/book. Changing or deleting a gallery source later does not alter the queued request.
6. **Keep image/video** saves a result to the shared gallery. The viewer zooms still images, plays videos with native controls, shows provider metadata, and downloads the original MIME type.

Write or edit the single **Prompt** field. For optional text enhancement, expand **Enhancement**, enter any **Guidance**, and press the square sparkle button beside it. Non-empty guidance is used automatically; leaving it empty uses the default enhancement instructions. The Support text model replaces the Prompt on success, so Generate uses exactly the text you see. The same button stops an in-progress enhancement. Errors, cancellation, or edits made while a request is running keep the current prompt. Enhancement does not queue media generation. Older drafts display their previously selected prompt and merge custom enhancement instructions into Guidance when edited.

In **Settings → AI → Models**, open the Image profile your book uses. Expand **Add a favorite model**, select **NanoGPT**, and click **Refresh models** to replace the cached list. Search for `Image to image` or a model ID such as `krea-v2-medium-turbo/text-to-image`. The task labels show whether a model accepts reference images, even when its ID ends in `text-to-image`. Click **Favorite** and save the profile. For an existing favorite, choose **Update capabilities** after refreshing to apply the new options.

Size tiles show pixel dimensions and their ratios when available. NanoGPT models without pixel dimensions use the provider's own ratios or resolution presets, such as `2.35:1`, `auto`, or `2K`. The selected value goes directly into the request's `size` field. The default is 1024×1024, then 1:1, then the first listed size. The gallery shows actual dimensions after generation. The app rejects disabled sizes, unsupported combinations, and unknown aliases.

## Provider adapters

| Provider | Discovery and initial scope | Generation |
| --- | --- | --- |
| NanoGPT | `/api/v1/image-models?detailed=true` and authenticated `/api/v1/video-models?detailed=true`; explicit capability metadata is retained | Images use `/v1/images/generations` with `imageDataUrl(s)` for references. Video uses `/api/generate-video`, persists `requestId`/`runId`/`id`, and polls `/api/video/status`. |
| OpenAI | Current documented models are `gpt-image-2.5-sunburst` and `gpt-image-2.5-flare`; `gpt-image-2` and earlier GPT Image models remain available for compatibility | T2I uses `/v1/images/generations`. I2I uses multipart `/v1/images/edits` with repeated `image[]` parts. OpenAI video is not enabled in this product. |
| Pruna | Curated T2I models plus `p-image-edit`, `qwen-image-edit-plus`, `wan-i2v`, `p-video`, and `wan-t2v` | Sources upload through `/v1/files`; `/v1/predictions` receives exact model-specific fields, and async jobs persist IDs for status polling and authenticated delivery. |

Pruna’s aspect-ratio models receive only `prompt` and an allowed `aspect_ratio`. The UI represents those ratios with approximately one-megapixel presets: 1024×1024, 1344×768, 768×1344, 1536×672, 672×1536, 1216×832, 832×1216, 896×1120, 1120×896, 896×1152, and 1152×896, filtered to each model’s supported ratios. `z-image-turbo` instead receives the selected preset’s explicit `width` and `height`. Saved unknown Pruna model IDs and unsupported model/size combinations are rejected rather than submitted with a guessed schema.

The Pruna catalog displays a flat estimated USD cost per successful image: `$0.025` for `qwen-image`, `$0.0001` for `flux-2-klein-4b`, and `$0.005` for each other listed model. Pruna’s prediction response does not report actual per-request billing, so gallery cost metadata for Pruna is this static catalog estimate—not provider-reported billing.

Sources: [NanoGPT image models](https://docs.nano-gpt.com/api-reference/endpoint/image-models), [OpenAI image generation and editing](https://platform.openai.com/docs/guides/images/image-generation), and the checked/curated Pruna API contracts used by the product.

NanoGPT and OpenAI requests go directly from the browser to the selected provider. Pruna requests go through the configured LiteLLM gateway because Pruna does not allow this app’s browser origin through CORS. Provider CORS policy, account/model access, API changes, and balance still apply. Automated tests use provider fixtures; they do not make paid requests or prove live account access.

### Pruna browser connectivity

For the detailed frontend contract, gateway configuration, authentication pitfalls, CORS, deployment, and troubleshooting, see [Pruna AI through LiteLLM: standalone article (Russian)](PRUNA_LITELLM_INTEGRATION.md).

Pruna submissions use asynchronous mode (without `Try-Sync`) and save the prediction ID before polling. Upload, prediction, status, and authenticated delivery requests all use a LiteLLM pass-through route, while Pruna file URLs embedded in prediction bodies remain upstream Pruna URLs.

In **Global Settings > AI > Connections**:

1. Select **LiteLLM** under **Connection provider**, without changing the active text provider.
2. Set **LiteLLM base URL** to `https://webdev.serveblog.net:9447/v1`.
3. Enter a restricted LiteLLM virtual key under **Pruna / LiteLLM media API key**, or leave that override empty to use **LiteLLM API key**.
4. Click **Save connections**.

The app derives the Pruna gateway from the URL origin, so that text base URL becomes `https://webdev.serveblog.net:9447/pruna`. This is runtime configuration stored in the browser; no Vite variable or deployment secret is required.

The browser key authenticates to LiteLLM, not directly to Pruna. The actual Pruna provider key belongs only in the gateway's `PRUNA_API_KEY` environment variable.

A matching LiteLLM configuration is:

```yaml
general_settings:
  pass_through_endpoints:
    - path: "/pruna"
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

## Queue, badges, and recovery

The Chat **Generation tool** popup contains a live queue for that proposal, including each queued prompt, progress, results, Keep/Discard, retry, and cancel controls. It stays open after Generate so you can edit the next draft, queue more generations, and review results without reopening the tool. Closing it preserves the draft and shows the same jobs below the chat proposal.

The queue lists the newest request first. Each card shows its device-local request number (starting at #0) and the beginning of its prompt. Status changes update the same card in place. **Open latest result** opens the most recently finished available image or video in the current queue, including results beyond the displayed page.

The Images buttons in the Library and book workspace show queue badges. An exclamation mark takes priority when failed or interrupted jobs need attention; otherwise the badge shows the number needing review, then the number active (counts above nine display as `9+`). Open Images for the full queue and controls.

Workspace starts and owns the in-browser queue coordination while the app is open. Jobs and results are in IndexedDB, so moving between books, Chat, Images, and Settings does not move or lose them. Each provider runs up to three requests in parallel; providers can also run concurrently. New requests fill free slots while earlier ones are still running, and further jobs wait in queue order. The concurrency cap is enforced transactionally across tabs. Queue position and elapsed generation seconds are displayed. Browser Web Locks and transactional claims coordinate multiple tabs. Without Web Locks, transactional claims and stale heartbeat recovery prevent reusing an active claim.

**Clear saved from queue** hides only kept results from the standalone queue. Their gallery copies and chat attachments stay available. **Clear queue** removes all listed generations, including earlier history, from the Generate view. It cancels queued work, stops local waiting for running jobs, and discards unkept images (also from their chat results). Kept gallery images and their chat attachments remain available. You are asked to confirm if there is active work or an unkept result. **Remove from queue** clears one finished job; **Discard** also removes an unwanted result from this view. Clearing persists across reloads and does not affect new jobs added after you click.

Keep the app open while generating. Mobile OS suspension or closing the browser can interrupt network activity; there is no server worker or background completion promise. Queued jobs resume on return. A recorded Pruna prediction ID resumes polling the existing request. Interrupted synchronous requests are **not** automatically resubmitted: **Retry as new generation** is an explicit new request that may incur another charge. **Stop waiting** aborts local waiting; it cannot guarantee provider cancellation or a refund. Provider IDs, keys, and pending requests are not included in book backups.

Provider errors remain visible with explicit retry controls and key redaction. Storage headroom is checked before starting a request, and jobs/results commit with ownership checks so a late response cannot restore a cancelled/deleted job. PNG/JPEG/WebP outputs are bounded to 20 MB and 40 megapixels. MP4/WebM outputs are bounded to 200 MB and receive a locally generated poster thumbnail. Storage estimates cannot guarantee that a later write will succeed.

## Gallery, deletion, and backups

The **All** Gallery scope includes kept generations from all books plus current uploaded Codex illustrations on this device. When Images has book context, **This book** filters by that source book. Images generated from the Library have no source book.

Open a Gallery thumbnail to access actions in the full-screen viewer. Download is always available. With book context, **Use in Codex** remains available only for still images. Videos use an inline player and cannot be attached as Codex illustrations.

Removing a result from chat hides only that attachment. Deleting a chat/book removes its jobs and unkept outputs, but kept generated images remain in the gallery. Deleting a generated image from the gallery removes its chat attachments too. Uploaded Codex illustrations retain their existing entry ownership and undo behavior. Forked chats share visible kept images; they do not copy running requests or authorize new generation.

Database v6 only adds `imageJobs` and `galleryImages` stores. Existing books, text, illustrations, and undo records retain their stores and identities. API keys remain in existing AI settings or the separate device image-settings record; they are never stored in jobs, image metadata, or chat proposals.

Image-only `.arcbook` backups remain version 2. Backups containing kept videos use version 3 and store the original MP4/WebM plus its poster. Source blobs, queued/running jobs, unkept results, provider IDs, ownership state, and API keys are excluded. Imports continue reading versions 1 and 2, create new identities, stale old proposals, and never submit generation.

## Leonardo.AI (experimental direct-browser transport)

Configure a separate **Leonardo.AI media API key** in **Global Settings > AI > Connections**, then **Save connections**. Leonardo is not a text provider and never falls back to another provider's key. In an Image profile, choose Leonardo.AI and favorite any of the six curated text-to-image models: Lucid Origin, Lucid Realism, FLUX Schnell, P-Image-Ideogram, Krea 2, and Krea 2 Turbo. Krea 2 and Turbo are distinct models, not aliases. Reference-image and video tasks are not enabled.

Each model has its own validated contract. Lucid exposes FAST/ULTRA; P-Image-Ideogram exposes VERY_LOW/LOW/MEDIUM/HIGH; Krea 2 exposes MEDIUM/HIGH. Schnell and Krea 2 Turbo have no quality/mode parameter. Seeds and style presets appear only on supporting models. Prompt enhancement defaults to OFF. Requests explicitly set private output and quantity 1, and snapshot model-specific options and contract version. Invalid options, prompt lengths and dimensions are rejected locally rather than rounded or silently replaced.

Lucid Origin offers exact-ratio presets: 1:1 (1024 × 1024, the default), 9:16 (720 × 1280), 16:9 (1280 × 720), 3:4 (768 × 1024), and 4:3 (1024 × 768). The selected dimensions are sent as `parameters.width` and `parameters.height`. For an existing favorite, click **Update capabilities**, enable the desired ratios, and save the profile; existing enabled sizes and the default are preserved. Other Leonardo models' presets are unchanged.

Without a key, the curated catalog remains usable for configuration. With a key, Refresh reads Leonardo's v2 models endpoint only. Discovery IDs are not guessed from names: an exact returned ID match is noted with its check time, otherwise account access/ID mapping remains unconfirmed. Discovery never expands the local parameter allowlists, replaces favorites automatically, or generates an image. Cached timestamps are historical checks, not proof of current availability.

Generate submits once to POST v2 generations, saves the returned ticket before polling the documented GET v1 reader, then downloads the image without the API Authorization header. Each poll allows at most five GET attempts (the initial attempt plus four retries) for network TypeErrors during fetch or response-body reading and HTTP 408/429/500/502/503/504. Retry delays use exponential backoff or Retry-After, bounded to 2–30 seconds with a 30-second cap; cancellation stops polling. Malformed JSON is not retried, and POST submissions are never automatically repeated. Saved tickets resume GET-only and require the original connection identity. API credits are not stored as USD cost. Kept images and model options survive portable book archives; keys, account fingerprints and provider tickets are excluded.

Live model access, v2-ticket/v1-reader compatibility and API/CDN CORS from the deployed app origin are **not verified** by fixture tests. Direct transport is experimental until those checks succeed. No Leonardo gateway or public CORS proxy is configured. If browser CORS blocks requests, a separately agreed private HTTPS gateway is required; do not use no-cors. No paid API calls have been made during implementation.

## Verification

`npm test` (the mandatory resource-limited runner) covers schema upgrades and book creation, provider key fallback, favorite validation, no generation before explicit action, concurrent claims, cancellation/late writes, interruption recovery, provider request fixtures, gallery ownership, backups, and the rendered proposal → queue → keep → viewer flow. Existing mobile gesture tests continue to exercise the shared zoom/modal components. `npm run build` runs TypeScript and the production Vite build.
