# Novel App Prototype

A browser-first, local-first novel-writing prototype inspired by NovelCrafter. The app is focused on a single writer working with books, outlines, scenes, notes, Codex entries, summaries, and book-aware AI assistance from desktop or mobile browsers.

For the product direction and implementation boundary, see [docs/PRODUCT_SPEC.md](docs/PRODUCT_SPEC.md). The confirmed settings/profile contract and remaining integration checks are in [docs/SETTINGS_PROFILES_REDESIGN.md](docs/SETTINGS_PROFILES_REDESIGN.md). Codex generation/context behavior is documented separately in [docs/CODEX_GENERATION_SPEC.md](docs/CODEX_GENERATION_SPEC.md). The current World Building contract, authorized one-time data reset, and archive boundary are in [docs/WORLD_BUILDING.md](docs/WORLD_BUILDING.md) (Russian).

## Current prototype

Current implementation includes the following. Settings/profile entries were reconciled by reading the working tree on 2026-10-04; this documentation-only review ran no tests, builds, or browser checks and does not mark the full redesign complete or validated:

- local Books, organizational Series, shared Worlds, Acts, Chapters, Scenes, Notes, Codex entries, summaries, Chats, and Chat messages persisted in IndexedDB;
- **World ≠ Series**: one optional World per Book, many Books per World; Book Codex merges local and canonical World entries, directly editable without overrides, with draft/active/archive states and per-Book hiding. All new Book/World Codex entries start with empty automatic triggers, regardless of title; rename does not change triggers, and this default does not clear stored/imported trigger lists. Explicit owner-unique normalized triggers remain reserved by draft/archived entries; active local collisions suppress the whole World entry in automatic context and dependency cascades;
- **Library → Books** opens by default. **Continue writing** reopens the last scene at its saved cursor and scroll position on this device.
- **Library → Worlds** lists every World with article and linked Book counts. Choose a row to resume that World’s last available article or **New World** to start without a Book. A linked Book’s **Open World Building** opens the same workspace directly.
- In an empty World, enter a name or leave it untitled. **Create first article** and **Codex → New** offer the same built-in and custom types. Choosing a type creates the article immediately. Type a title and press Enter to write, or press Enter to keep the suggested name. Resuming an article from the Library leaves the editor unfocused. See the [Worldbuilding UX audit](docs/WORLDBUILDING_UX_AUDIT.md) for the measured phone layouts and keyboard simulation limits.
- The standalone World workspace includes Codex, Notes, Chat and Book connections. The article title and body are ready to edit on opening. **Details** groups triggers, summary preferences, voice and visual references. **Links** includes article links, backlinks and dependencies. Archived articles stay read-only until restored.
- Under **Links**, choose **Preview** beside a linked article or backlink. **Close** or Escape returns focus to the prose. **Open article** saves the draft before navigating. **Back to** returns to the previous article and its selection if the text is unchanged. Links follow renames and never create AI dependencies.
- The article header shows **Book-only** or the World name and linked Book count. Tap the World name to see which Books hide the article. **Template** uses Notes from the open workspace. Applying a Book Note to a shared article updates that one World article and leaves the Note unchanged.
- World settings let you rename a World, use Autotitle or delete an empty World. You can copy an entry to all linked Books and remove it from the World. This requires at least one linked Book. Conflicts block the transfer and can be reviewed in a separate popup. Book Codex also checks for conflicts before **Link to World** and **Copy to Book**.
- Markdown editing with autosave, local document snapshots, and editor undo/redo integration;
- in the **Outline**, a scene’s **Move to…** action places it before another scene or at the end of a chapter;
- in the **Book** tab, **Export manuscript** downloads the whole draft or one chapter as Markdown or standalone HTML, with chapter headings and scene breaks;
- book **Profiles + Context** settings: books select shared Text, TTS, STT, Image, Video, and UI profiles plus live Story/Codex/Summary prompt presets; detailed editors and credentials live in global Settings;
- global **AI > Connections** for OpenRouter, nano-gpt.com, NovelAI, OpenAI, DeepSeek Origin, LiteLLM, OpenAI-compatible endpoints, and Fake (testing): **each text role can use its own provider or inherit the default**; speech/media can use global credential overrides, never book-local keys;
- one Text profile containing **Main, Support, Codex, Chat, and Character chat**, with per-role thinking and Main/Codex context caps in their model cards; Codex/Chat/Character model selection can fall back to Main;
- shared profile/preset drafts with explicit **Save**, linked-book warnings and confirmation, Duplicate, and protected defaults; Story/Codex/Summary response length belongs to the preset, while text reveal speed belongs to the UI profile;
- opt-in scene-end autocomplete in the shared Text profile, with ghost text, Tab/button acceptance, isolated Undo/Redo, configurable delay, explicit model selection without Main fallback, and cancellation of stale requests;
- Scene continuation, summary generation, and undoable Codex passages that survive Stop or a disconnect.
- generation-type-specific Context Management with automatic context, explicit additional context, model-budget checks, and a rendered request preview for Story, Codex, and Chat;
- per-role thinking-effort defaults (Provider default, Minimal, Low, Medium, High, Extra high) and per-chat overrides under Generation settings; higher effort may take longer and use more tokens, and supported levels depend on the model;
- persisted book Chat with streaming responses, Stop, edit, Save & regenerate, assistant regenerate/delete/fork/read-aloud actions, per-chat model/system prompt/context settings, and approval-based workspace edit proposals;
- Chat request composition with per-Chat System and ordered Predefined messages, explicit context variables, exact normalized request previews, and structured workspace-tool rounds. The historical database v3 migration removed legacy Chat/ChatMessage entities only; its preservation behavior does not apply to the later World-model hard reset described below;
- a standalone Images workspace opened from the Library, editor, or Chat, with text-to-image, image-to-image, text-to-video, and image-to-video generation, a mixed-media Gallery, a durable device-wide queue, activity badges, and book-aware gallery actions;
- separate global Image and Video profile editors under **Settings > AI > Media**, using credentials from Connections; Images settings links open the relevant profile, while Workspace retains the Images tab, generation draft, and gallery filters;
- responsive Outline, Notes, Codex, Chat, Images, Book, Profiles, Context, and global settings surfaces;
- book-selected UI profiles for typography, themes/custom themes, editor flags, and reveal speed; Home and global surfaces use the default UI profile;
- global default selections for new books and work outside a book: new books save profile IDs, and changing a default assignment does not reassign existing books;
- global Settings access from Home and book settings, per-selection **Edit**, **Back to Profiles**, source-aware Close, and **Back to last book** with device-local book/document/chat location persistence;
- opt-in, per-book roaming through the self-hosted Go/PostgreSQL archive-sync backend, with manual sync, remote-change checks, optional idle uploads, and explicit conflict recovery;
- an installable PWA shell and GitHub Pages deployment workflow.

**World-model data transition:** on first initialization without `world-model-reset-v1`, the current source performs an authorized, irreversible one-time hard reset of all book IndexedDB tables: old Books/content/settings, snapshots, dependencies, illustrations/undo, gallery/jobs, sync links/state, and metadata. It then creates one demo Book. Global profiles/presets and Connections in `localStorage` are preserved. This is not a preserving Series Codex migration; no additional warning or confirmation is required for the already-authorized reset.

The writing client remains local-first: IndexedDB is used while writing, and cloud sync is optional per book. Sync transfers complete versioned `.arcbook` archives rather than merging individual records. Available World entries travel as detached local Book snapshots with stable per-Book IDs; overlapping World-copy triggers are suppressed against local reservations for import uniqueness. Worlds have [independent archives and sync](docs/WORLD_SYNC_CONTRACT.md). Use **Library → Worlds → Import from archive or cloud** for a World archive or cloud import. **Deleted Worlds** appears when a deleted World still has sync state. AI requests require network access and a provider API key. See [docs/SYNC_BACKEND.md](docs/SYNC_BACKEND.md) for browser setup, sync behavior, the backend API, and VPS deployment.

### Use different providers for writing and chat

1. Save each provider’s key and endpoint in **AI → Connections**. Keys stay on this device.
2. In **AI → Writing → Text models**, select the Text profile your book uses. Set **Main provider** to NovelAI, select GLM 4.6 and save.
3. In **AI → Chat**, set **Chat provider** to OpenRouter, reload its models and select a tool-capable model. Save the profile. Character chat has its own choice.
4. Start a new chat. To change an existing conversation, open **Chat settings** and choose the provider and model together. Future requests include that conversation’s context and history. Older chats without a provider adopt the device default when first opened.

**Active text provider** is the default for roles set to **Use default**. Changing a role’s connection clears its old model selection. An empty Codex, Chat or Character chat model uses Main’s model and provider. Titles also fall back to Main when Support has no model. Other Support operations need an explicit Support model. Visual Novel follows Main unless its Visual Novel profile selects a different provider.

Autocomplete needs an explicit model. For DeepSeek Origin, OpenRouter, OpenAI and custom compatible endpoints, select the provider explicitly before enabling automatic requests. NovelAI requires a manual generation action.

### Using DeepSeek Origin

1. In **Settings → AI → Connections**, select **DeepSeek Origin**, enter your [DeepSeek Platform API key](https://platform.deepseek.com/api_keys) and choose **Save connections**. Use a trusted device. Arc stores the key in this browser and calls [DeepSeek](https://api-docs.deepseek.com/) directly at `https://api.deepseek.com`.
2. Select **DeepSeek Origin** for a role under **Writing → Text models**, **Chat** or **Visual Novel**. Reload the models, choose a model and save the profile. You can keep a different provider as the default.
3. Choose `deepseek-flash` for chat with images or `deepseek-v4-pro` for text. Reloading the [model list](https://api-docs.deepseek.com/api/list-models/) refreshes context windows and supported inputs. Both models support [chat tools](https://api-docs.deepseek.com/guides/tool_calls/).

[Thinking](https://api-docs.deepseek.com/guides/thinking_mode/) starts enabled for writing, new chats and Visual Novel. **Provider default** leaves the effort level to DeepSeek. DeepSeek treats Minimal as Low and both Medium and Extra high as High. In an existing chat, **Enable thinking** controls the next response. Autocomplete and chat memory compression turn thinking off to preserve their short output budgets.

### Using NovelAI

In **Settings → AI → Connections**, edit **NovelAI**, paste the [persistent token](https://docs.novelai.net/en/text/usersettings/account/) without a Bearer prefix, and save. Use a trusted browser. Arc stores connection credentials in local storage on this device. Replacing the token in NovelAI invalidates the previous one. No editor script is required.

Choose the tasks you use under **AI** and save each edited profile. An existing book uses the profiles assigned in **Profiles + Context**.

- **Writing → Text models** — Select NovelAI as the Main provider. Pick GLM 4.6 (`glm-4-6`) or reload the model list and select a model your plan includes. Update Main and Support as needed. When changing the default connection, review inherited model IDs before sending. Set context caps to match your subscription. In **AI → Writing → Text models**, **NovelAI output limit** sets the maximum tokens requested for each writing or chat response (default 1,000). This is separate from the context cap and the response length prompt. Save the text profile to apply the change to linked books and existing chats. NovelAI can stop earlier. If a reply cuts off, check the requested limit and finish reason in generation details. Arc never automatically retries a truncated reply. The [text API](https://text.novelai.net/docs/index.html) streams prose and text-only chat. Explicit thinking levels turn thinking on. Chat tools, vision, automatic chat compression and typing-based autocomplete are unavailable with this connection.
- **Media → Images** — Add a NovelAI Diffusion V4.5 or V5 favorite (Full or Curated), enable sizes, and choose a text-to-image default. In Images, use **Model and output settings** to set a size, seed and negative prompt. Review **Final prompt** and the cost estimate before pressing **Generate**. Arc requests one image at normal resolution. In Media → Create, [Character Reference](docs/media-phase-10/README.md) accepts one explicitly chosen still for an additional 5 Anlas per image. No batches, automatic Visual Novel illustrations or video. The [image API](https://image.novelai.net/docs/index.html) must support JSON image responses.
  - In Images or the chat generation tool, type a value or move the sliders for **Steps** (1–50) and **Prompt guidance** (0–10 in increments of 0.1). Higher guidance follows the prompt more closely. **Reset to defaults** restores 23 steps and guidance 7 for V5, or 28 steps and guidance 5 for V4.5. Switching models also restores the defaults.
  - At 28 steps or fewer on Opus, V4.5 uses no Anlas and V5 uses the rechargeable allowance shown in Images. Above 28 steps, Arc shows the estimated charge and blocks generation while Anlas protection is on. Refresh to check your balance or switch to a V4.5 favorite when the allowance runs out.
  - **Prevent spending Anlas** is on by default. Arc checks the [subscription](https://image.novelai.net/docs/) again just before sending a protected request. It stops if it cannot confirm eligibility. Turning protection off allows charges for this NovelAI connection on this device until you turn it back on. The estimate uses the [published community pricing formula](https://github.com/RhNu/novelai-bridge/blob/main/docs/anlas-pricing.md). NovelAI determines the actual charge. The API does not document a zero-cost guarantee, so avoid spending the last of the allowance in another session at the same time.
- **Speech → Text to speech** — Choose NovelAI, v2 or v1, and a voice seed such as “winter morning”. Use **Read aloud** on an English passage. Long selections are split into parts of up to 1,000 characters for MP3 narration. Choose **Generate next part** for each additional request. Cached parts play without prompting. Voice changes create separate cache entries. Dictation keeps its own provider and credentials.

Arc calls NovelAI directly from the browser. Account access, quotas and browser cross-origin access can affect availability. Check your account after an interrupted request before explicitly retrying. No request should rely on an automatic paid retry.

### Image prompt enhancement

Open **AI → Media → Images**, expand a favorite and open **Prompt enhancement**. Automatic uses **NovelAI V4.5** for V4.5 Full and Curated and **NovelAI V5** for V5 Full and Curated. Other image models default to Standard. Video always uses Standard. Pick another preset or **Make editable copy** to customize it. Saving a shared copy updates all linked favorites and books. **Reset to automatic** affects just this favorite.

Describe a scene in English or Russian, optionally open **Guidance** to choose a focus, then choose **Enhance**. The Support text model suggests a revision to the editable base prompt. Review, edit and apply it or keep your original. See [the NovelAI prompt guide](docs/media-phase-7b/README.md) for examples, model differences, screenshots and limitations.

### Known gaps

- Open issue [#29](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/29) is mostly implemented, but Chat still needs graceful trimming of older history when a request exceeds the model context window and persistence of partial assistant output after non-cancellation provider/network failures.
- Dedicated Note generation is not implemented; Note work can currently be done through Chat.
- Visual generation supports NovelAI text-to-image, NanoGPT, current OpenAI GPT Image models, and curated Pruna image/video models. Source images are snapshotted into durable jobs, videos use resumable provider IDs where available, and kept outputs share the device gallery. Server-side background completion is not implemented. Codex illustrations remain still-image-only and support uploads, mobile cropping, zoom, captions, recovery, and undo.
- Book backups use `.arcbook` **version 5** for Visual Novel drafts without Codex visual references or custom slots. They include player choices, reading position, previous turn versions, scene memory, endings and completed private illustrations. Update the app on all devices before syncing a playable Book. Pending image requests stay on the originating device. Retry a pull after local Visual Novel illustration work finishes.
- The decoder accepts versions 1–6. Manuscript Books with profile selections and no visual references or custom slots still use v4. Legacy payloads without profiles use v2, or v3 with video. Backups include sanitized selected profile, preset and theme definitions, chat snapshots, history, illustrations and kept media. Connection settings and credentials stay local. Ordinary import creates an independent Book and profiles. Sync clones conflicting profiles and preserves shared definitions. Full backups can require substantial time, bandwidth, memory and storage.
- The settings/profile redesign is still being integrated. Legacy book AI settings are preserved locally for recovery, but different legacy credentials are not reconciled into Connections and there is no recovery/mapping UI yet. Profile installation in `localStorage` is not part of the IndexedDB book transaction, so an import failure can leave unused profiles. End-to-end migration, sync, navigation, and mobile acceptance remain to be validated.
- Offline behavior is prototype-grade: local manuscript data is device-local, while provider calls and uncached external runtime resources still require network access.

- **Codex → Visual references** stores named, full-resolution variations with one default per slot. Try **Character sheet**, customize reusable slots in **Manage lore types**, or add a slot to one entry. Update all devices before syncing reference data. Books with visual references or custom slots use archive v6 and Worlds use v2.

For illustration storage, supported image sizes, and the backup format, see [docs/CODEX_ILLUSTRATIONS.md](docs/CODEX_ILLUSTRATIONS.md). For AI providers, the queue, gallery, and setup, see [docs/IMAGE_GENERATION.md](docs/IMAGE_GENERATION.md).

## Data model

Structured content is stored in IndexedDB through Dexie. The entity model includes Books, Worlds, organizational Series, Acts, Chapters, Scenes, Notes, Codex entries, summaries, Chats, Chat messages, book profile-selection records, and book-local Context settings. Codex entries have one canonical Book or World owner; Series may still supply chronology order but does not own shared Codex. Document snapshots are stored separately for local recovery/history. Codex image Blobs and thumbnails are stored in a separate illustrations table, linked to their entries. Legacy book AI configuration is retained as device-local recovery data, not exported as a connection.

The shared profile/preset library, default selections, global Connections, model favorites, and last-book location use device-local `localStorage`. UI profiles contain theme/typography/editor settings and custom themes. Shared profile edits are live after Save; the library is not automatically synchronized as a whole. A book archive carries only its selected definitions and dependencies.

### Scene generation

Open **Global Settings > UI > Editor > Scene generation**, choose the UI profile your book uses and **Save profile**. These options apply to scene **Generate** and **Regenerate** across text providers.

- **Start generation on a new line** defaults to on. The passage starts on the next line, reusing an existing line break if present. Extra line breaks from the model are removed at the edges of the passage. Turn it off to continue directly at the cursor. Inline generation sends the Arc instruction without adding a beat block. Regenerate and Alternatives keep the original placement.
- **Trim generated prose** defaults to **Off**. **By sentence** keeps text through the last sentence ending. **By paragraph** drops the whole final paragraph if it ends mid-sentence. A single or blank line can separate paragraphs. A final sentence ending in punctuation counts as complete even at the NovelAI output cap.

Trimming applies only to generated prose when the response finishes. If nothing complete remains, the editor keeps the previous prose. Stop and connection errors leave streamed text available for manual editing.

### Mobile focus mode

In **Global Settings > UI > Editor**, choose a focus mode and **Save profile**. On phones, **Automatic** hides scene controls after two seconds of continuous typing. You can choose 1, 2, 3 or 5 seconds. **Manual** adds an **Enter focus mode** button to the top bar. **Off** keeps the controls visible.

Tap the manuscript to restore the controls and your Arc draft. Scrolling keeps controls hidden, and selecting text still opens the selection tools. **Keep visible** lets you show the net word change since opening the scene, the save indicator, or Generate in any combination. Save errors, sync conflicts, generation progress and Stop remain visible when needed.

### Autocomplete

Open **Global Settings > AI > Writing > Text models > your profile > Autocomplete**, explicitly choose a model, enable autocomplete, and **Save profile**. Books using that shared profile receive the saved configuration; use **Duplicate** and select the copy under book **Profiles** for independent settings. Enabling it automatically sends manuscript excerpts while typing and can incur provider charges.

Suggestions appear only after manual typing at the end of an editable scene; spaces, tabs, and newlines after the cursor are allowed. Acceptance inserts at the cursor and preserves that whitespace tail. Accept with **Tab** or **Accept continuation · Tab** above Generate (also when collapsed); **Esc** dismisses. Nothing enters the manuscript, autosave, or exports until accepted. Default delay is **800 ms**, editable from **100 to 10,000 ms**; choose a short phrase or one sentence. Requests send at most the last **500 prose words** plus effective scene writing settings, time out after **10 seconds**, and never retry automatically. NanoGPT and LiteLLM support inherited connections. DeepSeek Origin, OpenAI, OpenRouter and custom compatible endpoints require an explicit provider selection. **Fake** runs locally without network or cost. See [docs/AUTOCOMPLETE_SPEC.md](docs/AUTOCOMPLETE_SPEC.md) for the contract and remaining live-model/mobile checks.

### Thinking effort

Use **Global Settings → AI → Writing** for Main, Support, Codex and autocomplete. Open **Chat** for the assistant and character roles. Both views edit the same Text profile. Choose the role’s **Thinking effort** and save the profile. Books select the Text profile under **Profiles**; new books receive the global default profile IDs. New Chat/Character chat snapshots come from the **book-selected Text profile (option A)**: role model (or Main fallback), thinking, role-linked prompt preset content, context-window parameters, and max model rounds. The role's effort stays independent of model fallback. Each new chat keeps its provider and model. Credentials come from that provider’s current connection on this device.

In a chat's **Generation settings**, enable **Customize thinking** and choose an effort. It applies to the next Send, regeneration, or Continue and stays fixed across that response's tool rounds. Disabling customization preserves the selected effort for later and sends no reasoning override; the provider may still reason by default. Legacy chats retain their previous Thinking toggle and use Provider default until an effort is selected.

Text generation uses the Main effort for writing and quick tools, Codex effort for worldbuilding, and Support effort for summaries and titles. OpenAI, NanoGPT and OpenRouter receive `reasoning.effort`. DeepSeek Origin, LiteLLM and custom OpenAI-compatible chat endpoints receive `reasoning_effort`. Provider default omits an explicit effort. Not every model supports every level, and unsupported settings may be rejected by the provider. Fake (testing) records the selected effort in its session trace without making a network request.

**OpenAI text generation** uses the [Responses API](https://developers.openai.com/api/docs/guides/migrate-to-responses) for chat, writing, Visual Novel and other text tasks. Select a model that supports Responses and, for workspace chat, function calling. Start with **Provider default** if the model rejects a custom effort. OpenAI output limits include reasoning tokens, so short tasks such as autocomplete work best with a model that uses little or no reasoning by default.

Arc sends `store: false` and supplies the conversation on each request. During a live tool exchange, Arc keeps OpenAI’s encrypted reasoning items in memory for subsequent rounds. Continue after a pause uses saved messages, function calls and their results. Arc does not retry a failed generation automatically.

**OpenAI-compatible**, **LiteLLM**, **OpenRouter**, **NanoGPT**, **DeepSeek Origin** and **NovelAI** keep their own Chat Completions connections, even with an OpenAI model ID. See also [NanoGPT reasoning](https://docs.nano-gpt.com/api-reference/miscellaneous/extended-thinking) and [OpenRouter reasoning](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens).

### Use a different provider for Visual Novel

1. Save the connection that offers your turn model in **Global Settings → AI → Connections**. You can leave the active text provider, Main model and image settings as they are.
2. In **AI → Visual Novel**, select the profile your Book uses. Choose **Duplicate** first if you want to keep other Books unchanged.
3. Set **Visual Novel provider**, reload that provider’s models and select **Turn model**, or enter the exact model ID. For example, keep NovelAI for prose and choose a connection offering DeepSeek Flash for turns. Changing the provider selection clears turn, summary and suggested reply models from the old catalog.
4. Choose **Save profile**. In Live AI, open the bar above the illustration. If you made a copy, select it in **Profiles & prompts**. Confirm the provider and model under **Turns** before continuing.

Existing profiles follow each Book’s Main provider. To restore that behavior, select **Use the Book’s Main provider**. Leave the turn model empty to inherit Main’s model too. A separate provider requires a turn model and its own configured connection on this device. NovelAI illustrations remain available through the manual **Illustrate** action.

### Visual Novel speed and thinking

In **Global Settings → AI → Visual Novel**, choose a shared profile or duplicate one for a different pace. Set **Turn model**, **Thinking effort** and **Turn length**, then **Save profile**. During Live AI play, switch the Book’s Visual Novel profile in **Play settings → Profiles & prompts**. Check the displayed model and effort before the next request. Switching profiles does not generate a turn or edit Story settings.

- For quick dialogue, try a fast model with **Low** effort and **Short** turns. Lower effort can reduce waiting time. Short controls how much the model writes.
- For a pivotal scene, try **High** effort and **Standard** or **Long** turns. Supported effort levels and actual speed vary by model.
- **Inherit from Main** follows the Book’s current Text profile, even with a different turn model. **Provider default** omits the explicit effort level. The provider may still reason. Existing profiles keep their original inheritance.
- Under **More settings**, memory and ending summaries can use their own model and effort. Enable **AI-suggested responses** to see equivalent settings for suggestions. Each unset choice follows the turn independently. All use the Visual Novel provider.
- The context cap initially follows Main. Uncheck **Inherit the Main context cap** to enter a separate limit (for example 32k) or leave it blank for the model maximum. The app respects each known model limit. A small cap can cause extra summary requests.
- **Waiting** means the player is waiting for output. Open the bar above the illustration to see the current line, speaker, image status and why the picture changes or stays in place. **Turn details** lists scene changes through the line you have reached.
- Turn on **Show turn details** in that panel before generating to inspect the actual ordered messages, model response, timing, reported usage and up to 16,384 characters of provider reasoning. The response and reasoning for a saved turn unlock after its last line. The diagnostic copy of the latest text request stays in memory and closes with the draft. Image prompts come from the corresponding local jobs. Reading details never submits an AI request.

### Sensory detail

Select prose in the editor and choose **Sensory detail** from its context menu. Suggestions start automatically using the book's Main model and effort, with two ideas requested for each of seven senses: sight, sound, smell, taste, touch/temperature, balance/movement, and internal bodily sensation. Chips appear as complete ideas arrive. Each chip replaces the entire selected passage with that variant; its pencil opens the full replacement for review and editing. **Save edit** updates the chip without changing the document, while **Use this variant** applies the edited text. **Stop** retains the ideas already shown, and **More ideas** requests additional alternatives. If the selected passage has changed, applying is refused so it can be selected again. Other rewrite tools retain their Generate/preview/Apply flow.

## Local development

Requirements: Node.js 24 is used by CI.

```bash
npm install --no-package-lock
npm run dev
```

## Frontend tests: mandatory resource limits

```bash
npm test -- tests/sensory-detail-ui.test.mjs
npm test -- tests/test-runner.test.mjs tests/sensory-detail-ui.test.mjs
npm test
```

`npm test` is the only supported test entrypoint. It requires Linux, cgroup v2, Python 3 and systemd (`systemd-run`); locally it uses your user systemd manager. GitHub Actions uses an isolated system service with the same limits.

The runner enforces:

- **2 GiB total RAM for the whole process tree**, including child Node processes and native allocations; **no swap**;
- a **1 GiB Node heap**, test-file concurrency **1**, and a shared repository lock that prevents concurrent runs, including in Git worktrees;
- a 30-second Node test timeout and a 20-minute whole-run deadline;
- bounded output (512 KiB in the console, 4 MiB in `node_modules/.test-runner-output.log`).

Every test file checks the real kernel memory limits before setup. The runner checks that every `tests/*.test.mjs` includes the guard described in [AGENTS.md](AGENTS.md). Accidental direct execution is rejected. Unsupported platforms or unavailable memory isolation fail closed: there is no unrestricted fallback. Never bypass these checks or raise limits to pass a test; fix the failing test instead.

UI tests that use `transpileSourceTree` compile the application once on first use inside the guarded run. Each test file gets its own writable copy so module stubs stay local. The runner deletes the shared output on exit. A new run always starts fresh, and focused tests that do not use this helper skip compilation.

Agents may implement independent code changes concurrently, but only the parent coordinates test runs. This is recorded in `AGENTS.md` for all agents/subagents. CI also runs `npm test`.

For React tests, register cleanup immediately with `t.after()` after `createRoot()`, before rendering or awaiting setup. Do not compare DOM/React objects with equality assertions that may print their browser/fiber graphs: use scalar comparisons or `assert.ok(actual === expected, 'description')`.

These safeguards govern repository tests; they cannot prevent someone with shell access from deliberately changing the runner or removing the guards.

## Production check

The repository intentionally does not currently commit an npm lockfile, so use the same install mode as CI:

```bash
npm install --no-package-lock
npm run build
```

Vite writes the deployable static application to `dist/`.

## Deployment

Pushes to `main` trigger `.github/workflows/deploy.yml`:

1. check out the repository;
2. set up Node.js 24;
3. install dependencies with `npm install --no-package-lock`;
4. run `npm run build`;
5. publish `dist/` to GitHub Pages.

GitHub Pages must be configured once with **GitHub Actions** as the Pages source.
