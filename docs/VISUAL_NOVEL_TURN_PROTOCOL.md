# Visual Novel turn protocol

Live adapter · v2 with v1 replay · [JSON Schema](visual-novel-turn.schema.json) · [Architecture](VISUAL_NOVEL_ARCHITECTURE.md) · [MVP tracker #520](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/520) · [Live generation #528](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/528)

**One response describes a whole turn.** The player reads each element at their own pace. The next story request happens only after a player action. Artwork has its own queue and cannot hold up reading.

## Playing a live draft

Select **Live AI** before generating the opening. The Visual Novel profile can override the Book’s Main text provider and model independently of its image settings. Turns, summaries and suggested replies share the selected text connection. It also controls turn length, illustration frequency, aspect ratio and automatic illustration requests. A chosen ratio must match an enabled size on the Book’s image model. It applies to future shots, including those with reference images. **Scripted demo** remains the default. The first saved turn fixes the draft’s source and player. To try the other mode, create a sibling draft. A saved opening never makes a request merely because it was reopened.

The live adapter freezes all eligible active lore and the chosen player in the opening, ordered by entry ID after the player. New discoveries come from the original assistant JSON. Corrections for discoveries present at the requested parent travel with the next user action as `discoveryCorrections`, keyed by the original alias. Regenerating an introduction excludes its corrections.

**Profile edits.** The active turn prompt supplies the editable instructions for the next request, including requests using compressed memory. The application adds its response schema and frozen context. Variables refer to the original opening. Neither a profile change nor a discovery edit rewrites saved assistant JSON. A separate image prompt formats newly requested shots. Automatic illustrations start off and only run for new turns.

The fixed rules show complete examples for a world turn and a structured reply. Both examples stay in the system message so consecutive actions can share the same prompt prefix. The latest action determines whether to include `playerResponse`. The latest `currentSituation` and ordered changes determine who can speak. Automatic timing takes priority over the profile’s picture timing. With automatic art off, optional manual guidance is added only when an eligible NovelAI model is available and the instructions fit after memory planning.

**[Illustration references](VISUAL_NOVEL_ILLUSTRATION_REFERENCES.md).** After accepting a turn, the app resolves the shot’s subject, the previous completed picture and the current Place in that order. The Visual Novel profile can prefer the default Character sheet or Environment over the corresponding cover. Only the image provider receives the selected pictures. The turn model uses the same aliases and JSON format with either preference on or off.

**Long scenes.** When the reserved answer would no longer fit, the engine summarizes older complete exchanges in bounded batches. It checks each request against the same Book model budget, keeps at least the latest complete exchange verbatim and stops if the required facts cannot fit. A successful turn and its memory frame are saved atomically. The frame must match the opening revision and cover an ancestor of the requested parent. History and regeneration always use the full saved turn graph.

**Individual image regeneration.** The reader can explicitly regenerate a revealed shot from the active path, including an earlier turn or finished scene. Rebuild that shot’s prompt and references in story order using the current image profile and any one-time direction. Keep the existing binding available during the request. A successful replacement moves the current image to Previous and removes the older private version. The active image keeps the same ID so discovery references stay valid. **Use this version** swaps the pair without a provider request. Only the current picture can supply a reference, and private NovelAI art remains ineligible. A separate **Save to Gallery** action keeps an independent copy. These actions leave the assistant JSON, reading position and published ending unchanged.

**Finish scene.** After the last line, open the turn menu and choose **Finish scene** and confirm with **Summarize and finish**. The selected model may charge for each batch. The summary model receives the full selected transcript in complete batches, including the accepted player wording once and literal responses for legacy turns. Hidden directions, inactive alternatives and image prompts stay out of those requests. The engine derives discoveries, available visual references, progressions and closing situation from the saved path. It commits the result with the finished state if the draft is still current. Only the main draft supplies a Book transcript and summary. Checked discoveries become editable Book Codex drafts unless already saved. Progressions and private image references apply after the selected scene. A later authored checkpoint replaces prior changes to its entry. Switching the main draft can mark dependent scenes for review while preserving their private history.

**Cancel generation** discards a pending response. A provider may still charge for work it already performed. A failed response leaves the prior turn selected, and only an explicit retry sends another request. A cached-token count appears only if the provider reports it.

**Diagnosing a failed turn.** A reported output token limit means the provider stopped at its limit. A stream that ends without a completion signal leaves the response unconfirmed. A JSON parse error means the received text could not be read as one JSON object. It does not establish the cause. Enable **Show turn details** before generating to inspect the next prompt and, when available, the model response.

## Illustration timing

Turn on **Illustrate new turns automatically** in Play settings or the Visual Novel profile. The app starts preparing images in the background as soon as the full Live AI turn passes validation and is saved. Partial text never starts a paid request. The first line of a new scene gets a picture even if the model supplies no direction. You can read while the images are in progress. Reopening a draft or advancing a line never starts a job.

With **Every line** and **All requested shots**, the app prepares up to three lines in parallel and queues each image as soon as its references are ready. The image queue shares three generation slots per provider across the app. A later image can finish first, but the reader and **Scene gallery** only show images for lines you have reached. The gallery also shows pending and failed requests.

| Illustration mode | After the opening |
| --- | --- |
| Cinematic (default) | Follow the story model’s shots. Lines without shots hold the last picture. |
| Every turn | Keep the model’s shots and add one on the first world line when a turn has none. |
| Speaker focused | Frame the first local speaker in each turn and switch when another local speaker talks. Hold through narration and consecutive lines. A new setting gets a fresh shot. |
| Every line | Request a picture for every world line, including narration. A caller stays off screen. |

For a dialogue scene, use **Speaker focused** with **All requested shots**. Anna → Anna → Kate → Anna needs only two requests when Anna’s framing, pose and expression match and the situation stays the same. The gallery lists each original once. Regenerating a reused portrait updates every line that displays it.

**First shot per turn** limits every mode to one request, including the opening. Each new image can cost credits. The player's own reply stays text-only. Changes to the mode or limit apply to future turns.

The saved turn keeps the original assistant JSON. For automatic illustrations the app also records the mode, applies the timing rules to the parsed lines, and checks them again on import. Older turns retain their original shots. Fallback directions use the current subject, setting and visual cues without copying dialogue or player input into the image prompt.

## Replies and one-time directions

Before pressing **Generate** in **Live AI** setup, optionally enter an **Opening direction** such as *Open with a knock at the door. Keep the visitor unseen.* You can edit it and press **Generate** again after a failure or cancellation. The field resets when you leave setup or switch drafts.

The model receives the trimmed instruction as `direction` alongside the `start` action for this request only. Blank input omits the field. The app saves the generated events without adding the instruction to the opening, player action or scene plan. Later requests, including regeneration, omit the instruction.

At the end of a Live AI turn, tap **Say** to write dialogue or use the chevron to open **Do** or **Guide**. Each mode has a separate draft. Add the other kind of input to combine speech and action. The order of entry is the order of presentation. **Continue** advances the world without deciding for the player.

**Guide** sends `{"action":{"kind":"continue"},"direction":"Let Kate slip up."}` once, to the turn provider. Only Continue and the resulting events are saved. The direction is absent from future exchanges, History, memory, summaries and backups. An explicit retry resends a failed request. A successful turn resets the composer to Say.

**AI-suggested responses** is off by default in the selected Visual Novel profile, including older profiles. When enabled, **Suggest replies** in Say or Do requests two to four short options from the turn model. This separate request may cost credits. It sends the player name and up to 20 recent visible lines, excluding plans, directions, hidden alternatives, artwork metadata and unsent drafts. Select to fill a draft, edit or undo, then submit explicitly. No suggestions are stored separately. A failure leaves manual entry available.

## What goes on the wire

### Output contract

The system message includes the [Draft 7 schema](visual-novel-turn.schema.json) once, serialized on one line before the opening data. The generation copy sets `properties.schemaVersion` to `{"const":2}`, retitles the schema and omits the root `if` and `then` that prohibit a v1 reply. All nested definitions, references and reply constraints stay intact. The saved format still permits v1 on actions without parts. A resumed game receives the current contract while its accepted assistant messages keep their original bytes.

The schema describes the possible shapes across actions. Only the latest action determines whether `playerResponse` is required or forbidden, its exact order and whether the wording is fixed. Alias ownership, cast membership, active calls and the default shot subject depend on the selected story path. The prompt explains these rules and the parser and engine enforce them.

Turn requests ask for `response_format: {"type":"json_object"}` on DeepSeek, OpenAI, OpenRouter and the standard NanoGPT endpoint. For LiteLLM, a custom NanoGPT URL or a generic compatible connection, the cached model catalog must advertise response format support. A negative catalog entry also disables it on NanoGPT. NovelAI receives the schema through the prompt alone. The offline provider makes no HTTP request. Recaps, endings, suggestions and other text tasks keep their existing formats.

JSON mode targets valid JSON syntax. Native strict schema support varies by model and cannot reliably express this contract across providers. For example, [OpenAI's strict subset](https://developers.openai.com/api/docs/guides/structured-outputs) requires all fields and excludes conditionals and `not`. Forcing optional fields to appear with null values would break the turn parser.

### V2 example

John is the player. Kate is present as `e1`. The user chooses Do, then adds speech.

```json
{"action":{"kind":"respond","parts":[{"kind":"do","text":"turn the envelope over"},{"kind":"say","text":"who else saw this"}]}}
```

```json
{
  "schemaVersion": 2,
  "playerResponse": [
    {"speaker":"narrator","text":"You turn the envelope over."},
    {"speaker":"player","text":"Who else has seen this?"}
  ],
  "elements": [
    {"speaker":"narrator","text":"Kate folds the receipt into a tiny square."},
    {"speaker":"e1","text":"The porter. He knew your name."}
  ]
}
```

The parser requires one contribution per submitted part, in order. Say uses the player alias. Do uses the narrator. Start, Continue and legacy unstructured replies omit `playerResponse`. Each reaction requires at least one world element. Separate spoken words from movement and speech tags. The prompt governs meaning, attribution within prose, attempts and tone. The adapter checks roles and structure. It cannot verify the meaning of arbitrary prose.

Store the contribution followed by the reaction in one indexed sequence. Effects, shots and introductions start at the world element carrying them. In this example the first possible shot is at index 2. A reload at index 1 shows John’s question, with Kate’s response still hidden.

**Original input** in History shows what was submitted. **Edit reply** replaces the current reply from the same parent on success. **Regenerate reaction** supplies the accepted prefix as `fixedResponse` and rejects changes to that wording. The current version stays selected until commit. A later model exchange pairs a short respond marker with the original assistant JSON. Only accepted lines enter summaries and public transcripts for structured replies.

### Who is here and who is connected

Each turn request includes `currentSituation` for the selected parent. It contains the location, time when known, physical cast and active connections, all using story aliases. Edit and Regenerate use the state before the reply being replaced. Old turns retain their original JSON. The app supplies the snapshot again after reload or memory compression.

Suppose John and Anna are at home. The player chooses **Guide** and asks for a phone call from Kate, who is already known as `e2`. The app sends this final user message.

```json
{
  "action": {"kind":"continue"},
  "currentSituation": {"location":"home","present":["player","e1"],"remote":[],"time":"Evening"},
  "direction": "Have Kate call John."
}
```

Kate can speak on the same line that connects her.

```json
{
  "schemaVersion": 2,
  "elements": [
    {"speaker":"narrator","text":"Your phone buzzes."},
    {"speaker":"e2","text":"Are you alone?","changes":[{"kind":"connect","target":"e2","channel":"phone"}]}
  ]
}
```

The reader shows **Kate · Phone**. Anna is still in the room. A private caller hears what reaches the phone. Anna cannot automatically hear Kate. The model follows those limits in prose. The engine tracks participation and validates speaker eligibility on each line. It carries the connection into the next turn as `"remote":[{"character":"e2","channel":"phone"}]`. Guide text is excluded from subsequent turns.

For a new caller, put both changes in order before their first words. This example also ends the call.

```json
{
  "schemaVersion": 2,
  "elements": [
    {
      "speaker": "detective",
      "text": "Meet me at the station.",
      "changes": [
        {"kind":"introduce","alias":"detective","loreType":"character","title":"Miller","description":"A detective."},
        {"kind":"connect","target":"detective","channel":"phone"}
      ]
    },
    {"speaker":"narrator","text":"The line goes dead.","changes":[{"kind":"disconnect","target":"detective"}]}
  ]
}
```

Miller remains known after hanging up. Use `{"kind":"enter","target":"detective"}` if Miller later arrives in person. Use `leave` when Miller walks out. A person can participate in one way at a time. End the old participation before switching. Repeating an entrance or an identical connection leaves the list unchanged. A disconnected character cannot speak again until they enter or reconnect.

Each change applies before its line. Keep the final spoken words before the hang-up or departure. An explicit local shot can frame John while Kate speaks. A shot focused on a remote character is skipped, including when a remote speaker would have been the default focus. A previous portrait focused on an active caller is excluded from room references.

### Legacy v1 example

At the start of this example, the frozen context identifies John as the player, Kate as a character and the café as their location. The alias map contains `john`, `kate` and `cafe`. John and Kate are present. The player has just typed “I show Kate my detective badge.”

```json
{
  "schemaVersion": 1,
  "elements": [
    {
      "speaker": "kate",
      "text": "So that’s why you came back.",
      "expression": "wary",
      "pose": "Tilts her head toward the badge",
      "shot": {
        "focus": "kate",
        "direction": "Across the café table, rain on the window behind Kate."
      },
      "changes": [
        {
          "kind": "progress",
          "target": "kate",
          "change": "Kate has learned that John is a detective."
        }
      ]
    },
    {
      "speaker": "narrator",
      "text": "A waitress sets a third cup between you.",
      "changes": [
        {
          "kind": "introduce",
          "alias": "emily",
          "loreType": "character",
          "title": "Emily",
          "description": "A waitress who knows Kate.",
          "appearance": "Short dark curls and a green canvas apron."
        },
        {
          "kind": "situation",
          "location": "cafe",
          "present": ["john", "kate", "emily"]
        }
      ]
    },
    {
      "speaker": "emily",
      "text": "Your friend is already here.",
      "shot": {
        "focus": "emily",
        "direction": "Emily stands beside the table with the empty tray under her arm."
      }
    }
  ]
}
```

In this example, Kate learns the secret on the first line. Emily becomes visible on the second. Her picture may be ready earlier, but the player first sees it on the third. Regenerating the turn starts from before the disclosure and the introduction.

### Live turn behavior

| Question | Default | Reason |
|---|---|---|
| May the model speak for the selected character? | Only to polish submitted Say text in the matching playerResponse slot. | The author retains control of choices and dialogue. |
| Must every element request an image? | No. The app fills omissions according to the illustration mode. | Several lines can share one paid illustration. |
| How are entrances and exits recorded? | Use enter and leave for physical changes, connect and disconnect for remote ones. | Replaying a turn has one unambiguous resulting cast. |
| When does a change take effect? | Just before the element carrying it appears. | No spoilers from later lines or off-by-one turn indexes. |
| Who finishes a scene? | The player chooses Finish after reading the last element. | Model text alone cannot publish consequences to the Book. |

### Two responses to reject

Both responses use the same starting situation as the example above.

```json
{"schemaVersion":1,"elements":[{"speaker":"kate","text":"Hello."},{"speaker":"narrator","text":"   "}]}
```

The schema rejects the blank second line. Do not save or show the first line.

```json
{"schemaVersion":1,"elements":[{"speaker":"emily","text":"Your friend is here."}]}
```

The shape is valid. The adapter rejects the unknown alias because Emily has yet to enter this history. A matching name on a discarded branch cannot satisfy this reference.

## Responsibilities

**The model** returns one JSON object. Aliases identify people, places or other lore in the supplied scene context. Use short aliases matching `^[a-z][a-z0-9_]*$`. Reserve `narrator` exclusively for the narrator. Display names and story text can use any language. The model never chooses a provider, submits image jobs, changes the player, writes a canonical entry or determines a database ID.

**The adapter** parses once and checks the wire fields directly, rejecting unknown keys. The [companion schema](visual-novel-turn.schema.json) describes the structure sent to the model. The adapter does not run a JSON Schema validator. Require nonblank strings, apply the selected response budget and reject malformed or truncated data. Keep the original accepted JSON exactly as returned for subsequent requests. Resolve the structured elements and changes from that same response. Never accept a second independently supplied history from a caller.

**The engine** validates the active draft, revision, references and story rules. It takes application-assigned IDs and returns a candidate next state. The storage adapter commits the turn, frame, player lock and initial reading position together after checking that the draft is still current. No partial response can lock the player, reveal a line or trigger a paid illustration.

**The player** receives only revealed lines, previously read history, the current shot and the total element count. It must not infer the end of a turn from the length of the revealed prefix.

**Back** or the left arrow steps through earlier lines and their illustrations, including across turn boundaries and in finished scenes. **Next** retraces those lines. **Return to latest** jumps to the saved position, where an unsent reply is still available. Rereading makes no generation requests and leaves the saved position unchanged. Reopening a draft resumes at that position.

**History** shows each available illustration beside the line that introduced it. Select a thumbnail to open the [full-screen viewer](VISUAL_NOVEL_PLAYTEST.md#full-screen-illustration-viewer). History and the viewer follow the saved reading position and show only revealed lines and pictures from the active draft. Browsing makes no requests and leaves the reading position unchanged.

### Mapping into the engine

| Input | Internal representation and checks |
|---|---|
| `schemaVersion` | Use 2. Accept 1 for actions without structured parts. Reject unknown versions. |
| `playerResponse` | V2 only. One or two text-only lines matching the submitted modes. No effects, poses or shots. |
| `elements[].speaker` | Resolve a physically present or connected non-player character or the reserved narrator. Derive and store the display label from the entry at this point in the story. |
| `text`, `pose`, `expression` | Plain display text and optional presentation cues. Never interpret text as HTML, tool actions or commands. |
| `shot` | Attach visual direction to this element. Default focus to the speaker when possible. A narrator shot needs explicit focus or a location. The application assembles the reference images within provider limits. |
| `changes` | Flatten in element order to records with zero-based `atElement` and a typed value. Reject duplicate introductions and unresolved or forward references. |
| `introduce` | Allocate a stable local ID for a fresh alias. Map `character`, `place`, `object`, `event`, `group` and `other` to their `lore-` type IDs. Derive a missing appearance from the description and keep the first suitable image reference. |
| `enter`, `leave` | Add or remove one physical character by `target` alias. Preserve everyone else. |
| `connect`, `disconnect` | Start or end one remote connection by `target`. Only connect takes a channel. Valid channels are phone, video, radio, intercom and telepathy. |
| `situation` | Replace location and physical cast. Preserve active remote connections. Require a place or null and unique character aliases. Omitted time preserves the prior time. Keep cast membership independent from who is speaking. |
| `progress` | Store the change against the resolved entry with its source turn. A progression applies to any lore type. Keep the authored baseline intact. |

Resolve each element’s changes in listed order before validating the speaker and shot. An introduction may be followed by a situation change and speech in the same element. Use explicit lookups, reject aliases outside the current path, and never resolve by display name. Assign permanent IDs outside the prompt. After an import, update only the alias-to-ID map and typed references.

For the example above the adapter emits three changes. The first is a progression at index 0. The introduction and the new situation both use index 1, in that order. Resolve `kate` to a Codex entry and `emily` to a local ID. Save enough information to rebuild this binding after reload. For example, pair the introduction aliases in the saved assistant JSON with their typed introductions in order. Never regenerate the local ID on resume.

## Request order and revision

1. Freeze the instructions, schema, opening situation, selected character, effective narration, visible lore and prior summaries in a stable order.
2. For ordinary play, rebuild exchanges from the selected path, omitting past directions and raw structured parts. Include the accepted assistant JSON exactly once, any newly needed reference material and the next player action. A tap on Next sends nothing. Keep job status, picture bytes, cursor changes and timestamps out of this history.
3. For regeneration, use the same parent and action. Send additional direction once for that attempt. Exclude the replaced answer and prior direction. Preserve the old turn until its replacement validates and commits. A different suffix may reduce cache reuse on that request.
4. For a long scene, compress older complete exchanges at a safe boundary. Keep recent turns and the situation at the boundary, including discoveries, progressions and unresolved promises. Retain the full local history. Discard frames that refer to a removed path.
5. Fire optional image jobs only after acceptance. Bind each to the Book, scene, draft, turn version, element and request. Never apply a stale result or retry a paid job merely because the scene reopened.

### Cache check

For the café example, capture the ordinary request through “I show Kate my detective badge.” The next ordinary request must start with exactly those messages in order, followed by the exact assistant response above and the next action. Emily’s arrival already appears in that response. Do not rewrite the opening cast or duplicate her description. If the turn is replaced, rebuild from the parent, removing any previous attempt’s instructions. A one-time direction is omitted from subsequent ordinary requests, so the reusable prefix can be shorter immediately after regeneration. Report cache hits only when the provider supplies usage.

## Handoff for the first playable scene

| Issue | What must be true before integration |
|---|---|
| [#525 · Storage](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/525) | Check the selected draft key, expected head and revision in one transaction. Reject stale or deleted drafts. Lock identity with the first valid turn. Save the cursor independently of structural revisions. |
| [#526 · Scene reader](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/526) | Convert the selected history into speaker labels, lines and public actions. Never export directions, raw JSON or private alternatives. Unfinished content is distinguishable from blank prose. |
| [#527 · Integration](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/527) | Wire the setup callbacks to existing Book tools. Render only the revealed prefix. Pass the engine’s full element count separately. Acknowledge actions through a status or position change and restore the cursor without generating. |
| [#528 · Live provider](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/528) | Adapt the wire schema into the same validated internal candidate used by scripted play. Keep provider credentials and model selection in existing profiles. |

### Connecting the four initial changes

1. Read the selected descriptor with `draftFormat` and build its key with `sceneDraftKey`. A playable alternate has no editable manuscript content. A Book reader uses `readSceneText` on the main draft only.
2. Feed `VisualNovelSetup` the entries available when this scene begins. Normalize eligible legacy character categories to `lore-character` when creating the engine snapshot. Store the selected entry ID with this draft. Recheck eligibility just before requesting a turn. A player with a missing entry must still be able to read saved lines.
3. For the offline demo, call `scriptedScene` with the draft key, the selected ID and a distinct friend. If the player chooses Kate, pass John as the friend. The scripted fixture supplies typed candidates for engine tests. Its synthetic assistant text is independent of the proposed live schema.
4. Save `acceptTurn` results before showing them. Use `replay(story)` to derive a presentation snapshot. Map the last item in `history` to the current turn, pass the preceding items as history and copy `elementCount` from replay. Take the zero-based `elementIndex` from the saved cursor. Only project speaker labels, visible text and the player's explicit response into the reader.
5. For Next, save just the single-step cursor transition after checking the expected position. Acknowledge every command with a pending, failed or changed position state. A failed reply keeps the text available for retry. Reload performs a read only.
6. Include inactive descendants in the deletion count. Keep the corresponding preview's draft key, head, revision and target until confirmation. If any of these changed, refresh the preview and ask again. An idle tab must never confirm a larger deletion than the player saw.

## Review cases

- **No reveal ahead.** At the first line, the scene history contains no Emily. A prepared picture cannot disclose her.
- **Wrong speaker.** A response that invents dialogue for John fails before persistence. The player can retry without losing their text.
- **Earlier branch.** Regenerate without Emily. A late picture of the waitress cannot appear, and the next request contains no Emily.
- **Resume.** Reload the second element. Display the correct picture and history, with exactly one element left, without provider calls.
- **Carry forward.** Finish two different versions. Only the current finished main draft contributes to the next scene. Earlier prose remains untouched.

The companion JSON Schema checks response structure. Character presence, player identity, visibility, cache order, turn ancestry and provider side effects require runtime checks. The scripted demo uses typed fixtures without making a network request.
